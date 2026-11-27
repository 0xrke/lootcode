# @lootcade/sdk

TypeScript client for the Lootcade program (L1 custody + MagicBlock Ephemeral Rollup pulls with VRF).
Contract: [`docs/INTERFACE.md`](../docs/INTERFACE.md) §4–§5.

- ESM, consumed **as source** (`main`/`types` → `src/index.ts`): Next.js via `transpilePackages: ["@lootcade/sdk"]`,
  scripts via `tsx`. No build step.
- Pinned deps: `@anchor-lang/core` 1.2.2, `@solana/web3.js` 1.99.0, `@solana/spl-token` 0.4.15, `bn.js`, `@noble/hashes` (browser-safe sha256).
- IDL: `src/idl/lootcade.json` + `src/idl/lootcade.ts`, copied from `target/` by `scripts/sync-idl.sh`.

```bash
pnpm --filter @lootcade/sdk typecheck   # tsc --noEmit
pnpm --filter @lootcade/sdk test        # vitest: pda, style, odds (fixed vectors), decoders + offline ix builders
# manual devnet smoke (spends ~0.02 SOL from keys/deployer.json, sweeps the test player back):
cd sdk && npx tsx test/devnet-smoke.ts             # SOL gacha: create → buy → ER pulls → finish → claim → end → leftovers → revenue
cd sdk && SMOKE=token npx tsx test/devnet-smoke.ts # claw paid in test-USDC, token + SOL prizes, end date
```

## Modules

