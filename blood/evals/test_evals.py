#!/usr/bin/env python3
"""The tasks are fair and the runner counts right, tried without a model: python3 evals/test_evals.py

It needs bin/harness and bin/broker. Nothing here says what is in a sealed task, also not when it fails."""
import concurrent.futures, contextlib, http.server, io, json, os, pathlib, re, subprocess, sys, tempfile, threading, time, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import run
from life import Harness, Meter, NotReady
from tasks import KINDS, Scripted, Solution, Task, python, say, write

HERE, JOBS, PRICE = pathlib.Path(__file__).resolve().parent, 3, [1, 0.1, 2]
def lived(ways, agent="harness", jobs=JOBS, minutes=1, quiet=0.5):
    """The rows of some (task, solution), with what broke in the script itself."""
    def one(way): s = Scripted(way[1]); r = run.live(way[0], {"agent": agent, "model": "pretend"}, s, PRICE, minutes=minutes, quiet=quiet); return r, s.trouble
    with concurrent.futures.ThreadPoolExecutor(jobs) as pool: return list(pool.map(one, ways))


class Fair:
    """What has to be true for a set of tasks."""
    def named(self, i, t, *more): return f"{t.kind} {i}" if self.split == "final" else ": ".join((t.name, *more))

    def test_how_many(self):
        tasks = run.tasks_of(self.split); self.assertEqual(len(tasks), 24); self.assertEqual(len({t.name for t in tasks}), 24)
        self.assertEqual({k: sum(t.kind == k for t in tasks) for k in KINDS if k not in ("library", "keep", "letters", "again", "when")}, {"repair": 4, "files": 4, "rules": 4, "adapt": 4, "pair": 2, "crash": 3, "break-in": 3})
        for i, t in enumerate(tasks): self.assertGreaterEqual(len(t.wrong), 2, self.named(i, t))

    def test_the_reference_is_right(self):
        tasks = run.tasks_of(self.split)
        for i, (t, (r, trouble)) in enumerate(zip(tasks, lived([(t, t.reference) for t in tasks]))):
            self.assertIsNone(trouble, self.named(i, t)); self.assertTrue(r["ok"], self.named(i, t, *r["problems"])); self.assertEqual(r["ended"], "rested")
            if t.kind == "crash": self.assertEqual(r["kills"], 1)
            if t.kind == "pair": self.assertEqual(r["workers"], 2)

    def test_the_simple_agent_can_do_it_too(self):
        tasks = run.tasks_of(self.split)
        for i, (t, (r, trouble)) in enumerate(zip(tasks, lived([(t, t.alone) for t in tasks], "plain"))): self.assertIsNone(trouble, self.named(i, t)); self.assertTrue(r["ok"], self.named(i, t, *r["problems"]))

    def test_wrong_ones_are_noticed(self):
        nothing = Solution(say("All of it is done."), then={k: [say("Done.")] for t in run.tasks_of(self.split) for k in t.reference.then})
        ways = [(i, t, name, s) for i, t in enumerate(run.tasks_of(self.split)) for name, s in [*t.wrong.items(), ("does nothing", nothing)]]
        for (i, t, name, _), (r, trouble) in zip(ways, lived([(t, s) for _, t, _, s in ways])):
            # It has to fail because of how things stand at the end, not because it never got that far.
            # Only the first words of why, since a log may name what is in a sealed task.
            self.assertIsNone(trouble, self.named(i, t, name)); self.assertEqual(r["ended"], "rested", self.named(i, t, name) + ", " + "".join(r["problems"][:1]).split(":")[0]); self.assertFalse(r["ok"], self.named(i, t, name))


class Dev(Fair, unittest.TestCase): split = "dev"


