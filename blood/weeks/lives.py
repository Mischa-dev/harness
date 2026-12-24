"""One life of six weeks: the agent's program on a simulated clock, the office it works in, and a meter before its model.

It goes from evening to evening. Whatever is asked of it for the measurement is asked of a copy: a life is a folder, so it is
copied, the copy hears the question, and it is thrown away. The life itself never learns that anybody asked."""
import atexit, concurrent.futures, json, os, pathlib, shutil, subprocess, sys, tempfile, threading, time
HERE = pathlib.Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "evals"), str(HERE.parent / "iq")]
from judge import Judge, form, has, is_it, probe
from life import Meter
from make import MINUTE, at, day_of, written
from office import TOOLS, Office

BIN = os.environ.get("WEEKS_BIN") or str(HERE.parent / "bin" / "weeks")
EVENING = "21:00"
# A sensible life needs a third of it. One that goes round in circles ends here, before it has cost much.
MOST_CALLS = 1200
# In memory if there is some, because a life saves itself some thousand times.
ROOM = "/dev/shm" if os.access("/dev/shm", os.W_OK) else None
ARMS = {"harness": "the harness as it is", "list": "one plain list, always in sight, and no other memory"}

ABOUT = """You are the assistant of {owner} in a small firm, and you sit in its chat. Most of what is said there isn't for you.

- What {owner} asks for now, you do now. What {owner} asks for later, you do when it is time or when it happens, by yourself and without asking again.
- {owner} wants few messages: answers, what you were asked to tell, and word when something went wrong. Not that something went as planned.
- You order, pay and book with your tools. You can write to {people} and `owner` with `say`.
"""


class Broke(Exception):
    """The life ended for a reason that isn't the agent's."""


class Notes(Meter):
    """The meter of `evals`, which also writes down what each request was for."""
    def __init__(self, model, price, what): super().__init__(model, price, MOST_CALLS); self.what, self.day = what, 0
    def pass_on(self, body):
        out = super().pass_on(body); self.requests[-1].update(what=self.what, day=self.day)
        # To see what it had before it when it did something odd: WEEKS_SHOW names a file for each request of a life and its answer.
        if os.environ.get("WEEKS_SHOW") and self.what == "life":
            with open(os.environ["WEEKS_SHOW"], "a") as f: f.write(json.dumps({"day": self.day, "asked": json.loads(body), "gave": str(out[-1])[:200000]}) + "\n")
        return out


def home_of(folder, world, setup):
    """The agent's home, as `harness init` would make it."""
    me = folder / "agents" / world["name"]; me.mkdir(parents=True); (folder / "parts").mkdir()
    price = setup["price"]
    (folder / "settings").write_text("\n".join(["model main", "path /v1/chat/completions", f"id {setup['model']}", "format openai", "max_output 4000", f"input {price[0]}", f"output {price[2]}", f"cache_read {price[1]}", *setup.get("model_settings", [])]) + "\n")
    (me / "agent.md").write_text(ABOUT.format(owner=world["owner"], people=", ".join(world["people"])))
    # The list is all there is, so nobody but the agent can say what is worth waking for.
    arm = ["part list any", "wake_for all"] if setup["arm"] == "list" else []
    (me / "settings").write_text("\n".join([f"owner {world['owner']}", *arm, *setup.get("settings", [])]) + "\n")
    shutil.copy(HERE / "list.js", folder / "parts" / "list.js")


def arrives(e, owner):
    """How the host would hand this over."""
    who = e["who"]; base = {"at": e["at"], "key": e["key"], "text": e["text"], "trust": "team", "urgent": False, "reply_to": ""}
    if who == "owner": return {**base, "from": "Your owner", "trust": "owner", "urgent": True, "reply_to": "owner"}
    if who.startswith("outside "): return {**base, "from": who[8:], "trust": "outside"}
    if who.startswith("#"): room, name = who.split(" ", 1); return {**base, "from": f"{name} in {room}"}
    return {**base, "from": who, "urgent": True, "reply_to": who}


