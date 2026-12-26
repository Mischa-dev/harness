# Protocols of others

Four small programs. Each lets something that you have already talk with your agents, and none of them changes the harness. An installation without them has nothing of this in it.

| You have | Use | Speaks |
| --- | --- | --- |
| an editor such as Zed | `editor.py` | Agent Client Protocol, version 1, over its input and output |
| a program or library made for a model's API | `api.py` | OpenAI's chat completions and responses, and Anthropic's messages |
| an agent of somebody else that wants to write to yours | `peer.py` | Agent2Agent, version 1.0, over JSON-RPC |
| an agent of somebody else that yours should write to | `parts/colleague.js` | the same |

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

## What was tried

`python3 packs/protocols/test.py`, with a harness and a pretend model. The other side is written there. With `PROTOCOLS_REAL` it is also what the makers of the protocols give out:

| Library | Version | Tried |
| --- | --- | --- |
| `agent-client-protocol` for Python | 1.1.0 | opening, talking, a tool, loading a session |
| `openai` | 3.76.1 | chat and responses, whole and streamed |
| `anthropic` | 2.25.0 | messages, whole and streamed |
| `a2a-sdk` | 1.4.1 | the card, a message, its task |

No editor and no other chat program was tried, and no agent of another make. One test has two harnesses with different owners, whose agents write to each other.

## Taking it away

Stop the program and delete `api.key`, or the folder `channels/a2a` for `peer.py`. For the part: `harness part remove colleague`.
