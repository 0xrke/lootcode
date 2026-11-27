//! Value movement helpers. SOL leaves the vault through a system-program transfer signed with
//! the vault seeds; tokens through `transfer_checked` with the vault as authority.
use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::associated_token::{self, get_associated_token_address};
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::constants::*;
use crate::errors::LootcadeError;

/// Rent-exempt minimum for a 0-byte system account: the floor the vault never goes below
/// (except in `close_draft`, which empties it completely).
pub fn vault_rent_min() -> Result<u64> {
    Ok(Rent::get()?.minimum_balance(0))
}

/// System transfer `from` (a real signer) → `to`.
pub fn sol_in<'info>(
    from: &AccountInfo<'info>,
    to: &AccountInfo<'info>,
    system: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    system_program::transfer(
        CpiContext::new(
            system.key(),
            system_program::Transfer { from: from.clone(), to: to.clone() },
        ),
        amount,
    )
}

/// System transfer vault → `to`, signed with the vault seeds. Keeps the vault ≥ rent-min
/// unless `allow_empty` (close_draft sweeps everything).
pub fn sol_out<'info>(
    vault: &AccountInfo<'info>,
    to: &AccountInfo<'info>,
    system: &AccountInfo<'info>,
    machine: &Pubkey,
    vault_bump: u8,
    amount: u64,
    allow_empty: bool,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let after = vault.lamports().checked_sub(amount).ok_or(LootcadeError::MathOverflow)?;
    if !(allow_empty && after == 0) {
        require!(after >= vault_rent_min()?, LootcadeError::MathOverflow);
    }
    let bump = [vault_bump];
    let seeds: &[&[u8]] = &[VAULT_SEED, machine.as_ref(), &bump];
    system_program::transfer(
        CpiContext::new_with_signer(
            system.key(),
            system_program::Transfer { from: vault.clone(), to: to.clone() },
            &[seeds],
        ),
        amount,
    )
}

/// Token transfer from a user-owned account (`authority` signs) → `to`.
pub fn token_in<'info>(
    token_program: &Program<'info, Token>,
    from: &Account<'info, TokenAccount>,
    mint: &Account<'info, Mint>,
    to: &Account<'info, TokenAccount>,
    authority: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    token::transfer_checked(
        CpiContext::new(
            token_program.key(),
            TransferChecked {
                from: from.to_account_info(),
                mint: mint.to_account_info(),
                to: to.to_account_info(),
                authority: authority.clone(),
            },
        ),
        amount,
        mint.decimals,
    )
}

/// Token transfer from a vault-owned account → `to`, signed with the vault seeds.
#[allow(clippy::too_many_arguments)]
pub fn token_out<'info>(
    token_program: &Program<'info, Token>,
    from: &Account<'info, TokenAccount>,
    mint: &Account<'info, Mint>,
    to: &AccountInfo<'info>,
    vault: &AccountInfo<'info>,
    machine: &Pubkey,
    vault_bump: u8,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let bump = [vault_bump];
    let seeds: &[&[u8]] = &[VAULT_SEED, machine.as_ref(), &bump];
    token::transfer_checked(
        CpiContext::new_with_signer(
            token_program.key(),
            TransferChecked {
                from: from.to_account_info(),
                mint: mint.to_account_info(),
                to: to.clone(),
                authority: vault.clone(),
            },
            &[seeds],
        ),
        amount,
        mint.decimals,
    )
}

/// The vault token account must be the canonical ATA(vault, mint).
pub fn check_vault_ata(
    vault_token_account: &Account<TokenAccount>,
    vault: &Pubkey,
    mint: &Pubkey,
) -> Result<()> {
    require_keys_eq!(vault_token_account.mint, *mint, LootcadeError::InvalidMint);
    require_keys_eq!(vault_token_account.owner, *vault, LootcadeError::InvalidArgs);
    require_keys_eq!(
        vault_token_account.key(),
        get_associated_token_address(vault, mint),
        LootcadeError::InvalidArgs
    );
    Ok(())
}

