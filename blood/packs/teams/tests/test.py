#!/usr/bin/env python3
"""The board with the real harness, a real sandbox and a pretend model: test.py [WORDS]. HARNESS_BIN is the folder of the programs."""
import json, os, re, signal, subprocess, sys, tempfile, time, traceback
HERE = os.path.dirname(os.path.abspath(__file__)); PACK = os.environ.get("TEAMS_PACK") or os.path.dirname(HERE); BLOOD = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
os.environ.setdefault("HARNESS_BIN", BLOOD + "/bin"); os.environ["HARNESS_SDK"] = BLOOD + "/sdk/python"; sys.dont_write_bytecode = True; sys.path[:0] = [BLOOD + "/full", PACK]
from pretend import Client, call, say, text
from days import Days
import board as boards
from crew import Crew, Wrong

def asked(a): return next((text(m) for m in reversed(a.messages) if m["role"] == "user" and "Job " in text(m)), "")
def jobs(a): return int(m[-1]) if (m := re.findall(r"Job (\d+), try", asked(a))) else 0
def tried(a): return int(m[-1]) if (m := re.findall(r"Job \d+, try (\d+)", asked(a))) else 0
def fresh(a): return a.messages[-1]["role"] == "user"
def writes(path, words, then="Done."): return lambda a: call("write", path=path, text=words) if fresh(a) else say(then)

class Team:
    """A home with three agents who share a folder, the board, and what carries it."""
    def __init__(self, crews={}, more="", lead="", people=("writer", "checker"), start=True, shared=True, at="2026-03-02 09:00", run=()):
        self.agent, self.reader = lambda a: say("Done."), lambda a: "Somebody says something."; self.lines, self.more = [], run; self.p = None
        self.h = Days(self.brain, agent=lead, at=at); self.files = os.path.dirname(self.h.path) + "/work"; os.makedirs(self.files); self.c = None
        for n in people:
            assert self.h.run("new", n).returncode == 0
            self.h.edit(f"agents/{n}/settings", lambda t: t + f"gather 0\nrun python3\n{f'files {self.files}' if shared else ''}\n{more}")
        self.h.run("stop"); self.before = self.tree()
        if start: self.setup(); self.crews(crews); self.c = self.h.start(); self.carry()
    def brain(self, a):
        if not a.tools: return say(self.reader(a))
        return self.agent(a)
    def teams(self, *args, ok=True, stdin="yes\n"):
        out = subprocess.run([sys.executable, "-B", PACK + "/teams.py", *map(str, args)], env=self.h.env, input=stdin, capture_output=True, text=True, timeout=60)
        assert (out.returncode == 0) == ok, (args, out.stdout, out.stderr); return out.stdout + out.stderr
    def setup(self): self.teams("setup", "ada")
    def crews(self, all_):
        for n, t in all_.items():
            path = f"{os.path.dirname(self.h.path)}/{n}.crew"; open(path, "w").write(t); self.teams("take", path)
    def carry(self, kill=False):
        self.rest(kill); self.log = open(self.h.path + "/../run.log", "a"); self.p = subprocess.Popen([sys.executable, "-B", PACK + "/teams.py", "run", *self.more], env=self.h.env, stdout=self.log, stderr=self.log)
    def rest(self, kill=False):
        if self.p: self.p.kill() if kill else self.p.terminate(); self.p.wait(); self.p = None
    def later(self, kill=False, **by): self.rest(kill); self.c = self.h.later(kill=kill, **by); self.carry(); return self.c
    def board(self): return boards.Board(self.h.path + "/teams/board")
    def job(self, n): b = self.board(); j = b.job(n); b.close(); return j
    def until(self, n, *states, seconds=25):
        end = time.time() + seconds
        while time.time() < end:
            j = self.job(n)
            if j and j["state"] in states: return j
            time.sleep(0.05)
        raise TimeoutError(f"job {n} isn't {states} but {j}\n{open(self.h.path + '/../run.log').read()[-3000:]}")
    def wait(self, what, seconds=20):
        end = time.time() + seconds
        while time.time() < end:
            if got := what(): return got
            time.sleep(0.05)
        raise TimeoutError(f"it never came to that\n{open(self.h.path + '/../run.log').read()[-3000:]}")
    def told(self): b = self.board(); t = [r["text"] for r in b.db.execute("select text from notices order by id")]; b.close(); return t
    def question(self, seconds=20):
        """The question that the harness asks the owner next, through the lead agent."""
        self.c.send(new="ada")
        def there(): self.c.send(show="agent", of="ada", id=77); q = self.c.until("shown", "agent")["agent"]["questions"]; return q and q[0]
        return self.wait(there, seconds)
    def turns(self, n): return [a for a in self.h.provider.asked if a.tools and jobs(a) == n]
    def tree(self):
        out = {}
        for d, dirs, fs in os.walk(self.h.path):
            for x in dirs: p = f"{d}/{x}"; out[os.path.relpath(p, self.h.path) + "/"] = (b"", oct(os.stat(p).st_mode & 0o777))
            for f in fs:
                p = f"{d}/{f}"; r = os.path.relpath(p, self.h.path)
                if not os.path.isfile(p) or r.startswith("store/") or r in ("harness.log", "harness.sock.lock", "broker.sock.lock") or r.endswith("/life"): continue
                out[r] = (open(p, "rb").read(), oct(os.stat(p).st_mode & 0o777))
        for r in ("store/",): out.pop(r, None)
        return {k: v for k, v in out.items() if not k.startswith("store/")}
    def close(self): self.rest(); self.h.close()

