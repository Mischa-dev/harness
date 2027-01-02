#!/bin/sh
# Builds the system as it was before the scaling work, to compare with: tools/baseline.sh [FOLDER].
# Nothing in it changes: the commit is fixed, and so is the compiler that `get-blood.sh` fetches.
set -e
COMMIT=3e3c40036110e3e38c868923815f2d9be00cb485
here=$(cd "$(dirname "$0")/.." && pwd)
to=${1:-$here/bin/baseline}
if [ ! -x "$to/blood/bin/small/harness" ]; then
    [ -d "$to" ] || git -C "$here" worktree add -q --detach "$to" $COMMIT
    make -C "$to/blood" small OUT=bin/small >&2
fi
echo "$to/blood"
