// look v4: checks that the machines the UI e2e just created carry the derived style on chain, exactly.
// Usage: cd scripts && node_modules/.bin/tsx look4-check-style.ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Connection, PublicKey } from "@solana/web3.js";
import { LootcadeClient } from "@lootcade/sdk";
import { deriveStyle, lookColors } from "../app/src/lib/style/derive";

const state = JSON.parse(readFileSync(join(process.cwd(), "../keys/test/ui-e2e-state.json"), "utf8"));
const c = new LootcadeClient({ l1: new Connection("https://api.devnet.solana.com", "confirmed"), er: new Connection("https://devnet.magicblock.app", "confirmed"), wallet: null });
// the create phase makes the gacha (Mint + Grape); the claw phase reuses an older claw
const expect: Record<string, [0 | 1, string[]]> = { gacha: [0, ["#2fd6a4", "#8b5cf6"]] };
async function main() {
let bad = 0;
for (const [k, [kind, picks]] of Object.entries(expect)) {
  if (!state[k]) continue;
  const m = await c.fetchMachine(new PublicKey(state[k]));
  const s = m!.styleDecoded;
  const d = deriveStyle(kind, picks).style;
  const ok = s.body === d.body && s.accent === d.accent && s.led === d.led && s.trim === d.trim && s.globe === d.globe && s.palette.join() === d.palette.join();
  const back = lookColors(kind, s);
  console.log(k, state[k], ok ? "OK derived style on chain" : "MISMATCH", JSON.stringify(s), "lookColors →", back.join("+"));
  if (!ok || back.join() !== picks.join()) bad++;
}
process.exit(bad ? 1 : 0);
}
void main();
