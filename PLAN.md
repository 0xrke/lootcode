# Lootcade — v1 plan (working devnet prototype)

Status: DRAFT for user approval · 2026-11-25 · deadline MagicBlock Blitz v10 = 2026-11-27

## 0. Locked decisions
| Topic | Decision |
|---|---|
| Machine types | `gacha`, `claw` at launch; `kind: u8` + opaque `style` bytes + frontend renderer registry, so new types (slots, pachinko, plinko…) plug in without migrations |
| Odds | Both modes, per machine: **Box** (P = remaining_i / Σ remaining; claw adds creator `grip_bps` catch chance) and **Fixed** (per-prize `odds_bps`; the rest = lose; a depleted prize's share becomes lose) |
| Loot lock | Leftover loot is withdrawable only after **sold out** or after the optional **end date** set at creation. Revenue is withdrawable any time |
| MagicBlock | **Ephemeral Rollup + VRF** for pulls (instant, gasless, popup-free); custody, payments and payouts stay on **L1** |
| Loot types | native SOL, any classic SPL token (USDC, test tokens), classic Metaplex NFTs (SPL, decimals 0). Token-2022 / pNFT / Core / cNFT later |
| Price currency | SOL or any classic SPL mint (USDC by default; devnet test-USDC faucet) |
| Platform fee | `Config.fee_bps`, default **500 (5%)**, admin-settable, hard cap 2000 (20%), **snapshotted into each machine at creation**. Charged on revenue at creator withdrawal → treasury |
| UI | English, simple; the lootcade-design UI and the claw-machine / gacha-machine 3D get integrated later through a `MachineView` adapter |

## 1. Verified facts (spikes, 2026-11-25)
- Toolchain: anchor 1.2.2 (`[toolchain] anchor_version = "1.2.2"`, never `avm use`), solana-cli 4.3.0, platform-tools v1.57, `rust-toolchain.toml` rustc 1.89.0. Crates: `anchor-lang =1.2.2`, `ephemeral-rollups-sdk =0.20.0` (`anchor`), `ephemeral-vrf-sdk =0.20.0` (`anchor`). TS: `@anchor-lang/core 1.2.2`, `@solana/web3.js 1.99`, `@magicblock-labs/ephemeral-rollups-sdk 0.20`.
- ER devnet: `https://devnet-us.magicblock.app`, validator `MUS3hc9TCw4cGC12vHNoYcCGzJG1txjgQLZWVoeNHNd` (eu/as also run core 2.0.5). Router `devnet-router.magicblock.app`.
- ER spike (`spikes/er-spike`) PASS: delegate → ER pull with `DEFAULT_EPHEMERAL_QUEUE` → **VRF callback visible in 200–300 ms** → commit visible on L1 in ~1.4 s → L1 reads the delegated account (UncheckedAccount + PDA check + owner ∈ {program, DLP} + `try_deserialize`) → undelegate, owner restored in ~1.25 s. ER fees 0; delegation session ≈ 0.003137 SOL (paid by the delegating signer).
- L1 VRF spike (`spikes/vrf-spike`) PASS: 7/7 callbacks, 0.4–1.4 s, 505,000 lamports per request. Kept as a reference only; v1 pulls run in the ER.
- **Critical:** the stock `#[vrf_callback]` identity check costs ~600–700k CU at runtime, but the oracle gives the callback only 300k CU, so the callback never lands. Always declare `#[account(address = VRF_SCOPED_IDENTITY)] pub vrf_program_identity: Signer` as the FIRST field, with `const VRF_SCOPED_IDENTITY = Pubkey::new_from_array(scoped_vrf_identity_const(&crate::ID).0)`. Also declare `program_identity` with `address = PROGRAM_IDENTITY`, plus `slot_hashes` explicitly. The callback then costs ~5k CU.
- Callback rules: data = `disc ‖ randomness[32] ‖ callback_args`; accounts = `[identity] ++ accounts_metas`, in order; **never return Err on stale/duplicate delivery** (log and return Ok); the oracle sends redundant fulfil txs; request TTL 120 s.
- Frontend stack (probe built and ran, `scratchpad/fe-probe`): Next.js 16.4.6 + React 19.3.1 + Tailwind 4.3.5 (turbopack), wallet-adapter 0.15.40 (Wallet Standard auto-detect), **`@solana/web3.js` pinned 1.99.0** (latest is v3 and breaks peers), `@anchor-lang/core` 1.2.2 (CJS: `import anchor from`), Umi 1.6 + mpl-token-metadata 4.0 (browser NFT mint simulated OK), R3F 9.8.2 + drei 10.7.9 + three 0.187. Fixes needed: `fs` alias shim; pnpm 12 `allowBuilds`; Rapier init singleton; `cacheComponents` off.
- Use a dedicated Lootcade devnet deployer/admin keypair: the default wallet is shared with other sessions.
- Gotchas carried into the code: `#[vrf]` + anchor 1.2.2 `slot_hashes` workaround; scoped VRF identity (`create_request_randomness_ix_const`, `scoped_vrf_identity_const`); `#[ephemeral]` mandatory; seeds without bump to `delegate_*`; `.exit()` before commit; every writable account in an ER tx (including the VRF callback) must be delegated to the SAME validator; L1 cannot write delegated accounts; ≤10 plain commits per delegation (`commit_and_undelegate` exempt); VRF callbacks can be late/duplicated → nonce-gated + idempotent; commit lands on L1 as a v1 tx (`maxSupportedTransactionVersion: 1`).

## 2. Architecture

```
 L1 (Solana devnet)                                   Ephemeral Rollup (devnet-us)
 ─────────────────                                    ───────────────────────────
 Config            (admin, treasury, fee_bps)
 Machine           (L1-only: config, prize table,     MachineState  (delegated while Live)
                    revenue counters, status)  ──read──►  remaining[i], pulls, recent ring
 Vault PDA         (SOL + token authority)            Session       (delegated per purchase)
 Vault ATAs        (prize + payment tokens)              credits, used, pending, results[]
 Session (L1 init → delegate → back for claim)
                                                      pull (burner key) ─► VRF ephemeral queue
                                                      callback (oracle) ─► resolve outcomes
```

**Session = one purchase.** `buy(n)` on L1 escrows `n × price`, creates a `Session` PDA and delegates it in the same tx (1 wallet popup). Pulls run in the ER, signed by a browser **burner key** recorded in the session (`pull_authority`), so there are no popups. `finish` = `commit_and_undelegate(session)` in the ER. Then L1 `claim_*` pays prizes, refunds unused credits, settles revenue and closes the session (popup 2; permissionless after expiry so creators can crank).

### 2.1 Accounts (all PDAs of program `lootcade`)
- `Config ["config"]`: admin, treasury, fee_bps, default_validator, bump.
- `Machine ["machine", creator, id:u64]` (never delegated): creator, id, kind u8, odds_mode u8, grip_bps u16, payment_mint (default pubkey = SOL), price u64, fee_bps u16 (snapshot), status {Draft, Live, Ended}, created_at, ends_at (0 = none), validator, name [u8;32], style [u8;64], uri [u8;128], prizes Vec<Prize> (≤ 32), revenue_settled, revenue_withdrawn, sessions_open, bumps.
  - `Prize`: kind {Sol, Token, Nft}, mint, amount_per_win u64, total_qty u16, funded_qty u16, rarity u8 (0 common…3 legendary), odds_bps u16 (Fixed), value u64 (declared value in payment-mint base units, for EV/RTP).
- `Vault ["vault", machine]`: system-owned PDA. Holds SOL (prizes and SOL payments) and is the authority of the machine's ATAs (prize mints + payment mint).
- `MachineState ["state", machine]` (delegated while Live): machine, remaining [u16; 32], total_pulls, total_wins, recent [RecentPull; 16] (player, prize u8 / 255 lose, ts), recent_head.
- `Session ["session", machine, player, nonce:u64]` (client-random nonce): machine, player, pull_authority, credits u8 (≤ 30), used u8, pending u8, pending_nonce u64, results [u8; 30] (prize index, 255 = lose), claimed_mask u32, refunded bool, created_at, expires_at (+24 h).

### 2.2 Instructions
| # | Ix | Layer | Who | Notes |
|---|---|---|---|---|
| 1 | `init_config` / `update_config` | L1 | admin | fee_bps ≤ 2000 |
| 2 | `create_machine(params)` | L1 | creator | Draft; validates kind/mode/grip/price |
| 3 | `add_prize(prize)` | L1 | creator | Draft only; several per tx; ≤ 32 |
| 4 | `fund_prize(i)` | L1 | creator | moves amount × qty into the vault (SOL or ATA); sets funded_qty |
| 5 | `cancel_draft` / `withdraw_unfunded(i)` | L1 | creator | Draft only: get deposits back |
| 6 | `go_live` + `delegate_machine_state` | L1 | creator | requires all prizes funded; Fixed: 0 < Σodds ≤ 10000; inits MachineState and delegates it to the validator (one tx) |
| 7 | `buy(n, nonce, pull_authority)` + `delegate_session` | L1 | player | Live and not past ends_at; escrow n × price into the vault; init Session; delegate (one tx); optionally fund the burner with dust if the ER needs it |
| 8 | `pull(count, client_seed)` | ER | burner/player | count ≤ 10 (claw = 1); credits − used ≥ count; no pending; machine_state writable (enforces Live on ER); VRF request on `DEFAULT_EPHEMERAL_QUEUE`, callback accounts [machine ro, machine_state w, session w], callback_args = pending_nonce |
| 9 | `resolve(randomness, nonce)` | ER | VRF oracle (scoped identity) | nonce-gated, idempotent. Per pending pull k: r_k = hashv(randomness, k). **Box**: claw grip roll, then weighted pick by remaining. **Fixed**: x = r mod 10000 over cumulative odds; a depleted or out-of-range hit is a lose. Win → remaining[i]−−. Sold out → credit is not consumed (refunded at claim). Updates the recent ring and counters |
| 10 | `finish` | ER | burner/player, anyone after expiry | `commit_and_undelegate(session)`; a pull still pending then is refunded at claim |
| 11 | `claim_prize(prize_index)` | L1 | player (anyone after expiry) | session owned by the program again; pays amount × (#results == i and unclaimed) to the player's ATA (init_if_needed) or as SOL; sets claimed bits |
| 12 | `close_session` | L1 | player (anyone after expiry) | all wins claimed; refunds (credits − used) × price; revenue_settled += used × price; closes the session (rent → player) |
| 13 | `withdraw_revenue` | L1 | creator | (settled − withdrawn): fee_bps → treasury (ATA init_if_needed), rest → creator |
| 14 | `end_machine` | ER | anyone if sold out or now ≥ ends_at | `commit_and_undelegate(machine_state)` |
| 15 | `withdraw_leftover(i)` | L1 | creator | machine_state undelegated and (sold out or ended); pays remaining[i] × amount; zeroes it; status → Ended |
| 16 | `faucet_mint(amount)` | L1 | anyone | **devnet feature only**: test-USDC (6 dec) with PDA mint authority, capped per call |

Invariants to test: vault never pays more than deposited per prize; no double-claim (claimed_mask); no double-refund (refunded flag / account closed); revenue counted only for resolved pulls; odds/price immutable after go_live; leftovers locked until sold out/end; callback only from the scoped VRF identity with a matching nonce.

## 3. Repo layout
```
lootcade/
  Anchor.toml, Cargo.toml, rust-toolchain.toml
  programs/lootcade/            Anchor 1.2.2 program
  sdk/                          TS client (PDAs, ix builders, decoders, ER/L1 connections, odds/EV math) — shared by app and scripts
  scripts/                      deploy, init-config, faucet mint, seed demo machines, e2e-devnet.ts
  tests/                        program tests (LiteSVM/anchor for L1 paths) + devnet E2E
  app/                          Next.js web app
  spikes/                       vrf-spike, er-spike (reference only)
```

## 4. Web app (prototype UI)
- Pages: `/` (grid of live machines: filters gacha/claw, remaining bar, price, headline prize), `/m/[id]` (3D view, Buy ×1/×5/×10, instant pulls, result reveal, Claim, odds table with live remaining, EV/RTP, recent pulls from `MachineState.recent`, vault + VRF/ER tx links), `/create` (wizard: type → look → price/currency → odds mode (+grip) → prizes from wallet tokens/NFTs → end date → create/fund/go-live), `/me` (my machines: revenue, end, leftovers · my sessions: unclaimed prizes), `/faucet` (airdrop SOL, mint test-USDC, mint Capsule Critters test NFTs from the browser).
- Wallet Standard wallets plus a **devnet burner wallet** option, so anyone can test without Phantom (and for automated E2E).
- 3D: simple react-three-fiber placeholders (gacha: body + globe + capsules in style colors; claw: cabinet + gantry + claw you steer, then a scripted grab that plays the on-chain outcome). They sit behind a `MachineView` adapter so the high-fidelity claw-machine / gacha-machine scenes can replace them later:
  `mount(el, {kind, style, prizes}) · setPhase(phase) · playOutcome({results}) → Promise · dispose()`.
- Claw flow: Insert coin = `pull` at round start → the VRF result arrives in ~0.3 s while the player steers → GRAB plays the predetermined outcome.

## 5. Delivery plan
| Milestone | Content | Target |
|---|---|---|
| M0 Interface | Freeze the IDL contract (accounts, ixs, args, errors) + sdk/ API in `docs/INTERFACE.md`, so the program and the app can be built in parallel | first ~30 min |
| M1 Program | lootcade program + unit tests + devnet deploy + `e2e-devnet.ts` (create → fund → live → buy → pulls in ER → finish → claim → revenue → end → leftovers) | 11-25 night |
| M2 SDK + App | sdk/ package; Next.js app with all pages, burner wallet, faucet, placeholder 3D | parallel with M1, against the IDL contract |
| M3 Hardening | adversarial security/economics review of the program, fixes, re-deploy; seed the 8 demo machines from the design brief; deploy the site | 11-26 |
| M4 Integration | lootcade-design UI + claw-machine / gacha-machine 3D through `MachineView` | after the design is ready |

## 6. Risks
- ER downtime: pulls stop; sessions can be recovered via DLP rollback after ~60 min (uncommitted pulls lost, the player is refunded at claim). Documented, no automatic L1 failover in v1.
- Burner with 0 lamports as ER fee payer is unverified → fall back to funding it with dust in `buy`.
- Claims touching many distinct prize mints → several txs per session (the client batches).
- Public devnet RPC rate limits for `getProgramAccounts` → env-configurable RPC URL.
