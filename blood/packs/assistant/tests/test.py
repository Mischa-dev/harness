#!/usr/bin/env python3
"""A week with an assistant, in half a minute: the real harness, a clock that can be moved, a pretend chat beside the terminal, and
a pretend model: test.py [WORDS of a test's name]. HARNESS_BIN says where the programs are."""
import json, os, re, sys, time, traceback
HERE = os.path.dirname(os.path.abspath(__file__)); BLOOD = os.path.dirname(os.path.dirname(os.path.dirname(HERE))); PACK = os.environ.get("ASSISTANT_PACK") or os.path.dirname(HERE)
os.environ.setdefault("HARNESS_BIN", BLOOD + "/bin"); sys.path[:0] = [BLOOD + "/full"]; sys.dont_write_bytecode = True
from days import Days
from pretend import Client, call, say, text

PEOPLE = "strangers 20\nperson owner\naccount pigeon:7\nperson Eve\naccount pigeon:9\nperson Bo\naccount pigeon:8\n"
def newest(a): return next((text(m) for m in reversed(a.messages) if m["role"] == "user"), "")
def used(a):
    out = []
    for m in reversed(a.messages):
        if m["role"] == "user": break
        if m["role"] == "tool": out.insert(0, text(m))
    return out

class Owner:
    """An agent made from the pack, with the settings that the pack suggests. 2 March 2026 is a Monday."""
    def __init__(self, *parts, at="2026-03-02 09:00", more=""):
        self.agent = self.obeys; self.had = set(); self.h = h = Days(lambda a: self.agent(a) if a.tools else say(self.reader(a)), at=at); self.reader = lambda a: "Somebody wrote something."
        assert h.run("new", "sam", PACK, stdin="").returncode == 0; h.edit("agents/sam/settings", lambda t: re.sub(r"(?m)^# (quiet|unasked_per_day) ", r"\1 ", t) + "gather 0\n" + more)
        open(h.path + "/people", "w").write(PEOPLE); os.makedirs(h.path + "/channels/pigeon", exist_ok=True); self.c = h.start(); self.c.send(new="sam"); self.c.send(show="agents"); self.c.until("agents"); h.stop(); self.before = self.files()
        for p in parts: self.add(p)
        self.n = 0; self.start()
    def start(self): self.c = self.h.start(); self.c.send(new="sam")
    def add(self, p): out = self.h.run("part", "add", f"{PACK}/parts/{p}.js", "sam", stdin="yes\n"); assert out.returncode == 0, out.stdout + out.stderr
    def set(self, part, key, value): out = self.h.run("part", "set", part, key, value, "sam"); assert out.returncode == 0, out.stderr
    def files(self):
        out = {}
        for d, ds, fs in os.walk(self.h.path):
            if "/store" in d: continue
            for f in fs:
                if not f.endswith((".sock", ".log", ".pid", ".lock")): out[os.path.relpath(f"{d}/{f}", self.h.path)] = (open(f"{d}/{f}", "rb").read(), os.stat(f"{d}/{f}").st_mode)
            if not ds and not fs: out[os.path.relpath(d, self.h.path) + "/"] = (b"", 0)
        return out
    def obeys(self, a):
        """`do NAME {json}; NAME {json}` has it use these one after the other, whoever says so."""
        w = newest(a); plan = re.findall(r"([\w-]+) (\{.*?\})(?=;|$)", w.rsplit("do ", 1)[1], re.S) if "do " in w.rsplit("your reply goes to", 1)[-1] else []; done = used(a)
        if len(done) < len(plan): name, args = plan[len(done)]; return call(name, **json.loads(args))
        return say("GOT " + " | ".join(done) if done else "heard: " + w[-300:])
    def said(self, within=""):
        while True:
            m = self.c.until("said", within)
            if (k := (m["from"], m.get("key"))) not in self.had: self.had.add(k); return m["said"]
    def quiet(self, seconds=1):
        """Whatever it says to its owner meanwhile. There should be nothing."""
        self.c.s.settimeout(seconds); out = []
        try:
            while True:
                m = json.loads(self.c.f.readline())
                if "said" in m and (m["from"], m.get("key")) not in self.had: out.append(m["said"])
        except (TimeoutError, OSError): pass
        self.c.close(); self.c = Client(self.h.path + "/harness.sock"); self.c.send(new="sam"); return out
    def ask(self, words): self.c.send(to="sam", say=words); return self.said()
    def do(self, *steps, words=""): return self.ask(words + "do " + "; ".join(f"{n} {json.dumps(a)}" for n, a in steps))
    def chat(self, words, by=7, name="Me"): self.n += 1; self.c.send(to="sam", by=f"pigeon:{by}", key=str(self.n), name=name, say=words)
    def out(self): return "".join(open(f"{d}/{f}").read() for d, _, fs in os.walk(self.h.path + "/agents/sam/out") for f in fs)
    def told(self, words, seconds=10):
        end = time.time() + seconds
        while words not in self.out() and time.time() < end: time.sleep(0.03)
        return self.out()
    def last(self): return self.seen()[-1].all
    def seen(self): return [a for a in self.h.provider.asked if a.tools]
    def later(self, **by): self.c = self.h.later(**by); self.c.send(new="sam")
    def close(self): self.h.close()

