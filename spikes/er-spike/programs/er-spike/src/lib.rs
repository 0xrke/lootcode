//! ER spike: prove the Lootcade "pull inside an Ephemeral Rollup" flow end-to-end on devnet with
//! Anchor 1.2.2 + ephemeral-rollups-sdk 0.20.0 + ephemeral-vrf-sdk 0.20.0.
//!
//!   init_state      (L1) PDA ["state", payer]
//!   add_credits(n)  (L1) credits += n (stands in for "buy credits")
//!   delegate_state  (L1) delegate the PDA to an ER validator (passed as remaining_accounts[0])
//!   roll            (ER) credits -= 1, VRF request on DEFAULT_EPHEMERAL_QUEUE, callback = callback_roll
//!   callback_roll   (ER) signed by the scoped VRF identity, stores randomness/value, rolls += 1
//!   commit_state    (ER) schedule a commit of the PDA to L1 (stays delegated)
//!   undelegate_state(ER) schedule commit + undelegate
//!   read_on_l1      (L1) read the PDA while it is owned by the delegation program
#![allow(unexpected_cfgs)]

use anchor_lang::prelude::*;
use anchor_lang::Discriminator;
use ephemeral_rollups_sdk::anchor::{commit, delegate, ephemeral};
use ephemeral_rollups_sdk::consts::DELEGATION_PROGRAM_ID;
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::ephem::MagicIntentBundleBuilder;
use ephemeral_vrf_sdk::anchor::{vrf, vrf_callback};
use ephemeral_vrf_sdk::consts::{
    program_identity_pubkey, scoped_vrf_identity_const, DEFAULT_EPHEMERAL_QUEUE,
};
use ephemeral_vrf_sdk::instructions::{create_request_randomness_ix_const, RequestRandomnessParams};
use ephemeral_vrf_sdk::rnd::random_u64;
use ephemeral_vrf_sdk::types::SerializableAccountMeta;

declare_id!("8wtyJotuieHvDvFr4xd6HS5uFMpNChS11gTWTM2sRMPj");

pub const STATE_SEED: &[u8] = b"state";

/// PDA([b"identity"], crate::ID): signs the VRF request (compile-time constant).
pub const PROGRAM_IDENTITY: Pubkey = program_identity_pubkey(&crate::ID);
/// PDA([b"identity", crate::ID], VRF_PROGRAM_ID): signs every scoped callback.
pub const VRF_SCOPED_IDENTITY: Pubkey =
    Pubkey::new_from_array(scoped_vrf_identity_const(&crate::ID).0);
/// anchor-lang 1.x no longer re-exports `solana_program::sysvar::slot_hashes`, which the field
/// injected by `#[vrf]` refers to, so `slot_hashes` is declared explicitly.
pub const SLOT_HASHES_ID: Pubkey = pubkey!("SysvarS1otHashes111111111111111111111111111");
/// Delegation program id as an anchor Pubkey.
pub const DLP_ID: Pubkey = Pubkey::new_from_array(DELEGATION_PROGRAM_ID.to_bytes());

#[ephemeral]
#[program]
pub mod er_spike {
    use super::*;

    pub fn init_state(ctx: Context<InitState>) -> Result<()> {
        let s = &mut ctx.accounts.state;
        s.authority = ctx.accounts.payer.key();
        s.bump = ctx.bumps.state;
        Ok(())
    }

    pub fn add_credits(ctx: Context<AddCredits>, n: u64) -> Result<()> {
        let s = &mut ctx.accounts.state;
        s.credits = s.credits.checked_add(n).ok_or(SpikeError::Overflow)?;
        msg!("credits={}", s.credits);
        Ok(())
    }

    /// Delegate the state PDA. The ER validator identity is remaining_accounts[0]
    /// (devnet-us = MUS3hc9TCw4cGC12vHNoYcCGzJG1txjgQLZWVoeNHNd).
    pub fn delegate_state(ctx: Context<DelegateState>) -> Result<()> {
        let payer_key = ctx.accounts.payer.key();
        ctx.accounts.delegate_state(
            &ctx.accounts.payer,
            &[STATE_SEED, payer_key.as_ref()],
            DelegateConfig {
                validator: ctx.remaining_accounts.first().map(|a| a.key()),
                ..Default::default()
            },
        )?;
        Ok(())
    }

    /// ER only: consume a credit and request randomness from the ephemeral VRF queue.
    pub fn roll(ctx: Context<Roll>, client_seed: u64) -> Result<()> {
        let state_key = ctx.accounts.state.key();
        {
            let s = &mut ctx.accounts.state;
            require!(!s.pending, SpikeError::RequestPending);
            require!(s.credits > 0, SpikeError::NoCredits);
            s.credits -= 1;
            s.pending = true;
        }
        let mut caller_seed = [0u8; 32];
        caller_seed[..8].copy_from_slice(&client_seed.to_le_bytes());
        caller_seed[8..16].copy_from_slice(&ctx.accounts.state.rolls.to_le_bytes());
        caller_seed[16..].copy_from_slice(&state_key.to_bytes()[..16]);

        let ix = create_request_randomness_ix_const(
            RequestRandomnessParams {
                payer: ctx.accounts.payer.key(),
                oracle_queue: ctx.accounts.oracle_queue.key(),
                callback_program_id: crate::ID,
                callback_discriminator: instruction::CallbackRoll::DISCRIMINATOR.to_vec(),
                accounts_metas: Some(vec![SerializableAccountMeta {
                    pubkey: state_key,
                    is_signer: false,
                    is_writable: true,
                }]),
                caller_seed,
                callback_args: None,
            },
            PROGRAM_IDENTITY,
        );
        ctx.accounts
            .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;
        msg!("roll requested: credits_left={}", ctx.accounts.state.credits);
        Ok(())
    }

