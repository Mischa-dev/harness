# What this is going to be, and how

Written on 24 December 2026, before the work it describes. [What came of it](#what-came-of-it) is at the end. What was built, and where it differs, is in [DESIGN.md](../DESIGN.md) and the
[journal](journal.md). The evidence is in [research/](research/): [this repository's earlier harnesses](research/earlier.md),
[Pi, Hermes, OpenClaw, Claude Code and Codex](research/others.md), and [AWS Infinity and other light runtimes](research/speed.md).

## The idea

> **A life is a log. A small law decides what may happen in it. Everything else is a part, and you can swap it.**

An agent here is not a process with a chat history. It is a list of things that happened, on disk, and a pure function that says what
comes next. That is why a million of them can rest in 38 MB, and why a kill at any moment loses nothing. So far it was used to make one good
agent small and safe. Now it becomes the ground others build on, and one property makes that worth their time:

**What a part decides is written down like everything else.** So a life with parts in it survives a crash, can be replayed and branched,
and can be tested against a recorded life with no model and no cost. I found no other harness that can do this. Pi, Hermes, OpenClaw and
Claude Code run extensions beside the record, with all of your rights.

## Who it is for, and why they would choose it

| Someone who | gets |
| --- | --- |
| wants an assistant tonight | one program, one command, and something that remembers, reminds, researches and codes |
| wants it to do one more thing | one file of ordinary JavaScript, no Node, no build, no package. Save it and it works |
| works in Python, TypeScript, Rust or anything else | the same powers over lines of JSON, with a small library that hides the lines |
| has their own idea of context, memory or the loop | a seam where theirs goes in and ours stops running |
| runs agents for others | parts that can only do what they were granted, thousands of agents in one process, one log to audit |
| builds a product | a C library and a Blood layer for each service, down to a 740 KB program |

They shouldn't need to hear that it is small. They will notice that it starts before the key comes back up.

## What can never be swapped

The law is five things. No part, setting, model or client gets around them, because there is no other way to the outside:

1. **The log.** Nothing counts until it is on disk, and what is on disk is never rewritten.
2. **The walls.** Every effect goes through the gate, which alone can make a `Cleared`. A part may make them stricter, never looser.
3. **Money.** A model call is paid for before it is made, whoever asks for it.
4. **Secrets.** Keys live in the broker. A part names a secret; it never holds one.
5. **Trust.** Words from outside are marked where they come in, and the mark survives every part they pass through.

## Parts

There is one idea of a part and one set of words for it. What differs is who carries it:

| Carrier | For | Cost at rest | One call | Contained by |
| --- | --- | --- | --- | --- |
| **A script**, one `.js` file run by the interpreter that Code Mode already has | most parts | nothing | tens of µs | having no way out but `host` |
| **A program** in any language, lines of JSON on stdio, in bubblewrap | libraries, long work, whole engines | nothing until used, and it ends when everyone rests | 0.1 to 0.2 ms, and 15 to 130 ms to start | processes, namespaces |
| **A Blood layer**, compiled in | what is asked at every step, or replaces a service of ours | nothing | a function call | the compiler's `caps` |

MCP servers stay what they are: tools of someone else's.

The interpreter is the surprise here. It is already in the program, has no `caps` at all, gives the same answer every time because it has no
clock and no chance, and stops at a limit of steps and bytes. Hermes needs Python for a six-line tool, Pi needs Node. We need a text editor.

```js
part({ name: "weather", about: "The forecast", needs: { reach: ["api.open-meteo.com"] } })

tool("forecast", "Tomorrow's weather for a place", { lat: "number", lon: "number" }, ({ lat, lon }, host) => {
  const r = host.fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=temperature_2m_max`)
  return r.json.daily
})
```

### What a part can add, and where it can stand

Add: `tool`, `command`, `section` (words in the prompt), `every` (a routine that needs no model until something is worth saying), `channel`,
`provider`, `skill`, `recall` (what a turn gets to know), `loop` (how a turn is run).

Stand at a moment, and watch, change, refuse or ask for a yes:

| Moment | When | May |
| --- | --- | --- |
| `arrive` | words came in, before they are kept | change or drop them |
| `turn` | a turn starts | add what it should know |
| `ask` | a request is about to go to a model | choose the model, change what it sees |
| `call` | a tool is about to run | refuse, ask for a yes, change its arguments |
| `result` | it came back | change what the agent sees |
| `settle` | the turn is about to end | say what is still missing, and it goes on |
| `event` | anything was written to the log | only watch |

Seven, where Hermes has 54 and Pi 41. The research says ten cover every extension that was read; two of them (`compose`, `send`) turned out
to be `section` and `call` on `say`, and `keep` is `arrive` with `result`. An eighth needs a consumer that can't be built without it.

### Needs and grants

A part says what it needs. The owner grants it, in words, once, for exactly that content: change the file and it asks again. A tool's effects
aren't taken on trust. A script can't reach a host, a file or another tool that it wasn't granted, since the only way there is `host`, and each
of those calls is judged by the gate as if the agent had made it. A program gets a sandbox with exactly its grant.

### The loop is a durable function

This is the part I am most curious about. A loop is written like this:

```js
loop((turn, host) => {
  const plan = host.ask({ system: "Plan it.", messages: [turn.text] })
  const found = plan.lines.map(q => host.call("search", { q }))
  return host.ask({ messages: [turn.text, ...found] }).text
})
```

Everything it asks of `host` is recorded. When a call needs the owner's yes, or a model takes a minute, or the machine loses power, the loop is
simply dropped from memory. Later it runs again from the top, and gets the recorded answers until it reaches the point where it was. Temporal
and Restate do this for services, with rules that programmers must keep. Here a script can't break the rules, because the language has no way
to: no clock, no random, no network. A program can, so each request is compared with the recorded one, and a difference ends the turn with
words that say where.

So a loop that waits a week for an answer costs nothing for a week.

## How it is kept small

- **Four sizes, each with its own budget:** the smallest embedded agent (`tiny`, the C library), the standard program with no parts, the flagship
  assistant, and one with fifty parts on. `make gate` compares each with a fixed baseline, commit `fbd3f19`, and fails.
- **Features go into parts, not into the program.** The flagship is the standard program with a folder of parts and skills. That keeps the
  promise honest: what we build, others can.
- **No part, no cost.** With no parts the moments are one comparison. A replaced component must not run at all, and a test counts that.
- **Money before milliseconds.** Request bytes are gated like program bytes. Tools of parts are shown only where they are on.

## What I doubt

- *JavaScript without `async`, classes or packages may disappoint.* The errors must say what to do instead, and a part that outgrows it becomes
  a program with the same words. If the second consumer needs a feature of the language, it is added.
- *Seven moments may be too few.* Then a consumer will show it. Adding one is easy; taking one away isn't.
- *Replaying a loop costs time in the square of its steps.* At tens of µs a step this shows only after thousands. It gets measured.
- *Blood is a pre-alpha language.* It has held so far. Everything that can be a part doesn't depend on it.
- *A small world.* Hermes has 3,300 plugins. We have MCP, `SKILL.md`, and a tool that takes a minute to write. That may not be enough.

## The consumers

They prove the seams, stay as tests, and use only what is public:

| Consumer | What it does differently |
| --- | --- |
| Embedded | one agent inside a Python program, through the C library, with no host and no broker |
| Assistant | the flagship: one long life, routines, memory, skills, web, delegation, goals and a calendar as parts |
| Coder | works on a repository, runs tests before it may stop, has its change reviewed by a second agent |
| Teammate | lives in Agent Workspace, with its tasks, threads and permissions |
| Reader | never sees its history: its loop writes programs that search and combine it, so its context stays the same size for ever |
| Crew | a loop that splits work over several agents, compares what they found and settles it |

[consumers/README.md](../consumers/README.md) says how to use each, and what each has been tried with.

## The order

Measure first (the gate). Then the ground: parts, carriers, grants, commands. Then the first consumer that breaks it, and back. The flagship's
features come as parts, and whatever they can't do goes into the ground. Intelligence is tested on new questions made for this phase, with a
paid model where only that can tell, for at most ten dollars in all.

## What came of it

Added on 25 December 2026. The plan above is as it was.

- **The seven things a part can do at a moment** became six and `recall`. `event`, only watching, went out: whoever wants to watch opens the socket.
- **Channels and providers aren't parts.** A channel is a program of its own on the socket, and a provider is a few lines in `broker.settings`. Both came out simpler that way, and neither needed more rights than a guest has.
- **The gate** has no configuration with fifty parts, as was planned, but one with five and one with the assistant's.
- *JavaScript without `async` and packages:* enough for every part in `packs/` and for the loops of the coder, the reader and the crew. The browser, `todo` and `research` are programs, as foreseen.
- *Seven moments may be too few:* none of the seven consumers needed another.
- *Replaying a loop costs time in the square of its steps:* yes. 10 steps take 0.25 ms each, 100 take 0.4, 800 take 2.2, which is 1.8 seconds in all. With a model in the loop nobody will see it. A loop of
  thousands of steps should hand out its work in jobs.
- *Blood is a pre-alpha language:* it held. What it cost is in [limits](limits.md).
- *A small world:* that hasn't changed.
- **Whether anybody would choose it** can't be shown from here. What can: [as good as four others with the same model, and cheaper than three of them](evidence.md#measured-with-a-real-model).