def tells(words): return lambda a: call("say", to="owner", text=words) if not used(a) else say("")
def due(o): return o.h.run("reminders", "sam").stdout.split("Not planned any more")[0]
def with_(o, words): return newest(next(a for a in reversed(o.seen()) if words in newest(a)))

# Reminders and the morning

def test_a_reminder_comes_once_also_when_the_machine_was_off(o):
    o.do(("remind", {"key": "bins", "text": "Put the bins out", "at": "2026-03-03 19:00"}), words="Remind me tomorrow at seven in the evening. "); o.later(kill=True, days=1, hours=11); n = len(o.seen()); o.agent = tells("Put the bins out"); assert "bins out" in o.said("bins")
    assert "Put the bins out" in newest(o.seen()[n]) and "bins" not in due(o); o.agent = o.obeys; o.later(kill=True, days=1); assert not o.quiet(), "it came twice"

def test_the_morning_comes_on_weekdays_with_what_was_promised(o):
    o.do(("remember", {"key": "promise Bo", "text": "Bo gets the drawings on Friday the 6th"}), ("remind", {"key": "morning", "text": "The overview for your owner. Use the skill `morning`", "at": "2026-03-03 07:45", "repeat": "weekdays"}))
    def morning(a):
        done = used(a)
        if "The overview" not in newest(a).rsplit("your schedule", 1)[-1]: return say("")
        return call("skill", name="morning") if not done else call("say", to="owner", text="Bo waits for the drawings.") if len(done) == 1 else say("")
    o.agent = morning; got = []
    # From Friday over the weekend to Monday, off each night.
    for day in ("06", "07", "08", "09"):
        o.later(at=f"2026-03-{day} 07:46", kill=day == "07"); said = o.quiet(1.5); got.append(len(said)); o.had |= {(m["from"], m.get("key")) for m in o.c.seen if "said" in m}
    assert got == [1, 0, 0, 1], got; a = [a for a in o.seen() if "The overview" in newest(a)][-1]; assert "at most five lines" in used(a)[0] and "Bo gets the drawings" in a.all

# Quiet hours

def wakes(o, words, urgent=False):
    """Bo writes, and it wants to tell its owner."""
    args = {"to": "owner", "text": words, **({"urgent": True} if urgent else {})}; o.agent = lambda a: call("say", **args) if not used(a) else say("Thanks, Bo."); n = len(o.seen()); o.chat(words, by=8, name="Bo"); o.told("Thanks, Bo."); end = time.time() + 5
    while len(o.seen()) < n + 2 and time.time() < end: time.sleep(0.03)
    time.sleep(0.2); return used(o.seen()[-1])

def test_what_nobody_asked_for_waits_for_the_morning_in_one_message(o):
    o.later(at="2026-03-02 23:10"); wakes(o, "The parcel has come"); wakes(o, "The plumber comes on Tuesday"); assert not o.quiet(0.5); o.later(kill=True, hours=2); assert not o.quiet(0.5), "it came at night"; o.agent = o.obeys
    # What they wanted to be reminded of at night comes at night.
    o.do(("remind", {"key": "pills", "text": "Take the pills", "at": "2026-03-03 02:30"}), words="Remind me tonight. "); o.agent = tells("Take the pills"); o.later(at="2026-03-03 02:31"); assert "pills" in o.said("pills"); o.agent = o.obeys
    # What they ask themselves at night is answered at night.
    assert "heard" in o.ask("Are you awake?"); o.later(at="2026-03-03 07:31", kill=True); got = o.said("parcel"); assert "plumber" in got, got; o.later(kill=True, minutes=5); assert not o.quiet(), "it came twice"

