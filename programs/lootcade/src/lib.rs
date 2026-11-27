//! Lootcade: on-chain gacha / claw machines.
//!
//! Custody, payments and payouts live on Solana L1; pulls run inside a MagicBlock Ephemeral
//! Rollup with ephemeral VRF randomness. The contract (accounts, instructions, algorithm) is
//! frozen in docs/INTERFACE.md.
#![allow(unexpected_cfgs)]
#![allow(clippy::result_large_err)]

use anchor_lang::prelude::*;
use anchor_lang::Discriminator;
use anchor_spl::token::{self, MintTo};
use ephemeral_rollups_sdk::anchor::ephemeral;
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::ephem::MagicIntentBundleBuilder;
use ephemeral_vrf_sdk::instructions::{create_request_randomness_ix_const, RequestRandomnessParams};
use ephemeral_vrf_sdk::types::SerializableAccountMeta;

pub mod constants;
pub mod contexts;
pub mod errors;
pub mod events;
pub mod outcome;
pub mod state;
pub mod transfers;

pub use constants::*;
pub use contexts::*;
pub use errors::LootcadeError;
pub use events::*;
pub use state::*;
use transfers::*;

declare_id!("Loot8T8uiLtiL1CbafcKR1moWt85EnmFea5CWu9RyuQ");

/// The only key allowed to call `init_config` (devnet deployer). Prevents front-running the
/// one-time config initialization.
pub const INITIAL_ADMIN: Pubkey = pubkey!("Dkgo49szcDokNqERyzDRGcZXCR3wk6RGBZf98yrjszTk");

fn now() -> Result<i64> {
    Ok(Clock::get()?.unix_timestamp)
}

fn not_past_end(ends_at: i64, now: i64) -> bool {
    ends_at == 0 || now < ends_at
}

fn mul(a: u64, b: u64) -> Result<u64> {
    a.checked_mul(b).ok_or_else(|| error!(LootcadeError::MathOverflow))
}

#[ephemeral]
#[program]
pub mod lootcade {
    use super::*;

    // ───────────────────────────── Admin ─────────────────────────────

    pub fn init_config(
        ctx: Context<InitConfig>,
        fee_bps: u16,
        treasury: Pubkey,
        default_validator: Pubkey,
    ) -> Result<()> {
        require_keys_eq!(ctx.accounts.admin.key(), INITIAL_ADMIN, LootcadeError::Unauthorized);
        require!(fee_bps <= FEE_BPS_CAP, LootcadeError::FeeTooHigh);
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.treasury = treasury;
        c.fee_bps = fee_bps;
        c.default_validator = default_validator;
        c.machine_count = 0;
        c.bump = ctx.bumps.config;
        Ok(())
    }

    pub fn update_config(
        ctx: Context<UpdateConfig>,
        fee_bps: Option<u16>,
        treasury: Option<Pubkey>,
        default_validator: Option<Pubkey>,
        new_admin: Option<Pubkey>,
    ) -> Result<()> {
        let c = &mut ctx.accounts.config;
        if let Some(f) = fee_bps {
            require!(f <= FEE_BPS_CAP, LootcadeError::FeeTooHigh);
            c.fee_bps = f;
        }
        if let Some(t) = treasury {
            c.treasury = t;
        }
        if let Some(v) = default_validator {
            c.default_validator = v;
        }
        if let Some(a) = new_admin {
            c.admin = a;
        }
        Ok(())
    }

    // ───────────────────────────── Creator (L1) ─────────────────────────────

    pub fn create_machine(ctx: Context<CreateMachine>, args: CreateMachineArgs) -> Result<()> {
        let now = now()?;
        require!(args.kind <= KIND_CLAW, LootcadeError::InvalidArgs);
        require!(args.odds_mode <= ODDS_FIXED, LootcadeError::InvalidArgs);
        require!(args.price > 0, LootcadeError::InvalidArgs);
        require!(args.ends_at == 0 || args.ends_at > now, LootcadeError::InvalidArgs);
        require!(
            !args.name.is_empty() && args.name.len() <= MAX_NAME_LEN,
            LootcadeError::InvalidArgs
        );
        require!(args.uri.len() <= MAX_URI_LEN, LootcadeError::InvalidArgs);
        if args.payment_mint != Pubkey::default() {
            let mint = req(ctx.accounts.payment_mint.as_ref())?;
            require_keys_eq!(mint.key(), args.payment_mint, LootcadeError::InvalidMint);
            check_freeze_authority(mint, false)?;
        }
        let grip_bps = if args.kind == KIND_CLAW && args.odds_mode == ODDS_BOX {
            require!(args.grip_bps >= 1 && args.grip_bps <= BPS, LootcadeError::InvalidArgs);
            args.grip_bps
        } else {
            BPS
        };

        let config = &mut ctx.accounts.config;
        config.machine_count = config.machine_count.checked_add(1).ok_or(LootcadeError::MathOverflow)?;

        let machine_key = ctx.accounts.machine.key();
        let m = &mut ctx.accounts.machine;
        m.creator = ctx.accounts.creator.key();
        m.id = args.id;
        m.kind = args.kind;
        m.odds_mode = args.odds_mode;
        m.grip_bps = grip_bps;
        m.payment_mint = args.payment_mint;
        m.price = args.price;
        m.fee_bps = config.fee_bps;
        m.status = STATUS_DRAFT;
        m.created_at = now;
        m.live_at = 0;
        m.ends_at = args.ends_at;
        m.validator = config.default_validator;
        m.name = args.name;
        m.uri = args.uri;
        m.style = args.style;
        m.prizes = Vec::new();
        m.revenue_settled = 0;
        m.revenue_withdrawn = 0;
        m.pulls_settled = 0;
        m.sessions_open = 0;
        m.won_qty = [0; MAX_PRIZES];
        m.session_seq = 0;
        m.bump = ctx.bumps.machine;
        m.vault_bump = ctx.bumps.vault;

        let min = vault_rent_min()?;
        let have = ctx.accounts.vault.lamports();
        if have < min {
            sol_in(
                &ctx.accounts.creator.to_account_info(),
                &ctx.accounts.vault.to_account_info(),
                &ctx.accounts.system_program.to_account_info(),
                min - have,
            )?;
        }
        emit!(MachineCreated { machine: machine_key, creator: m.creator, kind: m.kind });
        Ok(())
    }

