//! Account contexts. Field names are frozen by docs/INTERFACE.md §2.
use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;

use anchor_spl::token::{Mint, Token, TokenAccount};
use ephemeral_rollups_sdk::anchor::{commit, delegate};
use ephemeral_vrf_sdk::anchor::vrf;
use ephemeral_vrf_sdk::consts::DEFAULT_EPHEMERAL_QUEUE;

use crate::constants::*;
use crate::errors::LootcadeError;
use crate::state::*;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct CreateMachineArgs {
    pub id: u64,
    pub kind: u8,
    pub odds_mode: u8,
    pub grip_bps: u16,
    pub payment_mint: Pubkey,
    pub price: u64,
    pub ends_at: i64,
    pub name: String,
    pub uri: String,
    pub style: [u8; 64],
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct PrizeArgs {
    pub kind: u8,
    pub mint: Pubkey,
    pub amount: u64,
    pub qty: u16,
    pub rarity: u8,
    pub odds_bps: u16,
    pub value: u64,
}

// ───────────────────────────── Admin ─────────────────────────────

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ LootcadeError::Unauthorized)]
    pub config: Account<'info, Config>,
}

// ───────────────────────────── Creator (L1) ─────────────────────────────

#[derive(Accounts)]
#[instruction(args: CreateMachineArgs)]
pub struct CreateMachine<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    /// Writable only to bump the `machine_count` stat.
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = creator,
        space = 8 + Machine::INIT_SPACE,
        seeds = [MACHINE_SEED, creator.key().as_ref(), &args.id.to_le_bytes()],
        bump
    )]
    pub machine: Box<Account<'info, Machine>>,
    #[account(mut, seeds = [VAULT_SEED, machine.key().as_ref()], bump)]
    pub vault: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
    /// Required when args.payment_mint is not SOL: must be that classic SPL mint, without a
    /// freeze authority.
    pub payment_mint: Option<Account<'info, Mint>>,
}

#[derive(Accounts)]
pub struct EditPrizes<'info> {
    pub creator: Signer<'info>,
    #[account(mut, has_one = creator @ LootcadeError::Unauthorized)]
    pub machine: Box<Account<'info, Machine>>,
}

#[derive(Accounts)]
pub struct FundPrize<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(mut, has_one = creator @ LootcadeError::Unauthorized)]
    pub machine: Box<Account<'info, Machine>>,
    #[account(mut, seeds = [VAULT_SEED, machine.key().as_ref()], bump = machine.vault_bump)]
    pub vault: SystemAccount<'info>,
    pub mint: Option<Account<'info, Mint>>,
    #[account(mut)]
    pub creator_token_account: Option<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub vault_token_account: Option<Account<'info, TokenAccount>>,
    pub token_program: Option<Program<'info, Token>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CloseDraft<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(mut, close = creator, has_one = creator @ LootcadeError::Unauthorized)]
    pub machine: Box<Account<'info, Machine>>,
    #[account(mut, seeds = [VAULT_SEED, machine.key().as_ref()], bump = machine.vault_bump)]
    pub vault: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct GoLive<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(mut, has_one = creator @ LootcadeError::Unauthorized)]
    pub machine: Box<Account<'info, Machine>>,
    #[account(
        init,
        payer = creator,
        space = 8 + MachineState::INIT_SPACE,
        seeds = [STATE_SEED, machine.key().as_ref()],
        bump
    )]
    pub machine_state: Box<Account<'info, MachineState>>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateMachineState<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(constraint = machine.creator == payer.key() @ LootcadeError::Unauthorized)]
    pub machine: Box<Account<'info, Machine>>,
    /// CHECK: the MachineState PDA to delegate (address checked by seeds; owner checked by the
    /// delegation CPI).
    #[account(mut, del, seeds = [STATE_SEED, machine.key().as_ref()], bump)]
    pub machine_state: UncheckedAccount<'info>,
}

// ───────────────────────────── Player (L1) ─────────────────────────────