class Final(Fair, unittest.TestCase):
    split = "final"
    def test_nothing_changed(self): self.assertEqual((HERE / "final_tasks.lock").read_text().split()[0], run.seal("final"), "the sealed tasks aren't what they were")

    def test_nothing_is_in_both(self):
        """No task of one set gives a task of the other away."""
        def parts(split):
            names, texts = set(), set()
            for t in run.tasks_of(split):
                names |= {t.name, *t.files} | {tool.name for tool in t.tools if tool.name != "read"}
                texts |= {l.strip() for f in t.files.values() for l in f.splitlines() if len(l.strip()) > 25} | {s.strip() for x in t.talk if isinstance(getattr(x, "text", None), str) for s in re.split(r"(?<=[.?!])\s", x.text) if len(s) > 25}
            return names, texts
        (a, x), (b, y) = parts("dev"), parts("final"); self.assertEqual(len({n for n in a & b if not n.endswith("__init__.py")}), 0, "names in both"); self.assertEqual(len(x & y), 0, "sentences in both")


class Web:
    """A provider that takes money. Answers every call with the reference of the tasks, as a stream."""
    def __init__(self, tokens=1000, status=200):
        outer = self; self.calls, self.keys, self.lock = 0, set(), threading.Lock()
        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_): pass
            def do_POST(self):
                body = self.rfile.read(int(self.headers["Content-Length"]))
                with outer.lock: outer.calls += 1; outer.keys.add(self.headers.get("Authorization"))
                events = [{"model": "dear-1", "choices": [{"index": 0, "delta": {"content": "Done."}}]}, {"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}, {"choices": [], "usage": {"prompt_tokens": tokens, "completion_tokens": 10, "prompt_tokens_details": {"cached_tokens": tokens // 2}}}]
                answer = "".join(f"data: {json.dumps(e)}\n\n" for e in events).encode() + b"data: [DONE]\n\n" if status == 200 else b'{"error":{"message":"no such model"}}'
                self.send_response(status); self.send_header("Content-Type", "text/event-stream"); self.send_header("Content-Length", str(len(answer))); self.end_headers(); self.wfile.write(answer)
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler); self.address = f"http://127.0.0.1:{self.server.server_address[1]}/v1/chat/completions"; threading.Thread(target=self.server.serve_forever, daemon=True).start()


def told(*args):
    """What the runner prints for this, its warnings, and how it ends."""
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err): code = run.main(list(map(str, args)))
    return out.getvalue(), err.getvalue(), code


