#!/usr/bin/env bash
# Offline walkthrough of the five demonstrations, on fresh temporary state.
# Needs only release binaries: cargo build --release --workspace
# Nothing here contacts a network, a real model, or a real person.
set -euo pipefail
cd "$(dirname "$0")/.."
R=target/release
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
export TERN_OFFLINE_PACE_MS=0
unset TERN_NOW TERN_CRASH
h() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
run() { printf '$ %s\n' "$*"; "$@"; }

h "1. Terminal chat: offline route, notes survive restart, temporary chat keeps nothing"
export TERN_HOME=$T/one
run $R/tern ask "hello"
run $R/tern notes add "The spare key is under the blue pot."
run $R/tern notes edit 1 "The spare key is under the green pot."
run $R/tern ask "Where is the spare key?"
run $R/tern ask --temp "Where is the spare key?"
echo "(temporary chat: no notes visible, nothing written)"
run $R/tern notes history 1
run $R/tern where
echo "Independent consumer of the model interface:"
run $R/tern-ask --offline "hello"
echo "Streaming + Stop are interactive: run '$R/tern' and press Ctrl-C mid-answer (tested in crates/assistant/tests/assistant.rs)."

h "2. Replace the context strategy from outside (tern-dated edition)"
export TERN_HOME=$T/two
run $R/tern-dated import fixtures/rehearsal.jsonl
for s in standard dated standard; do
  $R/tern-dated context $s
  for d in 03 10; do
    printf '  [%s] April %s: ' "$s" "$d"
    TERN_NOW=2031-04-${d}T17:00:00-04:00 $R/tern-dated ask "Where am I going tonight?"
  done
done
echo "Evidence the dated strategy chose for April 3 (no model contacted):"
TERN_NOW=2031-04-03T17:00:00-04:00 $R/tern-dated context dated --preview "Where am I going tonight?" | sed -n '1,12p'
echo "Per-turn record (strategy, work done):"
$R/tern-dated trace 6 | grep -E '^turn|context work'
echo "Zero work by the displaced strategy is asserted with a counter in editions/dated/tests/replace.rs."

h "3. Code Mode (opt-in): calendar comparison through a sandboxed worker"
export TERN_HOME=$T/three
cat > "$T/three.toml" <<EOF
[sources]
calendar = "$PWD/fixtures/calendar-week.json"
EOF
mkdir -p "$TERN_HOME"; cp "$T/three.toml" "$TERN_HOME/config.toml"
for on in false true; do
  sed -i "/^\[features\]/,\$d" "$TERN_HOME/config.toml"; printf '[features]\ncode_mode = %s\n' "$on" >> "$TERN_HOME/config.toml"
  echo "-- code_mode = $on"
  $R/tern status | grep -E 'code mode'
  $R/tern context --preview "Which rehearsal nights clash?" | grep -E '"estimated_tokens"'
done
echo "Worker runs, the partial-read, Stop and out-of-grant cases: crates/assistant/tests/codemode.rs"
echo "Measured comparison (direct calls vs Code Mode vs an aggregate tool):"
sed -n '/rehearsal week (warm)/,/^## 400/p' lab/results/codemode.md | head -8

h "4. Survive a bad evening: kill the real process mid-delivery, restart"
export TERN_HOME=$T/four
run $R/tern remind +1s "Take the bread out"
sleep 1.1
set +e; TERN_CRASH=before_accept $R/tern serve --once; echo "(exit $? : killed before the destination was contacted)"; set -e
run $R/tern serve --once
echo "inbox lines: $(wc -l < "$TERN_HOME/inbox.jsonl")  (exactly once)"
run $R/tern remind --to sim:dana +1s "Choir moved to the Library"
sleep 1.1
set +e; TERN_CRASH=after_effect $R/tern serve --once; echo "(exit $? : killed after the destination acted)"; set -e
run $R/tern serve --once
run $R/tern serve --once
echo "sim destination lines: $(wc -l < "$TERN_HOME/sim/outbox.jsonl")  (no blind resend)"
run $R/tern reminders
echo "Formal check of the grant decision function: scripts/prove.sh (Kani)"

h "5. One improvement, measured offline"
echo "Context experiment (training + two held-out sets): lab/results/context.md"
echo "Regenerate: $R/tern-lab context lab/cases/training.json lab/cases/fresh.json lab/cases/fresh2.json"
grep -A8 '^## Totals' lab/results/context.md || true
echo "The live strategy stays 'standard' until the owner switches (tern context dated)."
