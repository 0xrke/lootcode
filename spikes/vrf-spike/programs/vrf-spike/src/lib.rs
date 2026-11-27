//! VRF spike: prove that an Anchor 1.2.2 program can request MagicBlock VRF randomness on
//! Solana L1 (devnet) with ephemeral-vrf-sdk 0.20.0 and receive the oracle callback.
//!
//! Flow:
//!   initialize            -> creates PDA ["state", payer]
//!   request_roll(seed)    -> CPI into the VRF program (scoped identity, regular priority,
//!                            DEFAULT_QUEUE); callback accounts = [state] + remaining_accounts
//!   callback_roll(..)     -> invoked by the VRF program, signed by the *scoped* VRF identity
//!                            PDA([b"identity", crate::ID], VRF_PROGRAM_ID)
//!
//! Probe-only instructions (DO NOT COPY into the real program):
//!   request_roll_macro_cb -> same request, but the callback is `callback_roll_macro`, whose
//!                            identity check is the one injected by `#[vrf_callback]`. That check
//!                            derives the scoped PDA at RUNTIME with const-crypto: measured
//!                            ~708k CU (simulation) vs 5.3k CU for `callback_roll`, far above the
//!                            oracle's 300k CU callback budget -> on devnet the callback never
//!                            landed and the request expired (see client/simulate-callback-cu.ts).
#![allow(unexpected_cfgs)]

use anchor_lang::prelude::*;
use anchor_lang::Discriminator;
use ephemeral_vrf_sdk::anchor::{vrf, vrf_callback};
use ephemeral_vrf_sdk::consts::{
    program_identity_pubkey, scoped_vrf_identity_const, DEFAULT_QUEUE,
};
use ephemeral_vrf_sdk::instructions::{
    create_request_randomness_ix_const, RequestRandomnessParams,
};
use ephemeral_vrf_sdk::rnd::random_u64;
use ephemeral_vrf_sdk::types::SerializableAccountMeta;

declare_id!("2oN1YEuc4KtWewkcSfGjAcQsxnTBq5BPze8nckALsnf1");

pub const STATE_SEED: &[u8] = b"state";

/// Requests older than this are purged by the oracle instead of fulfilled
/// (ephemeral-vrf api/src/consts.rs QUEUE_TTL_SECONDS = 120). After that the user may re-request.
pub const VRF_REQUEST_TTL_SECS: i64 = 120;

/// PDA([b"identity"], crate::ID): readonly signer on the VRF request (compile-time).
pub const PROGRAM_IDENTITY: Pubkey = program_identity_pubkey(&crate::ID);

/// PDA([b"identity", crate::ID], VRF_PROGRAM_ID): signer of every callback for scoped
/// requests (compile-time, so the callback does not pay for a PDA derivation).
pub const VRF_SCOPED_IDENTITY: Pubkey =
    Pubkey::new_from_array(scoped_vrf_identity_const(&crate::ID).0);

/// SlotHashes sysvar. Declared here because anchor-lang 1.x no longer re-exports
/// `solana_program::sysvar::slot_hashes`, which the field injected by `#[vrf]` refers to.
pub const SLOT_HASHES_ID: Pubkey = pubkey!("SysvarS1otHashes111111111111111111111111111");

