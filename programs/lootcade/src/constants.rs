//! Constants frozen by docs/INTERFACE.md §0.
use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::consts::DELEGATION_PROGRAM_ID;
use ephemeral_vrf_sdk::consts::{program_identity_pubkey, scoped_vrf_identity_const};

pub const CONFIG_SEED: &[u8] = b"config";
pub const MACHINE_SEED: &[u8] = b"machine";
pub const VAULT_SEED: &[u8] = b"vault";
pub const STATE_SEED: &[u8] = b"state";
pub const SESSION_SEED: &[u8] = b"session";
pub const TUSDC_SEED: &[u8] = b"tusdc";

pub const MAX_PRIZES: usize = 32;
pub const MAX_CREDITS: usize = 30;
pub const MAX_PULLS_PER_REQUEST: u8 = 10;
pub const RECENT_LEN: usize = 16;
pub const SESSION_TTL: i64 = 86_400;
pub const FEE_BPS_CAP: u16 = 2000;
pub const BPS: u16 = 10_000;
pub const LOSE: u8 = 255;
pub const MAX_NAME_LEN: usize = 32;
pub const MAX_URI_LEN: usize = 160;

pub const KIND_GACHA: u8 = 0;
pub const KIND_CLAW: u8 = 1;
pub const ODDS_BOX: u8 = 0;
pub const ODDS_FIXED: u8 = 1;
pub const STATUS_DRAFT: u8 = 0;
pub const STATUS_LIVE: u8 = 1;
pub const STATUS_ENDED: u8 = 2;
pub const PRIZE_SOL: u8 = 0;
pub const PRIZE_TOKEN: u8 = 1;
pub const MAX_RARITY: u8 = 3;

/// Session.request_id = (machine.session_seq << REQUEST_ID_SHIFT) + pulls requested so far.
/// The high bits make every incarnation of a session PDA (same nonce re-bought after
/// close_session) use request ids no earlier incarnation ever used, so a late VRF delivery for
/// an old incarnation can never match the current one. ≤ 30 requests per session fit the low bits.
pub const REQUEST_ID_SHIFT: u32 = 16;
pub const REQUEST_ID_LOW_MASK: u64 = (1u64 << REQUEST_ID_SHIFT) - 1;

/// Metaplex Token Metadata program: the master-edition PDA is the freeze authority of classic
/// NFTs and is the only freeze authority accepted for prize mints.
pub const TOKEN_METADATA_ID: Pubkey = pubkey!("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");

/// Devnet faucet: test-USDC decimals and per-call cap (1_000 tUSDC).
pub const TUSDC_DECIMALS: u8 = 6;
pub const FAUCET_MAX_PER_CALL: u64 = 1_000 * 1_000_000;

/// PDA([b"identity"], crate::ID): signs the VRF request (compile-time constant).
pub const PROGRAM_IDENTITY: Pubkey = program_identity_pubkey(&crate::ID);
/// PDA([b"identity", crate::ID], VRF_PROGRAM_ID): signs every scoped callback. Compile-time:
/// the `#[vrf_callback]` default check derives it at runtime (~600-700k CU) and never lands.
pub const VRF_SCOPED_IDENTITY: Pubkey =
    Pubkey::new_from_array(scoped_vrf_identity_const(&crate::ID).0);
/// anchor-lang 1.x no longer re-exports `solana_program::sysvar::slot_hashes`, which the field
/// injected by `#[vrf]` refers to, so `slot_hashes` is declared explicitly.
pub const SLOT_HASHES_ID: Pubkey = pubkey!("SysvarS1otHashes111111111111111111111111111");
/// Delegation program id as an anchor Pubkey.
pub const DLP_ID: Pubkey = Pubkey::new_from_array(DELEGATION_PROGRAM_ID.to_bytes());
