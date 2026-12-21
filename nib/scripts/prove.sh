#!/usr/bin/env bash
# Check the production decision code with Kani and record exactly what passed.
# The record names the source by hash. `nib guarantees` ignores a record that
# does not match the source it was built from.
set -euo pipefail
cd "$(dirname "$0")/../crates/gate"
before=$(cat src/lib.rs src/proofs.rs | sha256sum | cut -d' ' -f1)
log=$(mktemp)
trap 'rm -f "$log"' EXIT
cargo kani | tee "$log" | grep -E '^(Checking harness|VERIFICATION|Complete)|FAILURE' || true
grep -q ' 0 failures' "$log" || { echo "Not everything was verified. evidence.json is unchanged."; exit 1; }
if grep -E 'cover properties satisfied' "$log" | grep -vqE '\b([0-9]+) of \1 cover'; then
  echo "A case the proof should reach was unreachable. evidence.json is unchanged."; exit 1
fi
after=$(cat src/lib.rs src/proofs.rs | sha256sum | cut -d' ' -f1)
[ "$before" = "$after" ] || { echo "The source changed while it was being checked."; exit 1; }
harnesses=$(grep -oE '^Checking harness [a-z_:]+' "$log" | sed 's/.*:://' | sort | sed 's/.*/    "&"/' | paste -sd, | sed 's/,/,\n/g')
len=$(grep -oE 'const LEN: usize = [0-9]+' src/proofs.rs | grep -oE '[0-9]+')
steps=$(grep -oE 'const STEPS: usize = [0-9]+' src/proofs.rs | grep -oE '[0-9]+')
cat > evidence.json <<J
{
  "source_sha256": "$after",
  "tool": "$(cargo kani --version | sed -n 1p)",
  "text_bytes": $len,
  "events": $steps,
  "verified": [
$harnesses
  ]
}
J
echo "Wrote $(pwd)/evidence.json"
