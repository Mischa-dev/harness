#!/bin/bash
# AWS Infinity's own benchmark, by Infinity and by this runtime, in turns on this machine.
#
#     tools/infinity.sh FOLDER [AGENTS] [RUNS]
#
# FOLDER gets Infinity's source and its build, about 1.5 GB, and should be on a real disk. Needs cargo, curl and
# bubblewrap. Infinity is built and run without network, and sees nothing of this machine but its own folder and
# the toolchain. Ours runs twice: on the disk in FOLDER, with a flush for every step as always, and in /dev/shm,
# since Infinity's benchmark keeps everything in memory. There the stored bytes are memory too, so add them.
set -eu
COMMIT=f0667f36ca65248183ea939caea84e673a6da531
here=$(cd "$(dirname "$0")/.." && pwd); mkdir -p "$1"; at=$(cd "$1" && pwd); agents=${2:-10000}; runs=${3:-3}
mkdir -p "$at/cargo" "$at/target"
if [ ! -d "$at/src" ]; then
  curl -fsSL "https://codeload.github.com/hydro-project/infinity/tar.gz/$COMMIT" -o "$at/src.tgz"
  mkdir "$at/new" && tar xzf "$at/src.tgz" -C "$at/new" --strip-components=1 && mv "$at/new" "$at/src"
fi
rust=$(rustc --print sysroot)
boxed() {
  bwrap --unshare-all --die-with-parent --clearenv --ro-bind /usr /usr --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/bin /bin \
    --ro-bind-try /etc/alternatives /etc/alternatives --ro-bind-try /etc/ld.so.cache /etc/ld.so.cache --proc /proc --dev /dev --tmpfs /tmp \
    --ro-bind "$rust" /rust --ro-bind "$at/src" /src --bind "$at/cargo" /cargo --bind "$at/target" /target --chdir /src \
    --setenv PATH /rust/bin:/usr/bin:/bin --setenv HOME /tmp --setenv CARGO_HOME /cargo --setenv CARGO_TARGET_DIR /target --setenv CARGO_NET_OFFLINE true "$@"
}
if [ ! -x "$at/target/release/examples/agent_scale" ]; then
  (cd "$at" && CARGO_HOME="$at/cargo" cargo fetch --locked --manifest-path "$at/src/Cargo.toml")
  boxed cargo build --release --locked -p infinity-agent-core --example agent_scale
fi
mkdir -p "$here/bin"
(cd "$here/tools/infinity" && BLOOD_CC="$here/tools/small-clang" blood build harness.crowd.main --release --opt z --lto full -o "$at/crowd")
ls -l "$at/target/release/examples/agent_scale" "$at/crowd" | awk '{print $5, $NF}'
for n in $(seq "$runs"); do
  echo "== Infinity, in memory ($n)"
  (time -p boxed --setenv AGENTS "$agents" /target/release/examples/agent_scale) 2>&1 | grep -v "^[1-9][0-9]*,\|^agents" || true
  for place in "$at/disk" "/dev/shm/crowd-$$"; do
    echo "== Blood in $place ($n)"
    rm -rf "$place"; mkdir "$place"
    (time -p "$at/crowd" "$place" "$agents" 20 500) 2>&1 | tail -6
    rm -rf "$place"
  done
done