#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct Buy<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(mut)]
    pub machine: Box<Account<'info, Machine>>,
    #[account(mut, seeds = [VAULT_SEED, machine.key().as_ref()], bump = machine.vault_bump)]
    pub vault: SystemAccount<'info>,
    #[account(
        init,
        payer = player,
        space = 8 + Session::INIT_SPACE,
        seeds = [SESSION_SEED, machine.key().as_ref(), player.key().as_ref(), &nonce.to_le_bytes()],
        bump
    )]
    pub session: Account<'info, Session>,
    pub payment_mint: Option<Account<'info, Mint>>,
    #[account(mut)]
    pub player_token_account: Option<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub vault_token_account: Option<Account<'info, TokenAccount>>,
    pub token_program: Option<Program<'info, Token>>,
    pub system_program: Program<'info, System>,
    /// CHECK: the MachineState PDA (address checked by seeds). Delegated while live (ignored);
    /// once end_machine brought it back to L1 (owner = this program) a sold-out machine refuses
    /// new purchases.
    #[account(seeds = [STATE_SEED, machine.key().as_ref()], bump)]
    pub machine_state: UncheckedAccount<'info>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct DelegateSession<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub machine: Box<Account<'info, Machine>>,
    /// CHECK: the Session PDA to delegate (address checked by seeds, which include the payer =
    /// player; data checked in the handler).
    #[account(
        mut,
        del,
        seeds = [SESSION_SEED, machine.key().as_ref(), payer.key().as_ref(), &nonce.to_le_bytes()],
        bump
    )]
    pub session: UncheckedAccount<'info>,
}

// ───────────────────────────── ER ─────────────────────────────

#[vrf]
#[derive(Accounts)]
pub struct Pull<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    pub machine: Box<Account<'info, Machine>>,
    #[account(mut, constraint = machine_state.machine == machine.key() @ LootcadeError::InvalidArgs)]
    pub machine_state: Box<Account<'info, MachineState>>,
    #[account(mut, constraint = session.machine == machine.key() @ LootcadeError::InvalidArgs)]
    pub session: Account<'info, Session>,
    /// CHECK: ephemeral VRF queue, validated by address.
    #[account(mut, address = DEFAULT_EPHEMERAL_QUEUE)]
    pub oracle_queue: UncheckedAccount<'info>,
    /// CHECK: PDA([b"identity"], crate::ID), signs the request via invoke_signed_vrf.
    #[account(address = PROGRAM_IDENTITY)]
    pub program_identity: UncheckedAccount<'info>,
    /// CHECK: SlotHashes sysvar, validated by address.
    #[account(address = SLOT_HASHES_ID)]
    pub slot_hashes: UncheckedAccount<'info>,
}

/// VRF callback. `vrf_program_identity` MUST stay the first field with a compile-time const
/// address (see constants.rs). No seeds checks here: owner + stored back-references are enough
/// and keep the callback cheap.
#[derive(Accounts)]
pub struct Resolve<'info> {
    #[account(address = VRF_SCOPED_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,
    pub machine: Box<Account<'info, Machine>>,
    #[account(mut)]
    pub machine_state: Box<Account<'info, MachineState>>,
    #[account(mut)]
    pub session: Account<'info, Session>,
}

#[commit]
#[derive(Accounts)]
pub struct Finish<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    #[account(mut)]
    pub session: Account<'info, Session>,
}

#[commit]
#[derive(Accounts)]
pub struct EndMachine<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    pub machine: Box<Account<'info, Machine>>,
    #[account(
        mut,
        seeds = [STATE_SEED, machine.key().as_ref()],
        bump = machine_state.bump,
        constraint = machine_state.machine == machine.key() @ LootcadeError::InvalidArgs
    )]
    pub machine_state: Box<Account<'info, MachineState>>,
}

// ───────────────────────────── Settlement (L1) ─────────────────────────────

