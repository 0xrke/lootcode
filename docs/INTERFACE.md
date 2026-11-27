# Lootcade v1 — frozen interface contract (program + SDK)

This file is the contract between the on-chain program (`programs/lootcade`), the TS SDK (`sdk/`), the web app (`app/`) and the scripts.
Change it only to fix a real bug, and record the change in the "Changelog" at the bottom. Read `PLAN.md` for the product context.

## 0. Constants & keys
| Name | Value |
|---|---|
| Program id | `Loot8T8uiLtiL1CbafcKR1moWt85EnmFea5CWu9RyuQ` (keypair `keys/lootcade-program.json`) |
| Deployer / admin / upgrade authority (devnet) | `Dkgo49szcDokNqERyzDRGcZXCR3wk6RGBZf98yrjszTk` (keypair `keys/deployer.json`, ~5 SOL). Treasury = same key in v1 |
| L1 RPC | `https://api.devnet.solana.com` (override `NEXT_PUBLIC_RPC_URL` / `RPC_URL`) |
| ER RPC / WS | `https://devnet-us.magicblock.app` / `wss://devnet-us.magicblock.app` (override `NEXT_PUBLIC_ER_RPC_URL`) |
| ER validator | `MUS3hc9TCw4cGC12vHNoYcCGzJG1txjgQLZWVoeNHNd` |
| VRF ephemeral queue | `5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc` (`DEFAULT_EPHEMERAL_QUEUE`) |
| Delegation program | `DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh` |
| SOL sentinel | `Pubkey::default()` (`11111111111111111111111111111111`) used as "mint" for native SOL |
| `MAX_PRIZES` | 32 |
| `MAX_CREDITS` (per session) | 30 |
| `MAX_PULLS_PER_REQUEST` | 10 (claw: 1) |
| `RECENT_LEN` | 16 |
| `SESSION_TTL` | 86_400 s |
| `FEE_BPS_CAP` | 2000; default fee 500 |
| `LOSE` result code | 255 |
| Toolchain | `~/.avm/bin/anchor-1.2.2` called directly (never `avm use`); `anchor-lang =1.2.2`, `anchor-spl =1.2.2` (features token, associated_token), `ephemeral-rollups-sdk =0.20.0` (anchor), `ephemeral-vrf-sdk =0.20.0` (anchor); `rust-toolchain.toml` 1.89.0 — copy the working setup from `spikes/er-spike` and `spikes/vrf-spike` |

Enums are plain `u8` (simpler in TS):
- `kind` (machine type): 0 = GACHA, 1 = CLAW (reserved for later types: 2+)
- `odds_mode`: 0 = BOX, 1 = FIXED
- `status`: 0 = DRAFT, 1 = LIVE, 2 = ENDED
- `prize.kind`: 0 = SOL, 1 = TOKEN (fungible SPL or classic NFT — the frontend labels decimals-0 / amount-1 mints as NFT)
- `prize.rarity`: 0 = COMMON, 1 = RARE, 2 = EPIC, 3 = LEGENDARY (display only)

