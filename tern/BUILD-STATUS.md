# BUILD-STATUS (working note for recovery)

Workspace: `tern/` (own Cargo workspace; repo's teammate-runtime crates untouched).
Crates: model (inference vocab + offline), genai (provider adapter), turn (context/tools/loop), assistant (`tern` lib+bin).

## Working
- tern-model: Request/Event/Outcome/Provider/Cancel; offline Scripted + Reader.
- tern-genai: genai 0.7 adapter, pinned ServiceTarget; 7 recorded-wire tests (Anthropic + OpenAI SSE, cut stream, auth, unreachable, cancel).
- tern-turn: tools (validate, bounded), context (Standard w/ summary, plan_turn audit), driver (Standard loop).
- tern: store (SQLite), notes, reminders + journaled outbox, one-use grants (decide + kani harness), terminal chat, ask/rpc/serve, setup --describe, packs, skills, telegram (teloxide-core).

## Checks last passing
- cargo test -p tern-genai, -p tern-turn; manual offline chat with restart + note edit + /trace.

## Next
- dated-context edition (demo 2), rehearsal fixture script; stop test; temp chat test; tern-ask consumer; Code Mode worker; crash demo; kani run; lab.
