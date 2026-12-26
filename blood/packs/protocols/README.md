# Protocols of others

Five small programs. Each lets something that you have already talk with your agents, and none of them changes the harness. An installation without them has nothing of this in it.

| You have | Use | Speaks |
| --- | --- | --- |
| an editor such as Zed | `editor.py` | Agent Client Protocol, version 1, over its input and output |
| a program or library made for a model's API | `api.py` | OpenAI's chat completions and responses, and Anthropic's messages |
| an agent of somebody else that wants to write to yours | `peer.py` | Agent2Agent, version 1.0, over JSON-RPC |
| a program or agent that takes tools, such as another assistant on this machine | `mcp_server.py` | Model Context Protocol, over its input and output |
| an agent of somebody else that yours should write to | `parts/colleague.js` | Agent2Agent, version 1.0 |

They need Python 3.9 or later, a harness that is running (`harness up`), and nothing else.

## In an editor

For Zed, in its settings:

```json
"agent_servers": { "Ada": { "command": "python3", "args": ["/path/to/packs/protocols/editor.py", "ada"], "env": { "HARNESS_HOME": "/home/you/.harness" } } }
```

`env` is only needed if your home isn't `~/.harness`. I haven't tried it in Zed itself, only with the protocol's own Python library.

- **A session is an agent, and so it doesn't start empty.** She remembers you from yesterday, and from the phone.
- What needs your yes is asked in the editor. If you close the question there, it stays open elsewhere.
- She works in her own work area, with her own permissions. If the folder that is open in the editor isn't in it, the first line says so. `files /path/to/project` in her settings makes it hers.
- Leave the name out, and it is the agent whose work area the open folder is in, or else the first one.
- The editor's own MCP servers aren't used. A project could bring some that you never saw.

## As a model

```sh
packs/protocols/api.py          # http://127.0.0.1:8317/v1, with the key in ~/.harness/api.key
```

The name of the model is the name of the agent. Streaming works, and pictures too.

- **She has her own memory.** Of what a program sends, only the newest words of yours are said to her. The history that comes with it isn't, since she was there. So a program that changes the history, or tries an answer again, doesn't get what it expects.
- **`system` texts and settings such as `temperature` change nothing, and nothing tells the program so.** Tools that it brings are refused with a reason.
- One question at a time for each agent. A second one gets 409.
- If something breaks after she has heard it, the answer is 422, so that libraries don't say it twice.
- The numbers of tokens are 0. What she costs is in `harness usage`.
- Whoever has the key is you, with everything that you may do. It listens on this machine only and turns away pages in a browser.

Some chat programs ask a "model" for a title behind your back. That would be said to her as well, so switch it off there.

## An agent of somebody else

```sh
packs/protocols/peer.py new bo      # shows a key, once, for whoever has that agent
packs/protocols/peer.py --url https://ada.example.com
```

It listens on this machine, port 8318, and something in front of it has to do TLS.

**It is a stranger until you say otherwise.** Without `strangers 5` in the file `people` nothing it says is read. With it, a reader without tools goes first, and each answer needs your yes. If you know whose agent it is, say so, and it is heard like that person:

```text
person Bo's agent
account a2a:bo
```

- Each message is a task, and the answer its result. One is open at a time.
- A message that is sent again, with the same id, is the same task. It is heard once, also when everything was killed in between.
- After six hours without an answer a task counts as failed. She may have nothing to say. If you say yes to an answer after that, it still goes to the task that it answers, and to no other.
- She can't write to it by herself through this, and files don't go out. There is no streaming, nothing is pushed, and it can't cancel: only you can stop her.

For the other way, `parts/colleague.js` gives her two tools: one that writes, and one that looks for an answer later. Each message needs your yes, the key stays with the broker, and what comes back goes to a reader first. The file says at its top how to set it up.

## As a tool

```json
"mcpServers": { "ada": { "command": "python3", "args": ["/path/to/packs/protocols/mcp_server.py", "claude", "ada"], "env": { "HARNESS_HOME": "/home/you/.harness" } } }
```

Most programs that take MCP servers want something like this. The first name, here `claude`, is what you call the one who asks. The second is the agent, and can be left out if there is only one. The program that asks starts it, so there is nothing to keep running and no port.

It has two tools. `ask` says something and waits up to 45 seconds for the answer. If there is none by then it gives a number, and `answer` looks for it later, also after a restart and for 30 days.

**Who asks is somebody of their own, and never you.** Say who in the file `people`, or nobody reads what it says:

```text
person Claude on my desk
account mcp:claude
```

- What a stranger would say goes to a reader first, and the answer needs your yes (`strangers 5`). With the lines above it is heard as that person is.
- It doesn't start if you put that account under `person owner`, and takes nothing more if you do so while it runs. A program reads web pages and mail of others, and what it says would then be your orders.
- **The name isn't proved.** Whatever runs as you on this machine can start it under any name that is in `people`. It could also talk to the harness's socket, and be you.
- There is no tool that says yes, stops her, or shows what she does. `/stop` from there is only a word.
- **What she says is an answer, and not an order.** It can repeat what a page or a stranger wrote to her, and nothing marks where. The description of `ask` says so to the program, which may or may not mind it. If it can do things by itself, let it ask you before it does what she says.
- Each question is a turn of hers, and costs what a turn costs. After 30 in an hour (`turns_per_hour`) the next one waits. You are still answered then.
- One question at a time for each name. The same words again, while one is open, are the same question. So a client that gave up and asks again isn't heard twice. If the answer came while nobody waited for it, the same words bring that answer, for an hour. Once a client has had its answer, the same words are a new question.
- After six hours without an answer it says so. Files don't go either way, and she can't write to it by herself.
- If the harness isn't running, the question is kept, and she gets it when `answer` is asked, or the same is asked again, once it runs.
- `wait 20` in `channels/mcp/settings` is for clients that give up sooner than after a minute.

It speaks the version of 2026-07-28, where every request stands for itself, and those from 2024-11-05 to 2025-11-25 with their greeting at the start. It has no resources, no prompts, no progress and no tasks of the protocol's own. Several requests in one line are refused, though the version of 2025-03-26, and only that one, wants them taken. A line can have 4 million letters.

## What was tried

`python3 packs/protocols/test.py`, with a harness and a pretend model. The other side is written there. With `PROTOCOLS_REAL` it is also what the makers of the protocols give out:

| Library | Version | Tried |
| --- | --- | --- |
| `agent-client-protocol` for Python | 1.1.0 | opening, talking, a tool, loading a session |
| `openai` | 3.76.1 | chat and responses, whole and streamed |
| `anthropic` | 2.25.0 | messages, whole and streamed |
| `mcp` | 2.4.1 | both ways to begin, the list of tools, a question, its answer again |
| `a2a-sdk` | 1.4.1 | the card, a message, its task |

`python3 packs/protocols/controls.py` breaks `mcp_server.py` in one place at a time, and a test has to notice.

No editor, no other chat program and no program that takes MCP servers was tried, and no agent of another make. One test has two harnesses with different owners, whose agents write to each other.

## Taking it away

Stop the program and delete `api.key`, or the folder `channels/a2a` for `peer.py`, or `channels/mcp` for `mcp_server.py`. For the part: `harness part remove colleague`.