    pub fn add_prize(ctx: Context<EditPrizes>, args: PrizeArgs) -> Result<()> {
        let m = &mut ctx.accounts.machine;
        require!(m.status == STATUS_DRAFT, LootcadeError::NotDraft);
        require!(m.prizes.len() < MAX_PRIZES, LootcadeError::TooManyPrizes);
        require!(args.kind <= PRIZE_TOKEN, LootcadeError::InvalidArgs);
        require!(args.amount > 0 && args.qty > 0, LootcadeError::InvalidArgs);
        require!(args.rarity <= MAX_RARITY, LootcadeError::InvalidArgs);
        require!(
            (args.kind == PRIZE_SOL) == (args.mint == Pubkey::default()),
            LootcadeError::InvalidMint
        );
        // The full deposit must be representable.
        mul(args.amount, args.qty as u64)?;
        if m.odds_mode == ODDS_FIXED {
            // A 0-bps prize could never be drawn, so the machine could never sell out.
            require!(args.odds_bps > 0, LootcadeError::InvalidArgs);
            let sum: u32 =
                m.prizes.iter().map(|p| p.odds_bps as u32).sum::<u32>() + args.odds_bps as u32;
            require!(sum <= BPS as u32, LootcadeError::OddsOverflow);
        }
        m.prizes.push(Prize {
            kind: args.kind,
            mint: args.mint,
            amount: args.amount,
            total_qty: args.qty,
            funded_qty: 0,
            rarity: args.rarity,
            odds_bps: args.odds_bps,
            value: args.value,
        });
        Ok(())
    }

    pub fn remove_prize(ctx: Context<EditPrizes>, index: u8) -> Result<()> {
        let m = &mut ctx.accounts.machine;
        require!(m.status == STATUS_DRAFT, LootcadeError::NotDraft);
        let i = index as usize;
        require!(i < m.prizes.len(), LootcadeError::InvalidArgs);
        require!(m.prizes[i].funded_qty == 0, LootcadeError::InvalidArgs);
        m.prizes.swap_remove(i);
        Ok(())
    }

    pub fn fund_prize(ctx: Context<FundPrize>, index: u8, qty: u16) -> Result<()> {
        let a = &ctx.accounts;
        require!(a.machine.status == STATUS_DRAFT, LootcadeError::NotDraft);
        let i = index as usize;
        require!(i < a.machine.prizes.len(), LootcadeError::InvalidArgs);
        require!(qty > 0, LootcadeError::InvalidArgs);
        let p = a.machine.prizes[i].clone();
        let funded = p.funded_qty.checked_add(qty).ok_or(LootcadeError::MathOverflow)?;
        require!(funded <= p.total_qty, LootcadeError::FundingExceeded);
        let total = mul(p.amount, qty as u64)?;

        if p.kind == PRIZE_SOL {
            sol_in(
                &a.creator.to_account_info(),
                &a.vault.to_account_info(),
                &a.system_program.to_account_info(),
                total,
            )?;
        } else {
            let mint = req(a.mint.as_ref())?;
            require_keys_eq!(mint.key(), p.mint, LootcadeError::InvalidMint);
            check_freeze_authority(mint, true)?;
            let from = req(a.creator_token_account.as_ref())?;
            let to = req(a.vault_token_account.as_ref())?;
            let tp = req(a.token_program.as_ref())?;
            check_user_ta(from, &a.creator.key(), &p.mint)?;
            check_vault_ata(to, &a.vault.key(), &p.mint)?;
            token_in(tp, from, mint, to, &a.creator.to_account_info(), total)?;
        }
        ctx.accounts.machine.prizes[i].funded_qty = funded;
        Ok(())
    }

