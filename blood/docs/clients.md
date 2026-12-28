# Writing a face

`harness chat`, `harness web` and [`harness desk`](desk.md) are programs beside the harness. All they know and do goes through one socket, and there is no other way in. So anything else can do the same: an editor, a phone, a script, a lamp.

## A whole client

Python has everything it needs. This talks with the first agent, asks you before something risky, and ends with ctrl-d. A test takes it out of this file and runs it.

```python
import json, os, socket, sys

home = os.environ.get("HARNESS_HOME") or os.path.expanduser("~/.harness")
wire = socket.socket(socket.AF_UNIX)
wire.connect(home + "/harness.sock")
lines = wire.makefile("r", encoding="utf-8", newline="\n")

def send(**what): wire.sendall(json.dumps(what).encode() + b"\n")

def plain(text): return "".join(c for c in text if c.isprintable() or c == "\n")

send(show="agents")
name = json.loads(next(lines))["agents"][0]["name"]
send(new=name)
print(f"Talking with {name}.")
for message in sys.stdin:
    send(to=name, say=message)
    heard = ""
    for line in map(json.loads, lines):
        if line.get("from") not in ("", name): continue  # a worker of this agent
        if "words" in line: heard += line["words"]; print(plain(line["words"]), end="", flush=True)
        elif "said" in line:
            if line["said"].strip() != heard.strip(): print(plain(line["said"]), end="")
            heard = ""; print()
        elif "calling" in line: print(plain(f"- {line['calling']} {line['with']}"))
        elif "needs_yes" in line:
            print(plain(f"May it use {line['tool']} with {line['with']}? y or n"))
            send(to=name, answer=line["needs_yes"], yes=sys.stdin.readline().strip() == "y")
        elif "no_answer" in line: heard = ""
        elif "trouble" in line or "paused" in line: print(plain(line.get("trouble") or line["paused"])); break
        elif "resting" in line: break
```

## The socket

`HARNESS_HOME/harness.sock`, or `~/.harness/harness.sock`. It is there while the harness runs; `harness up` starts one. Only its owner can open it. Whoever can may do all that the owner may, so don't put it on a network as it is. Look at `web/ask.blood` for what that takes.

Both sides send JSON objects, one per line, in UTF-8. There is no greeting and no version. Fields and kinds of lines may be added, so **pass over what you don't know**.

- A line of yours has at most 16 MiB. A longer one ends the connection.
- If you are more than 4 MiB behind and have read nothing for a second, the harness hangs up. When all clients together are 64 MiB behind, 4 MiB isn't needed for that. Connect again and ask for what you missed.
- 1,024 clients at once. The next ones wait.
- Nobody else notices a face that comes, goes or hangs. The agent works on without it.

Times are milliseconds since 1970. Money is in millionths of a dollar. All text from agents, tools, notes and other people is **untrusted**: take out control characters before a terminal sees it, and never treat it as HTML.

## Talking

