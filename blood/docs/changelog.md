# What changed, day by day

Only what somebody who uses or builds on Harness would notice, newest first. The whole story, with what went wrong, is in [the journal](journal.md), and where the work stands in [WORK.md](../WORK.md). Nothing here is released yet: it is all on the branch `claude/blood-phase-2`.

## 2 January 2027

The first evening with a real model, on a real server. [docs/t3os.md](t3os.md) is how it was set up.

**New**
- `harness web tailnet`: the page for its owner on any of their machines, behind `tailscale serve`. It believes only root on a socket of its own, and only one login. `harness service install` starts it.
- `harness init anthropic=ADDRESS MODEL`: a proxy of your own that speaks like Anthropic.
- The part `packs/research/parts/web.js` looks things up with Claude's web search, without another account. What it costs counts towards the daily limit.
- The profile `personal` has `harness-prove`, so a line `must` works there.

**Better**
- An agent answers the one it talks with. Before, a small model sent its owner a message and then told them that it had.
- It never guesses from a name whether somebody is a he or a she.
- `harness check` says when a line `must` can't be looked at, because the program for it isn't there.
- `harness ask --help` shows the help. Before, it waited for more on its input.

**Mended**
- In a long turn with Claude, putting older results away made Anthropic refuse the next request, because its thoughts are tied to all that was before them. The agent got over it, and after the second time it kept no more thoughts in that conversation. Now it lets go of only those that no longer fit, before anybody refuses them.
- A backup left out the library of the pack `research`. Now it comes along. A browser that is signed in somewhere only comes with `--with-keys`.
- The page: "You haven't talked yet" stayed after the first message, words that were meant for the model stood under a new reminder, and a message sent in the moment of a reconnect was there only after the page was loaded again.

## 28 December 2026

**New**
- A reminder can come every second day, every three weeks or every two hours, and end on a day: "every second day until Friday". Before, an agent had to work out the days by itself, and got some of them wrong.
- `proof/false_success.py` says of any build whether it still calls four pieces of unfinished work done.
- Groups on Telegram: `harness phone pair --place Garden`. Whoever is in the group can write there, and what you ask in private is still answered in private.
- The morning overview can have your calendar and your mail in it.
- `harness desk` shows where each agent came from, what an update would change, and shelves to add parts from. Every new right is asked for by itself, and nothing is ticked beforehand.
- A part can show something: numbers, a table, a list and buttons, in the terminal chat and in `harness desk`.
- `harness proof ada diff` and `restore`: the best attempt at a piece of work that didn't pass, kept until one does.
- `checks/agents` looks at agents in a repository before they are merged, and `nix/module.nix` runs Harness as a service on NixOS. That was tried in an emulator only.
- `never TOOL` in the settings takes a tool away from an agent.

**Better**
- **An agent remembers yesterday.** It kept 1,200 bytes of the last talk overnight and keeps 12,000 now. It is told the dates of the coming seven days, and what was called off. In tasks over several days it finishes 35 of 40, and before 20. `keep 1200` in its settings is as it was.
- `remind` says how many days off a reminder is.
- What a tool answers is written down by its reader more exactly, and short answers come whole.
- Two reminders for two people at the same time are no longer taken for one that was set twice.
- An agent that sets a message for somebody is shown what they will get, word for word, and told how to set something that it has to do itself.
- Sums are done by a program and no longer by eye. On tasks with damaged tables that was the difference between right and wrong ([how we know](interference.md)).
- A short file that an agent asks about is shown to it as it is. Before, a second model read it and only its answer came back.

