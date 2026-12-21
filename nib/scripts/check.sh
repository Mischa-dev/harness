#!/usr/bin/env bash
# Everything that should be true before a change is kept. Takes a while.
set -euo pipefail
cd "$(dirname "$0")/.."
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
scripts/boundaries.sh
cargo build -p nib -p nib-code -p nib-lab
target/debug/nib-lab demo