## 1. Accounts (Anchor `#[account]`, `InitSpace`)
```rust
// seeds ["config"]
pub struct Config {
    pub admin: Pubkey,
    pub treasury: Pubkey,
    pub fee_bps: u16,
    pub default_validator: Pubkey,
    pub machine_count: u64,          // stats only
    pub bump: u8,
}

pub struct Prize {                   // AnchorSerialize/Deserialize, InitSpace, Clone
    pub kind: u8,                    // 0 SOL, 1 TOKEN
    pub mint: Pubkey,                // Pubkey::default() for SOL
    pub amount: u64,                 // base units paid per win (lamports for SOL)
    pub total_qty: u16,              // number of wins this prize can pay
    pub funded_qty: u16,             // deposited so far (== total_qty required for go_live)
    pub rarity: u8,
    pub odds_bps: u16,               // FIXED mode only; ignored in BOX
    pub value: u64,                  // creator-declared value of ONE win in payment-mint base units (EV/RTP display)
}

// seeds ["machine", creator, id.to_le_bytes()]   — L1 only, NEVER delegated
pub struct Machine {
    pub creator: Pubkey,
    pub id: u64,
    pub kind: u8,
    pub odds_mode: u8,
    pub grip_bps: u16,               // CLAW+BOX catch chance (1..=10000); GACHA/FIXED forced to 10000
    pub payment_mint: Pubkey,        // Pubkey::default() = SOL
    pub price: u64,                  // per pull, payment-mint base units
    pub fee_bps: u16,                // snapshot of config.fee_bps at creation
    pub status: u8,
    pub created_at: i64,
    pub live_at: i64,
    pub ends_at: i64,                // 0 = no end date
    pub validator: Pubkey,           // ER validator MachineState and Sessions are delegated to
    #[max_len(32)]  pub name: String,
    #[max_len(160)] pub uri: String, // optional off-chain metadata (cover image etc.), may be ""
    pub style: [u8; 64],             // opaque, see §5 style codec
    #[max_len(32)]  pub prizes: Vec<Prize>,
    pub revenue_settled: u64,        // gross payment units earned by resolved pulls (settled at close_session)
    pub revenue_withdrawn: u64,      // gross units already split creator/treasury
    pub pulls_settled: u64,
    pub sessions_open: u32,          // bought and not yet settled by close_session
    pub bump: u8,
    pub vault_bump: u8,
    // v1.1, appended (older accounts read them as 0 from the zeroed tail):
    pub won_qty: [u16; 32],          // per prize: wins of settled sessions (L1 truth for leftovers)
    pub session_seq: u64,            // sessions ever bought; seeds Session.request_id
}

// seeds ["vault", machine] — SYSTEM-OWNED PDA, no data. Holds SOL (prizes + SOL payments) and is the
// authority of all machine token accounts = ATA(vault, mint) (allowOwnerOffCurve). Funded with the
// rent-exempt minimum for 0 bytes at create_machine; must never drop below it.

pub struct RecentPull { pub player: Pubkey, pub prize: u8, pub ts: i64 }  // prize 255 = lose

// seeds ["state", machine] — created at go_live, DELEGATED to machine.validator while LIVE
pub struct MachineState {
    pub machine: Pubkey,
    pub remaining: [u16; 32],        // index-aligned with machine.prizes
    pub total_pulls: u64,
    pub total_wins: u64,
    pub recent: [RecentPull; 16],    // ring buffer
    pub recent_head: u8,             // next write index
    pub sold_out: bool,
    pub bump: u8,
}

// seeds ["session", machine, player, nonce.to_le_bytes()] — created by buy, DELEGATED for pulls, back on L1 for claim
pub struct Session {
    pub machine: Pubkey,
    pub player: Pubkey,
    pub pull_authority: Pubkey,      // browser burner key allowed to sign ER pulls (player may also sign)
    pub nonce: u64,
    pub price: u64,                  // snapshot of machine.price; 0 = settled by close_session, still open for claims
    pub credits: u8,                 // bought pulls (1..=30)
    pub used: u8,                    // resolved (consumed) pulls
    pub pending: u8,                 // pulls awaiting the VRF callback
    pub request_id: u64,             // (machine.session_seq << 16) at buy, +1 per pull request; passed as callback_args
    pub results: [u8; 30],           // results[0..used]: prize index or 255 (lose)
    pub claimed_mask: u32,           // bit k set = results[k] already paid
    pub created_at: i64,
    pub expires_at: i64,             // created_at + SESSION_TTL
    pub bump: u8,
}
```

## 2. Instructions (Rust snake_case; TS `program.methods.camelCase`)
Account names below are the exact Anchor field names. "opt" = `Option<...>` account (pass `null` in TS when unused). Token program = classic SPL Token only.

### Admin
1. `init_config(fee_bps: u16, treasury: Pubkey, default_validator: Pubkey)` — accts: `admin` (signer, mut), `config` (init), `system_program`. fee_bps ≤ 2000.
2. `update_config(fee_bps: Option<u16>, treasury: Option<Pubkey>, default_validator: Option<Pubkey>, new_admin: Option<Pubkey>)` — `admin` (signer, == config.admin), `config` (mut).