    pub fn unfund_prize(ctx: Context<FundPrize>, index: u8, qty: u16) -> Result<()> {
        let a = &ctx.accounts;
        require!(a.machine.status == STATUS_DRAFT, LootcadeError::NotDraft);
        let i = index as usize;
        require!(i < a.machine.prizes.len(), LootcadeError::InvalidArgs);
        require!(qty > 0, LootcadeError::InvalidArgs);
        let p = a.machine.prizes[i].clone();
        let funded = p.funded_qty.checked_sub(qty).ok_or(LootcadeError::FundingExceeded)?;
        let total = mul(p.amount, qty as u64)?;
        let machine_key = a.machine.key();

        if p.kind == PRIZE_SOL {
            sol_out(
                &a.vault.to_account_info(),
                &a.creator.to_account_info(),
                &a.system_program.to_account_info(),
                &machine_key,
                a.machine.vault_bump,
                total,
                false,
            )?;
        } else {
            let mint = req(a.mint.as_ref())?;
            require_keys_eq!(mint.key(), p.mint, LootcadeError::InvalidMint);
            let to = req(a.creator_token_account.as_ref())?;
            let from = req(a.vault_token_account.as_ref())?;
            let tp = req(a.token_program.as_ref())?;
            check_user_ta(to, &a.creator.key(), &p.mint)?;
            check_vault_ata(from, &a.vault.key(), &p.mint)?;
            token_out(
                tp,
                from,
                mint,
                &to.to_account_info(),
                &a.vault.to_account_info(),
                &machine_key,
                a.machine.vault_bump,
                total,
            )?;
        }
        ctx.accounts.machine.prizes[i].funded_qty = funded;
        Ok(())
    }

    pub fn close_draft(ctx: Context<CloseDraft>) -> Result<()> {
        let a = &ctx.accounts;
        require!(a.machine.status == STATUS_DRAFT, LootcadeError::NotDraft);
        require!(
            a.machine.prizes.iter().all(|p| p.funded_qty == 0),
            LootcadeError::InvalidArgs
        );
        let lamports = a.vault.lamports();
        sol_out(
            &a.vault.to_account_info(),
            &a.creator.to_account_info(),
            &a.system_program.to_account_info(),
            &a.machine.key(),
            a.machine.vault_bump,
            lamports,
            true,
        )?;
        Ok(())
    }

    pub fn go_live(ctx: Context<GoLive>) -> Result<()> {
        let now = now()?;
        let machine_key = ctx.accounts.machine.key();
        let m = &mut ctx.accounts.machine;
        require!(m.status == STATUS_DRAFT, LootcadeError::NotDraft);
        require!(!m.prizes.is_empty(), LootcadeError::PrizeNotFunded);
        require!(
            m.prizes.iter().all(|p| p.funded_qty == p.total_qty),
            LootcadeError::PrizeNotFunded
        );
        if m.odds_mode == ODDS_FIXED {
            let sum: u32 = m.prizes.iter().map(|p| p.odds_bps as u32).sum();
            require!(sum > 0 && sum <= BPS as u32, LootcadeError::OddsOverflow);
            require!(m.prizes.iter().all(|p| p.odds_bps > 0), LootcadeError::InvalidArgs);
        }
        require!(not_past_end(m.ends_at, now), LootcadeError::MachineEnded);

        let s = &mut ctx.accounts.machine_state;
        s.machine = machine_key;
        s.remaining = [0; MAX_PRIZES];
        for (i, p) in m.prizes.iter().enumerate() {
            s.remaining[i] = p.total_qty;
        }
        s.total_pulls = 0;
        s.total_wins = 0;
        s.recent = [RecentPull::default(); RECENT_LEN];
        s.recent_head = 0;
        s.sold_out = false;
        s.bump = ctx.bumps.machine_state;

        m.status = STATUS_LIVE;
        m.live_at = now;
        emit!(MachineLive { machine: machine_key });
        Ok(())
    }

    pub fn delegate_machine_state(ctx: Context<DelegateMachineState>) -> Result<()> {
        require!(ctx.accounts.machine.status == STATUS_LIVE, LootcadeError::NotLive);
        let machine_key = ctx.accounts.machine.key();
        let validator = ctx.accounts.machine.validator;
        ctx.accounts.delegate_machine_state(
            &ctx.accounts.payer,
            &[STATE_SEED, machine_key.as_ref()],
            DelegateConfig { validator: Some(validator), ..Default::default() },
        )?;
        Ok(())
    }

    // ───────────────────────────── Player (L1) ─────────────────────────────

