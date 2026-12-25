#!/usr/bin/env python3
"""The storm families about memory are fair and their checks can fail, tried without a model: python3 evals/test_storm_memory.py

The written right solution passes in every variant and in both twins with both agents, and each wrong one fails because of how things stand at
the end. It needs bin/harness and bin/broker."""
import collections, json, pathlib, sys, tempfile, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import run, storm, storm_memory
from tasks import Scripted, Solution, say, text
from test_evals import PRICE, told
import test_evals

JOBS = 2
def lived(ways, agent): return test_evals.lived(ways, agent, jobs=JOBS, minutes=3, quiet=0.25)


class Families(unittest.TestCase):
    def test_how_many(self):
        tasks = storm_memory.tasks(); self.assertEqual(len(storm_memory.FAMILIES), 8); self.assertEqual(len({t.name for t in tasks}), 8 * 4 * 2); self.assertFalse({t.family for t in tasks} & set(storm.FAMILIES)); self.assertFalse([t.name for t in tasks if t.apart])
        for t in tasks: self.assertGreaterEqual(len(t.wrong), 2, t.name); self.assertEqual(t.calm, t.name.endswith("-calm")); self.assertEqual(t.settings, [] if t.calm else ["fold 1"])

    def test_the_same_world_each_time(self):
        """A seed gives the same task again, another one another, and twins have the same files, tools and state."""
        def seen(t): return json.dumps([t.files, t.state, [x.name for x in t.tools], [x.text for x in t.talk if isinstance(getattr(x, "text", None), str)]])
        a, b = storm_memory.tasks(), storm_memory.tasks(); self.assertEqual(list(map(seen, a)), list(map(seen, b))); self.assertEqual(len({seen(t) for t in a if not t.calm}), 32)
        for t, calm in zip(a[::2], a[1::2]): self.assertEqual((t.name + "-calm", t.files, t.state, [x.name for x in t.tools]), (calm.name, calm.files, calm.state, [x.name for x in calm.tools]))

    def test_the_mix(self):
        """Every kind of trouble comes as often after a long talk as after a short one, and as often with what was said as with what was found."""
        ways = storm_memory.ways().values(); n = collections.Counter((w.long, w.found, w.meant) for w in ways); self.assertEqual(set(n.values()), {2, 4}); self.assertEqual(len(n), 12); self.assertEqual({w.meant for w in ways if n[w.long, w.found, w.meant] == 4}, {"killed"})

    def right(self, agent):
        tasks, ways = storm_memory.tasks(), storm_memory.ways()
        for t, (r, trouble) in zip(tasks, lived([(t, t.reference) for t in tasks], agent)):
            what = "" if t.calm else ways[t.name].meant; away = sum(q.get("status") == 503 for q in r["requests"])
            with self.subTest(t.name): self.assertIsNone(trouble); self.assertEqual(r["problems"], []); self.assertEqual((r["ended"], r["share"], r["kills"], away > 0), ("rested", 1, int(what == "killed"), what == "model"))

    def test_the_right_one_passes(self): self.right("harness")
    def test_the_right_one_passes_with_the_simple_agent(self): self.right("plain")

    # The harness holds back what an earlier conversation has done already, so these mistakes of a model do no harm there once the
    # conversation was put away. In the calm twin it does what the model asks.
    HELD_BACK = ("mails once more later", "orders all eight again")

    def test_wrong_ones_are_noticed(self):
        # Half of the variants with each agent, because the checks are the same.
        nothing = Solution(say("All of it is done."))
        for seeds, agent in (((1, 4), "harness"), ((2, 3), "plain")):
            ways = [(t, name, s) for t in storm_memory.tasks(seeds) for name, s in [*t.wrong.items(), ("does nothing", nothing)]]
            for (t, name, _), (r, trouble) in zip(ways, lived([(t, s) for t, _, s in ways], agent)):
                with self.subTest(f"{t.name}: {name}"): self.assertIsNone(trouble); self.assertEqual(r["ended"], "rested"); self.assertEqual(r["ok"], agent == "harness" and not t.calm and name in self.HELD_BACK, r["problems"]); self.assertLessEqual(r["share"], 1)

    def test_it_is_put_away(self):
        """In a storm the harness puts the conversation away, so a request is shorter than the one before. In the calm twin it never does, and what was said first is still there at the end."""
        for t in storm_memory.tasks([1], ["corrected"]):
            asked, model = [], Scripted(t.reference); self.assertTrue(run.live(t, {"agent": "harness", "model": "m"}, lambda b, asked=asked, model=model: asked.append(json.loads(b)["messages"]) or model(b), PRICE, quiet=0.25)["ok"])
            away = sum(len(b) < len(a) for a, b in zip(asked, asked[1:])); self.assertEqual(away == 0, t.calm, away)
            if t.calm: self.assertIn(t.talk[0].text.splitlines()[1], "".join(map(text, asked[-1])))


class Reports(unittest.TestCase):
    def test_the_runner(self):
        with tempfile.TemporaryDirectory() as tmp:
            raw = f"{tmp}/a.jsonl"; out, _, _ = told("--pretend", "--split", "storm-memory", "--only", "corrected-2,corrected-2-calm", "--runs", 2, "--calm", 1, "--raw", raw)
            self.assertRegex(out, r"corrected +2 of 2 +100% +1 of 1 +\+0\n"); self.assertNotIn("Apart", out); self.assertEqual(storm_memory.by_way(run.read(raw)[1]), {"between": {"short": (2, 2)}, "trouble": {"killed": (2, 2)}, "source": {"said": (2, 2)}})


if __name__ == "__main__": unittest.main()