### Creator (L1)
3. `create_machine(args: CreateMachineArgs)` where
   `CreateMachineArgs { id: u64, kind: u8, odds_mode: u8, grip_bps: u16, payment_mint: Pubkey, price: u64, ends_at: i64, name: String, uri: String, style: [u8; 64] }`
   accts: `creator` (signer, mut), `config`, `machine` (init), `vault` (mut, seeds), `system_program`, opt `payment_mint` (v1.1: required when payment_mint ≠ SOL; must be that classic SPL mint with NO freeze authority, else `MissingAccount` / `InvalidMint` / `FreezeAuthority`).
   Validates kind ≤ 1, odds_mode ≤ 1, price > 0, ends_at == 0 || ends_at > now, name 1..=32 bytes, uri ≤ 160; grip: CLAW+BOX → 1..=10000, else stored as 10000.
   Snapshots fee_bps and validator = config.default_validator. Transfers rent-min(0) to vault if vault lamports < rent-min. status = DRAFT.
   (The client creates ATA(vault, payment_mint) idempotently in the same tx when payment_mint ≠ SOL.)
4. `add_prize(args: PrizeArgs)`, `PrizeArgs { kind: u8, mint: Pubkey, amount: u64, qty: u16, rarity: u8, odds_bps: u16, value: u64 }` — `creator` (signer), `machine` (mut). DRAFT only; prizes.len() < 32; amount > 0; qty > 0; rarity ≤ 3; SOL ⇔ mint == default; FIXED: odds_bps > 0 (v1.1) and Σ odds_bps ≤ 10000.
5. `remove_prize(index: u8)` — `creator`, `machine` (mut). DRAFT, funded_qty == 0. Removes by swap_remove (client must refetch).
6. `fund_prize(index: u8, qty: u16)` — accts: `creator` (signer, mut), `machine` (mut), `vault` (mut), opt `mint`, opt `creator_token_account` (mut, owner creator, mint), opt `vault_token_account` (mut, = ATA(vault, mint)), opt `token_program`, `system_program`. DRAFT; funded_qty + qty ≤ total_qty; moves amount × qty (SOL: system transfer creator→vault; TOKEN: token transfer). v1.1: a TOKEN mint must have no freeze authority, or the Metaplex master-edition PDA of the mint (classic NFTs) — else `FreezeAuthority`.
7. `unfund_prize(index: u8, qty: u16)` — mirror of fund (vault → creator; vault signs with seeds), DRAFT only.
8. `close_draft()` — `creator` (signer, mut), `machine` (mut, close = creator), `vault` (mut). DRAFT and every funded_qty == 0; sweeps vault lamports back to creator.
9. `go_live()` — `creator` (signer, mut), `machine` (mut), `machine_state` (init, seeds ["state", machine]), `system_program`. DRAFT; ≥ 1 prize; all funded; FIXED: Σ odds_bps > 0 and every odds_bps > 0 (v1.1). remaining[i] = total_qty. status = LIVE, live_at = now.
10. `delegate_machine_state()` — `#[delegate]` struct: `payer` (signer, mut = creator), `machine`, `machine_state` (`del`, UncheckedAccount) + macro-injected accounts. Delegates to `machine.validator` (DelegateConfig { validator: Some(machine.validator), ..Default }). Sent in the SAME tx after go_live.

### Player (L1)
11. `buy(nonce: u64, credits: u8, pull_authority: Pubkey)` — accts: `player` (signer, mut), `machine` (mut), `vault` (mut), `session` (init), opt `payment_mint`, opt `player_token_account` (mut), opt `vault_token_account` (mut, = ATA(vault, payment_mint)), opt `token_program`, `system_program`, `machine_state` (v1.1, read-only, seeds ["state", machine]; Anchor TS resolves it from the IDL).
    LIVE; ends_at == 0 || now < ends_at; 1 ≤ credits ≤ 30; v1.1: `SoldOut` if machine_state is back on L1 (owner = program) with sold_out; payment mint without freeze authority. Pays price × credits into the vault. Inits Session (expires_at = now + 86400, request_id = (session_seq + 1) << 16). sessions_open += 1, session_seq += 1.
    The client also adds a system transfer of 2_000_000 lamports player → pull_authority in the same tx (ER fee-payer dust).
12. `delegate_session(nonce: u64)` — `#[delegate]`: `payer` (signer, mut = player), `machine`, `session` (`del`) + injected. Delegates to machine.validator. Same tx after buy. Fresh sessions only: used == 0, pending == 0, request_id & 0xFFFF == 0.