    pub fn buy(ctx: Context<Buy>, nonce: u64, credits: u8, pull_authority: Pubkey) -> Result<()> {
        let now = now()?;
        let a = &ctx.accounts;
        require!(a.machine.status == STATUS_LIVE, LootcadeError::NotLive);
        require!(not_past_end(a.machine.ends_at, now), LootcadeError::MachineEnded);
        require!(credits >= 1 && credits as usize <= MAX_CREDITS, LootcadeError::InvalidArgs);
        {
            // Back on L1 after end_machine: refuse to sell pulls a sold-out machine cannot serve.
            let info = a.machine_state.to_account_info();
            if *info.owner == crate::ID {
                let data = info.try_borrow_data()?;
                let st = MachineState::try_deserialize(&mut &data[..])?;
                require!(!st.sold_out, LootcadeError::SoldOut);
            }
        }
        let price = a.machine.price;
        let amount = mul(price, credits as u64)?;

        if a.machine.payment_mint == Pubkey::default() {
            sol_in(
                &a.player.to_account_info(),
                &a.vault.to_account_info(),
                &a.system_program.to_account_info(),
                amount,
            )?;
        } else {
            let mint = req(a.payment_mint.as_ref())?;
            require_keys_eq!(mint.key(), a.machine.payment_mint, LootcadeError::InvalidMint);
            check_freeze_authority(mint, false)?;
            let from = req(a.player_token_account.as_ref())?;
            let to = req(a.vault_token_account.as_ref())?;
            let tp = req(a.token_program.as_ref())?;
            check_user_ta(from, &a.player.key(), &mint.key())?;
            check_vault_ata(to, &a.vault.key(), &mint.key())?;
            token_in(tp, from, mint, to, &a.player.to_account_info(), amount)?;
        }

        let machine_key = ctx.accounts.machine.key();
        let session_key = ctx.accounts.session.key();
        let player = ctx.accounts.player.key();
        let m = &mut ctx.accounts.machine;
        m.sessions_open = m.sessions_open.checked_add(1).ok_or(LootcadeError::MathOverflow)?;
        m.session_seq = m.session_seq.checked_add(1).ok_or(LootcadeError::MathOverflow)?;
        require!(m.session_seq >> (64 - REQUEST_ID_SHIFT) == 0, LootcadeError::MathOverflow);
        let request_id_base = m.session_seq << REQUEST_ID_SHIFT;
        let s = &mut ctx.accounts.session;
        s.machine = machine_key;
        s.player = player;
        s.pull_authority = pull_authority;
        s.nonce = nonce;
        s.price = price;
        s.credits = credits;
        s.used = 0;
        s.pending = 0;
        s.request_id = request_id_base;
        s.results = [LOSE; MAX_CREDITS];
        s.claimed_mask = 0;
        s.created_at = now;
        s.expires_at = now.checked_add(SESSION_TTL).ok_or(LootcadeError::MathOverflow)?;
        s.bump = ctx.bumps.session;
        emit!(Bought { machine: machine_key, session: session_key, player, credits, amount });
        Ok(())
    }

    pub fn delegate_session(ctx: Context<DelegateSession>, nonce: u64) -> Result<()> {
        require!(ctx.accounts.machine.status == STATUS_LIVE, LootcadeError::NotLive);
        {
            // A session may be delegated only once, fresh from `buy` (prevents re-delegating a
            // finished session to block its settlement).
            let info = ctx.accounts.session.to_account_info();
            require_keys_eq!(*info.owner, crate::ID, LootcadeError::StillDelegated);
            let data = info.try_borrow_data()?;
            let s = Session::try_deserialize(&mut &data[..])?;
            require!(
                s.nonce == nonce
                    && s.used == 0
                    && s.pending == 0
                    && s.request_id & REQUEST_ID_LOW_MASK == 0,
                LootcadeError::InvalidArgs
            );
        }
        let machine_key = ctx.accounts.machine.key();
        let payer_key = ctx.accounts.payer.key();
        let nonce_bytes = nonce.to_le_bytes();
        let validator = ctx.accounts.machine.validator;
        ctx.accounts.delegate_session(
            &ctx.accounts.payer,
            &[SESSION_SEED, machine_key.as_ref(), payer_key.as_ref(), &nonce_bytes],
            DelegateConfig { validator: Some(validator), ..Default::default() },
        )?;
        Ok(())
    }

    // ───────────────────────────── ER ─────────────────────────────

