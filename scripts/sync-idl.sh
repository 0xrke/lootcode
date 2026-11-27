#!/usr/bin/env bash
# Copy the Anchor IDL + TS types produced by `anchor-1.2.2 build` into the SDK.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "$ROOT/sdk/src/idl"
cp "$ROOT/target/idl/lootcade.json" "$ROOT/sdk/src/idl/lootcade.json"
cp "$ROOT/target/types/lootcade.ts" "$ROOT/sdk/src/idl/lootcade.ts"
echo "synced IDL -> sdk/src/idl/ ($(wc -c < "$ROOT/sdk/src/idl/lootcade.json") bytes)"
