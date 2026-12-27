#!/usr/bin/env bash
# Build the programs for this kind of computer into dist/, with checksums.
# Uploads nothing.
set -euo pipefail
cd "$(dirname "$0")/.."
target=$(rustc -vV | sed -n 's/^host: //p')
version=$(sed -n '/^\[workspace.package\]/,/^\[/s/^version = "\(.*\)"/\1/p' Cargo.toml)
cargo build --release --locked -p nib-code -p nib-hearth -p ask-once -p nib
rm -rf dist && mkdir -p dist
pack() { # folder name, then programs
  local name="$1-$version-$target"; shift
  mkdir -p "dist/$name"
  for program in "$@"; do cp "target/release/$program" "dist/$name/"; done
  cp README.md scripts/install.sh "dist/$name/"
  cargo tree --locked -p nib-hearth -p nib-code -e normal --prefix none -f '{p} {l}' | sed 's/ (\/[^)]*)//' | sort -u > "dist/$name/THIRD-PARTY.txt"
  tar -C dist -czf "dist/$name.tar.gz" "$name"
}
pack nib nib nib-code
pack hearth hearth nib-code
cp -r packs dist/hearth-$version-$target/ && tar -C dist -czf "dist/hearth-$version-$target.tar.gz" "hearth-$version-$target"
# The smallest one, without Telegram.
cargo build --release --locked -p nib --no-default-features --target-dir target/small
mkdir "dist/nib-small-$version-$target" && cp target/small/release/nib "dist/nib-small-$version-$target/"
tar -C dist -czf "dist/nib-small-$version-$target.tar.gz" "nib-small-$version-$target"
(cd dist && sha256sum ./*.tar.gz > SHA256SUMS)
ls -l dist/*.tar.gz target/release/{nib,nib-code,hearth,ask-once} target/small/release/nib | awk '{printf "%10d  %s\n", $5, $9}'