    pub fn pull(ctx: Context<Pull>, count: u8, client_seed: [u8; 32]) -> Result<()> {
        let now = now()?;
        let signer = ctx.accounts.signer.key();
        let machine_key = ctx.accounts.machine.key();
        let state_key = ctx.accounts.machine_state.key();
        let session_key = ctx.accounts.session.key();
        {
            let m = &ctx.accounts.machine;
            let st = &ctx.accounts.machine_state;
            let s = &ctx.accounts.session;
            require!(
                signer == s.pull_authority || signer == s.player,
                LootcadeError::Unauthorized
            );
            require!(m.status == STATUS_LIVE, LootcadeError::NotLive);
            require!(not_past_end(m.ends_at, now), LootcadeError::MachineEnded);
            require!(!st.sold_out, LootcadeError::SoldOut);
            require!(s.pending == 0, LootcadeError::PullPending);
            require!(count >= 1, LootcadeError::InvalidArgs);
            let max = if m.kind == KIND_CLAW { 1 } else { MAX_PULLS_PER_REQUEST };
            require!(count <= max, LootcadeError::TooManyPulls);
            let after = s.used.checked_add(count).ok_or(LootcadeError::MathOverflow)?;
            require!(after <= s.credits, LootcadeError::NotEnoughCredits);
        }
        let request_id = {
            let s = &mut ctx.accounts.session;
            s.pending = count;
            s.request_id = s.request_id.checked_add(1).ok_or(LootcadeError::MathOverflow)?;
            s.request_id
        };
        let rid = request_id.to_le_bytes();
        let caller_seed =
            solana_sha256_hasher::hashv(&[&client_seed, session_key.as_ref(), &rid]).to_bytes();

        let ix = create_request_randomness_ix_const(
            RequestRandomnessParams {
                payer: signer,
                oracle_queue: ctx.accounts.oracle_queue.key(),
                callback_program_id: crate::ID,
                callback_discriminator: instruction::Resolve::DISCRIMINATOR.to_vec(),
                accounts_metas: Some(vec![
                    SerializableAccountMeta { pubkey: machine_key, is_signer: false, is_writable: false },
                    SerializableAccountMeta { pubkey: state_key, is_signer: false, is_writable: true },
                    SerializableAccountMeta { pubkey: session_key, is_signer: false, is_writable: true },
                ]),
                caller_seed,
                callback_args: Some(rid.to_vec()),
            },
            PROGRAM_IDENTITY,
        );
        ctx.accounts.request_randomness(&ix)?;
        msg!("pull: session={} request_id={} count={}", session_key, request_id, count);
        Ok(())
    }

    /// VRF callback. Never returns Err for stale/duplicate deliveries (the oracle would retry).
    pub fn resolve(ctx: Context<Resolve>, randomness: [u8; 32], request_id: u64) -> Result<()> {
        let machine_key = ctx.accounts.machine.key();
        let m = &ctx.accounts.machine;
        let st = &mut ctx.accounts.machine_state;
        let s = &mut ctx.accounts.session;
        if s.pending == 0 || request_id != s.request_id {
            msg!("resolve: stale request_id={} (session {} pending={})", request_id, s.request_id, s.pending);
            return Ok(());
        }
        if st.machine != machine_key || s.machine != machine_key {
            msg!("resolve: account mismatch, ignored");
            return Ok(());
        }
        let n = m.prizes.len().min(MAX_PRIZES);
        let mut odds = [0u16; MAX_PRIZES];
        for (i, p) in m.prizes.iter().take(n).enumerate() {
            odds[i] = p.odds_bps;
        }
        // Never consume more than the session can hold.
        let room = (s.credits.min(MAX_CREDITS as u8)).saturating_sub(s.used);
        let pending = s.pending.min(room);
        let out = outcome::resolve_outcomes(
            &randomness,
            pending,
            m.kind,
            m.odds_mode,
            m.grip_bps,
            &odds[..n],
            &mut st.remaining[..n],
        );
        let ts = Clock::get().map(|c| c.unix_timestamp).unwrap_or(0);
        for &code in out.codes.iter().take(out.count as usize) {
            let u = s.used as usize;
            s.results[u] = code;
            s.used += 1;
            let head = (st.recent_head as usize) % RECENT_LEN;
            st.recent[head] = RecentPull { player: s.player, prize: code, ts };
            st.recent_head = ((head + 1) % RECENT_LEN) as u8;
            st.total_pulls = st.total_pulls.saturating_add(1);
        }
        st.total_wins = st.total_wins.saturating_add(out.wins as u64);
        if out.sold_out {
            st.sold_out = true;
        }
        s.pending = 0;
        msg!("resolve: request_id={} resolved={} wins={}", request_id, out.count, out.wins);
        Ok(())
    }

    pub fn finish(ctx: Context<Finish>) -> Result<()> {
        let now = now()?;
        let signer = ctx.accounts.signer.key();
        let s = &ctx.accounts.session;
        require!(
            signer == s.pull_authority || signer == s.player || now > s.expires_at,
            LootcadeError::Unauthorized
        );
        ctx.accounts.session.exit(&crate::ID)?;
        MagicIntentBundleBuilder::new(
            ctx.accounts.signer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[ctx.accounts.session.to_account_info()])
        .build_and_invoke()?;
        Ok(())
    }

    pub fn end_machine(ctx: Context<EndMachine>) -> Result<()> {
        let now = now()?;
        let ends_at = ctx.accounts.machine.ends_at;
        require!(
            ctx.accounts.machine_state.sold_out || (ends_at != 0 && now >= ends_at),
            LootcadeError::NotEnded
        );
        ctx.accounts.machine_state.exit(&crate::ID)?;
        MagicIntentBundleBuilder::new(
            ctx.accounts.signer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[ctx.accounts.machine_state.to_account_info()])
        .build_and_invoke()?;
        Ok(())
    }

