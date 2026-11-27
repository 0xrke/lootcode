# lootcade program

Anchor 1.2.2 program implementing docs/INTERFACE.md §0–§3 (L1 custody/settlement + MagicBlock
Ephemeral Rollup pulls with ephemeral VRF).

- Program id: `Loot8T8uiLtiL1CbafcKR1moWt85EnmFea5CWu9RyuQ` (devnet), upgrade authority = deployer `Dkgo49sz…`.
- Config PDA `FmxcMhRgAuS7ZgYG7sDG9vYkNDSZMePS9pvNqD1ZJbsP`, tUSDC mint PDA `543QZ2MxHaQTHoKgFwxpPQv4RgcYvYprTp9ELP3MvX5V`.

## Layout
| File | Content |
|---|---|
| `src/lib.rs` | `#[ephemeral] #[program]`, all handlers |
| `src/contexts.rs` | all `#[derive(Accounts)]` structs (`#[vrf]` Pull, `#[delegate]`, `#[commit]`) |
| `src/state.rs` | `Config`, `Machine`, `Prize`, `MachineState`, `RecentPull`, `Session` |
| `src/outcome.rs` | pure `resolve_outcomes(...)` (normative algorithm) + unit tests |
| `src/transfers.rs` | SOL/SPL movement helpers, vault seeds, rent floor, idempotent ATA creation |
| `src/constants.rs`, `errors.rs`, `events.rs` | constants, `LootcadeError`, events |

## Commands
```bash
# build (.so + IDL); never `avm use`
~/.avm/bin/anchor-1.2.2 build
./scripts/sync-idl.sh                 # copy IDL + types into sdk/src/idl/

# ALL tests (build + unit + MagicSVM integration), one command:
bash scripts/test.sh                  # SKIP_BUILD=1 to reuse target/deploy/lootcade.so

# deploy / upgrade on devnet (resumable buffer keys/buffer.json)
./scripts/deploy.sh                   # SKIP_BUILD=1 to skip the build
# one-time admin setup (idempotent)
cd scripts && pnpm exec tsx admin-init.ts
```

## Tests
- `cargo test -p lootcade --lib`: outcome algorithm (BOX gacha, BOX claw grip, FIXED with a depleted
  prize, FIXED out-of-range, sold out mid-batch, clamping, determinism).
- `tests/` (separate cargo workspace, stable toolchain): MagicSVM 0.3.0 simulates L1, the ER, the
  delegation program, the Magic program (commit/undelegate) and the VRF oracle in-process, so the
  whole lifecycle runs including delegation, ER pulls, the real VRF callback path and finish:
  - `config_and_admin_auth`, `faucet_mints_and_caps`
  - `draft_lifecycle_add_remove_fund_unfund_close` (validation, SOL + SPL funding, unfund, swap_remove, close_draft sweep)
  - `sol_gacha_full_flow` (go_live+delegate, buy+delegate, ER pulls, spoofed callback rejected, stale
    duplicate callback is a no-op Ok, finish, claims, double-claim rejected, close refund, revenue fee split,
    leftover locked while delegated / NotEnded, sold out mid-batch, end_machine, leftovers, vault == rent-min at the end)
  - `spl_payment_token_prize_and_leftover_lock` (tUSDC payment, token prize, CLAW grip, PullPending,
    pending pull refunded, permissionless finish/claim/close after expiry, revenue to treasury ATA, end-date lock)
  - `fixed_odds_and_resolve_cu_budget` (32 prizes, 3 × 10-pull callbacks, results re-derived with the pure function)
- Harness note: MagicSVM's simulated undelegation leaves the DLP delegation-metadata PDA on base, and
  any later base tx writing the account would re-delegate it. The harness deletes those PDAs after
  `finish`/`end_machine` (the real DLP closes them).

## Measured
- `resolve` (VRF callback): 10 pulls × 32 prizes FIXED = ~62.6k CU (whole callback tx in MagicSVM);
  3 pulls × 2 prizes = ~30.6k CU. Oracle budget is 300k.
- `.so` = 461,600 bytes (built with `opt-level = "z"`; `"3"` was 611 KB).

## Outcome reference vector (for the TS mirror)
`randomness = [7; 32]`, GACHA, BOX, remaining `[3, 2, 1]`, pending 3 → codes `[0, 0, 1]`, remaining after `[1, 1, 1]`.
`draw_words([7;32], 0)`: a = 4239481269242848021, b = 3721370501617965774
(`h = sha256(randomness ‖ [k])`, `a = u64_le(h[0..8])`, `b = u64_le(h[8..16])`).

## Notes / behaviour details
- VRF callback identity: `vrf_program_identity` is the first field with `address = VRF_SCOPED_IDENTITY`
  (compile-time const); `program_identity` and `slot_hashes` are declared explicitly in `Pull`.
- `resolve` never returns Err: stale `request_id`, `pending == 0` or mismatched accounts → `msg!` + Ok.
- A pull whose callback never arrives keeps `pending > 0`; the player calls `finish` and the
  unconsumed credits (including the pending ones) are refunded at `close_session`.
- `init_config` can only be called by `INITIAL_ADMIN` (= devnet deployer) to prevent front-running.
- `delegate_session` only accepts a fresh session (`used == pending == request_id == 0`), so a finished
  session cannot be re-delegated to block settlement; `delegate_machine_state` requires payer == creator and LIVE.
- ATAs passed as `*_token_account` for payouts are created idempotently inside the program (payer = `signer`
  or `creator`) instead of Anchor `init_if_needed` (which pulled Token-2022 extension code and ~150 KB).
- Vault SOL never drops below rent-min(0) except in `close_draft`, which sweeps it entirely.
