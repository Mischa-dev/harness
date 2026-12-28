# Servers and skills of somebody else

Two things that are out there in large numbers: programs that offer tools by the Model Context Protocol (MCP), and skills, which are folders with a `SKILL.md`. Both were mostly written for other agents.

## A server in one command

Its README says how it is started, or shows a piece of JSON. Either is enough:

```sh
harness server add time -- uvx mcp-server-time
harness server add files --change ~/notes -- npx -y @modelcontextprotocol/server-filesystem /home/you/notes
harness server add shop https://mcp.example.com/mcp
harness server add README.json            # the "mcpServers" in it. - reads them from the terminal
```

You see what it will be able to do, and say yes. It is started once, and you see its tools, every word that the agent would read. Those are the words of a stranger, and it says so. Then you say which of them the agent gets, which of these only look at something, and which may act without asking. **What you don't name asks for a yes each time.** Enter gives none, and a no at any question leaves everything as it was.

```text
time is a program that somebody else made, called mcp-server-time at PyPI. It is fetched once, without running anything of it, and stays as it is then.

  runs      uvx mcp-server-time
  sees      the programs of this machine
  changes   a folder of its own, which it knows as /own
  reaches   nothing. If it has to ask others, say --network
```

| | |
| --- | --- |
| `--to AGENT` | who gets it, if there are more than one |
| `--see PATH` | it can read this too. What its command names, it can read anyway |
| `--change PATH` | it can change this |
| `--network` | it can reach other machines, this one and those next to it |
| `--env NAME=VALUE` | a variable. `--env NAME` hands over the value from where you typed `harness start` |
| `--key`, `--header NAME` | the address wants a key. You are asked for it, and only the broker has it |
| `--outside` | not in the sandbox. It can do all that you can |

`harness server list` shows them. `harness server remove NAME` takes one away, with its key and its folder.

**Where it runs.** In the same sandbox as programs of the agent, with a folder of its own in `served/NAME/own` and nothing else that is yours. `npx` and `uvx` would fetch a package anew whenever they like. Here npm or uv fetches it once into `served/NAME/code`, without install scripts and without building anything, and that version stays. To have a newer one, remove it and add it again.

**Keys.** A program of somebody else gets none. A README that puts one into `env` or behind an option is refused, and the key isn't said again or written anywhere. It names three ways on: an address, where the broker adds the key to each request, or [a sign-in](signin.md), which begins by itself if the address wants one, or [a part](parts.md) of a few lines. If the program is to have the key all the same, `--env NAME` hands it over from your own environment, and it is still written down nowhere.

**When its tools change.** The words of a tool were agreed to with the tool. If they change, or its inputs do, nobody can use it, and a new tool is given to nobody. A running harness looks when it connects, when the server says that something changed, and before a use if its list is older than 10 minutes. `harness server test NAME` shows what is new or other and asks you about exactly that.

What it writes is in `servers`, for you to read and change: [settings](settings.md#servers).

### Which ones were tried

All on 27 December 2026, on Linux, each by one command and in the sandbox, with no account. The last column is a call by a pretended model.

| Server | Tools | What it needed | A call |
| --- | --- | --- | --- |
| `@modelcontextprotocol/server-everything` 1.0.0 | 13 | nothing | adds 2 and 3 |
| `@modelcontextprotocol/server-filesystem` 1.0.0 | 14 | the folder. `--change FOLDER` to write in it | reads, writes |
| `@modelcontextprotocol/server-memory` 1.0.0 | 9 | `--env MEMORY_FILE_PATH=/own/memory.jsonl`, or it can't write | works |
| `@modelcontextprotocol/server-sequential-thinking` 1.0.0 | 1 | nothing | works |
| `mcp-server-time` 2026.12.25 | 3 | nothing | works |
| `mcp-server-fetch` 2026.12.25 | 1 | `--network` | gets a page |
| `mcp-server-git` 2026.12.25 | 15 | the repository | reads the log |
| `arxiv-mcp-server` 0.8.3 | 19 | `--network`, `--storage-path /own/papers` | lists its papers |
| `excel-mcp-server` 2.6.1 | 46 | nothing | makes a file in `/own` |
| `markitdown-mcp` 0.0.1a7 | 1 | nothing, and 358 MB | turns a text |
| `duckduckgo-mcp-server` 0.8.0 | 3 | `--network` | "no results", since that host was out of reach here |
| `@playwright/mcp` 0.0.88, `chrome-devtools-mcp` 1.17.0, `@modelcontextprotocol/server-puppeteer` 2025.5.12 | 24, 38, 7 | Chrome, which wasn't here | none worked |
| `@upstash/context7-mcp` 4.9.20, `docfork` 2.2.5 | 2, 2 | `--network` | not tried |
| `@modelcontextprotocol/server-github` 2025.4.8, `@notionhq/notion-mcp-server` 2.7.0 | 26, 24 | start without a token, and are of no use without one | not tried |
| `mcp-server-sqlite` | | breaks by itself at the start, so it is refused | |

Never tried: a real address with a key or a sign-in. That was played with a server of our own.

## A skill that was written for another agent

```sh
harness skill check https://github.com/anthropics/skills/tree/main/skills/xlsx
harness skill add https://github.com/anthropics/skills/tree/main/skills/xlsx
harness skill remove xlsx
```

`PLACE` is that, a folder, or `ADDRESS//FOLDER at REVISION` as everywhere else. Nothing in it runs. What it needs is read from its words and its programs: programs, packages, keys, other machines, other skills, tools by the names of other agents, its `allowed-tools`. Each comes with the file that it was found in:

```text
It needs this, and that is here
  lsof, systemctl, lsblk

Without this it gets stuck
  openclaw (SKILL.md)
    is the program of another agent, with settings and keys of its own
```

If something is missing that it gets stuck without, `add` changes nothing, and `check` ends with 1. `--anyway` takes it all the same. What it also speaks of, once or in an example, is a second list. `add` shows all its words before you say yes, since the agent will do what they say.

Places that others fill in are filled in here too when the agent reads it: `${CLAUDE_SKILL_DIR}`, `${HERMES_SKILL_DIR}`, `{baseDir}`, and `~/.claude/skills/NAME` and its like. `$ARGUMENTS` and `` !`command` `` stay as they are, and `check` says so.

**It is a guess from words.** It was tried on all 287 skills of eight public repositories (Anthropic, OpenAI, Vercel, Hugging Face, Trail of Bits, Superpowers, Hermes, OpenClaw), for an agent with every program of one Linux machine and no network. 121 had nothing missing for sure, and 166 were refused. How often that is right was looked at by reading 40 of them first and then comparing:

| | Verdict was right | What was wrong |
| --- | --- | --- |
| 24, before the rules were mended with them | 17 | six should have been refused and weren't, one the other way |
| 16 others, after that | 14 | both should have been refused: one needs `uv`, one the conversations of another agent |

Scripts of 14 that it lets pass were also started in the sandbox, by a pretended model through the tool `run`. 13 ran: a workbook got its formulas computed, a notebook and a plugin were written, and of most others only their help or their own tests ran. One wants a file of OpenClaw that isn't in its folder, which wasn't noticed.

What it can't see: a program that a script starts by itself. The one for workbooks needs LibreOffice, which was here, and `check` says nothing about it. No real model has used any of these skills yet.