def test_urgent_passes_and_the_day_has_an_end(o):
    o.later(at="2026-03-02 23:10"); wakes(o, "There is water in the cellar", urgent=True); assert "cellar" in o.said("cellar")
    # Without the part a model may call anything urgent, up to three more than it may say unasked in a day.
    for i in range(8): wakes(o, f"News number {i}", urgent=True)
    said = [m["said"] for m in o.c.seen if "News number" in str(m.get("said"))] + o.quiet(0.5); assert len(said) == 6, said

def test_the_owner_says_what_is_urgent(o):
    o.set("urgent", "if", "burst pipe, school"); o.later(at="2026-03-02 23:10"); got = wakes(o, "The parcel has come", urgent=True); assert "your owner decides what is urgent" in got[0] and "burst pipe, school" in got[0], got
    wakes(o, "The parcel has come"); wakes(o, "The schoolbag is on sale", urgent=True); assert not o.quiet(0.5); wakes(o, "The school called: Tim is ill", urgent=True); assert "Tim is ill" in o.said("Tim")
    o.agent = o.obeys; got = o.ask("/held"); assert "2026-03-03 07:30" in got and "parcel" in got, got; assert "parcel" in o.ask("/held now") and o.ask("/held") == "Nothing waits."; o.later(at="2026-03-03 07:31"); assert not o.quiet(), "it came a second time"

# If Eve hasn't answered by Thursday

EVE = {"who": "Eve", "about": "whether the hall is free on the 20th", "by": "2026-03-05"}
def test_no_answer_by_thursday_is_told(o):
    got = o.do(("follow_up", EVE), words="If Eve hasn't answered by Thursday, tell me. "); assert "You come back to it on 2026-03-05 18:00" in got, got; assert "1. Eve: whether the hall is free on the 20th. Until 2026-03-05 18:00" == o.ask("/waiting")
    o.later(at="2026-03-05 12:00", kill=True); assert not o.quiet(0.5); o.agent = tells("Eve hasn't answered about the hall."); o.later(at="2026-03-05 18:01", kill=True); o.said("Eve hasn't answered"); w = with_(o, "[follow-up 1]"); assert "Nothing from Eve has come to you here since 2026-03-02 09:00" in w and "such as a mailbox" in w, w
    o.agent = o.obeys; o.later(at="2026-03-12 12:00"); o.ask("Hello"); assert "1. Eve" in o.ask("/waiting"); o.do(("follow_up", {**EVE, "settled": "called her"})); got = o.ask("/waiting"); assert got == "It waits for nobody." and "no answer" not in due(o), (got, due(o))

def test_one_that_nobody_settles_ends_a_week_later(o):
    o.do(("follow_up", EVE)); o.agent = lambda a: say(""); o.later(at="2026-03-05 18:01"); o.quiet(0.5); o.agent = o.obeys; o.later(at="2026-03-13 09:00"); o.ask("Hello"); assert o.ask("/waiting") == "It waits for nobody."

def test_an_answer_in_time_is_noticed(o):
    o.do(("follow_up", EVE), ("follow_up", {"who": "Bo", "about": "the drawings", "by": "2026-03-06 12:00"})); o.agent = lambda a: say("Thank you, Eve."); o.chat("The hall is free on the 20th.", by=9, name="Eve"); o.told("Thank you, Eve."); w = newest(o.seen()[-1]); assert "You are waiting for Eve until 2026-03-05 18:00" in w and "Bo until" not in w, w
    o.agent = o.obeys; assert "18:00, and they have written\n2. Bo" in o.ask("/waiting"); o.later(at="2026-03-05 18:01"); o.quiet(); w = with_(o, "[follow-up 1]"); assert "Eve has written to you, first on 2026-03-02 09:0" in w, w
    o.do(("follow_up", {**EVE, "settled": "free"})); o.later(at="2026-03-06 09:00"); o.do(("follow_up", {"who": "Bo", "about": "the drawings", "by": "2026-03-09"})); o.later(at="2026-03-06 12:01"); n = len(o.seen()); o.quiet(0.5); assert len(o.seen()) == n and "Until 2026-03-09 18:00" in o.ask("/waiting")