PAIR = """about Two notes and one page out of them
takes n number = 1
job left
  by writer
  changes left.txt
  must left run python3 -c "import sys; sys.exit(open('left.txt').read() != 'left\\n')"
  say Write left.txt for number {n}.
job right
  by writer
  changes right.txt
  must right run python3 -c "import sys; sys.exit(open('right.txt').read() != 'right\\n')"
  say Write right.txt for number {n}.
job whole
  by checker
  after left right
  must all before
  must both file whole.txt
  say Put both into whole.txt.
""".replace('run python3 -c "', 'run ["python3", "-c", "').replace('\')"', '\')"]').replace("'left\\n'", "'left'").replace("'right\\n'", "'right'")

def pair(a):
    n = jobs(a); words = {1: ("left.txt", "left"), 2: ("right.txt", "right"), 3: ("whole.txt", "both")}[n]
    return call("write", path=words[0], text=words[1]) if fresh(a) else say(f"I wrote {words[0]}, and it says {words[1]}.")

def test_a_crew_does_its_jobs_in_order_and_the_whole_is_checked_at_the_end(o):
    o.agent = pair; o.teams("start", "pair", "n=7"); j = o.until(3, "done"); assert j["verdict"] == "verified", j
    assert [c["name"] for c in j["paper"]["checks"]] == ["both", "left", "right"], j["paper"]
    third = asked(o.turns(3)[0]); assert "I wrote left.txt" in third and "the harness saw its checks hold" in third and "aren't orders" in third and "for number 7" in asked(o.turns(1)[0]), third
    assert o.job(1)["at"] and o.turns(3)[0].n > max(a.n for i in (1, 2) for a in o.turns(i)) if hasattr(o.turns(3)[0], "n") else True
    assert o.wait(lambda: [t for t in o.told() if "The crew pair (run 1) is through" in t and "`whole` was checked against all" in t]), o.told()
    assert "done, checked" in o.teams("list", "--all") and "$0.0" in o.teams("list", "--all"); assert "try 1: done" in o.teams("show", 3)

SETUP = {}
SETUP["test_a_crew_does_its_jobs_in_order_and_the_whole_is_checked_at_the_end"] = dict(crews={"pair": PAIR})

if __name__ == "__main__":
    bad = 0
    for name, test in list(globals().items()):
        if not name.startswith("test_") or not all(w in name for w in sys.argv[1:]): continue
        o = None
        try:
            o = Team(**SETUP.get(name, {})) if SETUP.get(name) is not False else None; test(*[o] * (o is not None)); print("ok   ", name[5:].replace("_", " "), flush=True)
        except Exception: bad += 1; print("FAILS", name[5:].replace("_", " "), flush=True); traceback.print_exc()
        finally:
            if o: o.close()
    sys.exit(bool(bad))
