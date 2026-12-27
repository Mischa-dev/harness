#!/usr/bin/env bash
# The small pieces stay small: none of them may pull in what it does not need.
set -euo pipefail
cd "$(dirname "$0")/.."
bad=0
without() { # package, features, forbidden crates
  local tree found
  tree=$(cargo tree --locked -p "$1" $2 -e normal --prefix none -f '{p}' | awk '{print $1}' | sort -u)
  found=$(grep -xE "$3" <<<"$tree" || true)
  printf '%-14s %4d crates' "$1$2" "$(wc -l <<<"$tree")"
  if [ -n "$found" ]; then echo "  MUST NOT USE: $(paste -sd' ' <<<"$found")"; bad=1; else echo; fi
}
store='rusqlite|libsqlite3-sys|rustyline'
heavy='modebox-core|wasmtime|cranelift-codegen|rmcp|teloxide-core|nib-code|nib-mcp|nib-web|nib-lab|hyper-server'
assistant='nib|nib-turn|nib-gate'
network='reqwest|hyper|genai|tokio-rustls|rustls'
without nib-gate '' "$store|$heavy|$assistant-x|$network|tokio|nib-model|nib-turn|nib"
without nib-model '' "$store|$heavy|$network|$assistant"
without nib-turn '' "$store|$heavy|$network|nib|nib-gate|nib-provider"
without ask-once '' "$store|$heavy|$assistant"
without nib ' --no-default-features' "$heavy"
without nib '' 'modebox-core|wasmtime|cranelift-codegen|rmcp|nib-code|nib-mcp|nib-web|nib-lab'
without nib-hearth '' 'modebox-core|wasmtime|cranelift-codegen|nib-lab'
exit $bad
