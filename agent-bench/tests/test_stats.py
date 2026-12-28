"""The numbers against other ways to get them: worked out by hand, by full enumeration, and by drawing."""
import itertools, math, random, unittest
from fractions import Fraction
from agentbench import campaign, results, stats


def slow_flips(ds):
    """The same test, written the long way with fractions."""
    ds = [Fraction(d).limit_denominator(1000) for d in ds if d]; want = abs(sum(ds)); all_ = list(itertools.product((1, -1), repeat=len(ds)))
    return float(Fraction(sum(abs(sum(s * d for s, d in zip(x, ds))) >= want for x in all_), len(all_))) if ds else 1.0


class Stats(unittest.TestCase):
    def test_flips(self):
        r = random.Random(3)
        for _ in range(30):
            ds = [r.choice([-1, -.5, 0, .5, 1, 1]) for _ in range(r.randint(1, 10))]; self.assertAlmostEqual(stats.flips(ds), slow_flips(ds), 9)
        self.assertAlmostEqual(stats.flips([1] * 6), 2 / 64)
        # Many of the same size: the binomial, as a table has it. 15 of 20 to one side: 0.0414.
        self.assertAlmostEqual(stats.flips([1] * 15 + [-1] * 5), 0.0414, 4)
    def test_holm(self):
        # The example of Holm's method that is easy to do by hand: 0.01, 0.04, 0.03 -> 0.03, 0.06, 0.06
        got = stats.holm({"a": .01, "b": .04, "c": .03}); self.assertEqual({k: round(v, 9) for k, v in got.items()}, {"a": .03, "b": .06, "c": .06})
    def test_unseen(self):
        # Clopper and Pearson for 0 of 10: up to 0.3085.
        self.assertAlmostEqual(stats.unseen(10), 0.3085, 4)
    def test_repeats_are_no_new_tasks(self):
        a = {(t, k): 1.0 for t in "xyz" for k in range(50)}; b = {k: 0.0 for k in a}; ds = stats.differences(a, b); self.assertEqual(len(ds), 3); self.assertGreater(stats.flips(list(ds.values())), .2)
    def test_least_is_the_least(self):
        for n in (8, 24, 60):
            for alpha in (.05, .05 / 7):
                k = round(stats.least(n, alpha) * n)
                if k <= n: self.assertLessEqual(stats.flips([1] * k + [0] * (n - k)), alpha)
                self.assertGreater(stats.flips([1] * min(k - 1, n)), alpha)
    def test_power(self):
        n, alpha, differ, by = 40, .05, .3, .25; r = random.Random(5); hits = 0; tries = 4000
        for _ in range(tries):
            ds = [(1 if r.random() < (differ + by) / 2 / differ else -1) if r.random() < differ else 0 for _ in range(n)]; hits += stats.flips(ds) <= alpha
        self.assertAlmostEqual(stats.power(n, alpha, differ, by), hits / tries, delta=.03)
    def test_interval_holds_the_truth(self):
        r = random.Random(9)
        for n, up, down in ((24, .1, .1), (24, .3, .05), (60, .02, .02), (24, 0.03, 0)):
            held = 0; tries = 300
            for i in range(tries):
                ds = {str(k): (1.0 if (x := r.random()) < up else -1.0 if x < up + down else 0.0) for k in range(n)}; lo, hi = stats.interval(ds, draws=400, seed=i); held += lo - 1e-9 <= up - down <= hi + 1e-9
            with self.subTest((n, up, down)): self.assertGreaterEqual(held / tries, .92)
    def test_four_words(self):
        R = {**campaign.RULES(), "draws": 1000}; fam = {str(i): str(i % 12) for i in range(400)}
        def say(n, ups, downs, m=1):
            a = {(str(i), 0): float(i < ups or i >= ups + downs) for i in range(n)}; b = {(str(i), 0): float(i >= ups) for i in range(n)}; c = stats.compare(a, b, fam, R, m); return stats.verdict(c, min(1, c["p"] * m), R)
        self.assertEqual(say(24, 10, 0), "better"); self.assertEqual(say(24, 0, 10), "worse"); self.assertEqual(say(24, 0, 0), "no difference was shown"); self.assertEqual(say(400, 3, 3), "the same, within the margin"); self.assertEqual(say(24, 5, 0), "no difference was shown")
    def test_the_same_budget(self):
        """The one that needs three times as much does all of it, and the other half. With the budget of the middle run nothing of the first counts."""
        R = {**campaign.RULES(), "draws": 200}; run = lambda ok, n: {"success": ok, "dollars": n / 1e6, "tokens": n, "seconds": n / 100}
        a = {(str(i), 0): run(True, 3000 + i) for i in range(10)}; b = {(str(i), 0): run(i < 5, 1000 + i) for i in range(10)}; got = [e for e in results.equal(a, b, "a", "b", R) if e["unit"] == "tokens"]
        self.assertEqual([(e["rate a"], e["rate b"]) for e in got], [(0.0, .5), (1.0, .5)]); self.assertAlmostEqual(got[0]["most"], (1009 + 3000) / 2); self.assertEqual(results.equal({}, b, "a", "b", R), [])
    def test_no_false_alarms(self):
        """Two that are the same, many times, with seven comparisons in each: no more than one in twenty finds something."""
        R = {**campaign.RULES(), "draws": 200}; r = random.Random(2); alarms = 0; tries = 200
        for _ in range(tries):
            ps = {j: stats.flips([r.choice([-1, 0, 0, 1]) for _ in range(36)]) for j in range(7)}; alarms += min(stats.holm(ps).values()) < R["alpha"]
        self.assertLessEqual(alarms / tries, .08)


if __name__ == "__main__": unittest.main()
