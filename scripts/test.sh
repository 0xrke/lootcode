#!/usr/bin/env bash
# Build the program (.so + IDL) and run all program tests:
#   1. pure unit tests (outcome algorithm)            cargo test -p lootcade --lib
#   2. MagicSVM integration tests (L1 + ER + VRF)    tests/ crate (separate cargo workspace)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  ~/.avm/bin/anchor-1.2.2 build
fi
cargo test -p lootcade --lib
# tests/ has its own rust-toolchain.toml (stable); rustup picks it from the cwd.
(cd tests && cargo test -- --nocapture --test-threads=4 "$@")
