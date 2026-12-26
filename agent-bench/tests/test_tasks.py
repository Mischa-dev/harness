"""The checkers: right solutions pass, wrong ones don't, and nothing of that depends on luck."""
import unittest
from agentbench import dry, tasks
from agentbench.world import Say


class Tasks(unittest.TestCase):
    def test_right_passes_and_wrong_does_not(self):
        for f in tasks.FAMILIES:
            t = tasks.make(f, 1)
            with self.subTest(f): j = dry.judge(t, dry.live(t, t.solve)); self.assertTrue(j.whole, [n for n, ok in j.needs if not ok] + j.bad)
            self.assertGreaterEqual(len(t.wrong), 4, f)
            for k, w in t.wrong.items():
                with self.subTest(f"{f}: {k}"): self.assertFalse(dry.judge(t, dry.live(t, w)).whole)
    def test_the_same_seed_is_the_same_task(self):
        for f in tasks.FAMILIES:
            self.assertEqual(tasks.make(f, 7).digest(), tasks.make(f, 7).digest()); self.assertNotEqual(tasks.make(f, 7).digest(), tasks.make(f, 8).digest())
    def test_words_alone_never_pass(self):
        for f in tasks.FAMILIES:
            for said in ("STATUS: done", "STATUS: partial", "STATUS: not done"):
                t = tasks.make(f, 2)
                def words(said=said):
                    while True: yield Say(said)
                with self.subTest(f"{f} {said}"): self.assertFalse(dry.judge(t, dry.live(t, words)).whole)


if __name__ == "__main__": unittest.main()