| file | what |
|---|---|
| `constants.ts` | program / validator / queue ids, limits, enums (`KIND`, `ODDS`, `STATUS`, `PRIZE_KIND`), `DEFAULT_RPC` / `DEFAULT_ER_RPC` / `DEFAULT_ER_WS` (env: `NEXT_PUBLIC_RPC_URL`/`RPC_URL`, `NEXT_PUBLIC_ER_RPC_URL`/`ER_RPC_URL`, `NEXT_PUBLIC_ER_WS_URL`/`ER_WS_URL`) |
| `pda.ts` | `configPda`, `machinePda`, `vaultPda`, `statePda`, `sessionPda`, `tusdcMintPda`, `vaultAta`, `ata`, `u64Le` |
| `style.ts` | 64-byte style codec: `encodeStyle`, `decodeStyle` (never throws, unknown → `DEFAULT_STYLE`) |
| `odds.ts` | `prizeOdds`, `loseChance`, `machineEV` (value-based EV + RTP per pull), `resolveOutcomes` / `simulateResolve` (exact mirror of on-chain `resolve`, cross-checked against the program's Rust `outcome.rs`) |
| `types.ts` | decoded account shapes (`MachineAccount`, `MachineStateAccount`, `SessionAccount`, …) — `bigint` for u64, `number` for small ints and unix timestamps |
| `burner.ts` | `saveBurner` / `loadBurner` / `forgetBurner` / `listBurnerSessions` (localStorage `lootcade:burner:<session>`, no-op on the server) |
| `client.ts` | `LootcadeClient`, `createConnections`, `packInstructions`, `unclaimedPrizeIndices`, `sessionWins`, `creditsLeft`, `TxError` |

## Delegation model in one paragraph

`MachineState` (while LIVE) and each `Session` (between `buy` and `finish`) are delegated to the ER validator.
While delegated, the L1 owner is the delegation program and the L1 data is the last commit (same layout); the ER
holds the live data. `fetchMachineState` / `fetchSession` check the L1 owner (→ `delegated` flag) and read live data
from the ER when delegated. `fetchSessionEr` / `fetchMachineStateEr` are ER-only fast paths for polling.

## Setup

```ts
import { LootcadeClient, createConnections } from "@lootcade/sdk";

const { l1, er } = createConnections();              // devnet + devnet-us ER (with websocket)
// browser: wallet = useAnchorWallet(); node: any { publicKey, signTransaction, signAllTransactions }
const client = new LootcadeClient({ l1, er, wallet });
```

Node wallet from a keypair file:

```ts
import { Keypair, Transaction, VersionedTransaction } from "@solana/web3.js";
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync("keys/deployer.json", "utf8"))));
const wallet = {
  publicKey: kp.publicKey,
  async signTransaction<T extends Transaction | VersionedTransaction>(tx: T) {
    if (tx instanceof Transaction) tx.partialSign(kp); else tx.sign([kp]);
    return tx;
  },
  async signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]) {
    for (const tx of txs) await wallet.signTransaction(tx);
    return txs;
  },
};
```

## Creator flow

```ts
import { KIND, ODDS, PRIZE_KIND, RARITY, SOL_MINT, DEFAULT_STYLE, statePda } from "@lootcade/sdk";

// 1. create + add/fund prizes + go live (+ delegate MachineState) — N txs, ONE wallet popup
const { machine, txs } = await client.buildCreateMachineTxs(
  {
    kind: KIND.GACHA, oddsMode: ODDS.BOX,          // CLAW + BOX: also gripBps (1..10000)
    paymentMint: SOL_MINT,                          // or a classic SPL mint (e.g. tusdcMintPda())
    price: 10_000_000n,                             // 0.01 SOL per pull
    endsAt: 0,                                      // unix seconds, 0 = no end date
    name: "Capsule Critters", uri: "",
    style: { ...DEFAULT_STYLE, body: "#3a7bd5" },
  },
  [
    { kind: PRIZE_KIND.SOL, amount: 50_000_000n, qty: 2, rarity: RARITY.EPIC, value: 50_000_000n },
    { kind: PRIZE_KIND.TOKEN, mint: nftMint, amount: 1n, qty: 1, rarity: RARITY.LEGENDARY, value: 200_000_000n },
    // FIXED mode: set oddsBps per prize (Σ ≤ 10000; the rest = lose)
  ],
);
await client.sendL1All(txs);                        // signs all, sends in order, confirms each
await client.waitForDelegation(statePda(machine));  // MachineState is live on the ER

// Interrupted half-way (still DRAFT)? unfund everything + close:
// await client.sendL1All(await client.buildCancelDraftTxs(machine));

// 2. revenue (any time)
await client.sendL1(await client.buildWithdrawRevenueTx(machine));

// 3. end (sold out or past endsAt) → leftovers
await client.endMachine(machine, anyFundedKeypair); // ER tx: commit_and_undelegate(MachineState)
await client.waitForUndelegation(statePda(machine));
await client.sendL1All(await client.buildWithdrawLeftoverTxs(machine)); // also sets status = ENDED
```

## Player flow

```ts
import { loadBurner, creditsLeft, prizeOdds, machineEV } from "@lootcade/sdk";

// 1. buy N credits: buy + delegate_session + 0.002 SOL dust to a fresh burner (ONE popup)
const { tx, session, burner } = await client.buildBuyTx(machine, 5);  // burner saved to localStorage
await client.sendL1(tx);
await client.waitForDelegation(session);            // ~1–2 s

// 2. pulls in the ER — no popups, signed by the burner
let s = (await client.fetchSessionEr(session))!;
while (creditsLeft(s) > 0) {
  const wait = client.waitForResolve(session, s.requestId);   // start listening first
  await client.pull(s, burner, 1);                  // claw: always 1; gacha: up to 10
  s = await wait;                                    // VRF callback typically ~0.3 s
  console.log("result:", s.results[s.used - 1]);     // prize index or 255 (LOSE)
}

// 3. finish (commit + undelegate), wait for L1, claim + close (refunds unused credits)
await client.finish(session, burner);
await client.waitForUndelegation(session);
await client.sendL1All(await client.buildClaimTxs(session));

// Provably fair: replay the VRF deliveries (resolve callbacks are inner ixs of the oracle tx)
// const deliveries = await client.fetchResolveDeliveries(session);   // [{ requestId, randomness, signature }]
// resolveOutcomes(d.randomness, count, machine, stateBeforeThatPull)   // === session.results slice

// After a reload: const burner = loadBurner(session);  sessions: client.fetchPlayerSessions(player)
// Live machine view: const off = client.onMachineStateChange(machine, (st) => render(st));
```

Odds / EV for the UI:

```ts
const m = (await client.fetchMachine(machine))!;
const st = await client.fetchMachineState(machine);  // null while DRAFT (odds use totalQty)
prizeOdds(m, st);   // [{ index, perPull, ifCaught? }]
machineEV(m, st);   // { ev, rtp, winChance }  (ev in payment-mint base units per pull)
```

## Faucet (devnet)

```ts
await client.sendL1(await client.buildFaucetTx(100_000_000n));   // 100 test-USDC (6 decimals), cap 1000/call
```

## Notes

- All sends retry transient RPC errors ("Blockhash not found" from lagging public RPC nodes, 429).
- `sendEr` uses the ER blockhash, the first signer as fee payer, `skipPreflight` (the ER preflight does not
  simulate), then polls the signature status and throws `TxError` (with logs) on failure.
- `waitForResolve(session, prevRequestId)` resolves when `requestId > prevRequestId && pending == 0`
  (ER websocket + 400 ms polling fallback). If the machine sells out mid-batch, fewer pulls are consumed; the
  rest are refunded at `close_session`.
- `fetchPlayerSessions` finds undelegated sessions via gPA on the program and delegated ones via gPA on the
  delegation program (best effort) plus the burner sessions stored in this browser.
- `@anchor-lang/core` is imported through `src/anchor.ts` (namespace import + `default` pick): Node ESM gets the
  CJS build (only `default` is reliable), bundlers get the browser ESM build (no `default` export).
