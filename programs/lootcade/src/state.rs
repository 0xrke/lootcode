//! On-chain accounts. Layouts are frozen by docs/INTERFACE.md §1.
use anchor_lang::prelude::*;

use crate::constants::*;

/// seeds ["config"]
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub treasury: Pubkey,
    pub fee_bps: u16,
    pub default_validator: Pubkey,
    /// stats only
    pub machine_count: u64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Debug, PartialEq, Eq)]
pub struct Prize {
    /// 0 SOL, 1 TOKEN
    pub kind: u8,
    /// Pubkey::default() for SOL
    pub mint: Pubkey,
    /// base units paid per win (lamports for SOL)
    pub amount: u64,
    /// number of wins this prize can pay
    pub total_qty: u16,
    /// deposited so far (== total_qty required for go_live)
    pub funded_qty: u16,
    pub rarity: u8,
    /// FIXED mode only; ignored in BOX
    pub odds_bps: u16,
    /// creator-declared value of ONE win in payment-mint base units (EV/RTP display)
    pub value: u64,
}

/// seeds ["machine", creator, id.to_le_bytes()] — L1 only, NEVER delegated
#[account]
#[derive(InitSpace)]
pub struct Machine {
    pub creator: Pubkey,
    pub id: u64,
    pub kind: u8,
    pub odds_mode: u8,
    /// CLAW+BOX catch chance (1..=10000); GACHA/FIXED forced to 10000
    pub grip_bps: u16,
    /// Pubkey::default() = SOL
    pub payment_mint: Pubkey,
    /// per pull, payment-mint base units
    pub price: u64,
    /// snapshot of config.fee_bps at creation
    pub fee_bps: u16,
    pub status: u8,
    pub created_at: i64,
    pub live_at: i64,
    /// 0 = no end date
    pub ends_at: i64,
    /// ER validator MachineState and Sessions are delegated to
    pub validator: Pubkey,
    #[max_len(32)]
    pub name: String,
    /// optional off-chain metadata (cover image etc.), may be ""
    #[max_len(160)]
    pub uri: String,
    /// opaque, see INTERFACE.md §5 style codec
    pub style: [u8; 64],
    #[max_len(32)]
    pub prizes: Vec<Prize>,
    /// gross payment units earned by resolved pulls (settled at close_session)
    pub revenue_settled: u64,
    /// gross units already split creator/treasury
    pub revenue_withdrawn: u64,
    pub pulls_settled: u64,
    /// sessions bought and not yet settled by close_session
    pub sessions_open: u32,
    pub bump: u8,
    pub vault_bump: u8,
    // ── v1.1 (appended: older accounts read these as 0 from the zeroed tail) ──
    /// per prize: wins recorded on L1 by close_session (settled sessions). L1 source of truth
    /// for leftovers: withdraw_leftover pays at most total_qty - won_qty[i].
    pub won_qty: [u16; MAX_PRIZES],
    /// sessions ever bought; seeds Session.request_id (see REQUEST_ID_SHIFT)
    pub session_seq: u64,
}

/// prize 255 = lose
#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct RecentPull {
    pub player: Pubkey,
    pub prize: u8,
    pub ts: i64,
}

/// seeds ["state", machine] — created at go_live, DELEGATED to machine.validator while LIVE
#[account]
#[derive(InitSpace)]
pub struct MachineState {
    pub machine: Pubkey,
    /// index-aligned with machine.prizes
    pub remaining: [u16; MAX_PRIZES],
    pub total_pulls: u64,
    pub total_wins: u64,
    /// ring buffer
    pub recent: [RecentPull; RECENT_LEN],
    /// next write index
    pub recent_head: u8,
    pub sold_out: bool,
    pub bump: u8,
}

/// seeds ["session", machine, player, nonce.to_le_bytes()] — created by buy, DELEGATED for
/// pulls, back on L1 for claim
#[account]
#[derive(InitSpace)]
pub struct Session {
    pub machine: Pubkey,
    pub player: Pubkey,
    /// browser burner key allowed to sign ER pulls (player may also sign)
    pub pull_authority: Pubkey,
    pub nonce: u64,
    /// snapshot of machine.price; set to 0 once close_session has settled the session
    /// (refund paid, revenue counted) while some wins are still unclaimed
    pub price: u64,
    /// bought pulls (1..=30)
    pub credits: u8,
    /// resolved (consumed) pulls
    pub used: u8,
    /// pulls awaiting the VRF callback
    pub pending: u8,
    /// (machine.session_seq << 16) at buy, +1 on every pull request; passed as callback_args
    pub request_id: u64,
    /// results[0..used]: prize index or 255 (lose)
    pub results: [u8; MAX_CREDITS],
    /// bit k set = results[k] already paid
    pub claimed_mask: u32,
    pub created_at: i64,
    /// created_at + SESSION_TTL
    pub expires_at: i64,
    pub bump: u8,
}

impl Session {
    /// True when every non-LOSE result in results[0..used] has its claimed bit set.
    pub fn all_wins_claimed(&self) -> bool {
        (0..self.used as usize)
            .all(|k| self.results[k] == LOSE || self.claimed_mask & (1u32 << k) != 0)
    }

    /// close_session already paid the refund and counted the revenue (see `price`).
    pub fn settled(&self) -> bool {
        self.price == 0
    }
}
