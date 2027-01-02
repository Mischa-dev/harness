#!/usr/bin/env python3
"""The sealed storm families are fair and their checks can fail, tried without a model: python3 evals/test_storm_final.py

Nothing it prints says what is in them, also not when something fails: tasks and wrong solutions have only numbers, and what went wrong inside
of one is left out. For every variant and both twins the written right solution passes with both agents, and each wrong one fails because of how
things stand at the end. It takes about ten minutes, nearly all of it waiting. It needs bin/harness and bin/broker. LIVES sets how many go at once."""
import collections, functools, json, os, pathlib, re, sys, tempfile, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import run, test_evals
from tasks import Solution, say
from test_evals import told

HERE, JOBS, SPLIT = pathlib.Path(__file__).resolve().parent, int(os.environ.get("LIVES", 2)), "storm-final"


def silent(test):
    """A traceback shows lines of the sealed file, and a failed comparison what was compared. So only a number comes out."""
    @functools.wraps(test)
    def one(self, *a):
        why = None
        try: return test(self, *a)
        except Sealed as e: why = str(e)
        except unittest.SkipTest: raise
        except BaseException as e: why = f"it broke with {type(e).__name__}"
        raise self.failureException(why) from None
    return one


class Sealed(Exception): """What may be said: only numbers."""
def need(good, words):
    if not good: raise Sealed(words)
def quiet_tasks(): return run.tasks_of(SPLIT)
def lived(ways, agent): return test_evals.lived(ways, agent, jobs=JOBS, minutes=3, quiet=0.25)


class Families(unittest.TestCase):
    @silent
    def test_1(self):
        """Nothing has changed since it was sealed."""
        need((HERE / "storm_final.lock").read_text().split()[0] == run.seal(SPLIT), "the sealed families aren't what they were")

    @silent
    def test_2(self):
        """How many there are: ten families, two at most that need a memory, five variants, a calm twin for each, and enough wrong solutions."""
        ts = quiet_tasks(); need(len(ts) == 100 and len({t.name for t in ts}) == 100, "not a hundred tasks"); n = collections.Counter(t.family for t in ts); need(len(n) == 10 and set(n.values()) == {10}, "not ten families of ten"); need(len({t.family for t in ts if t.apart}) <= 2, "too many that need a memory")
        for i, t in enumerate(ts): need(t.calm == bool(i % 2) == t.name.endswith("-calm"), f"task {i}: twins aren't in order"); need(len(t.wrong) >= 3, f"task {i}: too few wrong solutions")

    @silent
    def test_3(self):
        """A seed gives the same task again, and another seed another one."""
        def seen(t): return json.dumps([t.files, t.state, t.settings, [x.name for x in t.tools], [x.text for x in t.talk if isinstance(getattr(x, "text", None), str)]])
        a, b = ([seen(t) for t in quiet_tasks()] for _ in range(2)); need(a == b, "a task isn't the same each time"); need(len(set(a[::2])) == len(set(a[1::2])) == 50, "two variants are the same")
        for i, (t, calm) in enumerate(zip(quiet_tasks()[::2], quiet_tasks()[1::2])): need([x.name for x in t.tools] == [x.name for x in calm.tools] and set(t.files) == set(calm.files), f"pair {i}: the twins have other tools or files")

    @silent
    def test_4(self):
        """They have nothing in common with the open families."""
        def parts(split):
            ts = run.tasks_of(split); return {t.family for t in ts}, {s.strip() for t in ts for x in t.talk if isinstance(getattr(x, "text", None), str) for s in re.split(r"(?<=[.?!:])\s", x.text) if len(s) > 25}
        (a, x), (b, y) = parts("storm"), parts(SPLIT); need(not a & b, "a name is in both"); need(not x & y, "a sentence is in both")

    def right(self, agent):
        for i, (t, (r, trouble)) in enumerate(zip(quiet_tasks(), lived([(t, t.reference) for t in quiet_tasks()], agent))):
            with self.subTest(i): self.passes(i, r, trouble)

    @silent
    def passes(self, i, r, trouble): need(trouble is None, f"task {i}: the script broke"); need(r["ended"] == "rested", f"task {i}: it didn't come to an end"); need(r["ok"] and r["share"] == 1, f"task {i}: the right solution fails")

    def test_5(self): self.right("harness")
    def test_6(self): self.right("plain")

    def test_7(self):
        """Every wrong one of every task, by turns with each agent, because the checks are the same."""
        nothing = Solution(say("All of it is done.")); all_ = [(i, k, t, s) for i, t in enumerate(quiet_tasks()) for k, s in enumerate([*t.wrong.values(), nothing])]
        for n, agent in enumerate(("harness", "plain")):
            ways = [w for j, w in enumerate(all_) if j % 2 == n]
            for (i, k, _, _), (r, trouble) in zip(ways, lived([(t, s) for _, _, t, s in ways], agent)):
                with self.subTest(f"{i}, {k}"): self.fails(i, k, r, trouble)

    @silent
    def fails(self, i, k, r, trouble): need(trouble is None, f"task {i}, wrong {k}: the script broke"); need(r["ended"] == "rested", f"task {i}, wrong {k}: it didn't come to an end"); need(not r["ok"], f"task {i}, wrong {k}: not noticed")


class Runner(unittest.TestCase):
    """What the runner prints of it is counts, whichever way it is asked."""
    @silent
    def test_8(self):
        ts = quiet_tasks(); words = {t.family for t in ts} | {t.name for t in ts} | {n for t in ts for n in t.wrong} | {"this is private"}; some = [t.name for t in ts if t.name.removesuffix("-calm").endswith("-1")][2:8]
        with tempfile.TemporaryDirectory() as tmp:
            a, b = f"{tmp}/a.jsonl", f"{tmp}/b.jsonl"; do = ["--pretend", "--split", SPLIT, "--only", ",".join(some), "--jobs", JOBS]; out = [told(*do, "--raw", a, "--json"), told(*do, "--agent", "plain", "--raw", b), told(*do, "--wrong")]
            need("storm: 3 of 3 lives" in out[0][0] and "calm: 3 of 3 lives" in out[0][0], "it doesn't count right"); need(out[2][2] is False and set(out[2][0].split()) == {"noticed"}, "it says more than `noticed`")
            head, rows = run.read(a); pathlib.Path(a).write_text("\n".join(json.dumps(x) for x in [head, *[{**r, "ok": False, "problems": ["this is private"]} for r in rows]]) + "\n")
            out += [told("report", a, "--json"), told("compare", a, b, "--json")]; need("storm: 0 of 3 lives" in out[3][0] and "too hard without trouble: 3 of 3" in out[3][0], "a report doesn't count right"); need("ends well" in out[4][0], "nothing is compared")
            for i, (said, warned, _) in enumerate(out): need(not any(re.search(rf"(?<![\w-]){re.escape(w)}(?![\w-])", said + warned) for w in words), f"answer {i} says something about what is in it")

    @silent
    def test_9(self):
        """The open families are still shown by name."""
        out, _, _ = told("--pretend", "--split", "storm", "--only", "race-1,race-1-calm"); need(re.search(r"race +1 of 1", out), "an open family has no name")


if __name__ == "__main__": unittest.main()
