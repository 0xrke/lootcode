use anchor_lang::prelude::*;

#[error_code]
pub enum LootcadeError {
    #[msg("Invalid arguments")]
    InvalidArgs,
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Machine is not a draft")]
    NotDraft,
    #[msg("Machine is not live")]
    NotLive,
    #[msg("Machine has ended")]
    MachineEnded,
    #[msg("Machine has not ended yet (not sold out and end date not reached)")]
    NotEnded,
    #[msg("Too many prizes")]
    TooManyPrizes,
    #[msg("Fixed odds exceed 10000 bps (or sum to zero)")]
    OddsOverflow,
    #[msg("Prize is not fully funded")]
    PrizeNotFunded,
    #[msg("Funding exceeds the prize quantity")]
    FundingExceeded,
    #[msg("Invalid mint")]
    InvalidMint,
    #[msg("A required optional account is missing")]
    MissingAccount,
    #[msg("Machine is sold out")]
    SoldOut,
    #[msg("A pull is already pending")]
    PullPending,
    #[msg("Not enough credits")]
    NotEnoughCredits,
    #[msg("Too many pulls in one request")]
    TooManyPulls,
    #[msg("Nothing to claim")]
    NothingToClaim,
    #[msg("Session still has unclaimed prizes")]
    UnclaimedPrizes,
    #[msg("Nothing to withdraw")]
    NothingToWithdraw,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Session has not expired")]
    SessionNotExpired,
    #[msg("Account is still delegated")]
    StillDelegated,
    #[msg("Fee too high")]
    FeeTooHigh,
    #[msg("Sessions are still open (close them first; anyone can after expiry)")]
    SessionsOpen,
    #[msg("Mint has a freeze authority (only none, or the Metaplex edition for NFT prizes)")]
    FreezeAuthority,
}