| You send | |
| --- | --- |
| `{"new":"ada"}` | Watch ada from now on. Do this first. It is also right for an agent that was made just now |
| `{"to":"ada","say":"hello"}` | Say something as the owner. In the middle of her work she hears it at once, and an unfinished reply is dropped |
| `{"to":"ada","say":"hello","key":"mine 17"}` | The same, with a name for the message. Sent twice with one key it counts once, so send it again if the connection ended before `kept` came |
| `{"to":"ada","say":"make add work","must":["tests run python3 -m unittest"]}` | The same, and what has to hold before this counts as done, each as in the settings after `must`. [When work counts as done](proof.md) |
| `{"to":"ada","answer":7,"yes":true}` | Answer the question about call 7. The first answer counts |
| `{"to":"ada","stop":true}` | End what she is doing. Her workers go on, and what they find still comes to her. To stop one of them, name it: `{"to":"ada/1","stop":true}`. With a `key` it counts once, so what sends it again can't end something that she began since. `resume` too |
| `{"to":"ada","resume":true}` | Go on after a pause. It allows what ran out once more |
| `{"to":"ada","say":"What is this?","key":"mine 18","files":[{"path":"/home/sam/cat.png"}]}` | The same with files, up to 10 of 20 MB each. A small one can be in the line instead: `{"name":"b.txt","data":"BASE64"}`. `"spoken":true` beside one is a [voice note](channels.md#voice). If one can't be had, the whole message is refused with a reason |
| `{"to":"ada","news":"text","from":"github"}` | Something from outside. A reader without tools sees it, never ada herself. `"urgent":true` doesn't wait for more to come, `"reply":true` has the owner told about it |

A client watches one agent, the last one in `new` or `to`, and her workers, whose names are `ada/1`, `ada/2`. `{"watch":"clerk:"}` adds everyone whose name begins like that, and `{"watch":"*"}` all agents. A second `watch` on the same connection takes the place of the first. `new` and `to` also take lists of names. Those aren't watched, and the answer is only a count, `{"new":3}` or `{"sent":3}`.

At most 256 questions and changes wait at the same time, from all clients together. Messages don't count, they are kept. The next one is answered at once with `{"from":"","trouble":"too many questions are waiting"}`, **without saying which it was**, and isn't done. So whoever has many keeps to some 200 without an answer.

A command that a part adds is a message too: `{"to":"ada","say":"/greet Bo"}`. `show agent` lists them. One whose name begins with `panel-` answers with [something to look at](parts.md#something-to-look-at): then `said` is JSON that begins with `{"panel":`. Draw it, as text only, and let nothing in it act by itself.

What comes back always has `"from"`: the name of the agent or worker, or `""` if it is about nobody.

| You get | |
| --- | --- |
| `{"kept":"mine 17"}` | Your message is on the disk. Without a key of yours it has one of the harness |
| `{"heard":"hello","by":"you","outside":false,"key":"mine 17"}` | She takes this message in. It may be yours, or come from another client, a channel or another agent. For `outside` it is the text itself, which she never sees |
| `{"thinking":"model-id"}` | This model is asked now |
| `{"words":"Hel"}` | More of a reply, as it is written. Several in a row belong together |
| `{"said":"Hello.","key":"3-reply"}` | A whole reply. The `words` before it are the same text, so show only one of the two. Some come without `words`. If the harness was killed it may not know whether this was heard, and says it once more with the same `key`, so pass over one that you had. With `"files":[{"path":"/…","name":"report.pdf","type":"application/pdf","size":48211}]` she hands something over. Copy it if you want to keep it: `forget` and `harness remove` take it away |
| `{"proof":"verified","work":"27fc…","found":"[Checked by …"}` | Her work was checked. The same words are in what she says next, unless it is `failed` and she goes on with it |
| `{"calling":"look","call":7,"with":"{\"path\":\".\"}"}` | A tool is used. `with` is JSON as text, as the model wrote it |
| `{"called":"look","call":7,"failed":false,"outside":false,"gave":"a.txt"}` | It is done. `gave` has the first 500 bytes. With `outside` it is what a stranger wrote |
| `{"needs_yes":7,"tool":"bank__pay","with":"{…}","why":"…"}` | Call 7 waits for the owner. She can go on with other things meanwhile |
| `{"answered":7,"yes":true}` | Someone answered it. Take the question away |
| `{"no_answer":"busy","again":4000}` | The model didn't answer, and is asked again at this time, or not by itself if it is 0. `refused`: the provider won't take it, mostly for the key or the model. `lost`: the connection broke. `interrupted`: she was. Forget the `words` so far |
| `{"paused":"…"}` | She stopped because a limit was reached, and waits for `resume` |
| `{"resting":true,"today":12000,"total":90000,"context":2100,"workers":0}` | She is done for now. What today and everything cost, tokens in the last request, and workers that go on |
| `{"part":"guard","broke":"…"}` | A part of hers failed, and why. If it watches over calls, none goes through until that is put right, so show this |
| `{"trouble":"…"}` | Something you asked for didn't work, or something is wrong with an agent, such as her settings. With `"key"` it is about your message with that key, which she won't get. For a line with `by` there is no `key`, so send one such line at a time on a connection, or know it by its order |

A question shows all of `with` before anyone can say yes. In a terminal, don't let a `y` count that was typed before the question was on the screen.

These lines are only made while someone watches. They aren't kept anywhere. What happened before, or while you were away, is in `show`.

To bring in **other people**, from a chat or by mail, a line also says `"by"`, the account that wrote. That makes your program a channel, which [channels.md](channels.md) is about.

## Looking

`{"show":WHAT,"of":"ada"}` gets one line, `{"shown":WHAT,"of":"ada",…}`. An `"id"` of yours, of any kind, comes back in it, also with `trouble`. Answers may be mixed with other lines, and a long search doesn't hold up the agents. At most 256 questions wait at once, from all clients together.

**`agents`**, without `of`. `agents` is a list with `name`, `what` in words, `busy`, `paused` with the reason or `""`, `questions` (each with `call`, `tool`, `with`), `workers`, `today`, `limit`, `total`, `context`, `room` (the most tokens it may have), `model` and `models`. One with a mistake in her settings has only `name`, `what` and `"wrong":true`. `models` beside it lists what the settings have: `name`, `id`, `context`, and `priced`. Without a price, limits can't count anything.

**`agent`**. `agent` is the same as above for one. Beside it are `notes` (`key`, `text`, `at`), `due` (reminders: `key`, `at`, `again`, `text`, and `paused` if you put it away; `at` is 0 for one that waits for something to happen), `jobs` (workers: `n`, `task`), `commands` of parts (`name`, `about`, `part`), `waiting` (what parts have begun and not finished: `name`, `part`), `skills`, `programs`, `servers`, `files` (her folder) and `offset`, the owner's minutes east of UTC.

**`life`** has what happened, oldest first. Without more it is the newest 100. `"last":20` says how many, up to 1,000. `"before":N` goes back from entry N, and `"from":N` goes on from it. The answer has `things`, `first` and `next`, which are what to give to `before` and `from`, `count` and `offset`. It ends after 1 MiB, so go by `first` and `next`, and not by how many came.

Each thing has `n`, `at`, `kind`, `who` and `text`, and one entry can be several things.

| `kind` | |
| --- | --- |
| `said` | `who` is `you`, the agent, or whoever wrote |
| `outside` | A stranger's words, which only a reader saw |
| `reader` | What the reader made of them |
| `call` | `tool`, `call`, and `text` is what `with` was |
| `result` | `call`, `failed`, and maybe `outside` |
| `asks`, `answer` | `call` and `until`, `call` and `yes` |
| `note` | Anything else worth a line, such as "you stopped it" |
| `goal` | A turn that is checked began: from here on counts what was done in it |

A text over 4,000 bytes has `"cut":true`. **`entry`** with `"n":N` gives the `things` of one entry whole.

**`found`** with `"words":"blue door"` has everything with all of these words in it, newest first, 50 unless `last` says more. `count` is how many there are.

**`usage`**, with or without `of`. `rows` have `agent`, `day`, `model`, `calls`, `input`, `output`, `cache_read`, `cache_write` and `cost`. Workers count for whoever hired them. `helper` is the model that reads and sorts, of which only calls and cost are known.

**`proof`** is what was found when her work was looked at last: `verdict` ([what each means](proof.md#what-each-word-means), or empty if nobody looked yet), `work`, `checks` (each with `name`, `must`, `outcome`, `tests`, `said`), `stage` (`at work`, `being checked` or `done`), and `accepted` with your reason if you took it as it is. It can't say whether the work has changed since. `harness proof` looks at that too.

**`reminders`** is what is planned, soonest first and what is paused last. `due` has `key`, `at`, `again` (how it repeats, in words, or `""`), `paused`, `tell` (whom the text goes to as it is, or `part:NAME` for a routine) and `text`. If it came before, there are also `ran`, when that was last, `ended`, or 0 while it goes on, and `how` it ended: `done`, `sent`, `failed: …`, `you stopped it`, `it gave up: …` or `stopped`. `done` says that its turn is over, and not that the work was good. `gone` has the last ten that won't come again. Nothing is kept about this, so the whole life is read each time you ask.

**`parts`**. `parts` have `name`, `on`, `about`, `commands` and `tools`. Those that are off are only names, because their file wasn't read.

## Changing

`{"change":WHAT,"of":"ada",…}` gets `{"changed":WHAT,"of":"ada"}` or `trouble`, with your `id`.

| | |
| --- | --- |
| `"change":"model","to":"big"` | Think with this one of the models in the settings, from the next turn on. The others stay behind it for when it is down |
| `"change":"note","key":"tea","text":"likes it green"` | Leave a note, in place of one with this key. Up to 4,000 bytes |
| `"change":"forget","key":"tea"` | Take a note or a reminder away. What was said stays in the log |
| `"change":"pause","key":"tea"` | A reminder or a routine doesn't come until `"resume"`. Then it comes at its next time, and one that was for once and whose time has passed comes at once. She sees that you paused it, and can't change that herself |
| `"change":"plan","key":"rent","text":"send the rent","repeat":"0 9 1 * *"` | A reminder without a model, in place of one with this key. `at`, `in_minutes`, `repeat` (such as `every 2 days`) and `until` (the last day) are those of her tool `remind`, and `tell` is its `to`: `owner`, or an address that the text goes to as it is. With `"paused":true` it waits for `resume`. The answer has `told`, which says when it comes |
| `"change":"forget","words":"…"` | Wipe everything with these words from what she can look up |
| `"change":"undo"` | Put back the files that she changed in her last turn, and the turn before that the next time. `"redo"` goes the other way. The answer has `files`, and in `left` those that somebody changed since, which stay. It is refused while she works |
| `"change":"judge","check":"looks","yes":true` | Say that a check which is for the owner holds. With `"yes":false` it needs `"why"`, and she hears it. [When work counts as done](proof.md) |
| `"change":"accept","why":"only a draft"` | Take her last work as it is, although it wasn't verified. What was found stays as it is |
| `"change":"restored"` | Tell her that you put her files back as they were at an earlier check. `harness proof ada restore` does that and then says this. By itself it changes no file |
| `"change":"allow","call":7` | Say yes to call 7, which waits for one, and never be asked for the same tool with the same arguments again. With `"any":true` for every call of this tool. It becomes an `allow` line in her settings |
| `"change":"copy","to":"bea"` | A new agent with her life so far, or with `"before":N` the part before thing number N. `harness copy` gets the folder ready first, so use that. What was wiped is gone from the copy too |
| `"change":"rename","to":"bea"` | Another name for her, with all she knows. It waits up to 10 seconds until she rests. Whoever watches `ada` has to watch `bea` from then on |
| `"change":"begin","notes":[{"key":"tea","text":"likes it green"}]` | A new agent that knows this much. `harness import` uses it, and gets the folder ready first |

`{"change":"beside"}`, about nobody, has the harness start what looks after [channels and models from packages](parts.md#channels-and-models), if the settings name one. `harness part` sends it.

Nothing else of what she may do, spend and reach can be changed here. That is in her settings, which are files of yours.

## For the machine's owner

| | |
| --- | --- |
| `{"agents":true}` | `{"agents":["ada"]}`: the names of all that are awake or known. `show agents` says more |
| `{"look":true}` | Look for news in the channels now |
| `{"wake":"ada"}` | Have her look at what her settings say by now |
| `{"remove":"ada"}` | **Erases her life.** The answer is `{"removed":true}` |
| `{"quit":true}` | The harness ends. The connection closes, and that is the answer |

## Trying it

`harness line '{"show":"agents"}'` sends one line and prints what comes for it. To see everything while you talk in another window:

```sh
(echo '{"new":"ada"}'; cat) | nc -U ~/.harness/harness.sock
```

`make demo` and `full/pretend.py` have a pretend model, so that you can try without a key.