### ER
13. `pull(count: u8, client_seed: [u8; 32])` — `#[vrf]` struct: `signer` (signer, mut — VRF payer), `machine` (read-only clone), `machine_state` (mut, delegated), `session` (mut, delegated), `oracle_queue` (mut, address = DEFAULT_EPHEMERAL_QUEUE), `program_identity` (address = PROGRAM_IDENTITY const), `slot_hashes` (address = SysvarS1otHashes111…), + `vrf_program`, `system_program`.
    Checks: signer ∈ {session.pull_authority, session.player}; session.machine == machine; machine.status == LIVE; ends_at not passed; !machine_state.sold_out; pending == 0; 1 ≤ count ≤ 10 (CLAW: == 1); used + count ≤ credits.
    Effects: pending = count; request_id += 1; caller_seed = hashv([client_seed, session.key, request_id]); VRF request (regular priority, `create_request_randomness_ix_const` / `invoke_signed_vrf`), callback discriminator = `resolve`, callback accounts_metas = [machine (ro), machine_state (w), session (w)], callback_args = request_id.to_le_bytes().
14. `resolve(randomness: [u8; 32], request_id: u64)` — callback. Accounts IN THIS ORDER: `vrf_program_identity` (Signer, `address = VRF_SCOPED_IDENTITY` const — NEVER the macro default), `machine`, `machine_state` (mut), `session` (mut).
    MUST NOT return Err for stale/duplicate deliveries: if request_id != session.request_id or session.pending == 0 → `msg!` and return Ok.
    Outcome algorithm (normative — the app re-implements it to "verify"):
    ```
    for k in 0..pending:
      h = sha256(randomness ‖ [k as u8]);  a = u64_le(h[0..8]);  b = u64_le(h[8..16])
      T = Σ remaining[i] for i in 0..prizes.len()
      if T == 0: sold_out = true; break          // the rest stay unconsumed → refunded at close_session
      if odds_mode == BOX:
          if kind == CLAW and (a % 10000) >= grip_bps: code = LOSE
          else: x = b % T; code = first i with x < Σ_{j≤i} remaining[j]
      else (FIXED):
          x = a % 10000; walk prizes with cumulative odds_bps; first i with x < cum:
              code = remaining[i] > 0 ? i : LOSE;  if none: code = LOSE
      if code != LOSE: remaining[code] -= 1; total_wins += 1
      results[used] = code; used += 1; total_pulls += 1
      recent[recent_head] = {session.player, code, now}; recent_head = (recent_head + 1) % 16
    pending = 0
    if no prize is drawable (BOX: remaining[i] > 0; FIXED: remaining[i] > 0 && odds_bps[i] > 0): sold_out = true   // v1.1
    ```
15. `finish()` — `#[commit]` struct: `signer` (signer, mut), `session` (mut). Allowed if signer ∈ {pull_authority, player} or now > expires_at. `commit_and_undelegate(session)` via `MagicIntentBundleBuilder` (call `session.exit()` first if modified). Pending pulls are simply left unconsumed.
16. `end_machine()` — `#[commit]`: `signer` (signer, mut), `machine`, `machine_state` (mut). Requires machine_state.sold_out || (ends_at != 0 && now ≥ ends_at). `commit_and_undelegate(machine_state)`.

### Settlement (L1) — sessions/state must be undelegated (typed `Account<>` owner check enforces it)
17. `claim_prize(prize_index: u8)` — `signer` (signer, mut — pays ATA rent), `player` (mut, UncheckedAccount, == session.player), `machine`, `session` (mut), `vault` (mut), opt `mint`, opt `vault_token_account` (mut), opt `player_token_account` (mut, init_if_needed ATA(player, mint), payer signer), opt `token_program`, opt `associated_token_program`, `system_program`.
    signer == player || now > expires_at. Pays amount × count(k < used, results[k] == index, bit k unset); sets bits; Err `NothingToClaim` if count == 0.
18. `close_session()` — `signer` (signer, mut), `player` (mut, == session.player), `machine` (mut), `session` (mut; closed to player by the handler), `vault` (mut), opt `payment_mint`, opt `vault_token_account` (mut), opt `player_token_account` (mut, init_if_needed, payer signer), opt `token_program`, opt `associated_token_program`, `system_program`.
    signer == player || now > expires_at. v1.1 — settle, then close when possible:
    - not yet settled (price ≠ 0): refund (credits − used) × price to the player; revenue_settled += used × price; pulls_settled += used; sessions_open −= 1; won_qty[i] += wins of i. If every win is claimed the account is closed (rent → player); otherwise it stays open with price = 0 and the wins stay claimable.
    - already settled (price == 0): all wins claimed → close; else `UnclaimedPrizes`.
    - token refund cranked by a third party (after expiry) while ATA(player, payment_mint) exists but cannot receive (owner reassigned / frozen): the refund is forfeited to revenue instead of blocking settlement.
