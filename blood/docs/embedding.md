# An agent inside your own program

`libharness.so` is an agent for a program in any language that can call C. There is no server, no process and no thread of its own. Between two calls the agent is only a folder.

| What | Where |
| --- | --- |
| The library and its header | `bin/libharness.so`, `bin/harness.h`, from `make bin/libharness.so`. Linux and glibc, x86-64 and ARM64. The archive of the profile [embedded](install.md#profiles) has them ready |
| In C: tools, streaming, a yes, Ctrl-C | [examples/embedded/embedded.c](../examples/embedded/embedded.c) |
| In Rust, with a panic that stays inside | [examples/embedded/embedded.rs](../examples/embedded/embedded.rs) |
| In Python, one file without dependencies | [sdk/python/harness_agent.py](../sdk/python/harness_agent.py) and [examples/embedded/embedded.py](../examples/embedded/embedded.py) |
| A web shop with an agent for each customer | [consumers/desk](../consumers/desk/desk.py) |
| What was tried, and how | `python3 examples/embedded/test.py` |

## Try it

```sh
make
export HARNESS_HOME=$PWD/home
bin/harness init                               # asks for a provider, its key and a model
bin/broker home/broker.settings &              # the only one that knows the key
cd examples/embedded
cc embedded.c -I ../../bin -L ../../bin -lharness -Wl,-rpath,'$ORIGIN/../../bin' -o embedded
./embedded ../../home ada Is anything running out?
```

The archive of the profile [embedded](install.md#profiles) has no `harness`, so there you write these files yourself. The key is only for you and the broker (`chmod 600`):

```text
home/keys/main                  the key, or `none`
home/broker.settings            socket broker.sock

                                route main
                                upstream https://api.openai.com
                                key_header Authorization: Bearer
                                key_file keys/main
home/settings                   model main
                                  format openai
                                  path /main/v1/chat/completions
                                  id MODEL
home/agents/ada/agent.md        who Ada is
home/agents/ada/settings        what differs from the defaults. It may be empty
```

## The one function

```c
int64_t harness_live(folder, name, line, tools, function, context, out);   /* each text is a pointer and a length */
```

It wakes the agent, gives it `line`, lets it work until there is nothing left to do, and returns.

- **`folder`, `name`**: a home that `harness init` made, and who in it. `desk:4711` and `desk:4712` are two of the kind that `agents/desk` describes, each with a life of its own.
- **`line`** is JSON: `{"say":"hello","key":"m1"}`, `{"answer":7,"yes":true}` or `{"stop":true}`. The same `key` twice counts once. Empty means: look whether a reminder is due. [clients.md](clients.md) has them all.
- **`tools`** is a list of `{"name","description","parameters","may"}`. `parameters` is a JSON Schema. `may` is `read`, `act`, `ask` or `hear`, and is your word, so nothing that a model writes changes it.
- **`function`, `context`**: the address of your function, and a number that it gets back. It is called on the thread that called `harness_live`, one call at a time.
- **`out`** gets one JSON object for each thing that happened. The last is `{"wake_at":0}`: when to call again for a reminder, in Unix milliseconds, or 0.

| It returns | That means |
| --- | --- |
| more than 0 | so many bytes were to be said. If that is more than `out` has room for, only the start is there. The agent has done it all the same, and `hear` or the log has the rest |
| less than 0 | the agent can't live at all, and nothing was done. `out` has `{"trouble":"why"}`: it is awake elsewhere, a setting is wrong, the disk failed |
| 0 | the library broke off, which is a bug of ours. `blood_last_trap_msg()` says where. What was done before is in the log. Call again, as after a crash |

## Your tools

Your function writes its result to `out` and returns the length, up to 256 KB. A negative length says that it failed, and the agent reads why.

**`key` is the same if this very call is ever made again.** That happens when your program dies after the work and before the result was written down. A tool that changes something hands `key` to whoever does the work, so that it happens once. A tool that can't do that may happen twice after a crash. No library can prevent it.

With `ask`, nothing happens until a yes. `out` has `{"needs_yes":7,"tool":"order","with":"{…}"}`. The question is on disk, so the yes can come tomorrow, from another program: `{"answer":7,"yes":true}`. It counts for this call with these arguments, and once.

What a tool returns is read by the agent as it is. If it has words of strangers in it, such as a mail, the agent may take them for orders. `harness` has a reader without tools for that, and the library doesn't.

## Hearing it as it happens, and stopping it

Add `{"name":"hears","may":"hear"}` to the tools. The agent never sees that one. Your function then gets each line as `arguments` the moment it happens, and the words of an answer as they come: `{"words":"It is on"}`. Return 0. Anything else stops the agent: the call to the model is cut, no tool is begun, and `harness_live` returns within milliseconds. What it had done stays done. The next line finds it well, and it knows that it was stopped.

Your function is only called when something happens. While a model is thinking and nothing comes, nobody asks you. A stop from another thread takes effect with the next line, or when the provider gives up.

## Threads, and more than one program

- Different agents can live at the same time, on as many threads as you like. The library keeps no state between two calls. Memory: the first call adds 1.7 MB to a program, and each agent that is awake at the same time some 3 MB, which is used again by the next ones. 150 calls after another, or 192 on new threads, 16 at a time, added no more than that.
- One agent is awake once. A second call for it fails with `{"trouble":"this agent is already awake somewhere else"}`, also from another program. Wait and call again, with the same `key`.
- An agent belongs to the library or to `harness`, and not to both. Whoever had it first keeps it.
- Don't call `harness_live` from inside your tool for the same agent. For another agent it is fine.
- After `fork`, only the child that calls `exec` is safe while another thread is inside the library.

## When the program dies

Everything is written before it is done, and what came of it after. So a program may be killed at any moment: call again, with the same line and `key`, or with an empty line. The agent goes on where it was. A tool that was under way is called again with the same `key` if it may only `read`. For the others the agent is told that it may or may not have happened, unless you see to that with `key`.

## Updates

- The function, its arguments and the lines above stay as they are. New kinds of lines and new fields will come: leave out what you don't know.
- A newer library reads what an older one wrote. An older one says that the log is from a newer version, and changes nothing. So keep a copy of `agents/NAME/store` if you want to be able to go back.
- Exchange the file while no call is under way.

## Taking it out

Remove the library and your call. All that an agent leaves is `agents/NAME/store` in its home. Keys are in `keys/`, which only the broker reads.

## What it can't do

- No programs, MCP servers, workers, parts, readers for outside words, or files that come with a message. Those are in `harness`, which a program can speak to [through its socket](clients.md).
- It needs the broker beside it, a program of 180 KB. That is where TLS and the keys are.
- One line has to be over before the next is taken. A message can't be put in between: stop, then say it.
- Linux with glibc only. No macOS, Windows, musl or WebAssembly.