    // ───────────────────────────── Settlement (L1) ─────────────────────────────

    pub fn claim_prize(ctx: Context<ClaimPrize>, prize_index: u8) -> Result<()> {
        let now = now()?;
        let a = &ctx.accounts;
        let s = &a.session;
        require!(
            a.signer.key() == s.player || now > s.expires_at,
            LootcadeError::Unauthorized
        );
        let i = prize_index as usize;
        require!(i < a.machine.prizes.len(), LootcadeError::InvalidArgs);
        let p = a.machine.prizes[i].clone();

        let mut mask = s.claimed_mask;
        let mut count: u8 = 0;
        for k in 0..(s.used as usize).min(MAX_CREDITS) {
            if s.results[k] == prize_index && mask & (1u32 << k) == 0 {
                mask |= 1u32 << k;
                count += 1;
            }
        }
        require!(count > 0, LootcadeError::NothingToClaim);
        let total = mul(p.amount, count as u64)?;
        let machine_key = a.machine.key();

        if p.kind == PRIZE_SOL {
            sol_out(
                &a.vault.to_account_info(),
                &a.player.to_account_info(),
                &a.system_program.to_account_info(),
                &machine_key,
                a.machine.vault_bump,
                total,
                false,
            )?;
        } else {
            let mint = req(a.mint.as_ref())?;
            require_keys_eq!(mint.key(), p.mint, LootcadeError::InvalidMint);
            let from = req(a.vault_token_account.as_ref())?;
            let to = req(a.player_token_account.as_ref())?;
            let tp = req(a.token_program.as_ref())?;
            check_vault_ata(from, &a.vault.key(), &p.mint)?;
            let ap = req(a.associated_token_program.as_ref())?;
            ensure_ata(&a.signer.to_account_info(), &to.to_account_info(), &a.player.to_account_info(), &mint.to_account_info(), &a.system_program.to_account_info(), &tp.to_account_info(), &ap.to_account_info())?;
            token_out(
                tp,
                from,
                mint,
                &to.to_account_info(),
                &a.vault.to_account_info(),
                &machine_key,
                a.machine.vault_bump,
                total,
            )?;
        }
        let session_key = ctx.accounts.session.key();
        let player = ctx.accounts.session.player;
        ctx.accounts.session.claimed_mask = mask;
        emit!(PrizeClaimed {
            machine: machine_key,
            session: session_key,
            player,
            prize_index,
            count,
            amount: total,
        });
        Ok(())
    }

    /// Settles a session (refund unused credits, count revenue, record wins on L1) and closes it
    /// once every win is claimed. Settlement does not wait for claims, so a prize that cannot be
    /// paid never locks the refund, the revenue or the leftovers; unclaimed wins stay claimable
    /// and are reserved (won_qty) in the vault. A settled session with unclaimed wins stays open
    /// (price = 0); calling again after the last claim closes it.
    pub fn close_session(ctx: Context<CloseSession>) -> Result<()> {
        let now = now()?;
        let a = &ctx.accounts;
        let s = &a.session;
        let by_player = a.signer.key() == s.player;
        require!(by_player || now > s.expires_at, LootcadeError::Unauthorized);
        let all_claimed = s.all_wins_claimed();
        if s.settled() {
            require!(all_claimed, LootcadeError::UnclaimedPrizes);
            return ctx.accounts.session.close(ctx.accounts.player.to_account_info());
        }
        let unused = s.credits.checked_sub(s.used).ok_or(LootcadeError::MathOverflow)?;
        let mut refund = mul(unused as u64, s.price)?;
        let mut revenue = mul(s.used as u64, s.price)?;
        let used = s.used;
        let results = s.results;
        let player = s.player;
        let machine_key = a.machine.key();

        if refund > 0 {
            if a.machine.payment_mint == Pubkey::default() {
                sol_out(
                    &a.vault.to_account_info(),
                    &a.player.to_account_info(),
                    &a.system_program.to_account_info(),
                    &machine_key,
                    a.machine.vault_bump,
                    refund,
                    false,
                )?;
            } else {
                let mint = req(a.payment_mint.as_ref())?;
                require_keys_eq!(mint.key(), a.machine.payment_mint, LootcadeError::InvalidMint);
                let from = req(a.vault_token_account.as_ref())?;
                let to = req(a.player_token_account.as_ref())?;
                let tp = req(a.token_program.as_ref())?;
                check_vault_ata(from, &a.vault.key(), &mint.key())?;
                require_keys_eq!(
                    to.key(),
                    anchor_spl::associated_token::get_associated_token_address(&player, &mint.key()),
                    LootcadeError::InvalidArgs
                );
                if !by_player && ata_blocked(&to.to_account_info(), &player, &mint.key()) {
                    // Expired session cranked by a third party while the player's own ATA refuses
                    // the refund (owner reassigned / frozen): the refund is forfeited to revenue
                    // instead of blocking settlement forever.
                    msg!("close_session: refund ATA blocked, {} forfeited", refund);
                    revenue = revenue.checked_add(refund).ok_or(LootcadeError::MathOverflow)?;
                    refund = 0;
                } else {
                    let ap = req(a.associated_token_program.as_ref())?;
                    ensure_ata(&a.signer.to_account_info(), &to.to_account_info(), &a.player.to_account_info(), &mint.to_account_info(), &a.system_program.to_account_info(), &tp.to_account_info(), &ap.to_account_info())?;
                    token_out(
                        tp,
                        from,
                        mint,
                        &to.to_account_info(),
                        &a.vault.to_account_info(),
                        &machine_key,
                        a.machine.vault_bump,
                        refund,
                    )?;
                }
            }
        }
        let session_key = ctx.accounts.session.key();
        let m = &mut ctx.accounts.machine;
        m.revenue_settled = m.revenue_settled.checked_add(revenue).ok_or(LootcadeError::MathOverflow)?;
        m.pulls_settled = m.pulls_settled.checked_add(used as u64).ok_or(LootcadeError::MathOverflow)?;
        m.sessions_open = m.sessions_open.checked_sub(1).ok_or(LootcadeError::MathOverflow)?;
        let n = m.prizes.len().min(MAX_PRIZES);
        for &code in results.iter().take((used as usize).min(MAX_CREDITS)) {
            if (code as usize) < n {
                m.won_qty[code as usize] = m.won_qty[code as usize].saturating_add(1);
            }
        }
        emit!(SessionClosed { machine: machine_key, session: session_key, used, refund });
        if all_claimed {
            ctx.accounts.session.close(ctx.accounts.player.to_account_info())
        } else {
            ctx.accounts.session.price = 0; // settled; stays open for the remaining claims
            Ok(())
        }
    }