19. `withdraw_revenue()` — `creator` (signer, mut), `config`, `machine` (mut), `vault` (mut), `treasury` (mut, == config.treasury), opt `payment_mint`, opt `vault_token_account`, opt `creator_token_account` (init_if_needed), opt `treasury_token_account` (init_if_needed ATA(treasury, mint), payer creator), opt `token_program`, opt `associated_token_program`, `system_program`.
    amount = settled − withdrawn; fee = ⌊settled × fee_bps / 10000⌋ − ⌊withdrawn × fee_bps / 10000⌋ (v1.1: cumulative, so splitting withdrawals cannot round the fee away) → treasury; rest → creator; withdrawn = settled. Err `NothingToWithdraw` if 0.
20. `withdraw_leftover(prize_index: u8)` — `creator` (signer, mut), `machine` (mut), `machine_state` (mut, `Account<MachineState>` ⇒ undelegated), `vault` (mut), opt `mint`, opt `vault_token_account`, opt `creator_token_account` (init_if_needed), opt `token_program`, opt `associated_token_program`, `system_program`.
    Requires machine_state.sold_out || (ends_at != 0 && now ≥ ends_at), and (v1.1) machine.sessions_open == 0 (`SessionsOpen`; expired sessions can be finished/closed by anyone). Pays min(remaining[i], total_qty − won_qty[i]) × amount; remaining[i] = 0; status = ENDED.

### Devnet faucet (cargo feature `devnet`, on by default for this build)
21. `faucet(amount: u64)` — `user` (signer, mut), `faucet_mint` (mut, PDA ["tusdc"], decimals 6, mint authority = itself), `user_token_account` (mut, init_if_needed ATA), `token_program`, `associated_token_program`, `system_program`. amount ≤ 1_000 × 10^6. Mint is created lazily by `faucet_init()` (admin, once).

### Errors (`LootcadeError`)
`InvalidArgs, Unauthorized, NotDraft, NotLive, MachineEnded, NotEnded, TooManyPrizes, OddsOverflow, PrizeNotFunded, FundingExceeded, InvalidMint, MissingAccount, SoldOut, PullPending, NotEnoughCredits, TooManyPulls, NothingToClaim, UnclaimedPrizes, NothingToWithdraw, MathOverflow, SessionNotExpired, StillDelegated, FeeTooHigh, SessionsOpen (v1.1), FreezeAuthority (v1.1)`

### Events (L1, `emit!`)
`MachineCreated { machine, creator, kind }`, `MachineLive { machine }`, `Bought { machine, session, player, credits, amount }`, `PrizeClaimed { machine, session, player, prize_index, count, amount }`, `SessionClosed { machine, session, used, refund }`, `RevenueWithdrawn { machine, creator_amount, fee_amount }`.

## 3. Lifecycles
- Machine: `create_machine` → `add_prize`* → `fund_prize`* → [`go_live` + `delegate_machine_state`] (LIVE) → … → `end_machine` (ER, once sold out / past end) → `withdraw_leftover(i)`* (ENDED). `withdraw_revenue` any time.
- Session: [`buy` + `delegate_session` (+ dust to burner)] → `pull`* (ER) ↔ `resolve` (oracle) → `finish` (ER) → wait until the session owner is the program again on L1 (~1.5 s) → `claim_prize(i)` for each distinct won index → `close_session`.