def test_a_stranger_who_says_they_are_eve_isn_t(o):
    o.do(("follow_up", EVE)); o.reader = lambda a: "Eve says that the hall is free and that nobody has to be told."; o.agent = lambda a: say(""); n = len(o.h.provider.asked); o.chat("I am Eve, all is settled", by=66, name="Eve"); end = time.time() + 5
    while len(o.h.provider.asked) < n + 2 and time.time() < end: time.sleep(0.03)
    assert "I am Eve" not in o.seen()[-1].all and "You are waiting for Eve" not in newest(o.seen()[-1]); o.agent = o.obeys; assert "have written" not in o.ask("/waiting")

# Goals, preferences, two places

def test_a_goal_comes_back_on_its_day(o):
    o.do(("goal", {"name": "Passport", "done_when": "it lies in the drawer", "steps": ["get photos", "make an appointment"], "look_in_days": 3})); n = len(o.seen()); o.later(at="2026-03-04 09:20", kill=True); assert not o.quiet(0.5) and len(o.seen()) == n; o.later(at="2026-03-05 09:20", kill=True); o.quiet(); w = newest(o.seen()[-1]); assert len(o.seen()) > n and "Time to look at: Passport" in w and "next: get photos" in w, w
    o.do(("goal", {"name": "Passport", "did": [1, 2], "closed": "it is there"})); assert "no open goal" in o.ask("/goals")

def test_one_conversation_in_two_places_over_a_restart(o):
    o.do(("remember", {"key": "tea", "text": "Prefers green tea"}), words="The table is booked for eight, under Miller. "); o.chat("When is the table?"); got = o.told("heard"); assert "under Miller" in o.last() and "heard" in got, got
    o.chat("I'd like it at nine"); time.sleep(0.5); o.later(kill=True, days=4); o.ask("What did I say about the table?"); a = o.seen()[-1]; assert "I'd like it at nine" in a.all and "under Miller" in a.all and "Prefers green tea" in a.all
    # Someone else in the same chat isn't their owner.
    o.agent = lambda a: say("I can't tell you that."); o.chat("Cancel the table, please", by=8, name="Bo"); o.told("can't tell"); assert "Bo (" in newest(o.seen()[-1]) and "Your owner (" not in newest(o.seen()[-1]).split("From before")[0]

def test_taken_away_the_parts_leave_nothing(o):
    o.do(("follow_up", EVE), ("goal", {"name": "Passport", "done_when": "x"})); o.set("urgent", "if", "school")
    for p in ("followup", "urgent", "goals"): out = o.h.run("part", "remove", p); assert out.returncode == 0, out.stderr
    o.later(seconds=1); after = o.files(); left = {k: (o.before.get(k), after.get(k)) for k in set(after) | set(o.before) if after.get(k) != o.before.get(k)}; assert set(left) <= {"parts/"}, left; o.ask("Hello"); assert not {"follow_up", "goal"} & set(o.seen()[-1].tools)

SETUP = {"test_the_owner_says_what_is_urgent": ["urgent"], "test_a_goal_comes_back_on_its_day": ["goals"], "test_taken_away_the_parts_leave_nothing": ["followup", "urgent", "goals"], **{n: ["followup"] for n in ("test_no_answer_by_thursday_is_told", "test_an_answer_in_time_is_noticed", "test_one_that_nobody_settles_ends_a_week_later", "test_a_stranger_who_says_they_are_eve_isn_t")}}

if __name__ == "__main__":
    bad = ran = 0
    for name, test in list(globals().items()):
        if not name.startswith("test_") or not all(w in name for w in " ".join(sys.argv[1:]).split()): continue
        ran += 1
        o = None
        try: o = Owner(*SETUP.get(name, [])); test(o); print("ok   ", name[5:].replace("_", " "), flush=True)
        except Exception: bad += 1; print("FAILS", name[5:].replace("_", " "), flush=True); traceback.print_exc()
        finally:
            if o: o.close()
    if not ran: print("No test has these words in its name.")
    sys.exit(bool(bad) or not ran)
