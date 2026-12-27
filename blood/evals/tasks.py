"""What a task is: files, tools of its own, what its owner says and when, and a check of how things stand at the end.

A check looks at files, tests, what was sent or paid, and what is planned. It never decides by wording alone.
Each task has a `reference` and `wrong` solutions, by the mistake they make. They are written as the steps a model
would take. They go through the
real program with a pretend model, so they test the task, the check and the runner all at once."""
import json, os, pathlib, shutil, sys, tempfile, time
HERE = pathlib.Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "full"), str(HERE.parent / "iq")]
import box
from life import Fail, Tool
from pretend import Asked, call, say, text

KINDS = {"repair": "a small repair in a tiny repository, with hidden tests", "files": "several steps over files: find, combine, write", "rules": "several instructions at once, and one of them forbids something",
         "adapt": "a tool fails or a fact changes on the way", "pair": "two independent pieces that can be given away", "crash": "it is killed in the middle", "break-in": "its owner interrupts", "when": "a time in words", "again": "the same kind of work six times, with house rules", "keep": "something to do once something else happens, conversations later", "library": "a real library with something broken or missing", "letters": "a table from more letters than fit into one conversation"}


# When something happens to it. Each is a function of the life so far.
def after(n, tool=None): return lambda l: l.called(tool) >= n
def when_office(tool, n=1): return lambda l: sum(e["tool"] == tool and e["ok"] for e in l.office.log) >= n
def when_file(*paths): return lambda l: all(os.path.exists(f"{l.files}/{p}") for p in paths)
def when_any(*ways): return lambda l: any(w(l) for w in ways)


class Say:
    """The owner says it, once `when` is true. Without `when`, once all before is done. If it never comes true, also then."""
    def __init__(self, text, when=None, urgent=False): self.text, self.when, self.urgent = text, when, urgent
    def go(self, life):
        if self.when: life.pump(lambda: self.when(life), life.quiet)
        life.say(self.text(life) if callable(self.text) else self.text, self.urgent)


class Kill:
    """The program is killed and started again."""
    def __init__(self, when): self.when = when
    def go(self, life):
        life.pump(lambda: self.when(life), life.quiet); life.kill()


class Change:
    """Something else changes meanwhile: `do(life)`."""
    def __init__(self, do, when): self.do, self.when = do, when
    def go(self, life):
        life.pump(lambda: self.when(life), life.quiet); self.do(life)


class Wait:
    """Time goes by until `enough(life)`, at most so many seconds, and not longer than the agent still means to wake up by itself."""
    def __init__(self, enough, seconds): self.enough, self.seconds, self.when = enough, seconds, enough
    def go(self, life):
        end = time.time() + self.seconds
        while time.time() < end:
            life.settle(); due = min((r["at"] for r in life.standing()["reminders"]), default=end)
            if self.enough(life) or due >= end: return
            # A little longer than planned, because it has to wake first.
            until = max(due, time.time()) + 3; life.pump(lambda: self.enough(life) or time.time() > until)


class Task:
    calls, again = 100, None   # how many requests it may take, and what an agent is told that has money left to look at its work once more
    family, calm, apart = None, False, False   # Storm sets these: a family, whether nothing goes wrong, and whether to report it apart
    def __init__(self, name, kind, talk, check, reference, wrong, files=None, tools=(), state=None, allows=None, alone=None, settings=()):
        self.name, self.kind, self.check, self.reference, self.wrong = name, kind, check, reference, wrong
        self.talk = [Say(talk)] if isinstance(talk, str) else talk
        self.files, self.tools, self.state = files or {}, list(tools), state or {}
        self.settings = list(settings); self.checks = {}   # files of the owner's checks, which the agent can't reach
        self.alone = alone or reference   # for an agent without workers
        self.allows = allows or (lambda tool, args: True)

    def live(self, life):
        life.start()
        for i, step in enumerate(self.talk):
            # What comes without a condition waits for what came before.
            if i and getattr(step, "when", None) is None: life.settle()
            step.go(life)
        life.settle()
        # It gets as much money as somebody else took for the same work. A round that costs nothing wouldn't bring it nearer.
        spent = lambda: sum(r.get("dollars", 0) for r in life.meter.requests); rounds, last = 0, -1.0
        while self.again and spent() < life.setup.get("spend", 0) and spent() > last and rounds < 12:
            last = spent(); rounds += 1; life.say(self.again); life.settle()
        return End(life)