    pub fn withdraw_revenue(ctx: Context<WithdrawRevenue>) -> Result<()> {
        let a = &ctx.accounts;
        let m = &a.machine;
        let amount = m
            .revenue_settled
            .checked_sub(m.revenue_withdrawn)
            .ok_or(LootcadeError::MathOverflow)?;
        require!(amount > 0, LootcadeError::NothingToWithdraw);
        // Fee on cumulative totals: the sum of all fees ever paid is fee_of(revenue_settled), no
        // matter how the revenue is split into withdrawals (per-delta flooring would let small
        // withdrawals skip the fee).
        let fee_of = |x: u64| ((x as u128) * (m.fee_bps as u128) / (BPS as u128)) as u64; // ≤ x
        let fee = fee_of(m.revenue_settled)
            .checked_sub(fee_of(m.revenue_withdrawn))
            .ok_or(LootcadeError::MathOverflow)?;
        let creator_amount = amount.checked_sub(fee).ok_or(LootcadeError::MathOverflow)?;
        let machine_key = m.key();

        if m.payment_mint == Pubkey::default() {
            for (to, amt) in [(a.treasury.to_account_info(), fee), (a.creator.to_account_info(), creator_amount)] {
                sol_out(
                    &a.vault.to_account_info(),
                    &to,
                    &a.system_program.to_account_info(),
                    &machine_key,
                    m.vault_bump,
                    amt,
                    false,
                )?;
            }
        } else {
            let mint = req(a.payment_mint.as_ref())?;
            require_keys_eq!(mint.key(), m.payment_mint, LootcadeError::InvalidMint);
            let from = req(a.vault_token_account.as_ref())?;
            let tp = req(a.token_program.as_ref())?;
            check_vault_ata(from, &a.vault.key(), &mint.key())?;
            let ap = req(a.associated_token_program.as_ref())?;
            if fee > 0 {
                let to = req(a.treasury_token_account.as_ref())?;
                ensure_ata(&a.creator.to_account_info(), &to.to_account_info(), &a.treasury.to_account_info(), &mint.to_account_info(), &a.system_program.to_account_info(), &tp.to_account_info(), &ap.to_account_info())?;
                token_out(tp, from, mint, &to.to_account_info(), &a.vault.to_account_info(), &machine_key, m.vault_bump, fee)?;
            }
            if creator_amount > 0 {
                let to = req(a.creator_token_account.as_ref())?;
                ensure_ata(&a.creator.to_account_info(), &to.to_account_info(), &a.creator.to_account_info(), &mint.to_account_info(), &a.system_program.to_account_info(), &tp.to_account_info(), &ap.to_account_info())?;
                token_out(tp, from, mint, &to.to_account_info(), &a.vault.to_account_info(), &machine_key, m.vault_bump, creator_amount)?;
            }
        }
        let m = &mut ctx.accounts.machine;
        m.revenue_withdrawn = m.revenue_settled;
        emit!(RevenueWithdrawn { machine: machine_key, creator_amount, fee_amount: fee });
        Ok(())
    }

