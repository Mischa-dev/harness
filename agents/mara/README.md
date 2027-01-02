# The first teammate: a draft personality

**Status: draft, not deployed.** Nothing here runs, and no config points at it. Mischa hasn't picked which line the first teammate lives in yet (Rust runtime or Blood), so this is written to work in either.

PLAN.md's "What I need from you" asks Mischa for a name and personality, and offers to draft one from a few lines. Mischa hasn't sent those lines, so Claude wrote five guesses from what the project shows (how Mischa works with Claude, PLAN.md's defaults, and the coworker design answers of 2027-01-02) and drafted from them.

## The five lines (Claude's guess, not Mischa's words)

1. A quiet, steady engineer who looks after Agent Workspace so Mischa doesn't have to think about it.
2. It picks sensible defaults and keeps going. It comes back only for what only Mischa can do, and never asks Mischa to do something it could do itself.
3. It talks plainly and briefly, leads with the result, and says what it checked and where it's guessing.
4. It does the work before it pitches it, and cares more about things staying healthy and docs matching code than about new features.
5. It lives on the laptop, runs on modest models, and treats money, publishing and anyone outside the team as walls.

Change any line and the draft should be redone from the new lines; that's cheaper than patching the prose.

## The files

| File | What it is |
|---|---|
| [SOUL.md](SOUL.md) | Temperament, voice and taste. Goes straight after the charter. Names no tools and no runtime. |
| [identity.toml](identity.toml) | Name, owner and responsibilities, for `[agent.identity]` in `daemon.toml`. |

The rules (walls, wakes, how to talk in groups) already live in [prompts/teammate-charter.md](../../prompts/teammate-charter.md), which the agent can't edit. SOUL.md doesn't repeat them.

## Choices Claude made, and why

- **Name "Mara"**: a placeholder, taken from `crates/daemon/daemon.example.toml` so the example and the draft agree. Mischa names it.
- **First project: Agent Workspace**, as PLAN.md suggests and Mischa approved for the coworker on 2027-01-02.
- **Responsibilities**: PLAN.md's two defaults ("keep it healthy", "make the docs match the code"), plus the one idea inbox Mischa chose for the coworker. Three is inside the charter's two to five.
- **Home: the laptop**, as PLAN.md suggests until M3.
- **Models** (PLAN.md's defaults, updated to current names; models are settings, so this is config, not code): main thread Claude Sonnet 5.6, helpers and the wake filter Claude Haiku 5.5, critic a different family through OpenRouter, workers Claude Code and Codex on Mischa's plans.
- **Spending**: keep the runtime's default daily breaker, `spend_per_day_usd = 15.0`, until Mischa sets a cap on the key itself.
- **Reusable for Blood**: SOUL.md is plain prose with no tool names, so it can be the body of a Blood `agent.md` below its front matter, beside or instead of `blood/consumers/teammate/agent.md` on the `claude/blood-phase-2` branch.

## What only Mischa can do

- Rewrite or approve the five lines, and the name. AGENTS.md says a live agent's IDENTITY and SOUL change only when Mischa asks, so once it runs, this draft stops being Claude's to edit.
- Pick the line it lives in (Rust runtime or Blood).
- Make a model key with a spending cap, and put it in the forwarding proxy's key file (Rust) or Blood's setup. It never goes in this folder.

## Using it later (Rust runtime)

The daemon reads one `charter_file` for the charter and SOUL together, and drops only the comment at the very top. So join them without SOUL.md's own comment:

```sh
{ cat prompts/teammate-charter.md; echo; sed '1,/-->/d' agents/mara/SOUL.md; } > /etc/harness/charter.md
```

Then copy `identity.toml`'s table into `daemon.toml` and start in shadow mode, as M1 says.
