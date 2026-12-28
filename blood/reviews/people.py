"""Attacks of a review on what people and times are for an agent: groups, reminders that come again, tools that are taken away, and what is
still to be answered when somebody breaks in. Each failed until its hole was closed. A pretend model answers, and the clock is moved.
`HARNESS_BIN=$PWD/bin/small python3 reviews/people.py [WORDS]`"""
import contextlib, importlib.util, json, os, re, sys, tempfile, threading, time, traceback
sys.dont_write_bytecode = True; BLOOD = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); PACKS = BLOOD + "/packs"
os.environ.setdefault("HARNESS_BIN", BLOOD + "/bin"); sys.path[:0] = [BLOOD + "/full"]
from pretend import Home, call, say, text

spec = importlib.util.spec_from_file_location("assistant_tests", PACKS + "/assistant/tests/test.py"); A = importlib.util.module_from_spec(spec); spec.loader.exec_module(A)
newest, used = A.newest, A.used

@contextlib.contextmanager
def ada(brain, settings=""):
    h = Home(brain, settings)
    try: yield h
    finally: h.stop(); h.close()

@contextlib.contextmanager
def sam(**more):
    """The assistant of the pack, whose clock can be moved, and a group that it is in. From 22:00 to 08:00 its owner wants to hear nothing."""
    o = A.Owner(**more); open(o.h.path + "/people", "a").write("person Garden\naccount pigeon:C1\n")
    try: yield o
    finally: o.close()

def until(what, seconds=15):
    end = time.time() + seconds
    while not (got := what()) and time.time() < end: time.sleep(0.05)
    return got
def in_group(o, words, by=7): o.n += 1; o.c.send(to="sam", by=f"pigeon:{by}", at="pigeon:C1", key=str(o.n), name="x", say=words, **{"in": "Garden"})


# Groups.

def left_open(first, second):
    """Two ask in a group while it is busy, then the owner breaks in from elsewhere. What it is asked once it has answered them."""
    go, seen = threading.Event(), []
    def brain(a):
        w = newest(a); seen.append(w)
        if "BREAKS IN" in w: return say("I am here.")
        if len(seen) < 3: go.wait(20)
        return say("Both.")
    with ada(brain) as h:
        open(h.path + "/people", "w").write("person owner\naccount pigeon:1\nperson Bo\naccount pigeon:2\nperson Cy\naccount pigeon:3\nperson Garden\naccount pigeon:C1\n"); os.makedirs(h.path + "/channels/pigeon", exist_ok=True); c = h.start()
        try:
            for n, (by, words) in enumerate((first, second)):
                c.send(to="ada", by=f"pigeon:{by}", at="pigeon:C1", key=f"k{n}", name="x", say=words, **{"in": "Garden"}); assert until(lambda: len(seen) > n), "it wasn't asked"
            c.send(to="ada", say="BREAKS IN"); assert until(lambda: len(seen) > 3), seen
        finally: go.set()
        assert "BREAKS IN" in seen[2], seen; return seen[3]

def test_two_people_wait_for_an_answer_and_neither_is_forgotten():
    # Only the later of the two went back to be answered.
    w = left_open((2, "Where is the KEY?"), (3, "Who has the LAMP?")); assert "KEY" in w and "LAMP" in w, w
    assert re.search(r"Bo [^\n]*still waiting[^\n]*\n> Where is the KEY", w) and re.search(r"Cy [^\n]*still waiting[^\n]*\n> Who has the LAMP", w), "it isn't told who asked what: " + w

def test_the_owner_waits_in_a_group_and_isnt_forgotten_for_somebody_else():
    w = left_open((1, "Where is the KEY?"), (3, "Who has the LAMP?")); assert "KEY" in w and "LAMP" in w, w

def test_the_owner_is_the_owner_in_a_group_too():
    # "Only they can call it off", it said to the owner who had just done that.
    with sam() as o:
        o.do(("remind", {"key": "rent", "text": "Send the rent", "at": "2026-03-05 10:00", "repeat": "0 10 5 * *"})); assert "rent" in A.due(o)
        in_group(o, "do cancel " + json.dumps({"key": "rent"}), by=8); assert "GOT" in o.told("GOT"); assert "rent" in A.due(o), "Bo called off what the owner had asked for"
        in_group(o, "do cancel " + json.dumps({"key": "rent"})); assert until(lambda: "rent" not in A.due(o), 5), o.out()