/// A user token account must hold `mint` and be owned by `owner`.
pub fn check_user_ta(ta: &Account<TokenAccount>, owner: &Pubkey, mint: &Pubkey) -> Result<()> {
    require_keys_eq!(ta.mint, *mint, LootcadeError::InvalidMint);
    require_keys_eq!(ta.owner, *owner, LootcadeError::Unauthorized);
    Ok(())
}

/// Same as `check_user_ta` for a raw account (e.g. an ATA just created idempotently).
pub fn check_user_ta_info(info: &AccountInfo, owner: &Pubkey, mint: &Pubkey) -> Result<()> {
    require_keys_eq!(*info.owner, token::ID, LootcadeError::InvalidArgs);
    let data = info.try_borrow_data()?;
    let ta = TokenAccount::try_deserialize(&mut &data[..])?;
    require_keys_eq!(ta.mint, *mint, LootcadeError::InvalidMint);
    require_keys_eq!(ta.owner, *owner, LootcadeError::Unauthorized);
    Ok(())
}

/// Create ATA(owner, mint) if it does not exist yet (payer pays rent), then verify it.
/// Replaces Anchor's `init_if_needed` (which pulls Token-2022 extension code and bloats the
/// binary by hundreds of KB).
pub fn ensure_ata<'info>(
    payer: &AccountInfo<'info>,
    ata: &AccountInfo<'info>,
    owner: &AccountInfo<'info>,
    mint: &AccountInfo<'info>,
    system: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
    ata_program: &AccountInfo<'info>,
) -> Result<()> {
    require_keys_eq!(
        ata.key(),
        get_associated_token_address(owner.key, mint.key),
        LootcadeError::InvalidArgs
    );
    if ata.data_is_empty() {
        associated_token::create_idempotent(CpiContext::new(
            ata_program.key(),
            associated_token::Create {
                payer: payer.clone(),
                associated_token: ata.clone(),
                authority: owner.clone(),
                mint: mint.clone(),
                system_program: system.clone(),
                token_program: token_program.clone(),
            },
        ))?;
    }
    check_user_ta_info(ata, owner.key, mint.key)
}

/// A mint whose freeze authority could freeze the vault's or a player's token account would let
/// that authority block claims and refunds. Accept no freeze authority, or (prize NFTs only) the
/// Metaplex master-edition PDA of the mint, which can only freeze through Token Metadata
/// delegate flows the vault never enables.
pub fn check_freeze_authority(mint: &Account<Mint>, allow_edition: bool) -> Result<()> {
    let fa: Option<Pubkey> = mint.freeze_authority.into();
    if let Some(fa) = fa {
        let edition = allow_edition
            && fa
                == Pubkey::find_program_address(
                    &[b"metadata", TOKEN_METADATA_ID.as_ref(), mint.key().as_ref(), b"edition"],
                    &TOKEN_METADATA_ID,
                )
                .0;
        require!(edition, LootcadeError::FreezeAuthority);
    }
    Ok(())
}

/// True when the canonical ATA exists but cannot receive a payout for `owner` (its owner was
/// reassigned, it holds another mint, or it is frozen). A missing ATA is not blocked: it gets
/// created.
pub fn ata_blocked(info: &AccountInfo, owner: &Pubkey, mint: &Pubkey) -> bool {
    if info.data_is_empty() {
        return false;
    }
    if *info.owner != token::ID {
        return true;
    }
    let Ok(data) = info.try_borrow_data() else { return true };
    match TokenAccount::try_deserialize(&mut &data[..]) {
        Ok(ta) => ta.mint != *mint || ta.owner != *owner || ta.is_frozen(),
        Err(_) => true,
    }
}

/// Unwrap an optional account or fail with MissingAccount.
pub fn req<T>(o: Option<T>) -> Result<T> {
    o.ok_or_else(|| error!(LootcadeError::MissingAccount))
}