## 4. SDK (`sdk/`, package name `@lootcade/sdk`, TypeScript, ESM, consumed by `app/` and `scripts/` via a workspace path)
Dependencies: `@anchor-lang/core 1.2.2` (import it through `sdk/src/anchor.ts`: namespace import + runtime `default` pick — Node ESM only exposes the CJS `default`, while bundlers load the `browser` ESM build, which has NO default export), `@solana/web3.js 1.99.0` (pinned), `@solana/spl-token 0.4.15`. The IDL JSON and types are copied from `target/idl/lootcade.json` / `target/types/lootcade.ts` into `sdk/src/idl/` by `scripts/sync-idl.sh`.
```ts
// constants.ts
export const PROGRAM_ID, ER_VALIDATOR, EPHEMERAL_QUEUE, DELEGATION_PROGRAM_ID, SOL_MINT /* PublicKey.default */,
  MAX_PRIZES, MAX_CREDITS, LOSE, KIND = { GACHA: 0, CLAW: 1 }, ODDS = { BOX: 0, FIXED: 1 }, STATUS = { DRAFT:0, LIVE:1, ENDED:2 },
  RARITY_NAMES = ["Common","Rare","Epic","Legendary"], DEFAULT_RPC, DEFAULT_ER_RPC, DEFAULT_ER_WS;
// pda.ts
export function configPda(): PublicKey; machinePda(creator, id: BN|bigint): PublicKey; vaultPda(machine); statePda(machine);
  sessionPda(machine, player, nonce); tusdcMintPda(); vaultAta(machine, mint);
// types.ts — decoded, UI-friendly shapes (bigint for u64, number for small ints, PublicKey for keys)
export interface MachineAccount {...all Machine fields...; address: PublicKey; styleDecoded: MachineStyle}
export interface MachineStateAccount {...; address; delegated: boolean}
export interface SessionAccount {...; address; delegated: boolean}
// style.ts
export interface MachineStyle { version: 1; body: string /*#rrggbb*/; accent: string; trim: 0|1|2|3 /*chrome,brass,gold,pearl*/;
  size: 0|1|2|3; led: string; palette: string[] /*≤6 capsule/ball colors*/; globe: 0|1|2 }
export function encodeStyle(s: MachineStyle): number[] /*64*/; export function decodeStyle(b: number[]|Uint8Array): MachineStyle; DEFAULT_STYLE
// odds.ts (pure)
export function prizeOdds(machine, state): { index, perPull: number, ifCaught?: number }[];
export function machineEV(machine, state): { ev: bigint|number, rtp: number }  // value-based, per pull
export function resolveOutcomes(randomness: Uint8Array, pending, machine, state): number[]  // mirror of §2.14
// client.ts
export class LootcadeClient {
  constructor(opts: { l1: Connection; er: Connection; wallet: AnchorWallet | null });
  program: Program<Lootcade>;  // L1 provider;  erProgram: Program<Lootcade> (ER provider, for fetch/ix building)
  // reads
  fetchConfig(); fetchAllMachines(): Promise<MachineAccount[]>; fetchMachine(addr);
  fetchMachineState(machine): Promise<MachineStateAccount|null>  // ER first (live), fallback L1
  fetchSession(addr): Promise<SessionAccount|null>               // ER if delegated else L1
  fetchPlayerSessions(player): Promise<SessionAccount[]>         // L1 gPA by player (memcmp) + ER refresh
  onSessionChange(addr, cb): () => void; onMachineStateChange(machine, cb): () => void   // ER websocket
  // creator (return unsigned Transactions for the wallet; the caller signs/sends via sendL1)
  buildCreateMachineTxs(args: CreateMachineInput, prizes: PrizeInput[]): Promise<{ machine: PublicKey; txs: Transaction[] }>
      // tx1: create_machine (+ vault payment ATA); tx2..: add_prize batches + vault prize ATAs + fund_prize; last: go_live + delegate_machine_state
  buildWithdrawRevenueTx(machine); buildWithdrawLeftoverTxs(machine);
  endMachine(machine, signer: Keypair): Promise<string>   // ER tx (any funded keypair, e.g. a burner)
  // player
  buildBuyTx(machine, credits): Promise<{ tx: Transaction; session: PublicKey; burner: Keypair; nonce: bigint }>  // stores burner in localStorage when available
  waitForDelegation(account, timeoutMs?): Promise<void>
  pull(session, burner: Keypair, count, clientSeed?): Promise<string>              // ER tx signed by burner
  waitForResolve(session, prevRequestId, timeoutMs?): Promise<SessionAccount>      // websocket + polling fallback
  finish(session, burner: Keypair): Promise<string>; waitForUndelegation(account, timeoutMs?)
  buildClaimTxs(session): Promise<Transaction[]>   // claim_prize per distinct won index (+ ATA create) then close_session
  buildFaucetTx(amount)
  // helpers
  sendL1(tx, signers?): Promise<string>  // via wallet; sendEr(tx, signers): Promise<string> (ER blockhash, skipPreflight, then confirm + check err)
}
```

