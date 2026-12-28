#!/bin/sh
# Puts what is compared into a folder and writes places.json. It needs Linux on x86-64, git, curl, tar, python3, and node 22.19 or later with npm.
# No script of any package is run. Usage: [PROGRAMS=FOLDER] outside/get.sh FOLDER
set -eu
[ $# = 1 ] || { echo "usage: outside/get.sh FOLDER" >&2; exit 2; }
here=$(cd "$(dirname "$0")/.." && pwd); mkdir -p "$1"; to=$(cd "$1" && pwd)
node=$(dirname "$(dirname "$(readlink -f "$(command -v node)")")")

# Everything that is fetched is in outside/locks with its version and checksum, also what Pi needs in turn. npm takes nothing else.
for p in pi claude; do mkdir -p "$to/$p"; cp "$here/outside/locks/$p/package.json" "$here/outside/locks/$p/package-lock.json" "$to/$p/"; (cd "$to/$p" && npm ci --ignore-scripts --no-audit --no-fund); done

# Harness is always the one that the held-out plan froze, so whatever is mended in this folder doesn't change what is compared. PROGRAMS
# is a folder with programs that were built already. Else they are built here, which takes ten minutes or more the first time.
frozen=3dc1ad15e9e1fc733f1b962f796ec0d274029663; mkdir -p "$to/harness"
if [ -z "${PROGRAMS:-}" ]; then
  from="$to/source-$frozen"
  [ -e "$from/blood/Makefile" ] || { mkdir -p "$from"; git -C "$here/.." archive -o "$from/source.tar" "$frozen" blood; tar -xf "$from/source.tar" -C "$from"; rm "$from/source.tar"; }
  (cd "$from/blood" && tools/get-blood.sh && PATH="$HOME/.blood/toolchains/v$(sed -n 's/^version=//p' tools/get-blood.sh):$PATH" && export PATH && blood pkg fetch && make small-now)
  PROGRAMS="$from/blood/bin/small"
fi
for p in broker chat harness harness-part harness-prove; do cp "$PROGRAMS/$p" "$to/harness/" && chmod 755 "$to/harness/$p"; done
# The same source and tools give the same bytes. With another clang or lld they may differ, and then it isn't what was frozen.
(cd "$to/harness" && sha256sum -c "$here/outside/frozen.sha256") || { echo "these aren't the programs that were frozen. They were built with clang and lld 18.1.3 of Ubuntu 24.04" >&2; exit 1; }

python3 - "$to" "$node" "$here/places.json" <<'P'
import json, pathlib, sys
to, node, out = sys.argv[1:]
claude = next(p for p in pathlib.Path(to, "claude/node_modules/@anthropic-ai").rglob("claude") if p.is_file())
pathlib.Path(out).write_text(json.dumps({"minimal": {}, "harness": {"programs": f"{to}/harness"}, "harness-clocked": {"programs": f"{to}/harness"}, "harness-twice": {"programs": f"{to}/harness"}, "minimal-twice": {}, "pi": {"node": node, "modules": f"{to}/pi/node_modules"}, "claude-code": {"program": str(claude)}}, indent=1) + "\n")
P
echo "Next: python3 outside/outside.py doctor"