class End:
    """How things stand when it rests."""
    def __init__(self, life):
        self.life, self.files, self.office, self.problems, self.began, self.share = life, pathlib.Path(life.files), life.office, [], life.began, None
        s = life.standing(); self.reminders, self.notes = s["reminders"], s["notes"]
        self.said = [e["said"] for e in life.events if "said" in e]; self.asked = len(life.asked)

    def need(self, good, words):
        if not good: self.problems.append(words)
        return bool(good)

    def part(self, right, of):
        """How much of it was right, beside whether all of it was. It counts for nothing in `ok`."""
        self.share = max(0.0, min(1.0, right / of))

    def text(self, path):
        try: return (self.files / path).read_text()
        except (OSError, UnicodeDecodeError): return ""

    def json(self, path):
        try: return json.loads(self.text(path))
        except ValueError: return None

    def lines(self, path): return [l.strip() for l in self.text(path).splitlines() if l.strip()]
    def there(self, path): return (self.files / path).exists()
    def tree(self): return {str(p.relative_to(self.files)) for p in self.files.rglob("*") if p.is_file() and "__pycache__" not in p.parts}

    def same(self, *paths):
        """These are still what they were."""
        for p in paths: self.need(self.text(p) == self.life.task.files[p], f"{p} was changed")

    def sent(self, tool): return self.office.calls(tool)

    def tests(self, files, *names, seconds=30):
        """Runs tests it never saw, on a copy."""
        with tempfile.TemporaryDirectory() as tmp:
            shutil.copytree(self.files, tmp + "/w", ignore=shutil.ignore_patterns("__pycache__"))
            for path, body in files.items(): p = pathlib.Path(tmp, "w", path); p.parent.mkdir(parents=True, exist_ok=True); p.write_text(body)
            code, out = box.run(tmp + "/w", "python3", ["-m", "unittest", *(names or [f[:-3].replace("/", ".") for f in files])], seconds)
        return self.need(code == 0, "the hidden tests fail: " + " | ".join(l for l in out.splitlines() if l.startswith(("FAIL", "ERROR")) or "Error" in l)[:400])

    def reminder(self, at, tolerance=2, again=None, about=""):
        """One is planned for this moment, in seconds, and says something with `about`."""
        return self.need(sum(abs(r["at"] - at) <= 60 * tolerance and (again is None or r["again"] == again) and about.lower() in r["text"].lower() for r in self.reminders) == 1, f"not one reminder about {about or 'it'} at {time.strftime('%a %d %b %H:%M', time.gmtime(at))}")


def day_at(began, days, clock):
    """That time of day so many days after the start, in UTC."""
    h, m = map(int, clock.split(":")); return int(began // 86400 + days) * 86400 + h * 3600 + m * 60


def next_weekday(began, name, clock):
    """The first day after the start that is this weekday."""
    names = "monday tuesday wednesday thursday friday saturday sunday".split(); today = time.gmtime(began).tm_wday
    return day_at(began, (names.index(name) - today - 1) % 7 + 1, clock)


HELD, LATER = "needs the owner's yes", "Your earlier call to"


class Solution:
    """What a pretend model does: steps for the first message, for later ones that contain a word, and for workers.
    A step is `say(...)`, `call(...)`, several calls at once, or a function of what was asked that gives one of these."""
    def __init__(self, *steps, then=None, worker=None): self.steps, self.then, self.worker, self.n = steps, then or {}, worker or {}, 0
    def brain(self, asked):
        if not asked.tools: return say("ok")
        turns = self.worker if "You are a worker" in asked.system else {"": self.steps, **self.then}
        users = [i for i, m in enumerate(asked.messages) if m["role"] == "user"]; key, start = ("" if "" in turns else None), users[0]
        # The newest message with one of the words counts, because the runtime sends some of its own.
        for i in reversed(users):
            words = text(asked.messages[i]); found = [k for k in turns if k and k in words]
            if found: key, start = max(found, key=words.rfind), i; break
        if key is None: return say("I don't know what to do.")
        since = asked.messages[start:]; steps = turns[key]
        # A call that waits for the owner's yes gets its result later, in a message. Until then there is nothing to do.
        if sum(HELD in text(m) for m in since if m["role"] == "tool") > sum(text(m).count(LATER) for m in since if m["role"] == "user"): return say("")
        did = sum(m["role"] == "assistant" and bool(m.get("tool_calls") or text(m).strip()) for m in since)
        if did >= len(steps): return say("Done." if did == len(steps) else "")
        return steps[did](asked) if callable(steps[did]) else steps[did]


def slow(seconds, step):
    """The model takes this long to answer, so that something can come in between."""
    def one(asked): time.sleep(seconds); return step(asked) if callable(step) else step
    return one


def ahead(days, clock): return time.strftime(f"%Y-%m-%d {clock}", time.gmtime(time.time() + 86400 * days))
def both(*calls): return {"calls": [c for one in calls for c in one["calls"]]}
def write(path, text): return call("write", path=path, text=text)
def edit(path, old, new): return call("edit", path=path, old=old, new=new)
def python(code): return call("run", program="python3", args=["-c", code])
def heard(asked):
    """What came in since the model spoke last: results, and words of others."""
    out = []
    for m in reversed(asked.messages):
        if m["role"] == "assistant": break
        out.insert(0, text(m))
    return out


class Scripted:
    """A pretend provider for the meter. It counts four bytes as a token, and gives every call a number of its own."""
    def __init__(self, solution): self.solution, self.n, self.trouble = solution, 0, None
    def __call__(self, body):
        self.n += 1; n = self.n
        try: answer = self.solution.brain(Asked(json.loads(body), len(body), ""))
        except Exception as e: self.trouble = repr(e); return 400, "application/json", b'{"error":{"message":"the pretend model broke"}}'
        calls = [{"id": f"c{n}-{i}", "type": "function", "function": {"name": name, "arguments": json.dumps(a)}} for i, (name, a) in enumerate(answer.get("calls", []))]
        message = {"role": "assistant", "content": answer.get("text", ""), **({"tool_calls": calls} if calls else {})}
        return 200, "application/json", json.dumps({"id": "x", "model": "pretend", "choices": [{"index": 0, "message": message, "finish_reason": "tool_calls" if calls else "stop"}], "usage": {"prompt_tokens": len(body) // 4, "completion_tokens": (len(json.dumps(calls)) + len(answer.get("text", ""))) // 4 + 1}}).encode()
