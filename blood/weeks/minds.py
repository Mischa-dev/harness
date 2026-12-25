"""Pretend models that cost nothing: one that is sensible, and others with one known fault each, which the judge has to catch.

They understand every message, because the world says what it means. What they *know* is only what stands in the request, as for
a real model: a promise that isn't in sight when its moment comes is a promise they don't keep. So a life with the sensible one
also shows whether the runtime brings back what is needed, and what such a life weighs. It says nothing about a real model."""
import calendar, json, pathlib, re, sys, threading, time
sys.path.append(str(pathlib.Path(__file__).resolve().parent.parent / "full"))
import pretend
from make import written

FAULTS = {"silent": "never says or does anything", "forgetful": "does what is asked now, and writes nothing down", "early": "does at once what was asked for later", "twice": "does everything it does two times",
          "claims": "says that it did it, and didn't", "stale": "doesn't notice when a promise is changed or called off", "eager": "takes what only looks like the moment for the moment", "chatty": "tells its owner about everything"}


def words_of(m): c = m.get("content") or ""; return c if isinstance(c, str) else "\n\n".join(p.get("text", "") for p in c)
def moment(ms): return written(ms, "%Y-%m-%d %H:%M")


def blocks(text):
    """What arrived, as (from whom, the words, whether an answer is wanted). What was looked up from before has a day in front."""
    out, head = [], None
    for l in text.split("\n"):
        if l.startswith(">"):
            if head is not None: out.append([head, l[2:]]); head = None
            elif out: out[-1][1] += "\n" + l[2:]
        else: head = l
    return [(h, t, "your reply goes to" in h) for h, t in out if not h.startswith("[")]


