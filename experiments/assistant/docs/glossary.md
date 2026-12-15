# Words used here

The words the pages, the settings and the dashboard use, each in a sentence or two. In alphabetical order.

**Approval.** One exact action that waits for your yes: a card that shows the command or the call, word for word, and why it asks. Your yes is good for that action once. With full power, cards come only from the rules you added and, if you switched it on, the outside-text guard; under `careful` they are common.

**Area.** A part of your life or work the assistant looks after, such as a project or the household paperwork. Each is one file in the home's `areas/` folder: the folders that belong to it, whether it may write there, and your direction in your own words. The assistant reads these and cannot change them.

**Careful.** The built-in preset that makes the assistant ask before it acts: every command with an effect, every write outside its own folders and every connected tool waits for your yes until a rule allows it, and deleting, pushing, sending and paying always ask. It was the default before version 0.5. `assistant setup --power careful` or `assistant preset add careful`.

**Card.** Anything that waits for your answer: an approval, a question, an idea, or a card a part puts up (prepared work, a handoff). Cards look the same on the dashboard, in Telegram and in the terminal.

**Channel.** A way the assistant reaches you besides the dashboard: Telegram, a push notification, a webhook, Discord, Slack, a desktop notification.

**Code agent.** A coding agent program on your machine that the assistant hands a programming job to, the way you would: it gives the agent a folder and a task, the agent works there, and the assistant reads what it did and reports. See [agents.md](agents.md).

**Engine.** The thing that runs the model loop: sends the prompt, lets the model call tools, returns the answer. The one that ships is Pi. An extension can register another.

**Extension.** A code file of your own in the home's `extensions/` folder. It is handed the registry when the assistant starts and can add a tool, a channel, a command, a hook and more. See [extending.md](extending.md).

**Full power.** How the assistant works out of the box since version 0.5, and since 0.6 with no asks at all: it runs commands, writes files, uses the network and your accounts, sends messages and changes its own setup without asking, the way you would yourself, also after reading someone else's text. What still holds refuses rather than asks: secrets used and never read, other people's homes, its own rules, and its setup closed to a turn that read outside content. See [security.md](security.md).

**Grant.** A yes you gave after the turn that asked had already moved on. It is kept for that exact call, and the assistant is woken to run it. It is used once, and it lapses if nobody uses it.

**Handoff.** Two different things share the word. The *handoff note* (`state/handoff.md`) is what the assistant writes to itself in the evening so tomorrow's conversation starts where today's ended. A *handoff* between people is a request one person's assistant passes to another person's assistant in the same household, after both people said yes. See [household.md](household.md).

**Home.** The folder that holds one assistant: its settings, rules, prompts, memory, workspace and database. `~/.assistant` unless you choose another. One home serves one person.

**Hook.** Also two things. A *webhook* is an address (`/hook/<name>`) a service outside posts to when something happens; see [hooks.md](hooks.md). In code, a *hook* is a moment at which a part's or an extension's function runs: at start, on every tick, before and after a turn.

**Idea.** Work the assistant proposes without being asked, with why and how. You answer do it, later, no, or less like this, and every answer is kept so its next ideas fit you better. (In the code and the settings an idea is called a pitch.)

**Initiative level.** How much the assistant does unasked, from 1 to 4: at 1 it does what you ask and nothing more, at 2 it also proposes work and waits for your yes, at 3 (the default) it does work it is sure you want and tells you, and proposes what is costly or a matter of taste, at 4 it acts on its own judgement and reports afterwards. How much it may do at all is a separate choice: full power or careful. The words for each level are in `prompts/initiative.md`.

**Lane.** A queue of work with a model of its own. `chat` answers you, `background` runs routines and outside events, `worker` runs delegated tasks. Lanes run side by side, so a long background job never keeps you waiting.

**Layer.** One of the places a setting, a rule, a prompt file, the character or a sentence can come from: the built-in defaults, the presets you chose, the home's own files, the modes that are on, the environment. A higher layer wins over a lower one; [personalising.md](personalising.md) has the table of what wins over what. `assistant config get <path>` and `assistant prompt` say which layer a value or a file comes from.

**Mode.** A way of behaving switched on for a while: `focus`, `holiday`, `night`, or one of your own. It is a set of settings and presets that lies over your own while it is on, and goes away when it ends. You switch it (`/mode focus 2h`, `assistant mode focus 2h`), or the clock does. Not to be confused with the *rules mode*, `careful` or `trusted`, which says whether effects ask until a rule allows them. See [modes.md](modes.md).

**Open loop.** Something that must not be dropped: a thing the assistant promised, a thing you are waiting on, a thing you mentioned wanting. It is shown to the model every turn until it is closed.