#[program]
pub mod vrf_spike {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        let state = &mut ctx.accounts.state;
        state.authority = ctx.accounts.payer.key();
        state.bump = ctx.bumps.state;
        Ok(())
    }

    pub fn request_roll<'info>(
        ctx: Context<'info, RequestRoll<'info>>,
        client_seed: u64,
    ) -> Result<()> {
        request(ctx, client_seed, instruction::CallbackRoll::DISCRIMINATOR)
    }

    /// Probe: identical request, callback goes to `callback_roll_macro`.
    pub fn request_roll_macro_cb<'info>(
        ctx: Context<'info, RequestRoll<'info>>,
        client_seed: u64,
    ) -> Result<()> {
        request(ctx, client_seed, instruction::CallbackRollMacro::DISCRIMINATOR)
    }

    /// VRF callback. Data layout written by the VRF program
    /// (ephemeral-vrf program/src/provide_randomness.rs:170-174):
    /// callback_discriminator ++ hash(vrf_output) [32 bytes] ++ callback_args.
    /// Our callback_args = nonce.to_le_bytes() == borsh(u64), so Anchor decodes both args.
    pub fn callback_roll(
        ctx: Context<CallbackRoll>,
        randomness: [u8; 32],
        nonce: u64,
    ) -> Result<()> {
        fulfil(&mut ctx.accounts.state, ctx.remaining_accounts.len(), randomness, nonce)
    }

    /// Probe: same handler, identity validated by the field `#[vrf_callback]` injects.
    pub fn callback_roll_macro(
        ctx: Context<CallbackRollMacro>,
        randomness: [u8; 32],
        nonce: u64,
    ) -> Result<()> {
        fulfil(&mut ctx.accounts.state, ctx.remaining_accounts.len(), randomness, nonce)
    }
}

fn request<'info>(
    ctx: Context<'info, RequestRoll<'info>>,
    client_seed: u64,
    callback_discriminator: &[u8],
) -> Result<()> {
    let clock = Clock::get()?;
    let state_key = ctx.accounts.state.key();
    {
        let state = &mut ctx.accounts.state;
        require!(
            !state.pending || clock.unix_timestamp - state.request_ts > VRF_REQUEST_TTL_SECS,
            SpikeError::RequestPending
        );
        state.nonce = state.nonce.checked_add(1).ok_or(SpikeError::Overflow)?;
        state.pending = true;
        state.client_seed = client_seed;
        state.request_slot = clock.slot;
        state.request_ts = clock.unix_timestamp;
    }
    let nonce = ctx.accounts.state.nonce;

    // Callback accounts: the state PDA (writable) + whatever the caller appended as
    // remaining accounts (keeps their writable flag; never signer).
    let mut metas = Vec::with_capacity(1 + ctx.remaining_accounts.len());
    metas.push(SerializableAccountMeta {
        pubkey: state_key,
        is_signer: false,
        is_writable: true,
    });
    for acc in ctx.remaining_accounts.iter() {
        metas.push(SerializableAccountMeta {
            pubkey: *acc.key,
            is_signer: false,
            is_writable: acc.is_writable,
        });
    }

    // caller_seed only adds entropy/uniqueness; the VRF program mixes it with slot, slot hash,
    // timestamp, callback program id and queue position (request_randomness.rs:136-145).
    let mut caller_seed = [0u8; 32];
    caller_seed[..8].copy_from_slice(&client_seed.to_le_bytes());
    caller_seed[8..16].copy_from_slice(&nonce.to_le_bytes());
    caller_seed[16..].copy_from_slice(&state_key.to_bytes()[..16]);

    let ix = create_request_randomness_ix_const(
        RequestRandomnessParams {
            payer: ctx.accounts.payer.key(),
            oracle_queue: ctx.accounts.oracle_queue.key(),
            callback_program_id: crate::ID,
            callback_discriminator: callback_discriminator.to_vec(),
            accounts_metas: Some(metas),
            caller_seed,
            callback_args: Some(nonce.to_le_bytes().to_vec()),
        },
        PROGRAM_IDENTITY,
    );
    // Generated by #[vrf]: invoke_signed with seeds [b"identity", bump] (bump computed at
    // compile time) and the 5 accounts the VRF program expects.
    ctx.accounts
        .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;

    msg!("vrf request: nonce={} callback_accounts={}", nonce, 1 + ctx.remaining_accounts.len());
    Ok(())
}

