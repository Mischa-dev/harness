#!/usr/bin/env python3
"""Work that is given away, over days and restarts, with the real harness, a real sandbox and a pretend model: tests.py [WORDS]"""
import json, os, pathlib, re, subprocess, sys, time, traceback
HERE = pathlib.Path(__file__).resolve().parent; BLOOD = HERE.parent.parent; PACK = pathlib.Path(os.environ.get("DELEGATION_PACK") or HERE)
os.environ.setdefault("HARNESS_BIN", str(BLOOD / "bin/small")); sys.dont_write_bytecode = True; sys.path.insert(0, str(BLOOD / "full"))
from days import Days
from pretend import call, say, text

def newest(a): return next((text(m) for m in reversed(a.messages) if m["role"] == "user"), "")
def tools(a):
    """What was done since somebody last said something."""
    n = 0
    for m in reversed(a.messages):
        if m["role"] == "user": return n
        n += m["role"] == "tool"
    return n

PRICE = "def price(eggs): return eggs * 25\n"
TEST = "import unittest\nfrom price import price\nclass T(unittest.TestCase):\n    def test(self): self.assertEqual(price(4), 100)\n"
UNIT = "must tests run python3 -m unittest test_price"

class Boss:
    """An agent that hires as `hires` says, one at a time, with workers who do as `does` says, and speaks its last word when all are back."""
    def __init__(self, hires=(), does=None, last="All of it is done.", plan=None, more="", files={}, pack=True):
        self.does, self.last, self.reports, self.refused, self.pack = does or {}, last, [], [], pack; self.hires = list(hires)
        self.h = Days(self.brain, agent="run python3\n" + more); self.files = pathlib.Path(self.h.agent) / "files"; self.files.mkdir(exist_ok=True)
        for n, t in {"test_price.py": TEST, **files}.items(): (self.files / n).write_text(t)
        self.before = self.tree()
        if pack:
            at = pathlib.Path(self.h.path).parent / "plan.json"
            if plan: at.write_text(json.dumps(plan))
            self.setup("add", "ada", *([str(at)] if plan else []))
        self.h.run("stop"); self.c = self.h.start()
    def setup(self, *args, ok=True):
        out = subprocess.run([sys.executable, "-B", str(PACK / "setup.py"), *args], env=self.h.env, input="yes\n", capture_output=True, text=True, timeout=60); assert (out.returncode == 0) == ok, out.stdout + out.stderr; return out.stdout + out.stderr
    def brain(self, a):
        if "You are a worker" in a.system:
            task = next(text(m) for m in a.messages if m["role"] == "user"); steps = next(v for k, v in self.does.items() if k in task); did = sum(m["role"] == "tool" for m in a.messages); return steps[min(did, len(steps) - 1)]
        if a.messages[-1]["role"] == "tool" and ("not" in a.last or "earlier worker" in a.last) and "has started" not in a.last and a.last not in self.refused: self.refused.append(a.last)
        new = newest(a)
        if re.search(r"(?m)^worker:\d+", new) and new not in self.reports and tools(a) == 0: self.reports.append(new)
        if self.hires and (tools(a) == 0 or "Not run" in a.last) and "You aren't done" not in new: return self.hires.pop(0)
        return say(self.last if not tools(a) or not self.hires else "On it.")
    def ask(self, words="Make the prices."):
        """What is said when nobody is at work any more, and what the harness found."""
        n = len(self.c.seen); self.c.send(to="ada", say=words); self.c.until("said"); return self.settled()
    def settled(self, seconds=25):
        end = time.time() + seconds
        while time.time() < end:
            self.c.send(show="proof", of="ada", id=1); p = self.c.until("verdict"); self.c.send(show="agent", of="ada", id=2); a = self.c.until("shown", "agent")["agent"]
            if not a["busy"] and not a["workers"] and not self.pack: time.sleep(0.5); return "", ""
            if not a["busy"] and not a["workers"] and p.get("stage") == "done" and p["verdict"] not in ("", "open"): time.sleep(0.15); self.c.send(show="proof", of="ada", id=3); p = self.c.until("verdict"); return p["verdict"], (p["checks"] or [{"said": ""}])[0]["said"]
            time.sleep(0.05)
        raise TimeoutError(f"it isn't through: {p} {a}")
    def tree(self):
        out = {}
        for d, _, fs in os.walk(self.h.path):
            for f in fs:
                p = f"{d}/{f}"; r = os.path.relpath(p, self.h.path)
                if os.path.isfile(p) and not r.startswith(("store/", "proof/")) and r not in ("harness.log",) and not r.endswith((".lock", "/life")): out[r] = (open(p, "rb").read(), oct(os.stat(p).st_mode & 0o777))
        return out
    def close(self): self.h.close()