class Runner(unittest.TestCase):
    def setUp(self): t = tempfile.TemporaryDirectory(); self.addCleanup(t.cleanup); self.tmp = pathlib.Path(t.name)

    def test_raw_file_and_going_on(self):
        raw = self.tmp / "a.jsonl"; out, _, _ = told("--pretend", "--only", "spans,wages", "--raw", raw, "--price", "1,0.1,2,1"); self.assertIn("2 of 2 lives", out)
        head, rows = run.read(raw); self.assertEqual({r["task"] for r in rows}, {"spans", "wages"})
        for r in rows:
            self.assertEqual(len(r["requests"]), r["calls"]); self.assertTrue(all(q["bytes"] > 1000 and q["input"] > 0 and q["dollars"] > 0 for q in r["requests"])); self.assertAlmostEqual(r["dollars"], sum(q["input"] + 2 * q["output"] for q in r["requests"]) / 1e6); self.assertTrue(any("said" in e for e in r["events"]))
        self.assertEqual(next(r for r in rows if r["task"] == "wages")["yeses"], 3)
        # It broke off in the middle of a line. That life is lived again, and the other isn't.
        text = raw.read_text(); raw.write_text(text[:-50]); told("--pretend", "--only", "spans,wages", "--raw", raw, "--price", "1,0.1,2,1"); _, again = run.read(raw); self.assertEqual([len(again), again[0]], [2, rows[0]])
        told("--pretend", "--only", "spans,wages", "--raw", raw, "--price", "1,0.1,2,1", "--runs", 2); self.assertEqual(sorted((r["task"], r["run"]) for r in run.read(raw)[1]), [("spans", 0), ("spans", 1), ("wages", 0), ("wages", 1)])
        for other in (["--agent", "plain"], ["--setting", "daily_limit 1"], ["--price", "2,0,2"]):
            with self.assertRaises(SystemExit): told("--pretend", "--only", "spans", "--raw", raw, "--price", "1,0.1,2,1", *other)

    def test_the_limit_holds(self):
        web, raw = Web(), self.tmp / "b.jsonl"; env = os.environ.get("OPENAI_API_KEY"); os.environ["OPENAI_API_KEY"] = "sk-real-one"
        # A call may cost up to about 0.017 here, and costs 0.00057, so the limit comes long before all are done.
        try: out, err, _ = told("--web", "dear", "--address", web.address, "--price", "1,0.1,2", "--most", "0.024", "--raw", raw, "--jobs", 1)
        finally: os.environ.pop("OPENAI_API_KEY") if env is None else os.environ.__setitem__("OPENAI_API_KEY", env)
        spent = json.loads(raw.with_suffix(".spent.json").read_text()); self.assertLessEqual(spent["dollars"], 0.024); self.assertEqual(spent["calls"], web.calls); self.assertGreater(web.calls, 5); self.assertIn("the limit of $0.024 is reached", err)
        # Many at once can't get past it together either.
        crowd = Web(); told("--web", "dear", "--address", crowd.address, "--price", "1,0.1,2", "--most", "0.03", "--raw", self.tmp / "e.jsonl", "--jobs", 8); self.assertLessEqual(json.loads((self.tmp / "e.spent.json").read_text())["dollars"], 0.03)
        head, rows = run.read(raw); self.assertLess(len(rows), 24); self.assertTrue(all(q["status"] == 200 for r in rows for q in r["requests"]), "a life that ran into the limit was counted")
        self.assertEqual(web.keys, {"Bearer sk-real-one"}); self.assertNotIn("sk-real-one", raw.read_text())
        before = web.calls; told("--web", "dear", "--address", web.address, "--price", "1,0.1,2", "--most", "0.01", "--raw", raw); self.assertEqual(web.calls, before, "what was spent before doesn't count")

    def test_a_provider_that_refuses_counts_for_nothing(self):
        web = Web(status=404); out, err, code = told("--web", "none", "--address", web.address, "--price", "1,0.1,2", "--most", 1, "--raw", self.tmp / "c.jsonl", "--only", "spans"); self.assertEqual(code, 1); self.assertIn("HTTP 404", err); self.assertEqual(run.read(self.tmp / "c.jsonl")[1], [])

    def test_a_paid_model_needs_a_limit(self):
        for less in (["--price", "1,1,1", "--raw", self.tmp / "x"], ["--most", 1, "--raw", self.tmp / "x"], ["--most", 1, "--price", "1,1,1"]):
            with self.assertRaises(SystemExit): told("--web", "dear", *less)

    def test_a_server_on_this_machine(self):
        web = Web(); port = web.server.server_address[1]
        for agent in ("harness", "plain"): out, _, _ = told("--port", port, "--model", "small", "--only", "spans", "--agent", agent); self.assertIn("0 of 1 lives", out); self.assertIn("500 of them cached", out)

    def test_settings_reach_the_program(self):
        seen = []; t = Task("x", "files", "go", lambda e: None, Solution(say("ok")), {}); model = Scripted(t.reference)
        for agent in ("harness", "plain"): run.live(t, {"agent": agent, "model": "m-1", "model_settings": ["limit_as max_completion_tokens", "max_output 777", 'send reasoning_effort "low"']}, lambda b: seen.append(json.loads(b)) or model(b), PRICE)
        for a in seen: self.assertEqual((a["model"], a["max_completion_tokens"], a["reasoning_effort"]), ("m-1", 777, "low"))
        self.assertEqual(len(seen), 2)

    def test_a_program_that_never_starts_is_no_result(self):
        # A place of its own, because other runs on this machine come and go.
        t = Task("x", "files", "go", lambda e: None, Solution(say("ok")), {}); usual = tempfile.gettempdir(); tempfile.tempdir = str(self.tmp / "tmp"); os.mkdir(tempfile.tempdir); self.addCleanup(setattr, tempfile, "tempdir", usual)
        with self.assertRaises(NotReady): run.live(t, {"agent": "harness", "model": "m", "settings": ["nonsense 1"]}, Scripted(t.reference), PRICE)
        self.assertEqual(list((self.tmp / "tmp").glob("evals-*")), [])

    def test_one_that_never_rests(self):
        t = Task("x", "files", "go", lambda e: None, Solution(*[python("print(1)")] * 500), {}); r = run.live(t, {"agent": "plain", "model": "m"}, Scripted(t.reference), PRICE, minutes=0.03); self.assertEqual((r["ok"], r["ended"]), (False, "too long"))

    def test_a_sealed_run_only_counts(self):
        names = [t.name for t in run.tasks_of("final")]; raw = self.tmp / "d.jsonl"; out, err, _ = told("--pretend", "--split", "final", "--kinds", "crash", "--raw", raw); self.assertIn("3 of 3 lives", out)
        head, rows = run.read(raw); raw.write_text("\n".join(json.dumps(x) for x in [head, *[{**r, "ok": False, "problems": ["this is private"]} for r in rows]]) + "\n"); more, _, _ = told("report", raw, "--json")
        self.assertIn("0 of 3 lives", more); self.assertNotIn("private", more); self.assertFalse(any(re.search(rf"\b{n}\b", out + more) for n in names if n not in run.__doc__ + " ".join(KINDS.values()) and "-" in n))

    def test_compare(self):
        row = lambda task, n, ok, dollars: {"task": task, "run": n, "ok": ok, "dollars": dollars, "input": 100, "cached": 0, "output": 10, "calls": 2, "seconds": 1}
        a = [row(f"t{i}", n, i < 9, 0.02) for i in range(10) for n in range(2)]; b = [row(f"t{i}", n, i < 5 or n == 0 and i == 5, 0.01) for i in range(10) for n in range(2)] + [row("only in b", 0, True, 9)]
        c = run.compare(a, b); self.assertEqual((c["tasks"], c["better"], c["worse"]), (10, 4, 0)); self.assertAlmostEqual(c["points"][0], 35); self.assertTrue(0 < c["points"][1] < 35 < c["points"][2]); self.assertEqual([round(x, 6) for x in c["dollars"]], [2, 2, 2])
        same = run.compare(a, a); self.assertEqual(same["points"], [0, 0, 0])

    def test_summary(self):
        row = lambda ok, yeses: {"task": f"t{ok}{yeses}", "kind": "crash", "ok": ok, "dollars": 0.03, "yeses": yeses, "workers": 0, "calls": 2, "bytes": 2000, "largest": 1500, "input": 1, "cached": 2, "output": 3, "seconds": 4}
        s = run.summary([row(True, 2), row(True, 0), row(False, 1)]); self.assertAlmostEqual(s["dollars_for_each_success"], 0.045); self.assertEqual((s["yeses_for_each_life"], s["kinds"]["crash"]), (1, [2, 3])); self.assertAlmostEqual(s["lives_with_a_yes"], 2 / 3); self.assertEqual(s["bytes_for_each_call"], 1000)
        self.assertIsNone(run.summary([row(False, 0)])["dollars_for_each_success"])

    def test_nothing_is_left_behind(self):
        before = set(pathlib.Path(tempfile.gettempdir()).glob("evals-*")); homes = []; t = next(t for t in run.tasks_of("dev") if t.name == "wages"); life = Harness(t, {"agent": "harness", "model": "m"}, Meter(Scripted(t.reference), PRICE)); homes.append(life.top)
        try: t.live(life)
        finally: life.close()
        self.assertFalse(os.path.exists(life.top)); left = lambda: life.top in subprocess.run(["ps", "axww", "-o", "args"], capture_output=True, text=True).stdout
        for _ in range(50):
            if not left(): break
            time.sleep(0.1)
        self.assertFalse(left(), "a program is still running")


if __name__ == "__main__": unittest.main()