#[derive(Accounts)]
pub struct ClaimPrize<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    /// CHECK: must equal session.player (checked by constraint); receives the prize.
    #[account(mut, address = session.player @ LootcadeError::Unauthorized)]
    pub player: UncheckedAccount<'info>,
    pub machine: Box<Account<'info, Machine>>,
    #[account(mut, constraint = session.machine == machine.key() @ LootcadeError::InvalidArgs)]
    pub session: Account<'info, Session>,
    #[account(mut, seeds = [VAULT_SEED, machine.key().as_ref()], bump = machine.vault_bump)]
    pub vault: SystemAccount<'info>,
    pub mint: Option<Account<'info, Mint>>,
    #[account(mut)]
    pub vault_token_account: Option<Account<'info, TokenAccount>>,
    /// CHECK: canonical ATA, created idempotently and verified in the handler.
    #[account(mut)]
    pub player_token_account: Option<UncheckedAccount<'info>>,
    pub token_program: Option<Program<'info, Token>>,
    pub associated_token_program: Option<Program<'info, AssociatedToken>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CloseSession<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    /// CHECK: must equal session.player (checked by constraint); receives refund + rent.
    #[account(mut, address = session.player @ LootcadeError::Unauthorized)]
    pub player: UncheckedAccount<'info>,
    #[account(mut)]
    pub machine: Box<Account<'info, Machine>>,
    /// Closed to `player` by the handler once every win is claimed (settled earlier otherwise).
    #[account(mut, constraint = session.machine == machine.key() @ LootcadeError::InvalidArgs)]
    pub session: Account<'info, Session>,
    #[account(mut, seeds = [VAULT_SEED, machine.key().as_ref()], bump = machine.vault_bump)]
    pub vault: SystemAccount<'info>,
    pub payment_mint: Option<Account<'info, Mint>>,
    #[account(mut)]
    pub vault_token_account: Option<Account<'info, TokenAccount>>,
    /// CHECK: canonical ATA, created idempotently and verified in the handler.
    #[account(mut)]
    pub player_token_account: Option<UncheckedAccount<'info>>,
    pub token_program: Option<Program<'info, Token>>,
    pub associated_token_program: Option<Program<'info, AssociatedToken>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct WithdrawRevenue<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, has_one = creator @ LootcadeError::Unauthorized)]
    pub machine: Box<Account<'info, Machine>>,
    #[account(mut, seeds = [VAULT_SEED, machine.key().as_ref()], bump = machine.vault_bump)]
    pub vault: SystemAccount<'info>,
    /// CHECK: must equal config.treasury.
    #[account(mut, address = config.treasury @ LootcadeError::Unauthorized)]
    pub treasury: UncheckedAccount<'info>,
    pub payment_mint: Option<Account<'info, Mint>>,
    #[account(mut)]
    pub vault_token_account: Option<Account<'info, TokenAccount>>,
    /// CHECK: canonical ATA, created idempotently and verified in the handler.
    #[account(mut)]
    pub creator_token_account: Option<UncheckedAccount<'info>>,
    /// CHECK: canonical ATA, created idempotently and verified in the handler.
    #[account(mut)]
    pub treasury_token_account: Option<UncheckedAccount<'info>>,
    pub token_program: Option<Program<'info, Token>>,
    pub associated_token_program: Option<Program<'info, AssociatedToken>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct WithdrawLeftover<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(mut, has_one = creator @ LootcadeError::Unauthorized)]
    pub machine: Box<Account<'info, Machine>>,
    #[account(
        mut,
        seeds = [STATE_SEED, machine.key().as_ref()],
        bump = machine_state.bump,
        constraint = machine_state.machine == machine.key() @ LootcadeError::InvalidArgs
    )]
    pub machine_state: Box<Account<'info, MachineState>>,
    #[account(mut, seeds = [VAULT_SEED, machine.key().as_ref()], bump = machine.vault_bump)]
    pub vault: SystemAccount<'info>,
    pub mint: Option<Account<'info, Mint>>,
    #[account(mut)]
    pub vault_token_account: Option<Account<'info, TokenAccount>>,
    /// CHECK: canonical ATA, created idempotently and verified in the handler.
    #[account(mut)]
    pub creator_token_account: Option<UncheckedAccount<'info>>,
    pub token_program: Option<Program<'info, Token>>,
    pub associated_token_program: Option<Program<'info, AssociatedToken>>,
    pub system_program: Program<'info, System>,
}

// ───────────────────────────── Devnet faucet ─────────────────────────────

#[derive(Accounts)]
pub struct FaucetInit<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ LootcadeError::Unauthorized)]
    pub config: Account<'info, Config>,
    /// CHECK: PDA ["tusdc"], created as a classic SPL mint (decimals 6, authority = itself) in
    /// the handler.
    #[account(mut, seeds = [TUSDC_SEED], bump)]
    pub faucet_mint: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Faucet<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut, seeds = [TUSDC_SEED], bump)]
    pub faucet_mint: Account<'info, Mint>,
    /// CHECK: canonical ATA, created idempotently and verified in the handler.
    #[account(mut)]
    pub user_token_account: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

impl<'info> Pull<'info> {
    /// Public wrapper: the `#[vrf]`-generated `invoke_signed_vrf` is private to this module.
    pub fn request_randomness(
        &self,
        ix: &anchor_lang::solana_program::instruction::Instruction,
    ) -> Result<()> {
        self.invoke_signed_vrf(&self.signer.to_account_info(), ix)?;
        Ok(())
    }
}