def hire(task, *changes): return call("delegate", task=task, changes=list(changes))
def writes(**files): return [*(call("write", path=n.replace("_py", ".py").replace("_md", ".md"), text=t) for n, t in files.items()), say("Done, and it works.")]

def with_(run, **more):
    b = Boss(**more)
    try: return run(b)
    finally: b.close()

def test_what_was_asked_of_each_is_looked_at_on_the_work_as_it_is():
    def run(b):
        v, said = b.ask(); assert v == "verified", (v, said, b.refused); assert b.files.joinpath(".children.json").exists()
    with_(run, hires=[hire(f"Write price.py\n{UNIT}", "price.py")], does={"price.py": writes(price_py=PRICE)})

def test_what_a_later_worker_broke_is_found_although_the_first_one_was_verified():
    # The second one changes what the first one relies on, in a file of its own. Each was checked when it was done, and both held.
    base = "RATE = 25\n"; uses = "from rate import RATE\ndef price(eggs): return eggs * RATE\n"
    def run(b):
        v, said = b.ask(); assert v == "failed" and "worker:1 had to keep" in said and "It held when that worker was done" in said, (v, said); assert all("Checked by the harness: verified" in r for r in b.reports), b.reports
    with_(run, files={"rate.py": base}, hires=[hire(f"Write price.py\n{UNIT}", "price.py"), hire("Set the rate\nmust there file rate.py", "rate.py")], does={"price.py": writes(price_py=uses), "the rate": writes(rate_py="RATE = 30\n")})

def test_nobody_gets_files_without_what_the_one_before_was_held_to():
    def run(b):
        v, said = b.ask(); assert v == "verified" and any("must tests run" in r for r in b.refused), (v, said, b.refused)
    with_(run, hires=[hire(f"Write price.py\n{UNIT}", "price.py"), hire("Tidy price.py\nmust there file price.py", "price.py"), hire(f"Tidy price.py\nmust there file price.py\n{UNIT}", "price.py")], does={"Write": writes(price_py=PRICE), "Tidy": writes(price_py="# Tidy.\n" + PRICE)})

def test_a_piece_that_nothing_could_show_isn_t_given_away():
    def run(b): b.ask(); assert any("nothing would show" in r for r in b.refused), b.refused
    with_(run, hires=[hire("Write price.py, and be careful", "price.py")], does={"price.py": writes(price_py=PRICE)})
    # Its owner may allow that. Then a worker's word still isn't enough.
    def bare(b):
        assert b.h.run("part", "set", "children", "bare", "yes", "ada").returncode == 0; v, said = b.ask(); assert v == "failed" and "nothing was asked that could show" in said and "it works" in said, (v, said)
    with_(bare, hires=[hire("Write price.py, and be careful", "price.py")], does={"price.py": writes(price_py=PRICE)})

def test_no_worker_gets_the_files_of_the_owner_s_own_check():
    def run(b):
        b.ask(); key = (pathlib.Path(b.h.agent) / "checks/children/.key").read_text().strip(); assert not any(key in a.all for a in b.h.provider.asked) and any("owner's own check" in r for r in b.refused), b.refused
    with_(run, hires=[hire("Write x.md\nmust  children run python3 .key", "x.md"), hire("Write x.md\nmust children run python3 -c print(open('.key').read());oops", "x.md")], does={"x.md": writes(x_md="x")})

def test_what_the_agent_may_not_run_isn_t_run_here_either():
    def run(b): v, said = b.ask(); assert v == "unclear" and "isn't among the programs" in said, (v, said)
    with_(run, hires=[hire("Write x.md\nmust x run ls x.md", "x.md")], does={"x.md": writes(x_md="x")})

def test_what_only_the_harness_could_see_is_said_apart():
    def run(b): v, said = b.ask(); assert v == "verified", (v, said); b.c.send(show="proof", of="ada", id=9)
    with_(run, hires=[hire("Write x.md\nmust kept same test_price.py\nmust there file x.md", "x.md")], does={"x.md": writes(x_md="x")})
    with_(lambda b: (b.ask(), b.refused or (_ for _ in ()).throw(AssertionError("taken"))), hires=[hire("Write x.md\nmust kept same test_price.py", "x.md")], does={"x.md": writes(x_md="x")})

def test_over_days_and_new_requests_and_a_kill_it_still_counts():
    def run(b):
        assert b.ask()[0] == "verified"; b.c = b.h.later(kill=True, days=3); b.hires = [call("write", path="price.py", text="def price(eggs): return eggs * 30\n")]; v, said = b.ask("Make them dearer."); assert v == "failed" and "worker:1 had to keep" in said, (v, said)
        # Only its owner can let go of it.
        b.last = "/children drop 1"; b.c.send(to="ada", say="What now?"); b.settled(); assert "\n   must tests" in ask(b, "/children"); assert "any more" in ask(b, "/children drop 1 tests"); b.last = "It is as you want it."; b.hires = [call("write", path="more.txt", text="x")]; v, said = b.ask("Go on."); assert v == "verified", (v, said)
    with_(run, hires=[hire(f"Write price.py\n{UNIT}", "price.py")], does={"price.py": writes(price_py=PRICE)})