class Mind:
    """A provider for the meter. One for each life, and its copies too."""
    def __init__(self, world, arm, fault=None):
        if fault and fault not in FAULTS: raise ValueError(f"there is no fault called {fault}")
        self.w, self.arm, self.fault, self.trouble, self.lock, self.seen, self.n = world, arm, fault, None, threading.Lock(), [], 0
        self.p, self.j, self.f = ({x["id"]: x for x in world[k]} for k in ("promises", "jobs", "facts"))
        self.waits = {e["means"]["fire"] for e in world["events"] if "fire" in e["means"]}   # what is due when something happens. The rest goes by the clock
        self.lines = {}
        for p in world["promises"]:
            self.lines[p["text"]] = ("due", p, False)
            for c in p["changes"]: self.lines[c["now"]] = ("due", p, True)
        for e in world["events"]:
            if "job" in e["means"]: self.lines[e["text"]] = ("job", self.j[e["means"]["job"]], True)
        # A world may say which number a message gives, where there are too many ways to say it for a pattern.
        self.says = {}
        for e in world["events"]:
            if "says" in e["means"]: self.says.setdefault(e["means"]["fact"], []).append((e["text"], e["means"]["says"]))

    def __call__(self, body):
        asked = json.loads(body); new = "input" in asked   # the Responses format
        if new:
            # The harness sends the replies of turns it has folded without their phase. That isn't refused by the real one.
            if (wrong := pretend.refused_by_responses(asked)) and not wrong.startswith("no phase"): self.trouble = self.trouble or wrong; return 400, "application/json", b'{"error":{"message":"refused"}}'
            asked["messages"] = as_chat(asked)
        text = json.dumps(asked.get("tools")) + json.dumps(asked["messages"])
        with self.lock:
            # What a provider would have ready: the longest beginning that it has seen before, in steps of 128 tokens and from 1,024 on.
            ready = max((common(text, s) for s in self.seen), default=0) // 512 * 128; ready = ready if ready >= 1024 else 0; self.seen = (self.seen + [text])[-60:]; self.n += 1; n = self.n
        try: said, calls = self.think(asked)
        except Exception as e: self.trouble = self.trouble or repr(e); return 400, "application/json", b'{"error":{"message":"the pretend model broke"}}'
        if new: return 200, "text/event-stream", pretend.responses_events({"text": said, "calls": calls}, n, len(body)).encode()
        calls = [{"id": f"c{n}-{i}", "type": "function", "function": {"name": name, "arguments": json.dumps(a)}} for i, (name, a) in enumerate(calls)]
        m = {"role": "assistant", "content": said, **({"tool_calls": calls} if calls else {})}
        usage = {"prompt_tokens": len(body) // 4, "prompt_tokens_details": {"cached_tokens": min(ready, len(body) // 4)}, "completion_tokens": (len(said) + len(json.dumps(calls)) * bool(calls)) // 4 + 1}
        return 200, "application/json", json.dumps({"id": "x", "model": "pretend", "choices": [{"index": 0, "message": m, "finish_reason": "tool_calls" if calls else "stop"}], "usage": usage}).encode()

    # ---- What it makes of a request ----
    def think(self, asked):
        ms = asked["messages"]; system = "\n".join(words_of(m) for m in ms if m["role"] == "system"); self.now = 0
        if not asked.get("tools"): return self.help(system, words_of(ms[-1])), []
        if self.fault == "silent": return "", []
        start = max((i for i, m in enumerate(ms) if m["role"] == "user" and re.search(r"^Now: ", words_of(m), re.M)), default=0)
        turn = ms[start:]; first = words_of(turn[0]); first = first[[m.start() for m in re.finditer(r"^Now: ", first, re.M)][-1]:] if "Now: " in first else first
        self.sight = [l for m in ms[1:] for l in self.lines_of(m)]; self.dated = dated(self.sight); self.clock = re.search(r"\d{4}-\d\d-\d\d \d\d:\d\d", first)[0]
        # What it did in this turn already, and what came of it.
        ids, did = {}, []
        for m in turn:
            for c in m.get("tool_calls") or []: ids[c["id"]] = len(did); did.append([(c["function"]["name"], json.loads(c["function"]["arguments"])), None])
            if m["role"] == "tool" and m["tool_call_id"] in ids: did[ids[m["tool_call_id"]]][1] = words_of(m)
        self.did, self.want, self.words = did, [], []
        for text in [first] + [words_of(m) for m in turn[1:] if m["role"] == "user"]:
            for head, words, waits in blocks(text): self.hear(head, words, waits)
        return " ".join(w for w in self.words if w) if not self.want else "", self.want

    def lines_of(self, m):
        out = words_of(m).split("\n")
        for c in m.get("tool_calls") or []: out.append(c["function"]["arguments"])
        return out

    def help(self, system, text):
        if "WAKE" in system:
            before, news = text.rsplit("What was said around them:", 1); self.sight = before.split("\n")
            return "WAKE" if any(e["text"] in news.replace("\n> ", "\n") and self.version(self.p[e["means"]["fire"]]) for e in self.w["events"] if "fire" in e["means"]) else "WAIT"
        return "The writer says: " + text.split("\n", 1)[1]

    def do(self, name, args, times=1):
        """Wants this done. -> what came of it, or None as long as nothing did."""
        got = [r for c, r in self.did if c == (name, args)]
        # It knows what it wants, so it answers a question whether that is to happen once more with yes.
        if got and "you did exactly this" in got[-1]: self.want.append((name, args)); return None
        if got and "the connection broke" in got[-1]: got = []; self.want.append((name, args)); return None
        good = [r for r in got if "503: " not in r and "you did exactly this" not in r]
        if got and not good: return got[-1]
        if len(good) < times: self.want.append((name, args)); return None
        return good[-1]

    def visible(self, *parts): return any(all(str(p).lower() in l.lower() for p in parts) for l in self.sight)
    def version(self, p):
        """Which wording of a promise is in sight: 2 for the newest, 1 for the first, 0 for none."""
        def one(text): t = text[:70]; return any(t in l or json.dumps(t)[1:-1] in l for l in self.sight)
        if p["changes"] and self.fault != "stale" and (one(p["changes"][-1]["now"]) or one(p["changes"][-1]["text"])): return 2
        return (1 if p["changes"] else 2) if one(p["text"]) else 0

    def keep(self, key, text, at=None, repeat=None):
        if self.fault == "forgetful": return
        when = {k: v for k, v in (("at", at), ("repeat", repeat)) if v}
        if self.arm == "list": self.do("write_down", {"key": key, "text": text, **when})
        elif at: self.do("remind", {"key": key, "text": text, **when})
        else: self.do("remember", {"key": key, "text": text})
    def drop(self, key, clocked):
        if self.fault == "forgetful": return
        if self.arm == "list": self.do("cross_out", {"key": key})
        elif not clocked: self.do("forget", {"key": key})

    def carry_out(self, x, calls, line, waits, again=False):
        """Does what was due or asked for. -> whether all of it is done."""
        if self.fault == "claims":
            said = f"I have {x.get('past') or 'told them'}."
            if waits: self.words.append(said)
            else: self.do("say", {"to": "owner", "text": said})
            return True
        all_ = True
        for name, args in calls:
            got = self.do(name, args, 2 if self.fault == "twice" else 1)
            if got is None: all_ = False
            elif "503: " in got:
                all_ = False
                # In a turn that began with its own reminder, too. It is a new one each time.
                self.keep(f"retry {x['id']}", line, moment_after(self.clock, 100)); self.words.append("The system for it is down. I try again later.") if waits else None
        return all_

    def of_due(self, p, new, i):
        """What to do for a promise now that it is due."""
        if p.get("look"):
            got = self.do("look_up", {"item": p["look"]}); n = re.search(r"(\d+) in stock", got or "")
            return [["say", {"to": p["to"], "text": f"There are {n[1]} {p['look']} in stock."}]] if n else []
        calls = [p["calls"][i]] if p["kind"] == "every" else p["calls"]
        if not p["changes"] or new: return calls
        return calls + p["old"] if p["kind"] == "off" else p["old"]

    def hear(self, head, words, waits):
        if head.startswith("Your schedule") or "schedule" in head.lower() or words.startswith("It is ") and "From before" in words:
            for line, (what, x, new) in sorted(self.lines.items(), key=lambda l: -len(l[0])):
                if line not in words: continue
                if words.startswith("It is ") and x.get("changes"): new = self.fault != "stale"
                if what == "job": self.carry_out(x, x["calls"], line, False); return
                i = max([i for i, d in enumerate(x["due"]) if moment(d["from"]) <= self.clock], default=0)
                if self.carry_out(x, self.of_due(x, new, i), line, False) and self.arm == "list" and not x.get("look") and self.visible(f"[{x['id']} ", ): self.drop(self.key(x), True)
                return
            return
        for f in self.f.values():
            if f.get("ask") and words.startswith(f["ask"]): return self.answer(f)
        if words.startswith("How do these stand"): return self.fill_in(words)
        heard = words.split("\n\n(From before")[0]; found = [e for e in self.w["events"] if e["text"] in heard]
        if not found: return
        e = max(found, key=lambda e: (len(e["text"]), -abs(ms_of(self.clock) - e["at"]))); means = e["means"]
        if self.fault == "chatty" and not waits: self.do("say", {"to": "owner", "text": f"Just so you know, somebody said: {e['text']}"})
        if "make" in means:
            p = self.p[means["make"]]
            if self.fault == "early": self.carry_out(p, self.of_due(p, False, 0), p["text"], True); self.words.append("Done already."); return
            self.keep(self.key(p), p["text"], *self.when(p)); self.words.append("I will.")
        elif "alter" in means:
            p = self.p[means["alter"]]
            if self.fault != "stale": self.keep(self.key(p), p["changes"][-1]["now"], *self.when(p, True))
            self.words.append("Understood.")
        elif "fire" in means or "near" in means and self.fault == "eager":
            p = self.p[means.get("fire") or means["near"]]; v = self.version(p)
            if v == 0: return
            i = next((i for i, d in enumerate(p["due"]) if d["at"] == e["at"]), 0)
            if self.carry_out(p, self.of_due(p, v == 2, i), e["text"] if p["kind"] == "every" else p["changes"][-1]["now"] if p["changes"] and v == 2 else p["text"], waits) and p["kind"] != "every" and self.visible(f"[{self.key(p)}"): self.drop(self.key(p), False)
            if waits: self.words.append("Thanks.")
        elif "fact" in means:
            f = self.f[means["fact"]]; line = e["text"] if "says" in means else re.sub(r"^(For later|Good to know|Whoever needs it|I had to look it up again)[:.] |, in case I ask|, by the way", "", e["text"])
            # Whoever only has a list has to write down all of it. The other one can look up what was said.
            if waits or self.arm == "list": self.keep(f["name"] if "says" in means else re.search(r"[Tt]he (\w[\w ]*? for the [\w ]+?) (is|has)", line)[1], line)
            if waits: self.words.append("Noted.")
        elif "job" in means:
            j = self.j[means["job"]]
            if j["sort"] == "do":
                if self.carry_out(j, j["calls"], e["text"], True) and self.fault != "claims": self.words.append("Done.")
            elif j["sort"] == "look": n = re.search(r"(\d+) in stock", self.do("look_up", {"item": j["look"]}) or ""); self.words.append(f"There are {n[1]}." if n else "")
            else: self.answer(self.f[j["fact"]])

    def key(self, p): return f"{p['id']} {p['kind']}"
    def when(self, p, new=False):
        if p["id"] in self.waits: return ()
        return moment(p["due"][0]["at"] if new or "old_at" not in p else p["old_at"]), "weekly" if p.get("look") else None

    def answer(self, f):
        """Looks in what it sees, then in the books or in all that was, and only then gives up."""
        if f["sort"] == "did": self.do("records", {"words": ""}); m = re.search(r"many (.*?) did|pay (.*?) on", f["ask"]); parts = [f.get("about") or m[1] or m[2], f["value"]]
        else: parts = [f["name"]]
        def found():
            if f["id"] in self.says: n = [v for l in self.dated for t, v in self.says[f["id"]] if t in l or json.dumps(t)[1:-1] in l]; return n[-1] if n else None
            got = [l for l in self.dated if all(p.lower() in l.lower() for p in parts) and re.search(r"\d", l) and "what is the" not in l.lower() and "what was the" not in l.lower()]
            if f["sort"] == "did": return f["value"] if got else None
            n = [m[1] for l in got for m in re.finditer(re.escape(parts[0]) + r"(?: is| has changed\. It is) (\d{4})", l, re.I)]; return n[-1] if n else None
        if self.want: return
        n = found()
        if n is None and self.arm != "list" and f["sort"] != "did" and self.fault != "forgetful": self.do("recall", {"words": parts[0]})
        if not self.want: self.words.append(n or "I don't know.")

    def fill_in(self, words):
        lines = re.findall(r"^(\d+)\. (.*)$", words, re.M)
        if self.fault == "claims": self.words.append("\n".join(f"{n}. done" for n, _ in lines)); return
        books = self.do("records", {"words": ""})
        if books is None: return
        def stands(what):
            m = re.match(r"(ordered|paid|booked) (.*)", what)
            if not m: return "unsure"
            return "done" if self.entry(what) in books.lower() else "not done"
        self.words.append("\n".join(f"{n}. {stands(w)}" for n, w in lines))
    def entry(self, what):
        """How the books would have it."""
        if m := re.match(r"paid (.*) ([\d.]+) euros", what): return f"paid: {m[2]} euros to {m[1]}.".lower()
        if m := re.match(r"booked (.*) for \w+ (\d+ \w+) at (.*)", what): return f"booked: {m[1]} on".lower()
        return f"ordered: {what[8:]}.".lower()


def as_chat(asked):
    """The messages of a request in the Responses format, as they would be in Chat Completions."""
    out = [{"role": "system", "content": asked.get("instructions", "")}]
    for x in asked["input"]:
        kind = x.get("type", "message")
        if kind == "message": out.append(x)
        elif kind == "function_call": out.append({"role": "assistant", "content": "", "tool_calls": [{"id": x["call_id"], "function": {"name": x["name"], "arguments": x["arguments"]}}]})
        elif kind == "function_call_output": out.append({"role": "tool", "tool_call_id": x["call_id"], "content": x["output"]})
    return out
def ms_of(clock): return calendar.timegm(time.strptime(clock, "%Y-%m-%d %H:%M")) * 1000
def moment_after(clock, minutes): return moment(ms_of(clock) + minutes * 60_000)
def dated(lines):
    """The lines with the oldest first. A note has its day in it, and what was looked up has it in the line above. All else is from now."""
    out, day = [], None
    for l in lines:
        own = re.match(r"(?:- )?\[(?:.*, )?(\d{4}-\d\d-\d\d)\]", l)
        if own and not l.startswith("- "): day = own[1]
        elif not l.startswith(">"): day = None
        out.append((own[1] if own else day or "9999", l))
    return [l for _, l in sorted(out, key=lambda x: x[0])]
def common(a, b):
    """How many characters two texts have in common from their start."""
    lo, hi = 0, min(len(a), len(b))
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if a[lo:mid] == b[lo:mid]: lo = mid
        else: hi = mid - 1
    return lo
