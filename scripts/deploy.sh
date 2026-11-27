#!/usr/bin/env bash
# Build + sync IDL + deploy (first time) or upgrade the lootcade program on devnet.
# Resumable: the buffer keypair keys/buffer.json is kept when a deploy fails; re-run this script
# (with SKIP_BUILD=1 if the .so did not change) to resume writing into the same buffer.
#   env: RPC_URL (default devnet), SKIP_BUILD=1, MAX_LEN_FACTOR (default 1.25)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
RPC="${RPC_URL:-https://api.devnet.solana.com}"
KEY="keys/deployer.json"
PROGRAM_KP="keys/lootcade-program.json"
BUFFER="keys/buffer.json"
SO="target/deploy/lootcade.so"

mkdir -p target/deploy
cp "$PROGRAM_KP" target/deploy/lootcade-keypair.json
if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  ~/.avm/bin/anchor-1.2.2 build
fi
./scripts/sync-idl.sh

PROGRAM_ID="$(solana-keygen pubkey "$PROGRAM_KP")"
SIZE=$(wc -c < "$SO" | tr -d ' ')
echo "program $PROGRAM_ID  so=$SIZE bytes  payer=$(solana-keygen pubkey "$KEY")  balance=$(solana balance -u "$RPC" "$KEY")"

if [[ ! -f "$BUFFER" ]]; then
  solana-keygen new --no-bip39-passphrase --silent -o "$BUFFER"
fi
EXTRA=()
if solana program show "$PROGRAM_ID" -u "$RPC" >/dev/null 2>&1; then
  CUR=$(solana program show "$PROGRAM_ID" -u "$RPC" | awk '/Data Length/ {print $3}')
  echo "upgrade: current data length $CUR"
  if (( SIZE > CUR )); then
    solana program extend "$PROGRAM_ID" $(( SIZE - CUR + 4096 )) -u "$RPC" --keypair "$KEY"
  fi
else
  FACTOR="${MAX_LEN_FACTOR:-1.25}"
  MAX_LEN=$(python3 -c "print(int($SIZE*$FACTOR))")
  echo "first deploy: max-len $MAX_LEN"
  EXTRA+=(--max-len "$MAX_LEN")
fi

solana program deploy \
  --buffer "$BUFFER" \
  --with-compute-unit-price 100000 \
  --program-id "$PROGRAM_KP" \
  --keypair "$KEY" \
  --upgrade-authority "$KEY" \
  -u "$RPC" \
  ${EXTRA[@]+"${EXTRA[@]}"} \
  "$SO"

# The buffer is consumed by a successful deploy; a fresh one is generated next time.
rm -f "$BUFFER"
echo "deployed. balance=$(solana balance -u "$RPC" "$KEY")"
