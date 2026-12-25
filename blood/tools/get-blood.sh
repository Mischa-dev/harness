#!/bin/sh
# Installs the one version of Blood this is built with, in ~/.blood. Change the version here and in
# flake.nix, together with the checksums.
set -eu
version=0.0.19
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) name=linux-x86_64 sum=1ed9c1a22f26a5de04901a0cd2ac4e5dc86fc74dc1151231d30cc01f88a1b9c8 ;;
  Linux-aarch64) name=linux-arm64 sum=248d179c4d42c238a05ab8508b5de2c9ee32782290532274e8056393e46d1e90 ;;
  *) echo "There is no pinned Blood for this machine. The harness runs on Linux so far." >&2; exit 1 ;;
esac
to=$HOME/.blood/toolchains/v$version
if [ ! -x "$to/blood" ]; then
  temp=$(mktemp -d)
  trap 'rm -rf "$temp"' EXIT
  curl -fsSL -o "$temp/blood.tar.gz" "https://github.com/anomalyco/blood/releases/download/v$version/blood-$version-$name.tar.gz"
  echo "$sum  $temp/blood.tar.gz" | sha256sum -c - >/dev/null
  mkdir -p "$to" "$HOME/.blood/bin"
  tar xzf "$temp/blood.tar.gz" -C "$to"
  ln -sfn "toolchains/v$version" "$HOME/.blood/default"
  ln -sfn ../default/blood "$HOME/.blood/bin/blood"
fi
"$to/blood" --version
echo 'Add it to your PATH: export PATH="$HOME/.blood/bin:$PATH"'
