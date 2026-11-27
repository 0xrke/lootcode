# lootcade web app

Next.js 16 (App Router, Turbopack) + React 19 + Tailwind 4. Talks to the `lootcade` program on Solana
**devnet** and to the MagicBlock Ephemeral Rollup through `@lootcade/sdk` (workspace package `../sdk`).

## Run

```bash
# from the repo root (pnpm workspace: app, sdk, scripts)
pnpm install
cp app/.env.example app/.env.local      # optional, defaults are the public devnet endpoints
pnpm --filter app dev                   # http://localhost:3000
pnpm --filter app build && pnpm --filter app start
pnpm --filter app lint
```

Env (all optional, defaults come from the SDK):

| var | default |
|---|---|
| `NEXT_PUBLIC_RPC_URL` | `https://api.devnet.solana.com` (rate-limited — use a keyed devnet RPC if you see 429s) |
| `NEXT_PUBLIC_ER_RPC_URL` | `https://devnet-us.magicblock.app` |
| `NEXT_PUBLIC_ER_WS_URL` | `wss://devnet-us.magicblock.app` |

## Wallets
- Any Wallet Standard wallet (Phantom, Solflare, Backpack…) is auto-detected — switch it to **devnet**.
- **Burner Wallet**: a devnet-only in-browser keypair (`src/lib/devnetBurnerWallet.ts`, persisted in
  `localStorage`, so it survives reloads). Use the Faucet page to fund it. Never use it with real funds.
- Every purchase creates a *session burner* (`lootcade:burner:<session>` in `localStorage`) that signs the
  pulls in the Ephemeral Rollup, so pulls need no wallet popups. Collecting prizes sweeps its dust back.

## Pages
| route | what |
|---|---|
| `/` | machine grid (L1 `getProgramAccounts` + live `MachineState` from the ER), filters All/Gacha/Claw |
| `/m/[address]` | 3D machine, buy credits / pull (gacha) or insert coin → steer → GRAB (claw), collect prizes, live odds, EV/RTP, recent pulls, explorer links |
| `/create` | wizard: type → look → basics → odds → prizes (from your wallet) → review → multi-tx create/fund/go-live |
| `/me` | my machines (withdraw revenue, end machine, withdraw leftovers) and my sessions (continue / collect) |
| `/faucet` | airdrop SOL, mint 1,000 tUSDC, mint Capsule Critters test NFTs, starter pack |
| `/dev/machines` | 3D placeholder playground (from `components/machines`) |
| `/api/nft/[id]` | Metaplex JSON for the Capsule Critters test NFTs (`public/critters/*.webp`) |

NFT metadata URIs point at this site (`${origin}/api/nft/<id>`); wallets and explorers can only fetch them
when the app runs on a public URL.

## Layout
- `src/app/**` — routes (thin client pages) + per-route `error.tsx` boundaries.
- `src/hooks/**` — data/flow hooks (`useMachines`, `useMachine`, `useMySessions`, `usePlay`, `useCollect`, `useTx`, …).
- `src/components/{machine,create,me,faucet,layout,ui}` — presentation. `src/components/machines/**` is the
  3D/2D machine adapter (separate owner, see its README).
- `src/lib/**` — env, formatting, mint metadata cache, wallet assets, Umi helpers, create-wizard validation.

Notes: `cacheComponents` is off (fully client-side app); `@anchor-lang/core` needs the `fs` alias shim in
`next.config.ts`; `@solana/web3.js` is pinned to 1.99.0.
