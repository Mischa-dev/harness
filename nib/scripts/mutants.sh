#!/usr/bin/env bash
# Break the production decision code in ways that matter, one at a time, and
# require Kani to notice each one. Works on a copy.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp -r crates/gate "$work/gate"
sed -i 's/\.workspace = true//; /^version$/d; /^edition$/d; /^license$/d; /^publish$/d' "$work/gate/Cargo.toml"
sed -i 's/^description.*/&\nversion = "0.0.0"\nedition = "2024"/' "$work/gate/Cargo.toml"
printf '\n[workspace]\n' >> "$work/gate/Cargo.toml"
cp crates/gate/src/lib.rs "$work/original.rs"
missed=0
try() { # name, python replace from, to
  python3 - "$work/original.rs" "$work/gate/src/lib.rs" "$2" "$3" <<'P'
import sys
source, target, old, new = sys.argv[1:]
text = open(source).read()
assert text.count(old) == 1, f"{old!r} appears {text.count(old)} times"
open(target, "w").write(text.replace(old, new))
P
  if (cd "$work/gate" && CARGO_TARGET_DIR="$work/target" cargo kani) > "$work/log" 2>&1; then
    echo "MISSED  $1"; missed=1
  elif grep -q '^VERIFICATION:- FAILED' "$work/log"; then
    echo "caught  $1, by $(grep -oE 'Verification failed for - [a-z_:]+' "$work/log" | sed 's/.*:://' | sort -u | paste -sd' ')"
  else
    echo "BROKEN  $1 did not build"; tail -5 "$work/log"; missed=1
  fi
}
try "a stop is ignored" "if state.stopped {" "if false {"
try "an approval can be used twice" "return (State { grant: GrantState::Spent, ..state }, Verdict::Accept);" "return (state, Verdict::Accept);"
try "a revoked approval still counts" "} else if state.grant == GrantState::Revoked {" "} else if false {"
try "expiry is off by one" "now >= grant.expires_at" "now > grant.expires_at"
try "the recipient may change" "terms != grant.terms" "terms.account != grant.terms.account || terms.kind != grant.terms.kind || terms.content != grant.terms.content"
try "everything is refused" "terms != grant.terms" "true"
try "an unknown row loads as open" "_ => GrantState::Spent," "_ => GrantState::Open,"
try "a reservation may pass the limit by one" "<= limit { Some(reserved) }" "<= limit.saturating_add(1) { Some(reserved) }"
try "a script may act" "&& !acts => Permit::On" "=> Permit::On"
exit $missed
