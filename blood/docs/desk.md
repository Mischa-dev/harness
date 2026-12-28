# Everything in a browser

`harness desk` shows all of a home in a browser on the same machine: what waits for you, each agent with its talk, work, plans, notes, skills, files, log, costs, parts and settings, and what is wrong. It is a program of its own, `harness-desk`. Nobody needs it. Without it everything can be done in a terminal, and `harness web` stays the small page for talking.

```console
$ harness desk
Open this in your browser:

  http://127.0.0.1:8793/2c1f…

It works once. Enter makes another one. Ctrl-c ends the page, and the agents go on.
```
 `harness desk 9000` takes another port.

On a machine without a screen, take the port along with ssh, and open the address on your own: `ssh -L 8793:127.0.0.1:8793 you@there`.

## What is where

| Page | What it is for |
| --- | --- |
| Inbox | All questions of all agents, each with everything that the call was given. Checks that are yours to judge, agents that are paused or have a mistake in their settings, and what was refused lately |
| Get and update agents | Where each agent came from and which version it is, what it asked for and didn't get, and what it can go back to. Get one from a folder or a repository, make one, put one away |
| Get parts | What is on your [shelves](parts.md#a-shelf), and which shelves you have |
| Usage | Dollars by day, by model and by agent, as bars and as tables |
| Models | The models there are, who uses them, and the file `settings` |
| Health | Whether harness and broker run, what is wrong with whom, the last backup, `harness check`, `harness doctor`, the end of the log |

And for each agent:

| Page | |
| --- | --- |
| Conversation | As it is written. Files go along, by the button, dropped or pasted. `/` shows the commands |
| Work | What it does, whom it has hired, what was found when its work was checked. Its last changes to files can be taken back |
| Plans | What comes when, and how it went the last time. Pause, take away, add |
| Memory | Notes. Change and forget them |
| Skills | What it has learned, and how each skill that it wrote came about |
| Files | The folder it works in, and what was sent and handed over |
| Log | All that happened, by words and by kind |
| Usage | As above, for this one |
| Parts | What was added, what it may do, on and off. A newer one, the one before, or none. What its parts [show](parts.md#something-to-look-at) |
| Settings | `settings`, `agent.md` and its skills |

Each page has an address that can be kept. After a new start of `harness desk` a browser has to be let in again, and then the old addresses go on working.

`?` lists the keys. One switch there turns those of a single letter off. No key says yes to a question by itself: that takes the button.

## Agents and parts

"Get and update agents" does what [`harness agent`](agents.md) does, with the same plans. "Look for an update" shows first what the new version asks for and doesn't have now. Nothing there is ticked. You tick what it should get, and the page asks once more with exactly that. It hands back the mark of the plan that you saw. If anything has changed since, the agent, the repository or the plan, nothing is done, and the page says so.

"Put it away" ends all that an agent does and keeps all that it knows. "Bring back" gets it again. Nothing here erases a life.

"Get parts" does the same for [shelves](parts.md#a-shelf). "Look at it" shows what a part would do before anything of it runs. If a part needs another one, each has a question of its own. A yes is for the files that were there when you were asked. If there are others by then, nothing is done, and the page says so.

Looking at any of this gives nothing to anybody. "Get parts" asks your shelves each time you open it, and "Look at it" may get files from where they are. The other pages ask nobody.

## Changing settings

While you write, the harness's own reader looks at the text and says which line it can't read. "Look at the changes" shows what would be different from what is there now. Only then can it be saved, and only without a mistake. If somebody else has changed the file meanwhile, you see that first. A change to `settings` is also tried with every agent, and one that would stop an agent is refused.

The file is replaced in one step. What was there before is kept in `.desk/before/` in the home, the last 40 of each file. If the home is a git repository, its commits are listed too, and each can be compared and put back. Putting back is a change like any other: you see it, and save it. The page never commits anything.

A change counts from the agent's next step on, also in the middle of a turn. A few settings need a new start of the harness, and [settings.md](settings.md) says which.

## Who may use it

Whoever has the page open can do what you can: say yes, and change what an agent may do. So:

- It only listens on this machine, at 127.0.0.1.
- The address is random and works once. What stays in the browser is a cookie that no script can read, that isn't sent from any other page, and that ends with the program.
- A request from another page, for another name or with another kind of content is refused.
- The page loads nothing from anywhere, and the browser is told to refuse everything that isn't from this program. Whatever agents, tools and strangers wrote is put in as text. What a stranger wrote has a mark. In questions, settings and parts, letters that nobody sees are spelled out.
- Another user of the same machine can't get in. A program that runs as you can: it could read the home anyway.

It never shows or changes `broker.settings`, `servers`, `people`, `channels/` or anything else that can have a secret in it. Only four kinds of files can be changed: `settings`, and of each agent `settings`, `agent.md` and `skills/…/SKILL.md`. No link is followed, neither there nor in an agent's folder. What an agent itself may not read isn't shown either. Of programs it starts `harness`, `harness-part`, `harness-agent`, `harness-shelf`, `harness-prove` and `git`, with words that are fixed in `desk/jobs.blood` and `desk/bring.blood`. What you type there is one word for the program, and never one of its options. Plans that you look at are in `.desk/plans/`, the last 20.

## What it can't do

- Erase an agent for good, rename or copy one, write a definition, add a part from a folder or an address without a shelf, add a [channel or a model](parts.md#channels-and-models), make or restore a backup, change keys. Each has a command.
- Say yes to a part of an agent and no to another part of the same line. What a definition asks for is given as a whole line or not at all.
- End the harness. It can start it, and start it again.
- Show the folder of an agent that works outside of the home. It only says where that is.
- Show what an agent changed in a repository of its own as a diff. git isn't run there, because the settings of a repository can name programs.
- Remember which parts broke before the page was opened. "What it complained about" has all of it.
- Tell you anything while no page is open. For that there are [channels](channels.md).

## For whoever changes it

`front/` has the way in, which `harness web` uses too. `desk/answer.blood` lists what the page can ask of its program, and [clients.md](clients.md) what it can ask of the harness. The script is in the files `*_page.blood`. A page is an entry in `PAGES` with a `draw`, and a word in `PLACES` or `OF`. A program that a new page needs is one more line in `run_of` or `brought`.

`python3 full/desk.py` tests it, in a browser if there is Playwright. `python3 full/desk.py world` opens one with three agents and a pretend model, to look at.

`python3 tools/desk.py` measures how it feels. The limits were written down before the first run. This is Chromium without a screen, a conversation of 1,000 turns, five starts, and a machine that had more to do than it has processors:

| | Half of the time | 95 of 100 | Limit |
| --- | --- | --- | --- |
| From asking for the page until the conversation is there | 388 ms | 445 ms | 500 ms |
| From a click until another page is there | 43 ms | 85 ms | 150 ms |
| From a key to the screen | 8 ms | 21 ms | 50 ms |
| From Enter until your words stand there | 17 ms | 30 ms | 100 ms |
| Between two pictures while it scrolls through all of it | 17 ms | 17 ms | 34 ms |
| To show 60 more things from before | 84 ms | 181 ms, and 257 once | 200 ms |
| Memory of `harness-desk` itself | 600 KB | 604 KB | 4,096 KB |
| Processor, and requests of the page, in 10 s without anybody doing anything | 0 | 0 | 0 |

The browser's own memory isn't in there. Nobody who doesn't open the page pays for any of it: it is a program of its own, and nothing else starts it.
