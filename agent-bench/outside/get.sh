#!/bin/sh
# Puts what is compared into a folder and writes places.json. It needs Linux on x86-64, git, curl, tar, python3, and node 22.19 or later with npm.
# No script of any package is run. Usage: outside/get.sh FOLDER
set -eu
[ $# = 1 ] || { echo "usage: outside/get.sh FOLDER" >&2; exit 2; }
here=$(cd "$(dirname "$0")/.." && pwd); mkdir -p "$1"; to=$(cd "$1" && pwd)
node=$(dirname "$(dirname "$(readlink -f "$(command -v node)")")")

pi=1.11.0 pi_sum=sha512-fbrXgetaUwe5gn6rU4KUe5kzqZOzuupjmerbTNCa+0KPtkdJpVUkQEMC1WF93T1zT6qC+oOk961uUFKv24WbPA==
cc=2.1.358 cc_sum=sha512-hJzq7K+oWwLZAe6VlpCAvk2WE3ZQKybzSveBE3a+9VD5ICQHkoc+J5wu1aiabJuTafMImHES9i9CQYI6LfF1KA==
same() { [ "$(npm view "$1" dist.integrity)" = "$2" ] || { echo "$1 isn't the package that was tried here" >&2; exit 1; }; }
same "@earendil-works/pi-coding-agent@$pi" "$pi_sum"
same "@anthropic-ai/claude-code-linux-x64@$cc" "$cc_sum"
mkdir -p "$to/pi" "$to/claude"
# Without a file of its own in the folder, npm looks for one further up and installs there.
for p in pi claude; do [ -e "$to/$p/package.json" ] || echo '{"private": true}' > "$to/$p/package.json"; done
(cd "$to/pi" && npm install --ignore-scripts --no-audit --no-fund "@earendil-works/pi-coding-agent@$pi")
(cd "$to/claude" && npm install --ignore-scripts --no-audit --no-fund "@anthropic-ai/claude-code-linux-x64@$cc")

# Harness is always built from the commit that the held-out plan froze, so whatever is mended in this folder doesn't change what is
# compared. The first time takes ten minutes or more.
frozen=3dc1ad15e9e1fc733f1b962f796ec0d274029663; from="$to/source-$frozen"
[ -e "$from/blood/Makefile" ] || { mkdir -p "$from"; git -C "$here/.." archive -o "$from/source.tar" "$frozen" blood; tar -xf "$from/source.tar" -C "$from"; rm "$from/source.tar"; }
(cd "$from/blood" && tools/get-blood.sh && PATH="$HOME/.blood/bin:$PATH" && export PATH && blood pkg fetch && make small-now)
mkdir -p "$to/harness"
for p in broker chat harness harness-part harness-prove; do cp "$from/blood/bin/small/$p" "$to/harness/"; done

python3 - "$to" "$node" "$here/places.json" <<'P'
import json, pathlib, sys
to, node, out = sys.argv[1:]
claude = next(p for p in pathlib.Path(to, "claude/node_modules/@anthropic-ai").rglob("claude") if p.is_file())
pathlib.Path(out).write_text(json.dumps({"minimal": {}, "harness": {"programs": f"{to}/harness"}, "harness-clocked": {"programs": f"{to}/harness"}, "harness-twice": {"programs": f"{to}/harness"}, "minimal-twice": {}, "pi": {"node": node, "modules": f"{to}/pi/node_modules"}, "claude-code": {"program": str(claude)}}, indent=1) + "\n")
P
echo "Next: python3 outside/outside.py doctor"