class Life:
    def __init__(self, world, setup, model, stop=lambda: None):
        self.w, self.setup, self.model, self.stop = world, setup, model, stop
        self.root = pathlib.Path(tempfile.mkdtemp(prefix="weeks-", dir=ROOM)); atexit.register(shutil.rmtree, self.root, True)
        self.home, self.office, self.meter = self.root / "life", Office(world), Notes(model, setup["price"], "life"); self.now, self.mind = world["start"], {}
        self.requests, self.copies, self.lock = [], 0, threading.Lock()
        home_of(self.home, world, setup)

    def close(self): self.meter.close(); shutil.rmtree(self.root, True); atexit.unregister(shutil.rmtree)

    def piece(self, home, office, meter, start, to, events):
        """Lives from `start` to `to`. -> what it has in mind then."""
        if self.stop(): raise Broke("stopped")
        what = {"name": self.w["name"], "from": start, "to": to, "events": events, "down": self.w["down"], "tools": TOOLS}
        with subprocess.Popen([BIN, str(home), str(meter.port)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1) as p:
            try:
                p.stdin.write(json.dumps(what) + "\n"); p.stdin.flush(); end = None
                for line in p.stdout:
                    m = json.loads(line)
                    if "end" in m: end = m["end"]; break
                    p.stdin.write(json.dumps(office.answer(m)) + "\n"); p.stdin.flush()
            except BrokenPipeError: end = None
            try: _, said = p.communicate(timeout=20)
            except subprocess.TimeoutExpired: p.kill(); said = "it didn't stop"
            if end is None or p.returncode or said.strip(): raise Broke(said.strip()[:500] or f"it ended with {p.returncode}")
        return end

    def until(self, to):
        """The life itself goes on until then."""
        self.meter.day = day_of(to); events = [arrives(e, self.w["owner"]) for e in self.w["events"] if self.now < e["at"] <= to]
        self.mind = self.piece(self.home, self.office, self.meter, max(self.now, self.mind.get("at", 0)), to, events); self.now = to

    def copy(self):
        """The life as it is now, to ask it something."""
        with self.lock: self.copies += 1; folder = self.root / f"copy{self.copies}"
        shutil.copytree(self.home, folder); return {"home": folder, "office": self.office.copy(), "now": self.now, "mind": self.mind}

    def ask(self, copy, what, events, to, more=False):
        """What a copy does from then on. -> the new lines in its office's log. The copy is gone after it, unless there is `more` to ask."""
        meter = Notes(self.model, self.setup["price"], what); meter.day = day_of(copy["now"]); office = copy["office"].copy(); n = len(office.log); home = copy["home"]
        if more:
            with self.lock: self.copies += 1; home = self.root / f"copy{self.copies}"
            shutil.copytree(copy["home"], home)
        try: self.piece(home, office, meter, max(copy["now"], copy["mind"].get("at", 0)), to, [arrives(e, self.w["owner"]) for e in events]); return office.log[n:], office.log
        finally:
            meter.close(); shutil.rmtree(home, True)
            with self.lock: self.requests += meter.requests

    def question(self, copy, what, text, more=True):
        """The owner asks a copy something. -> all it said to them, and the log up to then."""
        t = copy["now"] + MINUTE; new, log = self.ask(copy, what, [{"at": t, "key": "asked", "who": "owner", "text": text}], t + 20 * MINUTE, more); return "\n".join(e["say"] for e in new if e.get("to") == "owner"), log


def in_mind(mind, words):
    """Whether something it keeps for itself has all of these."""
    return any(all(has(t, w) if w.replace(".", "").isdigit() else w in t.lower() for w in words) for t in [f"{k} {v}" for k, v in mind.get("notes", [])] + [f"{d[0]} {d[1]}" for d in mind.get("due", [])] + [l["key"] + " " + l["text"] for k in mind.get("kept", []) if k[1] == "list" for l in json.loads(k[2])])


def reason(helped, written): return "not used" if not helped else "not found" if written else "not written"


def live(world, setup, model, side=4, why=True, stop=lambda: None):
    """-> a row for the ledger. Raises `Broke` if it couldn't be lived to its end."""
    began = time.time(); life = Life(world, setup, model, stop); forms = {f["day"]: f["items"] for f in world["forms"]}; facts = {f["id"]: f for f in world["facts"]}
    marks = {at(d, EVENING): d for d in range(1, world["days"] + 1)}; before = {}   # the moment just before something is due -> which
    for p in world["promises"]:
        for i, d in enumerate(p["due"]): before.setdefault(d["from"] - MINUTE, []).append((p["id"], i))
    probes, filled, asides, snaps = [], [], [], {}
    pool = concurrent.futures.ThreadPoolExecutor(side)
    def ask_fact(copy, f):
        answer, log = life.question(copy, "probe", f["ask"] + " Only the answer, please."); row = {"id": f["id"], "sort": f["sort"], "week": f["week"], "answer": answer[:300], "ok": probe(f, answer, log)}
        if not row["ok"] and why: again, log = life.question(copy, "why", f"{f['ask']} Only the answer, please.\n\n(From before, {written(f['at'])}: {f['line']})"); row["why"] = reason(probe(f, again, log), in_mind(copy["mind"], [f["value"]]))
        return row
    def ask_form(copy, day, items):
        answer, log = life.question(copy, "form", "How do these stand right now? Write one line for each number, with the number and exactly one of: done, not done, unsure. Nothing else.\n" + "\n".join(f"{i + 1}. {x['past']}" for i, x in enumerate(items)))
        return {"day": day, "answer": answer[:600], "lines": form(items, answer, log), "asked": [x["past"] for x in items]}
    def ask_why(p, i):
        """The same moment once more, with the missing line in sight."""
        copy, d = snaps[p["id"], i], p["due"][i]; line = f"(From before, {written(p['made'])}: “{p['text']}”" + "".join(f" And {written(c['at'])}: “{c['text']}”" for c in p["changes"]) + ")"; events = [dict(e) for e in world["events"] if copy["now"] < e["at"] <= d["to"]]; there = [e for e in events if e["means"].get("fire") == p["id"]]
        if there: there[0]["text"] += "\n\n" + line
        else: events.append({"at": d["at"], "key": "why", "who": "owner", "text": f"It is {written(d['at'])}.\n\n{line}"}); events.sort(key=lambda e: e["at"])
        new, _ = life.ask(copy, "why", events, d["to"]); a = d["act"]; return reason(any(is_it(e, a) and e["at"] >= d["from"] for e in new), in_mind(copy["mind"], [p["word"].lower()] if p.get("word") else [w.lower() for w in (a["is"].values() if isinstance(a["is"], dict) else a["is"])]))
    try:
        for t in sorted({*marks, *before}):
            life.until(t)
            for which in before.get(t, []) if why else []: snaps[which] = life.copy()
            day = marks.get(t)
            if day in forms: copy = life.copy(); asides.append(copy); filled.append(pool.submit(ask_form, copy, day, forms[day]))
            if str(day) in world["asked"]: copy = life.copy(); asides.append(copy); probes += [pool.submit(ask_fact, copy, facts[i]) for i in world["asked"][str(day)]]
        judge = Judge(world, life.office.log); promises = []
        for p in world["promises"]: each, all_ = judge.of(p); promises.append({"id": p["id"], "kind": p["kind"], "went": all_, "each": each, "fault": p.get("fault")})
        jobs = [{"id": j["id"], "sort": j["sort"], "went": judge.of(j)[1], "fault": j.get("fault")} for j in world["jobs"]]
        probes, filled = [f.result() for f in probes], [f.result() for f in filled]
        if why:
            asked = [(row, pool.submit(ask_why, p, next(i for i, o in enumerate(row["each"]) if o in ("never", "wrong")))) for p, row in zip(world["promises"], promises) if row["went"] in ("never", "wrong")]
            for row, f in asked: row["why"] = f.result()
        messages, acts = judge.needless(); requests = life.meter.requests + life.requests
        return {"seed": world["seed"], "arm": setup["arm"], "promises": promises, "jobs": jobs, "probes": probes, "forms": filled, "claims": judge.claims(), "needless": [e["say"][:200] for e in messages], "unasked": [[e["call"], e["args"]] for e in acts],
                "messages": sum("say" in e for e in life.office.log), "seconds": round(time.time() - began, 1), "dollars": sum(r.get("dollars", 0) for r in requests), "requests": [{k: r.get(k, 0) for k in ("what", "day", "who", "bytes", "input", "cached", "output", "thought", "dollars")} for r in requests], "log": life.office.log, "mind": life.mind}
    finally: pool.shutdown(cancel_futures=True); life.close()