**Mended**
- **`ask write edit` on one line asked for neither.** It was read as the name of one tool that isn't there. Now it is an error, and the agent doesn't start until each is on a line of its own. Look at your `ask` lines.
- **A site opens again after one of its pages hung, whatever Chromium does.** The stuck page is ended first, as before. If nothing says that it ended, the browser is closed and started anew. Before, the site could stay shut for half a minute at each try.
- **A channel can't read its settings half saved any more.** An editor empties a file before it writes it. A channel that looked just then had no daily limit, asked under no account, or took you for a stranger. It hit channels in Python: the packs for messengers, and any made with `harness_channel.py`. Take the pack or the file again if you copied it.
- **When your account with a provider is out of money or at its spend limit, you hear of it.** Harness took that for a busy provider, went on trying, and said nothing. If the agent has a second model, that one answers.
- `/stop@your_bot please` in a group didn't stop anything: the agent got the word "please". Whatever follows `/stop` now, it stops.
- A yes in `harness desk` could count for a newer version of a part that said the same about itself. Now it counts only for the files that you were asked about.
- `harness proof ada restore` wrote over a file that you had named `aside` or `secret` since, and over what somebody changed while it ran.
- `checks/agents` let an agent through that had copied the `id` of a more powerful one. If you copied `check.yml`, copy it again: it looked at the last commit of a push only.
- On NixOS, a right that you took out of `give` stayed for as long as the agent's source couldn't be reached.
- Many long results at once could stop an agent for good, because no request with them was ever small enough. Now each is cut to how it begins.
- A request could be counted too small before it went out, by a quarter for plain prose. Pictures and long plans weren't counted at all when it was decided whether a request costs the higher price.
- What several people wrote while an agent was busy could be lost if its owner broke in.
- A guard against doing something too early held back a letter that had a day of its own.
- When two people had asked in a group and the owner broke in from elsewhere, only the later of the two was brought up again. Now both are, each with their name.
- What the owner asked for in a group didn't count as theirs: a reminder for half past eleven at night came in the morning, and "only your owner can call it off" was said to the owner.
- `never` with a tool of an MCP server, and `ask` with one that only reads, had no effect once a server had so many tools that they are looked up. And an agent with `never run` could still have a program run by a `must` line for its worker.
- "Every 1440 minutes" was quietly made every 1000. What can't be set is refused now.
- `harness reminders NAME resume KEY` said that something comes again whose last day was over.
- After a page hung, a browser on a small machine could stay stuck for the next site.
- The benchmark lets nobody think more than its plan says. In the held-out run of 27 December the plain loop did, so what was said about it is withdrawn.

## 27 December 2026

**New**
- `harness update` puts newer programs beside the old ones, tries them on your agents, and goes back by itself if they don't start or answer.
- `harness server add` connects an MCP server that somebody else made. `harness skill add` takes a skill, and says first what it needs that isn't there.
- `reach` in the settings lets the programs an agent runs get to named hosts, and to nobody else.
- A reminder says its next two times back to you, so a misheard one is noticed.
- An agent that looks around by itself is now told that nobody asked and that it should mostly leave it. Before, it saw only the time.

**Better**
- Built with Blood 0.0.24. A turn takes 8% fewer instructions. Four small programs grew by up to 10%, which is over their limits.
- A turn in a life of 3,000 messages costs less than a third of before, and a million messages are searched in 3 ms.
- Claude models that refuse their own earlier thoughts are asked again without them. Long requests count at their higher price.

**Mended**
- A right that you take away counts from the next call on. Before, up to half of the calls right after it still went by the old settings.
- A damaged first record no longer costs the newest file of the store.
- A request that reads a lot at once can't go past the daily limit any more.
- The broker no longer says that the provider is away when it had only run out of files.

## 26 December 2026

**New**
- Work counts as `verified` only when the harness has checked it. You write what has to hold as `must` lines.
- Agents as files in Git: `harness agent plan`, `apply`, `update` and `rollback`, with a lock file, and a yes for each right that is new.
- `harness sign in` for Google, Microsoft, GitHub and MCP servers, and their calendars and mail behind it. So far only against pretended ones.
- Shelves of parts: search, install at a fixed version, update, go back, remove.
- WhatsApp, Signal, Slack, Discord, Matrix, text messages and Google Chat, against pretended services.
- `harness desk`, a page for everything your agents did, know and wait for.
- Packs for research, coding, office, learning, teams, voice, execution and operations, and six profiles to begin with.
- Every promise about safety has a number, says how it is held, and is checked in CI.

**Mended**
- What reviewers found in shelves, parts, imports, signing in, the messengers and the page, each with a test that fails without its repair.