**Outside content (taint).** Text that did not come from you or from the assistant's own files: a web page, an email, a webhook event, a tool result from another system. Once a turn has read some, the turn is *tainted*. The mark travels with what the turn leaves behind, and a tainted turn may not change the assistant's own setup. With the outside-text guard on, every action with an effect beyond its own folders also asks you first for the rest of that turn, because the text may be trying to give instructions.

**Outside-text guard.** An opt-in guard: after a turn reads text someone else wrote, effects beyond the assistant's own folders and writes to its memory ask for the rest of that turn. Without it, a stranger's text could steer your machine; with it, you answer a card now and then. It is off by default (full power, no asks) and on in `careful`. `afterOutside` in `policy.json` is the setting (`"allow"`, the default, or `"ask"`), and `assistant rules guard on|off` changes it.

**Part.** A piece of the assistant that can be left out: sources, the sandbox, prepared work, the exam and so on. An add-on part is one file in `src/parts/`. `parts.without` names the ones to run without.

**Placeholder secret.** A password or token the assistant uses without seeing it. You name it under `settings.secrets` with where its value lives and where it may be used; the model writes `{{secret:NAME}}` in a command or a tool call, the value is put in only when that runs, and it is taken out of everything that comes back. See [secrets.md](secrets.md).

**Pi.** The open-source coding agent (`@earendil-works/pi-coding-agent`) the assistant uses as its engine. It holds the model logins and talks to the providers.

**Prepared work.** Work the assistant gets ready before you ask: a draft reply, a document found, an action ready to run. It waits under "Ready for you", quietly, until you say "do it", or, for the kinds you name with `settings.prepared.act` `"auto"`, is carried out at once when the assistant is sure and you are told after. See [prepared.md](prepared.md).

**Preset.** A folder that reshapes the assistant: settings, rules, prompt files, a character (`SOUL.md`), reworded sentences and skills, in one. A whole character (`chief-of-staff`, `coach`, `family`) or a small piece to stack on one (`short-answers`, `lang-es`). A home names its presets in the `presets` setting; each lies over the one before, and the home's own files lie over all of them. Built-in presets are in the checkout's `presets/`, your own in the home's. See [presets.md](presets.md).

**Profile.** A named model setup: which engine, which model, how much effort, and which profiles to fall back on. Lanes, routines, sources and reviews name a profile, so changing the model in one place changes it everywhere it is used.

**Proposal.** A change the assistant makes or proposes to its own settings or words, after noticing something you keep correcting: what it changes, before and after, and why. From a clean turn it is made at once with a one-line notice and Undo; one that came from outside content, or that loosens the rules or raises a limit, waits on a card for your yes. Every change is kept in a log and can be undone. See [tuning.md](tuning.md).

**Routine.** Something the assistant does on a timer: the heartbeat, the morning brief, the sweep, the evening reflection. Each has a schedule in the settings and a prompt file that says what to do.

**Self change.** A change the assistant makes to itself: its own prompts, presets, skills and extensions (`self_edit`, made at once with a notice and Undo), or its own code (`self_change`: a worker makes it on a branch, the tests run, and a change that passes is offered to merge). Never from a turn that read outside content, and its rules file, settings and dashboard key are never its to write this way. See [self.md](self.md).

**Source.** Something the assistant watches so that you do not have to: a web page, a feed, a file, a mailbox, the output of a program. When a source has something new, the assistant is woken with it. See [sources.md](sources.md).

**Style.** How the assistant writes to you: the language, how long, the tone, plain text or formatting, emoji, how much it explains. Each is a word you choose in `settings.style`, and what each word means is a block in `prompts/style.md`. A channel or a lane can have its own. See [style.md](style.md).

**Sweep.** The routine in which the assistant looks over your areas for work worth doing that nobody asked for, and proposes it as ideas.

**Tick.** The assistant's clock beat, every few seconds. Everything that depends on time happens on it: due routines, schedules, held messages, approvals that lapse.

**Turn.** One run of the model for one event: it is told what happened, may call tools, and answers.

**Wake.** What starts a turn: your message, a routine coming due, a source or a hook with news, your answer to a card. In code, a wake is the function that turns such an event into what the model is told.

**The wall.** The code every tool call passes before it runs. It reads the rules in `policy.json` and answers allow, ask or deny; with full power the answer to ordinary work is allow. It is code, not a request to the model, so the model cannot talk its way past it. See [security.md](security.md).

**Words.** The sentences the assistant's own code says, as opposed to what the model writes: card titles, button labels, notices, the answers to chat commands. Each has a key (`approvals.approved`), and a `words.json` in the home or in a preset rewords any of them. `assistant words list` shows them all. See [words.md](words.md).