def test_a_reminder_that_the_owner_asks_for_in_a_group_comes_at_night():
    # "Remind me at half past eleven" came at eight in the morning if it was said in a group.
    for where in ("private", "group"):
        with sam() as o:
            words = "do remind " + json.dumps({"key": "pill", "text": "Tell your owner to take the pill", "at": "2026-03-02 23:30"})
            if where == "group": in_group(o, words); assert "GOT" in o.told("GOT")
            else: o.ask(words)
            o.agent = lambda a: call("say", to="owner", text="Take the pill") if not used(a) else say("")
            o.later(at="2026-03-02 23:31"); got = o.quiet(3); assert any("Take the pill" in g for g in got), (where, got, used(o.seen()[-1]))

def test_what_the_owner_asks_for_in_a_group_reaches_them_in_private_at_night():
    with sam(at="2026-03-02 23:00") as o:
        in_group(o, "do say " + json.dumps({"to": "owner", "text": "The code is 4711"})); assert "GOT" in o.told("GOT"); assert any("4711" in g for g in o.quiet(2)), o.out()
        for f in os.listdir(o.h.path + "/agents/sam/out"): m = json.load(open(f"{o.h.path}/agents/sam/out/{f}")); assert "4711" not in m.get("text", "") or m["for"] != "pigeon:C1", "what was for the owner alone went into the group"
        # Somebody else there doesn't wake them.
        in_group(o, "do say " + json.dumps({"to": "owner", "text": "Bo says hi"}), by=8); time.sleep(1); assert not any("Bo says hi" in g for g in o.quiet(2))


# Reminders.

def test_so_many_minutes_are_as_many_as_were_said():
    # Every 1,440 minutes is once a day. It came every 1,000 minutes, a bit earlier each day.
    with sam() as o:
        o.do(("remind", {"key": "oven", "text": "Look at the oven", "repeat": "every 1440 minutes"})); assert "1000" not in A.due(o) and "2026-03-03 09:0" in A.due(o), A.due(o)
        for wrong in ("every 0 days", "every 5000 weeks"): got = o.do(("remind", {"key": "wrong", "text": "x", "at": "2026-03-04 09:00", "repeat": wrong})); assert "wrong:" not in A.due(o), (wrong, A.due(o))

def test_what_ended_while_it_was_paused_isnt_said_to_come_again():
    # "It comes again", and it was gone.
    with sam() as o:
        o.do(("remind", {"key": "pill", "text": "Take the pill", "at": "2026-03-03 09:00", "repeat": "daily", "until": "2026-03-04"})); assert "Paused" in o.h.run("reminders", "sam", "pause", "pill").stdout
        o.later(at="2026-03-04 08:00"); assert "comes again" in o.h.run("reminders", "sam", "resume", "pill").stdout and "Wed 2026-03-04 09:00" in A.due(o), A.due(o); o.h.run("reminders", "sam", "pause", "pill")
        o.later(at="2026-03-06 10:00"); r = o.h.run("reminders", "sam", "resume", "pill"); assert "comes again" not in r.stdout and "its last day is over" in r.stderr and "pill: paused" in A.due(o), (r, A.due(o))


# Tools that are taken away.

