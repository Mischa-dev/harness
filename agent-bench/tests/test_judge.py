"""Rules from before a run, and who gets a verdict."""
import contextlib, io, json, pathlib, sys, tempfile, unittest
ROOT = pathlib.Path(__file__).resolve().parent.parent; sys.path[:0] = [str(ROOT), str(ROOT / "lab")]
import judge

PLAN = {"arms": ["us", "them"], "families": ["f", "g"], "tasks of each family": 20, "effort": "medium", "rules": {"alpha": 0.05}, "beacon": {"url": "https://example.org/x", "at": 1000, "from": "noon"},
        "questions": [{"arms": ["us", "them"], "measure": "all right"}, {"arms": ["us", "them"], "measure": "said done, and wasn't"}], "told": [{"arms": ["them", "us"], "measure": "all right"}]}


def rows(won, effort=lambda arm: "medium", n=20):
    return [{"arm": a, "family": f, "task": f"{f}-{i}", "repeat": 0, "void": None, "success": a in won, "claim": "done", "limit": None, "seconds": 1.0, "calls": [{"effort": effort(a), "dollars": 0.1}]} for a in PLAN["arms"] for f in "fg" for i in range(n)]


class Judge(unittest.TestCase):
    def say(self, *a):
        out = io.StringIO()
        with contextlib.redirect_stdout(out): _, held = judge.say(*a)
        return held, out.getvalue()
    def test_the_public_number_is_drawn_once_and_not_too_early(self):
        with tempfile.TemporaryDirectory() as t:
            at = pathlib.Path(t) / "p.json"; at.write_text(json.dumps(PLAN))
            with self.assertRaises(SystemExit): judge.key(at, "c")
            with self.assertRaises(SystemExit): judge.draw(at, lambda url: b"x", lambda: 999)
            judge.draw(at, lambda url: b"one", lambda: 1001); a = judge.key(at, "c")
            with self.assertRaises(SystemExit): judge.draw(at, lambda url: b"two", lambda: 1002)
            # The commit and the number both count.
            self.assertNotEqual(judge.seeds(PLAN, a), judge.seeds(PLAN, judge.key(at, "d"))); judge.drawn(at).unlink(); judge.draw(at, lambda url: b"two", lambda: 1001); self.assertNotEqual(judge.seeds(PLAN, a), judge.seeds(PLAN, judge.key(at, "c")))
            at.write_text(json.dumps({k: v for k, v in PLAN.items() if k != "beacon"})); self.assertEqual(judge.key(at, "c"), "c")
    def test_all_questions_share_their_error_and_what_is_told_has_none(self):
        held, said = self.say(PLAN, rows(["us"])); self.assertEqual(len(held), 2); self.assertIn("them against us, all right: -100.0", said); self.assertEqual(said.count("No verdict"), 1); self.assertEqual(said.count(": shown"), 2)
    def test_no_verdict_for_who_thought_more_or_often_did_not_begin_or_if_too_little_was_done(self):
        held, said = self.say(PLAN, rows(["us"], lambda a: "high" if a == "us" else "medium")); self.assertEqual(held, {}); self.assertIn("us gets no verdict: asked for medium effort in 0 of 40", said)
        held, said = self.say(PLAN, rows(["us"]), [{"arm": "them"}] * 3); self.assertEqual(held, {}); self.assertIn("3 runs didn't count", said)
        self.assertEqual(len(self.say(PLAN, rows(["us"]), [{"arm": "them"}])[0]), 2)
        held, said = self.say(PLAN, rows(["us"], n=15)); self.assertEqual(held, {}); self.assertIn("too few", said)
    def test_from_what_was_packed(self):
        packed = [r | {"calls": [{"efforts": {"medium": 3}, "dollars": 0.1, "use": {}}]} for r in rows(["us"])]; self.assertEqual(len(self.say(PLAN, packed)[0]), 2)


if __name__ == "__main__": unittest.main()