    /// Called by the VRF program inside the ER, signed by the scoped VRF identity.
    pub fn callback_roll(ctx: Context<CallbackRoll>, randomness: [u8; 32]) -> Result<()> {
        let s = &mut ctx.accounts.state;
        s.last_rand = randomness;
        s.last_value = random_u64(&randomness);
        s.rolls = s.rolls.saturating_add(1);
        s.pending = false;
        msg!("callback: rolls={} value={}", s.rolls, s.last_value);
        Ok(())
    }

    /// ER only: commit the state to L1, keep it delegated.
    pub fn commit_state(ctx: Context<CommitState>) -> Result<()> {
        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit(&[ctx.accounts.state.to_account_info()])
        .build_and_invoke()?;
        Ok(())
    }

    /// ER only: commit and undelegate the state back to this program on L1.
    pub fn undelegate_state(ctx: Context<CommitState>) -> Result<()> {
        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[ctx.accounts.state.to_account_info()])
        .build_and_invoke()?;
        Ok(())
    }

    /// L1: read the state while it is delegated (owner = delegation program).
    pub fn read_on_l1(ctx: Context<ReadOnL1>, authority: Pubkey) -> Result<()> {
        let info = &ctx.accounts.state;
        let (expected, _) =
            Pubkey::find_program_address(&[STATE_SEED, authority.as_ref()], &crate::ID);
        require_keys_eq!(info.key(), expected, SpikeError::BadStateAddress);
        require!(
            *info.owner == DLP_ID || *info.owner == crate::ID,
            SpikeError::BadOwner
        );
        let data = info.try_borrow_data()?;
        // try_deserialize checks the 8-byte Anchor discriminator, then borsh-decodes.
        let s = State::try_deserialize(&mut &data[..])?;
        require_keys_eq!(s.authority, authority, SpikeError::BadStateAddress);
        msg!(
            "read_on_l1: delegated={} credits={} rolls={} last_value={} pending={}",
            *info.owner == DLP_ID,
            s.credits,
            s.rolls,
            s.last_value,
            s.pending
        );
        emit!(StateRead {
            delegated: *info.owner == DLP_ID,
            credits: s.credits,
            rolls: s.rolls,
            last_value: s.last_value,
        });
        Ok(())
    }
}

#[derive(Accounts)]
pub struct InitState<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        init,
        payer = payer,
        space = 8 + State::INIT_SPACE,
        seeds = [STATE_SEED, payer.key().as_ref()],
        bump
    )]
    pub state: Account<'info, State>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AddCredits<'info> {
    pub payer: Signer<'info>,
    #[account(mut, seeds = [STATE_SEED, payer.key().as_ref()], bump = state.bump)]
    pub state: Account<'info, State>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateState<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: the state PDA to delegate (address checked by seeds).
    #[account(mut, del, seeds = [STATE_SEED, payer.key().as_ref()], bump)]
    pub state: UncheckedAccount<'info>,
}

#[vrf]
#[derive(Accounts)]
pub struct Roll<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [STATE_SEED, payer.key().as_ref()], bump = state.bump)]
    pub state: Account<'info, State>,
    /// CHECK: ephemeral VRF queue, validated by address.
    #[account(mut, address = DEFAULT_EPHEMERAL_QUEUE)]
    pub oracle_queue: UncheckedAccount<'info>,
    /// CHECK: PDA([b"identity"], crate::ID), signs the request via invoke_signed_vrf.
    #[account(address = PROGRAM_IDENTITY)]
    pub program_identity: UncheckedAccount<'info>,
    /// CHECK: SlotHashes sysvar, validated by address.
    #[account(address = SLOT_HASHES_ID)]
    pub slot_hashes: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[vrf_callback]
#[derive(Accounts)]
pub struct CallbackRoll<'info> {
    #[account(address = VRF_SCOPED_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,
    #[account(mut, seeds = [STATE_SEED, state.authority.as_ref()], bump = state.bump)]
    pub state: Account<'info, State>,
}

#[commit]
#[derive(Accounts)]
pub struct CommitState<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [STATE_SEED, payer.key().as_ref()], bump = state.bump)]
    pub state: Account<'info, State>,
}

#[derive(Accounts)]
pub struct ReadOnL1<'info> {
    /// CHECK: owned by the delegation program while delegated; address + discriminator are
    /// verified manually in the handler.
    pub state: UncheckedAccount<'info>,
}

#[account]
#[derive(InitSpace)]
pub struct State {
    pub authority: Pubkey,
    pub bump: u8,
    pub credits: u64,
    pub rolls: u64,
    pub last_rand: [u8; 32],
    pub last_value: u64,
    pub pending: bool,
}

#[event]
pub struct StateRead {
    pub delegated: bool,
    pub credits: u64,
    pub rolls: u64,
    pub last_value: u64,
}

#[error_code]
pub enum SpikeError {
    #[msg("Overflow")]
    Overflow,
    #[msg("No credits")]
    NoCredits,
    #[msg("A VRF request is already pending")]
    RequestPending,
    #[msg("State address does not match seeds")]
    BadStateAddress,
    #[msg("Unexpected state owner")]
    BadOwner,
}