fn fulfil(state: &mut RollState, extra_accounts: usize, randomness: [u8; 32], nonce: u64) -> Result<()> {
    // Never fail on a stale/duplicate callback: a failing callback reverts the whole
    // provide_randomness tx and the oracle keeps retrying until the request expires.
    if !state.pending || nonce != state.nonce {
        msg!("stale vrf callback ignored: nonce={} current={} pending={}", nonce, state.nonce, state.pending);
        return Ok(());
    }
    let clock = Clock::get()?;
    state.pending = false;
    state.randomness = randomness;
    state.roll = random_u64(&randomness);
    state.fulfilled_nonce = nonce;
    state.callback_slot = clock.slot;
    state.callback_ts = clock.unix_timestamp;
    state.fulfilled_count = state.fulfilled_count.saturating_add(1);
    state.callback_extra_accounts = extra_accounts as u8;
    msg!("vrf callback: nonce={} roll={} extra_accounts={}", nonce, state.roll, extra_accounts);
    Ok(())
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        init,
        payer = payer,
        space = 8 + RollState::INIT_SPACE,
        seeds = [STATE_SEED, payer.key().as_ref()],
        bump
    )]
    pub state: Account<'info, RollState>,
    pub system_program: Program<'info, System>,
}

/// `#[vrf]` (must sit ABOVE `#[derive(Accounts)]`) generates `invoke_signed_vrf` and injects any
/// of `program_identity`, `vrf_program`, `slot_hashes`, `system_program` that are missing.
/// `program_identity` and `slot_hashes` are declared explicitly: the injected `program_identity`
/// re-derives the PDA at runtime (`seeds = [b"identity"], bump`) and the injected `slot_hashes`
/// references `anchor_lang::solana_program::sysvar::slot_hashes`, which does not exist in
/// anchor-lang 1.2.2. `vrf_program` is injected (Program<VrfProgram>).
#[vrf]
#[derive(Accounts)]
pub struct RequestRoll<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// Seeds bind the state to the payer, so only its owner can request.
    #[account(mut, seeds = [STATE_SEED, payer.key().as_ref()], bump = state.bump)]
    pub state: Account<'info, RollState>,
    /// CHECK: VRF oracle queue (L1 default queue), validated by address.
    #[account(mut, address = DEFAULT_QUEUE)]
    pub oracle_queue: UncheckedAccount<'info>,
    /// CHECK: PDA([b"identity"], crate::ID), signs the request via invoke_signed_vrf.
    #[account(address = PROGRAM_IDENTITY)]
    pub program_identity: UncheckedAccount<'info>,
    /// CHECK: SlotHashes sysvar, validated by address.
    #[account(address = SLOT_HASHES_ID)]
    pub slot_hashes: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

/// Callback accounts are, in order: [vrf_program_identity (signer), ...callback_accounts_metas].
/// `#[vrf_callback]` keeps an explicitly declared `vrf_program_identity`; we declare it with a
/// compile-time constant address so no PDA derivation happens in the callback.
#[vrf_callback]
#[derive(Accounts)]
pub struct CallbackRoll<'info> {
    #[account(address = VRF_SCOPED_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,
    #[account(mut, seeds = [STATE_SEED, state.authority.as_ref()], bump = state.bump)]
    pub state: Account<'info, RollState>,
}

/// Probe / ANTI-PATTERN: relies on the field injected by `#[vrf_callback]`
/// (`address = Pubkey::new_from_array(scoped_vrf_identity_const(&crate::ID).0)`), which is
/// evaluated at runtime (~708k CU) and exceeds the oracle's callback CU limit.
#[vrf_callback]
#[derive(Accounts)]
pub struct CallbackRollMacro<'info> {
    #[account(mut, seeds = [STATE_SEED, state.authority.as_ref()], bump = state.bump)]
    pub state: Account<'info, RollState>,
}

#[account]
#[derive(InitSpace)]
pub struct RollState {
    pub authority: Pubkey,
    pub bump: u8,
    pub pending: bool,
    /// Last requested nonce (also sent as callback_args).
    pub nonce: u64,
    pub client_seed: u64,
    pub request_slot: u64,
    pub request_ts: i64,
    pub randomness: [u8; 32],
    pub roll: u64,
    pub fulfilled_nonce: u64,
    pub callback_slot: u64,
    pub callback_ts: i64,
    pub fulfilled_count: u64,
    pub callback_extra_accounts: u8,
}

#[error_code]
pub enum SpikeError {
    #[msg("A VRF request is already pending")]
    RequestPending,
    #[msg("Overflow")]
    Overflow,
}
