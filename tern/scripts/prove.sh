#!/usr/bin/env bash
# Formal checks with Kani (bounded model checking via CBMC) on the real decision
# function in crates/approval. Install: cargo install --locked kani-verifier && cargo kani setup
# Expected: two harnesses SUCCESSFUL, and the deliberately broken variant FAILED
# (that failure is the proof the harness can catch a double use).
set -uo pipefail
cd "$(dirname "$0")/.."
fail=0
for h in one_use_grant_vs_stop valid_uncontested_acceptance_proceeds; do
  echo "== $h (must verify)"
  cargo kani -p tern-approval --harness "$h" 2>&1 | grep -E "VERIFICATION:|Checks:|Verification Time|failed" | tail -4
  cargo kani -p tern-approval --harness "$h" >/dev/null 2>&1 || fail=1
done
echo "== broken_variant_is_caught (must FAIL: a grant used twice)"
out=$(cargo kani -p tern-approval --harness broken_variant_is_caught 2>&1)
echo "$out" | grep -E "Failed Checks|VERIFICATION:" | tail -2
if echo "$out" | grep -q "VERIFICATION:- FAILED" && echo "$out" | grep -q "used twice"; then
  echo "   ok: the broken variant was caught"
else
  echo "   PROBLEM: the broken variant was not caught"; fail=1
fi
exit $fail
