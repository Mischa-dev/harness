#!/bin/sh
# Installs the one version of Z3 that `check.py` asks, in ~/.cache/harness-proofs: 40 MB to fetch, 90 on disk. No program that is
# shipped needs it. A wheel is a zip, so nothing of it is run to install it.
set -eu
version=5.5.0.0
from=https://files.pythonhosted.org/packages
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) name=7e/46/fae38234604627a175c91baa0a02bcb4c42786e33102a0f83cd3604e5965/z3_solver-$version-py3-none-manylinux_2_27_x86_64.whl
    sum=fd14a8733748c4e5a6f8aa458ab592753436c97ee0900a17bcfd6f618bc7d060 ;;
  Linux-aarch64) name=d0/a2/e73af2bcc8d59f9b6b459e381fb3002d5df83342ceefc26ec24329cd8d90/z3_solver-$version-py3-none-manylinux_2_38_aarch64.whl
    sum=c5b8e9128dc835a341ab603541e8439af2c8643ee90900f77dc37e8edd6442f4 ;;
  *) echo "There is no pinned Z3 for this machine." >&2; exit 1 ;;
esac
cache=${HARNESS_PROOFS:-$HOME/.cache/harness-proofs}
to=$cache/z3-$version
if [ ! -d "$to" ]; then
  mkdir -p "$cache"
  temp=$(mktemp -d "$cache/new.XXXXXX")
  trap 'rm -rf "$temp"' EXIT
  curl -fsSL -o "$temp/z3.whl" "$from/$name"
  echo "$sum  $temp/z3.whl" | sha256sum -c - >/dev/null
  python3 -I -m zipfile -e "$temp/z3.whl" "$temp/z3"
  mv "$temp/z3" "$to"
fi
PYTHONPATH=$to python3 -c 'import z3; print("Z3", z3.get_version_string())'
