# Words used here

The words the pages, the settings and the dashboard use, each in a sentence or two. In alphabetical order.

**Approval.** One exact action that waits for your yes: a card that shows the command or the call, word for word, and why it asks. Your yes is good for that action once.

**Area.** A part of your life or work the assistant looks after, such as a project or the household paperwork. Each is one file in the home's `areas/` folder: the folders that belong to it, whether it may write there, and your direction in your own words. The assistant reads these and cannot change them.

**Card.** Anything that waits for your answer: an approval, a question, an idea, or a card a part puts up (prepared work, a handoff). Cards look the same on the dashboard, in Telegram and in the terminal.

**Channel.** A way the assistant reaches you besides the dashboard: Telegram, a push notification, a webhook, Discord, Slack, a desktop notification.

**Engine.** The thing that runs the model loop: sends the prompt, lets the model call tools, returns the answer. The one that ships is Pi. An extension can register another.

**Extension.** A code file of your own in the home's `extensions/` folder. It is handed the registry when the assistant starts and can add a tool, a channel, a command, a hook and more. See [extending.md](extending.md).

**Grant.** A yes you gave after the turn that asked had already moved on. It is kept for that exact call, and the assistant is woken to run it. It is used once, and it lapses if nobody uses it.

**Handoff.** Two different things share the word. The *handoff note* (`state/handoff.md`) is what the assistant writes to itself in the evening so tomorrow's conversation starts where today's ended. A *handoff* between people is a request one person's assistant passes to another person's assistant in the same household, after both people said yes. See [household.md](household.md).

**Home.** The folder that holds one assistant: its settings, rules, prompts, memory, workspace and database. `~/.assistant` unless you choose another. One home serves one person.

**Hook.** Also two things. A *webhook* is an address (`/hook/<name>`) a service outside posts to when something happens; see [hooks.md](hooks.md). In code, a *hook* is a moment at which a part's or an extension's function runs: at start, on every tick, before and after a turn.

**Idea.** Work the assistant proposes without being asked, with why and how. You answer do it, later, no, or less like this, and every answer is kept so its next ideas fit you better. (In the code and the settings an idea is called a pitch.)

**Initiative level.** How much the assistant does unasked, from 1 to 4: at 1 it does what you ask and nothing more, at 2 it also proposes work and waits for your yes, at 3 it just does small things inside its own folders and tells you, at 4 it does whatever the rules allow and reports afterwards. The words for each level are in `prompts/initiative.md`.

**Lane.** A queue of work with a model of its own. `chat` answers you, `background` runs routines and outside events, `worker` runs delegated tasks. Lanes run side by side, so a long background job never keeps you waiting.

**Open loop.** Something that must not be dropped: a thing the assistant promised, a thing you are waiting on, a thing you mentioned wanting. It is shown to the model every turn until it is closed.

**Outside content (taint).** Text that did not come from you or from the assistant's own files: a web page, an email, a webhook event, a tool result from another system. Once a turn has read some, the turn is *tainted*: every action with an effect asks you first for the rest of that turn, whatever the rules allow, because the text may be trying to give instructions.

**Part.** A piece of the assistant that can be left out: sources, the sandbox, prepared work, the exam and so on. An add-on part is one file in `src/parts/`. `parts.without` names the ones to run without.

**Pi.** The open-source coding agent (`@earendil-works/pi-coding-agent`) the assistant uses as its engine. It holds the model logins and talks to the providers.

**Prepared work.** Work the assistant gets ready before you ask: a draft reply, a document found, an action ready to run. It waits under "Ready for you", quietly, and nothing is sent or done until you say so. See [prepared.md](prepared.md).

**Profile.** A named model setup: which engine, which model, how much effort, and which profiles to fall back on. Lanes, routines, sources and reviews name a profile, so changing the model in one place changes it everywhere it is used.

**Routine.** Something the assistant does on a timer: the heartbeat, the morning brief, the sweep, the evening reflection. Each has a schedule in the settings and a prompt file that says what to do.

**Source.** Something the assistant watches so that you do not have to: a web page, a feed, a file, a mailbox, the output of a program. When a source has something new, the assistant is woken with it. See [sources.md](sources.md).

**Sweep.** The routine in which the assistant looks over your areas for work worth doing that nobody asked for, and proposes it as ideas.

**Tick.** The assistant's clock beat, every few seconds. Everything that depends on time happens on it: due routines, schedules, held messages, approvals that lapse.

**Turn.** One run of the model for one event: it is told what happened, may call tools, and answers.

**The wall.** The code every tool call passes before it runs. It reads the rules in `policy.json` and answers allow, ask or deny. It is code, not a request to the model, so the model cannot talk its way past it. See [security.md](security.md).

**Wake.** What starts a turn: your message, a routine coming due, a source or a hook with news, your answer to a card. In code, a wake is the function that turns such an event into what the model is told.
