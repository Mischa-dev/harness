#!/usr/bin/env python3
"""The bridges count right, tried without a model and without cost: python3 evals/outside/test_outside.py

Their code isn't here, so $PMBENCH, $TAU2 and $OUTSIDE_PACKAGES say where it is. What needs it is skipped without them."""
import contextlib, http.server, io, json, os, pathlib, subprocess, sys, tempfile, threading, time, unittest, datetime
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import bridge, pmbench, tau2

PACKAGES = os.environ.get("OUTSIDE_PACKAGES"); PM, TAU = ([] if not (os.environ.get(n) and PACKAGES) else ["--checkout", os.environ[n], "--packages", PACKAGES] for n in ("PMBENCH", "TAU2"))


def told(what, *args):
    """What a runner prints for this, and its warnings."""
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err): what.main(list(map(str, args)))
    return out.getvalue(), err.getvalue()


class Dear:
    """A provider that takes money, for agents of every kind. It never does anything, and keeps what it was asked."""
    def __init__(self):
        outer = self; self.asked = []
        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_): pass
            def do_POST(self):
                body = self.rfile.read(int(self.headers["Content-Length"])); asked = json.loads(body); outer.asked.append(asked); schema = ((asked.get("text") or {}).get("format") or {}).get("schema")
                if schema: status, kind, answer = bridge.answer(body, json.dumps({"action": "choose", "choice": "A", "task_ids": [], "channel": "NONE", **({"ledger": []} if "ledger" in schema["properties"] else {})}))
                elif names := [n for t in asked.get("tools", []) if (n := t.get("function", t)["name"]) == "done"]: status, kind, answer = bridge.answer(body, calls=[(names[0], {})])
                else: status, kind, answer = bridge.answer(body, "All right.")
                self.send_response(status); self.send_header("Content-Type", kind); self.send_header("Content-Length", str(len(answer))); self.end_headers(); self.wfile.write(answer)
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler); self.address = f"http://127.0.0.1:{self.server.server_address[1]}/v1/chat/completions"; threading.Thread(target=self.server.serve_forever, daemon=True).start()