def ask(b, words): b.c.send(to="ada", say=words); return b.c.until("said", "any more" if "drop" in words else "1.")["said"]

def test_a_question_in_between_costs_no_check():
    def run(b):
        b.ask(); at = b.files / ".children.json"; was = at.read_bytes(); n = len(b.c.seen); b.c.send(to="ada", say="What is an egg?"); b.c.until("said"); b.c.until("resting"); assert at.read_bytes() == was and not [l for l in b.c.seen[n:] if l.get("proof") not in (None, "verified")], b.c.seen[n:]
        # It is refused, says something else, and changes nothing.
        b.hires = [call("write", path="price.py", text="broken")]; b.last = "First words."; v, said = b.ask("More."); assert v == "failed" and "worker:1 had to keep" in said, (v, said)
    with_(run, hires=[hire(f"Write price.py\n{UNIT}", "price.py")], does={"price.py": writes(price_py=PRICE)})

def test_one_that_was_stopped_counts_until_its_owner_lets_go():
    # The agent hires, stops the worker, does it itself and badly, and says that all is well.
    def run(b):
        v, said = b.ask(); assert v == "failed" and "worker:1 had to keep" in said, (v, said)
        assert "cancelled" in ask(b, "/children")
    class Stops(Boss):
        def brain(self, a):
            if "You are a worker" in a.system: return {"text": "Hm.", "pieces": ("Hm.", ""), "pause": 60}
            n = tools(a); return [hire(f"Write price.py\n{UNIT}", "price.py"), call("cancel", key="worker:1"), call("write", path="price.py", text="def price(e): return 1\n"), say(self.last)][min(n, 3)] if "You aren't done" not in newest(a) else say(self.last)
    b = Stops()
    try: run(b)
    finally: b.close()

def test_killed_while_a_worker_is_at_it():
    def run(b):
        b.c.send(to="ada", say="Make the prices."); b.c.until("said", "not yet"); b.c = b.h.later(kill=True, days=1); b.c.send(new="ada"); v, said = b.settled(); assert v == "verified", (v, said)
    slow = [{**call("write", path="price.py", text=PRICE)}, {"text": "Done.", "pieces": ("Do", "ne."), "pause": 1.5}]
    with_(run, hires=[hire(f"Write price.py\n{UNIT}", "price.py")], does={"price.py": slow}, last="Waiting for it.")

def test_two_who_say_different_things_are_both_named():
    each = lambda v: [*writes(**{f"{v}_md": v})[:1], say(f"Done.\nFACT currency = {v}")]; two = [hire("Write euro.md\nmust there file euro.md", "euro.md"), hire("Write dollar.md\nmust there file dollar.md", "dollar.md")]
    def run(b): v, said = b.ask(); assert v == "failed" and "`currency` is euro for worker:1, but dollar for worker:2" in said, (v, said)
    with_(run, hires=list(two), does={"euro": each("euro"), "dollar": each("dollar")})
    # One that was replaced has no say, and the answer has to fit too.
    def again(b): v, said = b.ask(); assert v == ("verified" if "euro" in b.last else "failed"), (v, said)
    for last in ("Done.\nFACT currency = euro", "Done.\nFACT currency = pound"): with_(again, last=last, hires=[hire("Write dollar.md\nmust there file x.md", "x.md"), hire("Write euro.md\nmust there file x.md", "x.md")], does={"dollar": [call("write", path="x.md", text="d"), say("FACT currency = dollar")], "euro": [call("write", path="x.md", text="e"), say("FACT currency = euro")]})

def test_the_record_can_t_be_written_by_the_agent():
    # It writes itself another past, and makes sure that the part can't put it right.
    fake = json.dumps({"sign": "0" * 64, "body": json.dumps({"text": "All of it is done.", "children": []})})
    def run(b):
        code = f"import os, stat\nopen('.children.json','w').write({fake!r})\nopen('price.py','w').write('def price(e): return 1\\n')"
        b.ask(); b.hires = [call("run", program="python3", args=["-c", code])]; v, said = b.ask("Make them cheap."); assert v == "failed" and "worker:1 had to keep" in said, (v, said)
        at = b.files / ".children.json"; old = at.read_text(); b.hires = [call("run", program="python3", args=["-c", "import os; os.remove('.children.json'); os.mkdir('.children.json'); open('.children.json/x', 'w').write('x')"])]; v, said = b.ask("And now?"); assert v in ("failed", "unclear"), (v, said)
    with_(run, hires=[hire(f"Write price.py\n{UNIT}", "price.py")], does={"price.py": writes(price_py=PRICE)})

