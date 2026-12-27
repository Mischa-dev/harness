#!/bin/sh
# Installs the one version of Blood this is built with, in ~/.blood. Change the version here and in
# flake.nix, together with the checksums.
set -eu
version=0.0.24
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) name=linux-x86_64 sum=e17a873659d8efbc8b772a50fdfda5d4caa34918f03d69b7bbc519028aceda94 ;;
  Linux-aarch64) name=linux-arm64 sum=668b100fa33ad18a6ecd06977bf758c0c24eccdcdf2ea8f813d37d83c7f483d9 ;;
  *) echo "There is no pinned Blood for this machine. The harness runs on Linux so far." >&2; exit 1 ;;
esac
to=$HOME/.blood/toolchains/v$version
if [ ! -x "$to/blood" ]; then
  temp=$(mktemp -d)
  trap 'rm -rf "$temp"' EXIT
  curl -fsSL -o "$temp/blood.tar.gz" "https://github.com/anomalyco/blood/releases/download/v$version/blood-$version-$name.tar.gz"
  echo "$sum  $temp/blood.tar.gz" | sha256sum -c - >/dev/null
  mkdir -p "$to"
  tar xzf "$temp/blood.tar.gz" -C "$to"
fi
# This version becomes the one that `blood` means, also if it was here already.
mkdir -p "$HOME/.blood/bin"
ln -sfn "toolchains/v$version" "$HOME/.blood/default"
ln -sfn ../default/blood "$HOME/.blood/bin/blood"
"$to/blood" --version
echo 'Add it to your PATH: export PATH="$HOME/.blood/bin:$PATH"'