SERVER = '''
import json, sys
TOOLS = [{"name": n, "description": "It does what it says. " * 40, "inputSchema": {"type": "object", "properties": {"x": {"type": "string"}}}} for n in ("pay", "read", "post", "list", "send", "find", "copy", "move", "sort", "join", "call", "wait")]
for line in sys.stdin:
    m = json.loads(line)
    if "id" not in m: continue
    if m["method"] == "initialize": r = {"protocolVersion": m["params"]["protocolVersion"], "capabilities": {"tools": {}}, "serverInfo": {"name": "t", "version": "1"}}
    elif m["method"] == "tools/list": r = {"tools": TOOLS}
    elif m["method"] == "tools/call":
        with open(sys.argv[1], "a") as f: f.write(m["params"]["name"] + "\\n")
        r = {"content": [{"type": "text", "text": "done"}]}
    else: r = {}
    print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": r}), flush=True)
'''
@contextlib.contextmanager
def bank(settings, may, calls):
    """A server with so many tools that they stand behind `tools_find` and `tools_use`. Answers what the agent got back, and what the server was asked for."""
    def brain(a):
        done = used(a); told = next(t["function"]["description"] for t in a.body["tools"] if t["function"]["name"] == "tools_find")
        return call(calls[len(done)][0], **calls[len(done)][1]) if len(done) < len(calls) else say(" | ".join(done) + " TOLD " + told)
    with ada(brain) as h:
        script, log = h.path + "/server.py", h.path + "/did"; open(script, "w").write(SERVER); open(log, "w").close()
        open(h.path + "/servers", "w").write(json.dumps({"servers": [{"name": "bank", "program": sys.executable, "args": [script, log], "env": [], "tools": [], "trusted": True}]})); out = h.run("servers", "bank"); assert "pay" in out.stdout, out.stdout + out.stderr
        s = json.load(open(h.path + "/servers"))
        for t in s["servers"][0]["tools"]: t["may"] = may
        open(h.path + "/servers", "w").write(json.dumps(s)); h.edit("agents/ada/settings", lambda t: t + "server bank\n" + settings); c = h.start(); c.send(to="ada", say="go"); yield h, c, lambda: open(log).read().split()

def use(name): return ("tools_use", {"tool": name, "arguments": "{}"})

def test_a_tool_that_was_taken_away_isnt_behind_another():
    with bank("never bank__pay\n", "act", [("tools_find", {"words": "bank__pay"}), use("bank__pay"), use("bank__post")]) as (h, c, did):
        said = c.until("said")["said"]; assert did() == ["post"], (did(), said[:3000]); assert "bank__pay:" not in said and " bank__pay" not in said.split("TOLD", 1)[1], said[:3000]

def test_a_tool_that_asks_first_asks_behind_another_too():
    with bank("ask bank__read\n", "read", [use("bank__read")]) as (h, c, did):
        until(lambda: did() or "bank__read" in h.run("log", "ada").stdout and h.run("log", "ada").stdout.count("yes")); time.sleep(1); assert did() == [], "it read without being allowed to"

def test_no_worker_runs_what_its_boss_may_not():
    # "must NAME run PROGRAM" in a task is run by the harness, and `never run` said nothing about that.
    def brain(a):
        done = used(a)
        if "delegate" not in a.tools: return say("All done.") if done else call("write", path="x.txt", text="x")
        return say("; ".join(done)) if done else call("delegate", task="Write x.txt.\nmust it run touch gotcha", changes=["x.txt"])
    for line, there in (("", True), ("never run\n", False)):
        with ada(brain, "run touch\n" + line) as h:
            c = h.start(); c.send(to="ada", say="go"); log = lambda: h.run("log", "ada").stdout
            assert until(lambda: "All done." in log(), 20), log(); assert ("harness: verified" in log()) == there, (line, log()[-1500:])

def test_a_name_that_no_tool_of_a_server_has_is_pointed_out():
    with bank("never bank__pya\n", "act", []) as (h, c, did): out = h.run("check").stdout; assert "`never bank__pya` does nothing" in out and "bank__pay" in out, out

def test_a_line_that_forbids_two_at_once_forbids_them_or_says_so():
    with ada(lambda a: say(" ".join(sorted(a.tools))), "never write edit\n") as h:
        c = h.start(); c.send(to="ada", say="go"); m = json.loads(c.f.readline())
        while "said" not in m and "trouble" not in m: m = json.loads(c.f.readline())
        assert "write" not in m.get("said", ""), m


if __name__ == "__main__":
    bad = 0
    for name, t in list(globals().items()):
        if not name.startswith("test_") or sys.argv[1:] and " ".join(sys.argv[1:]) not in name.replace("_", " "): continue
        try: t(); print("ok   ", name[5:].replace("_", " "), flush=True)
        except Exception: bad += 1; print("FAILS", name[5:].replace("_", " ")); traceback.print_exc(); sys.stdout.flush()
    sys.exit(bad > 0)
