# Progress

Working record, so the work can continue after a break. Newest first.

## 2026-12-22

- Toolchain: Blood 0.0.19 in `~/.blood`. A minimal program is 51 KB with `--opt z --lto full`.
- `log`: done. Tests cut the file at every byte and flip every bit.
- `walls`: ported and compared with Rust on 250,000 effects.
- Next: `core`, then `wire`, `script` and `broker`, then the programs, benchmarks and docs.

Rules for this work: no releases, deploys, real accounts, paid models or merges without Mischa's yes.

### core

- `apply`, `next` and `recover` are the whole loop. `model_tests.blood` tries every order of events from 8 starting situations.
- The first model passed while an approved call could never run: `Held` finished the held call too. Only the mutants showed it. **Never trust a green model without `tools/mutants.py`.**