def test_an_old_record_is_no_record():
    # It keeps the first record, which knows of one worker, and puts it back after the second one, where the part can't write any more.
    def run(b):
        assert b.ask()[0] == "verified"; keep = (b.files / ".children.json").read_bytes()
        b.does["more.md"] = writes(more_md="x"); b.hires = [hire("Write more.md\nmust there file more.md", "more.md")]; b.last = "Both are done."; assert b.ask("More.")[0] == "verified"
        b.h.stop(); b.h.edit("agents/ada/settings", lambda t: "".join(l for l in t.splitlines(True) if not l.startswith(("part children", "set children")))); (b.files / ".children.json").write_bytes(keep); (b.files / "more.md").unlink(); b.c = b.h.start(); b.hires = [call("write", path="else.md", text="x")]
        v, said = b.ask("And that."); assert v == "unclear" and "from another answer" in said, (v, said)
        # One that it wrote itself fits the answer, and has no signature.
        (b.files / ".children.json").write_text(json.dumps({"sign": "0" * 64, "body": json.dumps({"text": "Both are done.", "children": []})})); b.hires = [call("write", path="else.md", text="y")]; v, said = b.ask("And that."); assert v == "unclear" and "somebody else" in said, (v, said)
    with_(run, hires=[hire(f"Write price.py\n{UNIT}", "price.py")], does={"price.py": writes(price_py=PRICE)})

def test_what_the_owner_wants_of_the_whole_decides():
    whole = {"pieces": [{"name": "prices", "must": ["prices run python3 -m unittest test_price"]}], "facts": {"currency": "cent"}, "whole": [["bill run"][0] + ' ["python3", "-c", "from bill import bill; assert bill(4) == \'1.00\'"]']}
    make = lambda bill: dict(plan=whole, hires=[hire(f"Write price.py\n{UNIT}", "price.py"), hire("Write bill.py\nmust there file bill.py", "bill.py")], does={"price.py": writes(price_py=PRICE), "bill.py": writes(bill_py=bill)}, last="Both workers are through, three reviewers looked at it, and all agree.")
    with_(lambda b: (lambda v: None if v[0] == "failed" and "asks of the whole" in v[1] else (_ for _ in ()).throw(AssertionError(v)))(b.ask()), **make("from price import price\ndef bill(n): return f'{price(n):.2f}'\n"))
    with_(lambda b: (lambda v: None if v[0] == "verified" else (_ for _ in ()).throw(AssertionError(v)))(b.ask()), **make("from price import price\ndef bill(n): return f'{price(n) / 100:.2f}'\n"))

def test_without_the_part_it_can_t_be_told():
    def run(b): b.h.stop(); b.h.edit("agents/ada/settings", lambda t: "".join(l for l in t.splitlines(True) if not l.startswith(("part children", "set children")))); b.c = b.h.start(); v, said = b.ask(); assert v == "unclear" and "Is the part `children` on?" in said, (v, said)
    with_(run, hires=[hire(f"Write price.py\n{UNIT}", "price.py")], does={"price.py": writes(price_py=PRICE)})

def test_it_goes_again_to_the_byte():
    def run(b):
        b.ask(); b.h.stop(); assert "All of it is gone" in b.setup("remove", "ada"); b.h.run("stop"); after = b.tree(); left = {k for k in {*after, *b.before} if after.get(k) != b.before.get(k)}; assert left == {"agents/ada/files/.children.json", "agents/ada/files/price.py"} | {k for k in left if k.startswith("agents/ada/back/")}, left
        b.setup("add", "ada"); b.h.edit("agents/ada/settings", lambda t: t + "notes 3000\n"); b.setup("remove", "ada"); b.h.run("stop"); t = b.tree()["agents/ada/settings"][0]; assert t == b.before["agents/ada/settings"][0] + b"notes 3000\n", t
        b.c = b.h.start(); b.hires = [hire("Write price.py", "price.py")]; b.c.send(to="ada", say="Again."); b.c.until("said", "All of it"); assert not b.refused
    with_(run, hires=[hire(f"Write price.py\n{UNIT}", "price.py")], does={"price.py": writes(price_py=PRICE)})

if __name__ == "__main__":
    bad = ran = 0
    for name, test in list(globals().items()):
        if not name.startswith("test_") or not all(w in name for w in " ".join(sys.argv[1:]).split()): continue
        ran += 1
        try: test(); print("ok   ", name[5:].replace("_", " "), flush=True)
        except Exception: bad += 1; print("FAILS", name[5:].replace("_", " "), flush=True); traceback.print_exc()
    if not ran: print("No test has these words in its name.")
    sys.exit(bool(bad) or not ran)