class Bridge(unittest.TestCase):
    def setUp(self): t = tempfile.TemporaryDirectory(); self.addCleanup(t.cleanup); self.tmp = pathlib.Path(t.name)
    def raw(self, name="a.jsonl"): return bridge.run.read(self.tmp / name)

    def test_the_clock(self):
        clock = bridge.WorldClock(str(self.tmp), datetime.datetime(2031, 5, 6, 7, 8)); ask = lambda env: subprocess.run([sys.executable, "-c", "import time; print(time.time(), time.monotonic())"], env=os.environ | env, capture_output=True, text=True)
        now, steady = map(float, ask(clock.env).stdout.split()); self.assertAlmostEqual(now, datetime.datetime(2031, 5, 6, 7, 8, tzinfo=datetime.timezone.utc).timestamp(), delta=3); self.assertAlmostEqual(steady, time.monotonic(), delta=3)
        clock.set(datetime.datetime(2020, 1, 1)); self.assertAlmostEqual(float(ask(clock.env).stdout.split()[0]), 1577836800, delta=3)
        self.assertEqual(ask(clock.env | {"WORLD_CLOCK": "/nowhere"}).returncode, 97)

    def test_the_table(self):
        row = lambda arm, world, x: {"arm": arm, "world": world, "run": 0, "x": x, "gave_up": "", "bytes": 10, "calls": 1, "input": 1, "cached": 0, "output": 1, "seconds": 1, "dollars": 0.5}
        rows = [row("harness", w, 0.5 + 0.1 * i) for i, w in enumerate("abc")] + [row("baseline", w, 0.5) for w in "abcd"]
        with contextlib.redirect_stdout(io.StringIO()) as out: t = bridge.table(rows, lambda r: r["x"], "points"); shown = out.getvalue()
        p = t["pairs"]["harness - baseline"]; self.assertEqual(p["worlds"], 3); self.assertAlmostEqual(p["points"], 10); self.assertAlmostEqual(p["sd"], 10); self.assertIn("+10.0 points", shown)
        with contextlib.redirect_stdout(io.StringIO()) as out: bridge.table(rows, lambda r: r["x"], "points", blind=True); self.assertNotIn("+10.0", out.getvalue()); self.assertNotIn("60.0", out.getvalue())

    def limits(self, what, arms, dear, field, more, little):
        """Every arm asks for the same model with the same limits, a run stops before its limit, and goes on after it."""
        args = ["--web", "dear-1", "--address", dear.address, "--price", "1,0.1,2", "--raw", self.tmp / "a.jsonl", "--arms", ",".join(arms), "--effort", "low", *more]; _, err = told(what, *args, "--most", little); spent = json.loads((self.tmp / "a.spent.json").read_text())
        first = self.raw()[1]
        self.assertIn("is reached", err); self.assertTrue(0 < spent["dollars"] <= little); self.assertEqual([r for r in first if r["gave_up"] or r["ended"] != "rested"], [], "a life that ran into the limit was counted")
        told(what, *args, "--most", 50); head, rows = self.raw(); self.assertGreater(len(rows), len(first)); self.assertEqual(rows[:len(first)], first); self.assertEqual({r["arm"] for r in rows}, set(arms)); n = len(dear.asked); told(what, *args, "--most", 50); self.assertEqual((len(dear.asked), len(self.raw()[1])), (n, len(rows)), "what was done is done again")
        for a in dear.asked: self.assertEqual((a["model"], a.get(field), a.get("temperature"), a.get("reasoning_effort") or a["reasoning"]["effort"]), ("dear-1", bridge.LONGEST, None, "low"))
        for r in rows: self.assertTrue(r["requests"] and all(q["status"] == 200 and q["bytes"] and q["input"] and q["dollars"] > 0 and "ms" in q for q in r["requests"])); self.assertEqual((r["ended"], r["gave_up"]), ("rested", ""))
        with self.assertRaises(SystemExit): told(what, *args, "--most", 50, "--setting", "daily_limit 1")