    pub fn withdraw_leftover(ctx: Context<WithdrawLeftover>, prize_index: u8) -> Result<()> {
        let now = now()?;
        let a = &ctx.accounts;
        let m = &a.machine;
        require!(m.status != STATUS_DRAFT, LootcadeError::NotLive);
        require!(
            a.machine_state.sold_out || (m.ends_at != 0 && now >= m.ends_at),
            LootcadeError::NotEnded
        );
        // Every session settled ⇒ every win is recorded on L1 in won_qty.
        require!(m.sessions_open == 0, LootcadeError::SessionsOpen);
        let i = prize_index as usize;
        require!(i < m.prizes.len(), LootcadeError::InvalidArgs);
        let p = m.prizes[i].clone();
        // L1 cap: never pay out units that settled sessions won, even if MachineState came back
        // to L1 stale (e.g. a rollback to the go_live snapshot).
        let qty = a.machine_state.remaining[i].min(p.total_qty.saturating_sub(m.won_qty[i]));
        let total = mul(p.amount, qty as u64)?;
        let machine_key = m.key();

        if total > 0 {
            if p.kind == PRIZE_SOL {
                sol_out(
                    &a.vault.to_account_info(),
                    &a.creator.to_account_info(),
                    &a.system_program.to_account_info(),
                    &machine_key,
                    m.vault_bump,
                    total,
                    false,
                )?;
            } else {
                let mint = req(a.mint.as_ref())?;
                require_keys_eq!(mint.key(), p.mint, LootcadeError::InvalidMint);
                let from = req(a.vault_token_account.as_ref())?;
                let to = req(a.creator_token_account.as_ref())?;
                let tp = req(a.token_program.as_ref())?;
                check_vault_ata(from, &a.vault.key(), &p.mint)?;
                let ap = req(a.associated_token_program.as_ref())?;
            ensure_ata(&a.creator.to_account_info(), &to.to_account_info(), &a.creator.to_account_info(), &mint.to_account_info(), &a.system_program.to_account_info(), &tp.to_account_info(), &ap.to_account_info())?;
                token_out(tp, from, mint, &to.to_account_info(), &a.vault.to_account_info(), &machine_key, m.vault_bump, total)?;
            }
        }
        ctx.accounts.machine_state.remaining[i] = 0;
        ctx.accounts.machine.status = STATUS_ENDED;
        Ok(())
    }

    // ───────────────────────────── Devnet faucet ─────────────────────────────

    pub fn faucet_init(ctx: Context<FaucetInit>) -> Result<()> {
        #[cfg(not(feature = "devnet"))]
        {
            let _ = &ctx;
            return err!(LootcadeError::Unauthorized);
        }
        #[cfg(feature = "devnet")]
        {
            let mint = ctx.accounts.faucet_mint.to_account_info();
            let space = token::Mint::LEN;
            let lamports = Rent::get()?.minimum_balance(space);
            let bump = [ctx.bumps.faucet_mint];
            let seeds: &[&[u8]] = &[TUSDC_SEED, &bump];
            anchor_lang::system_program::create_account(
                CpiContext::new_with_signer(
                    ctx.accounts.system_program.key(),
                    anchor_lang::system_program::CreateAccount {
                        from: ctx.accounts.admin.to_account_info(),
                        to: mint.clone(),
                    },
                    &[seeds],
                ),
                lamports,
                space as u64,
                &token::ID,
            )?;
            token::initialize_mint2(
                CpiContext::new(ctx.accounts.token_program.key(), token::InitializeMint2 { mint: mint.clone() }),
                TUSDC_DECIMALS,
                mint.key,
                None,
            )
        }
    }

    pub fn faucet(ctx: Context<Faucet>, amount: u64) -> Result<()> {
        #[cfg(not(feature = "devnet"))]
        {
            let _ = (&ctx, amount);
            return err!(LootcadeError::Unauthorized);
        }
        #[cfg(feature = "devnet")]
        {
            require!(amount > 0 && amount <= FAUCET_MAX_PER_CALL, LootcadeError::InvalidArgs);
            let a = &ctx.accounts;
            ensure_ata(
                &a.user.to_account_info(),
                &a.user_token_account.to_account_info(),
                &a.user.to_account_info(),
                &a.faucet_mint.to_account_info(),
                &a.system_program.to_account_info(),
                &a.token_program.to_account_info(),
                &a.associated_token_program.to_account_info(),
            )?;
            let bump = [ctx.bumps.faucet_mint];
            let seeds: &[&[u8]] = &[TUSDC_SEED, &bump];
            token::mint_to(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.key(),
                    MintTo {
                        mint: ctx.accounts.faucet_mint.to_account_info(),
                        to: ctx.accounts.user_token_account.to_account_info(),
                        authority: ctx.accounts.faucet_mint.to_account_info(),
                    },
                    &[seeds],
                ),
                amount,
            )
        }
    }
}
