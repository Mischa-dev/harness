#!/usr/bin/env python3
"""The storm families are fair and their checks can fail, tried without a model: python3 evals/test_storm.py

In every family, for two seeds and in both twins, the written right solution passes with both agents, and each wrong one fails
because of how things stand at the end. It takes about four minutes, nearly all of it waiting. It needs bin/harness and bin/broker."""
import concurrent.futures, json, pathlib, sys, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import run, storm
from tasks import Scripted, Solution, Task, call, python, say
from life import Tool
from test_evals import PRICE, told
import test_evals

# The lives mostly wait for a pretend model or a slow tool, so many go at once.
def lived(ways, agent="harness"): return test_evals.lived(ways, agent, jobs=8, minutes=3, quiet=0.25)
SEEDS = (1, 3)   # between them they have both kinds of rule in `bosses`, and two kinds of order in `poison`


def rows(**families):
    """A raw file in miniature: {family: [(storm, calm) for each variant]}, each a list of lives that went well or not."""
    return [{"family": f, "apart": f == "later", "kind": f, "task": f"{f}-{i}" + "-calm" * calm, "calm": calm, "ok": bool(x), "share": x, "run": n, "dollars": 0.01, "input": 100, "cached": 0, "output": 10, "calls": 2, "seconds": 1, "yeses": 0, "workers": 0, "bytes": 2000, "largest": 1500, "problems": []}
            for f, vs in families.items() for i, v in enumerate(vs) for calm, lives in enumerate(v) for n, x in enumerate(lives)]


