#!/bin/sh
# Installs the one version of Lean that the proofs are checked with, in ~/.cache/harness-proofs. Only for whoever checks
# them: no program that is shipped needs it, or knows of it. It takes 500 MB to fetch and 2.4 GB of disk; what is only for
# writing other programs in Lean is taken out again, which leaves 2.0 GB. `flake.nix` has the same version from nixpkgs.
set -eu
version=4.25.0
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) name=linux sum=97bee7bda676ca54f4b1cebe323242a08323d75134fecd1ba31cee4db66abb8a ;;
  Linux-aarch64) name=linux_aarch64 sum=da3eac94ecab8077a3ca8d7c4e9571db88a303bc85918ce145f1f663a2519eeb ;;
  *) echo "There is no pinned Lean for this machine." >&2; exit 1 ;;
esac
command -v zstd >/dev/null || { echo "This needs zstd, for example from: apt-get install zstd" >&2; exit 1; }
cache=${HARNESS_PROOFS:-$HOME/.cache/harness-proofs}
to=$cache/lean-$version
if [ ! -x "$to/bin/lean" ]; then
  mkdir -p "$cache"
  temp=$(mktemp -d "$cache/new.XXXXXX")
  trap 'rm -rf "$temp"' EXIT
  curl -fsSL -o "$temp/lean.tar.zst" "https://github.com/leanprover/lean4/releases/download/v$version/lean-$version-$name.tar.zst"
  echo "$sum  $temp/lean.tar.zst" | sha256sum -c - >/dev/null
  tar -I zstd -xf "$temp/lean.tar.zst" -C "$temp"
  new=$temp/lean-$version-$name
  rm -rf "$new/src" "$new/share" "$new/lib/lean/Lake" "$new/lib/lean/Lake.olean"
  find "$new" \( -name '*.ilean' -o -name '*.a' \) -delete
  mv "$new" "$to"
fi
"$to/bin/lean" --version
