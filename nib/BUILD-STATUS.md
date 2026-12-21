# Build status

Working name: `nib`. Its own Cargo workspace inside `nib/`. The parent repository (the teammate runtime) is untouched.

## Layout
- `crates/model` request/stream interface. `crates/provider` genai routes. `crates/turn` tools, context, loop.
- `crates/gate` pure authorization decisions + Kani proofs. `crates/nib` the assistant (library + CLI).
- `crates/code` Code Mode worker (modebox-core). `crates/mcp` MCP client adapter. Both optional.

## Checks
- `cargo test --workspace`, `cd crates/gate && cargo kani` (6 harnesses, ~26 s).

## Next
- CLI, terminal, setup, packs. Then demos, lab, editions, benchmarks, release build.
