/**
 * One-time devnet admin setup for the lootcade program (idempotent: re-running only prints state).
 *   1. init_config(fee_bps = 500, treasury = deployer, default_validator = MUS3… devnet-us ER)
 *   2. faucet_init() → test-USDC mint PDA ["tusdc"] (6 decimals, mint authority = itself)
 * Usage: pnpm --filter @lootcade/scripts admin-init   (env RPC_URL, ADMIN_KEYPAIR optional)
 */
import anchor from "@anchor-lang/core";
import { Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { Lootcade } from "../sdk/src/idl/lootcade.ts";

const { AnchorProvider, Program, Wallet } = anchor;
const here = path.dirname(fileURLToPath(import.meta.url));
const idl = JSON.parse(readFileSync(path.join(here, "../sdk/src/idl/lootcade.json"), "utf8"));

const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const ER_VALIDATOR = new PublicKey("MUS3hc9TCw4cGC12vHNoYcCGzJG1txjgQLZWVoeNHNd");
const FEE_BPS = 500;

const keyPath = process.env.ADMIN_KEYPAIR ?? path.join(here, "../keys/deployer.json");
const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(keyPath, "utf8"))));
const connection = new Connection(RPC, "confirmed");
const provider = new AnchorProvider(connection, new Wallet(admin), { commitment: "confirmed" });
const program = new Program<Lootcade>(idl, provider);

const [configPda] = PublicKey.findProgramAddressSync([Buffer.from("config")], program.programId);
const [tusdcMint] = PublicKey.findProgramAddressSync([Buffer.from("tusdc")], program.programId);

async function main() {
  console.log("program ", program.programId.toBase58());
  console.log("admin   ", admin.publicKey.toBase58(), (await connection.getBalance(admin.publicKey)) / 1e9, "SOL");

  const [cfgInfo, mintInfo] = await connection.getMultipleAccountsInfo([configPda, tusdcMint]);
  if (!cfgInfo) {
    const sig = await program.methods
      .initConfig(FEE_BPS, admin.publicKey, ER_VALIDATOR)
      .accountsPartial({ admin: admin.publicKey, config: configPda, systemProgram: SystemProgram.programId })
      .rpc();
    console.log("init_config  ", sig);
  } else {
    console.log("config exists, skipping init_config");
  }
  if (!mintInfo) {
    const sig = await program.methods
      .faucetInit()
      .accountsPartial({
        admin: admin.publicKey,
        config: configPda,
        faucetMint: tusdcMint,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
    console.log("faucet_init  ", sig);
  } else {
    console.log("tUSDC mint exists, skipping faucet_init");
  }

  const cfg = await program.account.config.fetch(configPda);
  console.log("config PDA   ", configPda.toBase58(), {
    admin: cfg.admin.toBase58(),
    treasury: cfg.treasury.toBase58(),
    feeBps: cfg.feeBps,
    defaultValidator: cfg.defaultValidator.toBase58(),
    machineCount: cfg.machineCount.toString(),
  });
  console.log("tUSDC mint   ", tusdcMint.toBase58());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