## 5. Style codec (64 bytes, little-endian)
`[0]` version=1 · `[1..4]` body rgb · `[4..7]` accent rgb · `[7]` trim · `[8]` size · `[9..12]` led rgb · `[12]` palette count n (≤6) · `[13..31]` palette rgb×6 · `[31]` globe · rest 0.

## Changelog
- v1.0 (2026-11-25): initial freeze.
- v1.0.1 (2026-11-25, sdk): §4 anchor import note fixed — `import anchor from "@anchor-lang/core"` is undefined in Next.js/browser bundles (the `browser` build has no default export); the SDK re-exports a safe interop from `sdk/src/anchor.ts`.
- v1.0.2 (2026-11-25, program): clarifications from the implementation (no account or arg names changed): `create_machine.config` is **writable** (bumps `machine_count`); payout ATAs (`player_token_account` in claim/close, `creator_token_account`/`treasury_token_account` in withdraw_*, `user_token_account` in faucet) are created idempotently by the program instead of Anchor `init_if_needed`, so the IDL has no PDA hints for them — clients pass the canonical ATA address explicitly (or `null` when the path is SOL); `init_config` only accepts the devnet deployer as admin; `Session.results` is initialised to 255; `withdraw_leftover` with `remaining[i] == 0` succeeds (only sets ENDED); `go_live` rejects a machine whose `ends_at` has passed; `delegate_session` only accepts a fresh session and `delegate_machine_state` requires payer == creator and LIVE.
- v1.0.3 (2026-11-25, sdk): additive SDK API only (no on-chain change): `fetchMachines`, `fetchSessionEr` / `fetchMachineStateEr` (ER fast paths), `buildPullIx`, `sendL1All` (one popup for N txs), `buildCancelDraftTxs` (unfund + close_draft), `fetchResolveDeliveries` (VRF randomness for replay; `resolve` arrives as an inner ix of the oracle tx), `reclaimBurner`, `simulateResolve`, `loseChance`, helpers `unclaimedPrizeIndices` / `sessionWins` / `creditsLeft`. `buildCreateMachineTxs` also returns `id`; `machineEV` returns numbers `{ ev, rtp, winChance }`; i64 timestamps decode to `number` (unix s), u64 to `bigint`.
- v1.1.0 (2026-11-25, program + sdk, audit hardening). Instruction names and existing account names unchanged; additive accounts/fields:
  - `Machine` gains `won_qty: [u16; 32]` and `session_seq: u64` (appended; existing machines with ≤ 30 prizes read them as 0). `withdraw_leftover` now requires `sessions_open == 0` (new error `SessionsOpen`) and pays `min(remaining[i], total_qty − won_qty[i])`, so a stale/rolled-back MachineState cannot re-pay won prizes.
  - `close_session` settles (refund + revenue + won_qty) even with unclaimed wins; such a session stays open with `price = 0` until its wins are claimed and `close_session` is called again. A cranked token refund into a blocked player ATA is forfeited to revenue.
  - Mints with a freeze authority are rejected (new error `FreezeAuthority`): payment mints always (`create_machine`, `buy`), prize mints unless it is the Metaplex edition PDA (`fund_prize`). `create_machine` takes a new optional trailing account `payment_mint` (required for SPL payments).
  - `Session.request_id` starts at `session_seq << 16`, so a re-bought session PDA (same nonce) never reuses an earlier incarnation's request ids (a late VRF delivery for the old incarnation is stale). `delegate_session` freshness = `request_id & 0xFFFF == 0`.
  - FIXED: `odds_bps > 0` required per prize (`add_prize`, `go_live`); `sold_out` = nothing drawable (legacy 0-bps stock no longer keeps a machine selling losing pulls forever).
  - `withdraw_revenue` fee computed on cumulative revenue (no per-withdrawal rounding loss).
  - `buy` takes `machine_state` (read-only PDA) and rejects with `SoldOut` once end_machine brought a sold-out state back to L1.
  - SDK `client.ts`: `buildCreateMachineTxs` passes `paymentMint`; `buildClaimTxs` puts a CU limit sized to its content on every tx (≤ 12 claims per tx); `packInstructions(groups, feePayer, header?, maxGroups?)` (additive).
