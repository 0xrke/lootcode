use anchor_lang::prelude::*;

#[event]
pub struct MachineCreated {
    pub machine: Pubkey,
    pub creator: Pubkey,
    pub kind: u8,
}

#[event]
pub struct MachineLive {
    pub machine: Pubkey,
}

#[event]
pub struct Bought {
    pub machine: Pubkey,
    pub session: Pubkey,
    pub player: Pubkey,
    pub credits: u8,
    pub amount: u64,
}

#[event]
pub struct PrizeClaimed {
    pub machine: Pubkey,
    pub session: Pubkey,
    pub player: Pubkey,
    pub prize_index: u8,
    pub count: u8,
    pub amount: u64,
}

#[event]
pub struct SessionClosed {
    pub machine: Pubkey,
    pub session: Pubkey,
    pub used: u8,
    pub refund: u64,
}

#[event]
pub struct RevenueWithdrawn {
    pub machine: Pubkey,
    pub creator_amount: u64,
    pub fee_amount: u64,
}