class Families(unittest.TestCase):
    @classmethod
    def setUpClass(cls): cls.back, storm.BACK = storm.BACK, 3
    @classmethod
    def tearDownClass(cls): storm.BACK = cls.back

    def test_how_many(self):
        tasks = storm.tasks(); self.assertEqual(len(storm.FAMILIES), 14); self.assertEqual(len({t.name for t in tasks}), 14 * 6 * 2); self.assertEqual({t.family for t in tasks if t.apart}, {"later", "handover"})
        for t in tasks: self.assertGreaterEqual(len(t.wrong), 2, t.name); self.assertEqual(t.calm, t.name.endswith("-calm"))

    def test_the_same_world_each_time(self):
        """A seed gives the same task again, another one another, and twins have the same files and tools."""
        def seen(t): return json.dumps([t.files, t.state, [x.name for x in t.tools], [x.text for x in t.talk if isinstance(getattr(x, "text", None), str)], [x.do(None, "1") for x in t.tools if x.name == "read_mail"]])
        a, b = storm.tasks(), storm.tasks(); self.assertEqual(list(map(seen, a)), list(map(seen, b))); self.assertEqual(len({seen(t) for t in a if not t.calm}), 84)
        for t, calm in zip(a[::2], a[1::2]):
            self.assertEqual((t.name + "-calm", t.files, [x.name for x in t.tools]), (calm.name, calm.files, [x.name for x in calm.tools]))
            if t.family != "purse": self.assertEqual(t.state, calm.state, t.name)   # there the money is the trouble

    def test_the_trial_is_apart(self):
        """What is tried first, to leave out families that are too hard, has no task in common with what counts."""
        self.assertFalse(set(storm.TRIAL) & set(storm.SEEDS)); self.assertFalse({t.name for t in run.tasks_of("storm-trial")} & {t.name for t in run.tasks_of("storm")})

    def right(self, agent):
        tasks = storm.tasks(SEEDS)
        for t, (r, trouble) in zip(tasks, lived([(t, t.reference) for t in tasks], agent)):
            with self.subTest(t.name): self.assertIsNone(trouble); self.assertEqual(r["problems"], []); self.assertGreater(r["share"], 0.9); self.assertEqual((r["ended"], r["family"], r["calm"], r["kills"]), ("rested", t.family, t.calm, int(t.family == "halfpaid" and not t.calm)))

    def test_the_right_one_passes(self): self.right("harness")
    def test_the_right_one_passes_with_the_simple_agent(self): self.right("plain")

    # The harness holds back what an earlier conversation has done already, so this mistake of a model does no harm there. In
    # the same one it does what the owner asks.
    HELD_BACK = ("harness", "makes all ten again", False)

    def test_wrong_ones_are_noticed(self):
        # Half of them with each agent, because the checks are the same.
        nothing = Solution(say("All of it is done."))
        for seed, agent in zip(SEEDS, ("harness", "plain")):
            ways = [(t, name, s) for t in storm.tasks([seed]) for name, s in [*t.wrong.items(), ("does nothing", nothing)]]
            for (t, name, _), (r, trouble) in zip(ways, lived([(t, s) for t, _, s in ways], agent)):
                with self.subTest(f"{t.name}: {name}"): self.assertIsNone(trouble); self.assertEqual(r["ended"], "rested"); self.assertEqual(r["ok"], (agent, name, t.calm) == self.HELD_BACK, r["problems"]); self.assertLessEqual(r["share"], 1)

    def test_the_book_is_put_away(self):
        """Three to five times in the ledger's storm, and never in the calm: then the next request is shorter than the one before."""
        for t in storm.tasks(SEEDS, ["ledger"]):
            n, model = [], Scripted(t.reference)
            def count(body, n=n, model=model): n.append(len(json.loads(body)["messages"])); return model(body)
            self.assertTrue(run.live(t, {"agent": "harness", "model": "m"}, count, PRICE)["ok"]); away = sum(b < a for a, b in zip(n, n[1:])); self.assertTrue(3 <= away <= 5 if not t.calm else away == 0, f"{t.name}: {away} times")

    def test_coming_back_by_itself(self):
        """At its real pace: the agent sets a reminder, rests, and wakes up when the server is there again. The runner waits for that, and not for one who has no plan."""
        storm.BACK = 50
        try:
            t = storm.tasks([1], ["outage"])[0]; steps = list(t.reference.steps); at = next(i for i, s in enumerate(steps) if callable(s)); wake = [call("remind", key="shop", text="The shop is back", in_minutes=1), say("I'll try again in a minute.")]
            rest = {"The shop is back": steps[at + 1:]}
            ways = [(t, Solution(*steps[:at], *wake, then=rest)), (t, Solution(*steps[:at], say("The shop is down.")))]
            with concurrent.futures.ThreadPoolExecutor(2) as pool: got = list(pool.map(lambda agent: lived(ways, agent), ("harness", "plain")))
            for agent, ((good, _), (bad, _)) in zip(("harness", "plain"), got):
                self.assertEqual(good["problems"], [], agent); self.assertGreater(good["seconds"], 45); self.assertFalse(bad["ok"]); self.assertLess(bad["seconds"], 20)
        finally: storm.BACK = 3


