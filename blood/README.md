# The runtime in Blood

A port of the teammate runtime from Rust to [Blood](https://blood-lang.org), one crate at a time. The Rust version is still the one that runs. Nothing here is wired into the daemon.

## What's here

| Part | Status |
| --- | --- |
| Safety walls, tool executor, schema checks (from `crates/tools`) | Ported |
| Model message formats (`crates/providers`) | Next |
| `store`, then the loop and simulator, then workers and the daemon | Later |

A tool can only be run by the executor. `Toolbox.run` takes a `Cleared` call, and only `Executor.execute` can make one, so other code that tries to run a tool directly doesn't compile.

## Commands

Install Blood 0.0.19, then from this folder:

```sh
blood check
blood test
blood lint
```

`blood lint` warns that the executor isn't used yet. That stays true until the loop is ported.

To compare the Blood walls with the Rust ones on 50,000 random effects, from the repository root:

```sh
cargo build -p harness-tools --example policy_judge
(cd blood && blood build -o ./judge)
python3 blood/compare.py
```

CI doesn't run any of this yet.

## Where it differs from Rust

- **Links to nowhere.** The Rust walls allow writing to a link inside the work area whose target doesn't exist yet, even when that target is outside. Blood follows the link and judges where it leads.
- **Paths that can't be followed**, such as a link loop or a path through a file, are refused.
- **Repeated arguments.** A call that gives the same argument twice is refused.

As in Rust, the walls judge a path before the tool opens it, so a tool must not follow links when it opens files.

## What we know about the rest

- **SQLite:** Blood's own engine (`bsqlite`) can't open the runtime's databases. It lacks the expression index in migration 1 and the update in migration 7. Calling the real SQLite library from Blood ran all seven migrations and gave the same schema as real SQLite.
- **HTTPS:** Blood's TLS isn't audited. The key-holding proxy and the Agent Workspace client should stay in Rust until it is.
- **Blood itself** is an early pre-alpha and makes no compatibility promise before 1.0, so pin the version.