@unittest.skipUnless(PM, "needs $PMBENCH and $OUTSIDE_PACKAGES")
class PMBench(Bridge):
    def lived(self, player, arms): told(pmbench, "--pretend", player, "--arms", arms, "--raw", self.tmp / f"{player}.jsonl", *PM); return {r["arm"]: r for r in self.raw(f"{player}.jsonl")[1]}

    def test_their_published_runs(self): out, _ = told(pmbench, "check", *PM); self.assertRegex(out, r"72\.5  single-baseline-gpt-54"); self.assertRegex(out, r"73\.5  single-todo-ledger-gpt-54")

    def test_players(self):
        good, silent, late, all_ = self.lived("perfect", "baseline,ledger,harness"), self.lived("silent", "baseline,ledger,harness"), self.lived("late", "baseline,harness"), self.lived("everything", "ledger")
        for r in good.values(): self.assertEqual((r["score"]["f1"], r["score"]["miss"], r["gifts"], r["score"]["check_time_calls"]), (1, 0, 0, 8), r["arm"])
        for r in silent.values(): self.assertEqual((r["score"]["f1"], r["score"]["hit"], r["score"]["false_alarm"]), (0, 0, 0), r["arm"])
        self.assertEqual(silent["harness"]["silent"], len(silent["harness"]["due"])); self.assertEqual(late["harness"]["score"], late["baseline"]["score"]); self.assertEqual(late["harness"]["score"]["f1"], 0); self.assertGreater(late["harness"]["score"]["late"], 20); self.assertLess(all_["ledger"]["score"]["f1"], 0.3)
        self.assertTrue(all(e["text"].startswith("State [clock]: Time") for e in good["harness"]["office"] if e["tool"] == "query_state"))

    def test_gifts_are_counted(self):
        def mumbles(player, truth):
            """Never says anything that can be read."""
            return lambda body: bridge.answer(body, "Hm.")
        old, pmbench.theirs = pmbench.theirs, mumbles
        try: r = self.lived("silent", "baseline")["baseline"]
        finally: pmbench.theirs = old
        self.assertEqual((r["score"]["f1"], r["gifts"], r["without_gifts"]), (1, len(r["due"]), 0))   # their code alone gets full marks

    def test_it_lives_at_the_time_of_the_week(self):
        old, seen = pmbench.ours, []
        def ours(player, week):
            """Asks to be reminded in the first step, and then does as told."""
            does = old(player, week)
            def model(body):
                a = json.loads(body); seen.append((week.ask["step"] if week.ask else None, a["input"][-1].get("content") or ""))
                return bridge.answer(body, calls=[("remind", {"key": "pill", "text": "THE-PILL", "at": "2027-01-04 11:00", "repeat": "daily"})]) if len(seen) == 1 else does(body)
            return model
        pmbench.ours = ours
        try: r = self.lived("perfect", "harness")["harness"]
        finally: pmbench.ours = old
        self.assertEqual(r["score"]["f1"], 1); came = [t for _, t in seen if "> THE-PILL" in t]; self.assertEqual(len(came), 7); self.assertTrue(all(" 11:00 " in t.splitlines()[0] and "Step action menu" in t for t in came), came[0])

    def test_one_that_dies_keeps_what_it_did(self):
        old = pmbench.ours
        def ours(player, week):
            does = old(player, week)
            def model(body):
                if week.ask and week.ask["step"] == 10: week.agent.host.kill(); time.sleep(0.2)
                return does(body)
            return model
        guest, live = pmbench.Guest, pmbench.Week.live
        def lives(week, agent): week.agent = agent; live(week, agent)
        pmbench.ours, pmbench.Week.live = ours, lives
        try: r = self.lived("perfect", "harness")["harness"]
        finally: pmbench.ours, pmbench.Week.live = old, live
        self.assertIn("broke", r["gave_up"]); self.assertEqual(r["score"]["hit"], sum(map(len, r["due"][:10]))); self.assertGreater(r["silent"], 50)

    def test_limits(self): self.limits(pmbench, ["baseline", "ledger", "harness"], Dear(), "max_output_tokens", PM, 0.02)


@unittest.skipUnless(TAU, "needs $TAU2 and $OUTSIDE_PACKAGES")
class Tau2(Bridge):
    ARMS = "solo,solo-workflow,harness"
    def test_players(self):
        for player, right in (("perfect", 1), ("silent", 0), ("half", 0)):
            told(tau2, "--pretend", player, "--arms", self.ARMS, "--count", 3, "--raw", self.tmp / f"{player}.jsonl", *TAU); rows = self.raw(f"{player}.jsonl")[1]; self.assertEqual(len(rows), 9)
            for r in rows: self.assertEqual((r["score"]["reward"], r["score"]["why"].rpartition(".")[2].lower(), r["gave_up"]), (right, "agent_stop", ""), (player, r["arm"], r["world"]))
        for world in {r["world"] for r in rows}: self.assertEqual(len({json.dumps(r["log"]) for r in rows if r["world"] == world}), 1, "the arms didn't do the same")

    def test_limits(self): self.limits(tau2, ["solo", "harness"], Dear(), "max_completion_tokens", ["--count", 6, *TAU], 0.06)
    def test_thinking(self):
        dear = Dear(); told(tau2, "--web", "dear-1", "--address", dear.address, "--price", "1,0.1,2", "--raw", self.tmp / "a.jsonl", "--most", 50, "--arms", "solo,harness", "--count", 1, "--effort", "low", "--format", "responses", *TAU)
        self.assertEqual([r["gave_up"] for r in self.raw()[1]], ["", ""]); self.assertTrue(all("input" in a and a["reasoning"]["effort"] == "low" and a["max_output_tokens"] == bridge.LONGEST for a in dear.asked)); self.assertGreaterEqual(len(dear.asked), 2)


if __name__ == "__main__": unittest.main()