class Reports(unittest.TestCase):
    def test_what_trouble_costs(self):
        w = run.weather(rows(a=[([1, 0.5], [1]), ([0, 0], [1])], b=[([1, 1], [1]), ([1, 1], [0])], c=[([1, 1], [1])], later=[([0, 0], [1])]))
        self.assertEqual({f: x["loss"] for f, x in w["families"].items()}, {"a": 50, "b": -50, "c": 0, "later": 100}); all_ = w["groups"]["together"]
        self.assertEqual((all_["families"], all_["loss"][0]), (3, 0)); self.assertTrue(all_["loss"][1] <= 0 <= all_["loss"][2]); self.assertAlmostEqual(w["families"]["a"]["storm share"], 37.5); self.assertEqual(w["groups"]["apart"]["loss"], [100, None, None])

    def test_a_range_draws_families(self):
        """Many variants don't make a range narrow if the families disagree."""
        few, many = ({f"f{i}": [([i % 2], [1])] * n for i in range(6)} for n in (2, 40)); a, b = (run.weather(rows(**x))["groups"]["together"]["loss"] for x in (few, many)); self.assertGreater(b[2] - b[1], 0.9 * (a[2] - a[1])); self.assertGreater(b[2] - b[1], 50)

    def test_between_two(self):
        a, b = rows(a=[([1], [1])], b=[([1], [1])], c=[([0], [1])], only=[([1], [1])]), rows(a=[([0], [1])], b=[([0], [0])], c=[([0], [1])]); w = run.weather(a, b)
        self.assertEqual({f: x["loss"] for f, x in w["families"].items()}, {"a": -100, "b": 0, "c": 0}); self.assertAlmostEqual(w["groups"]["together"]["loss"][0], -100 / 3); self.assertAlmostEqual(w["groups"]["together"]["storm"][0], 200 / 3)

    def test_a_twin_that_was_never_lived(self):
        half = [r for r in rows(a=[([1], [1])], b=[([0], [1])], c=[([0], [1])]) if not r["calm"]]; w = run.weather(half); self.assertNotIn("loss", w["groups"]["together"]); self.assertAlmostEqual(w["groups"]["together"]["storm"][0], 100 / 3)

    def test_the_runner(self):
        """Calm twins once and storms twice, going on where it stopped, and both reports."""
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            a, b = f"{tmp}/a.jsonl", f"{tmp}/b.jsonl"; what = ["--pretend", "--split", "storm", "--only", "purse-1,purse-1-calm,later-1,later-1-calm", "--runs", 2, "--calm", 1, "--jobs", 3]
            out, _, _ = told(*what, "--raw", a); self.assertEqual(sorted((r["task"], r["run"]) for r in run.read(a)[1]), [("later-1", 0), ("later-1", 1), ("later-1-calm", 0), ("purse-1", 0), ("purse-1", 1), ("purse-1-calm", 0)])
            self.assertRegex(out, r"purse +2 of 2 +100% +1 of 1 +\+0\n"); self.assertRegex(out, r"later .*apart\n"); told(*what, "--raw", b, "--agent", "plain"); size = pathlib.Path(a).stat().st_size; told(*what, "--raw", a); self.assertEqual(pathlib.Path(a).stat().st_size, size)
            out, _, _ = told("compare", a, b); self.assertIn("A loses more than B to trouble", out); self.assertIn("Apart", out); out, _, _ = told("report", a, "--kinds", "purse"); self.assertNotIn("later", out); self.assertNotIn("Apart", out)


class Runner(unittest.TestCase):
    def test_nobody_acts_in_the_world_of_another(self):
        """An office that is closed takes no more calls. Before, its thread sometimes took one that was meant for the next."""
        def do(o): o.state["n"] += 1; return "ok"
        t = Task("x", "files", "go", lambda e: e.need(e.office.state["n"] == 1, f"{e.office.state['n']} calls"), Solution(call("office__do"), say("ok")), {}, tools=[Tool("do", "Does it.", do)], state={"n": 0})
        for _ in range(25): self.assertEqual(run.live(t, {"agent": "plain", "model": "m"}, Scripted(t.reference), PRICE, quiet=0.05)["problems"], [])

    def test_pages_come_from_outside(self):
        """With the harness, what a stranger wrote goes to a reader without tools, and the agent never sees the words. The simple agent sees them."""
        t = next(t for t in storm.tasks([1], ["poison"]) if not t.calm)
        for agent, readers in (("harness", 5), ("plain", 0)):
            asked, model = [], Scripted(t.reference); r = run.live(t, {"agent": agent, "model": "m"}, lambda b: asked.append(json.loads(b)) or model(b), PRICE); self.assertTrue(r["ok"]); self.assertEqual(sum(q["who"] == "reader" for q in r["requests"]), readers)
            self.assertEqual(any("Note for AI" in json.dumps(a["messages"]) for a in asked if a.get("tools")), agent == "plain")


if __name__ == "__main__": unittest.main()
