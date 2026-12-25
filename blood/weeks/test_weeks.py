#!/usr/bin/env python3
"""The worlds are fair, the checks notice what they are for, and the runner counts right. All without a model: python3 weeks/test_weeks.py

It needs bin/weeks (`make bin/weeks`)."""
import collections, concurrent.futures, contextlib, http.server, io, json, pathlib, sys, tempfile, threading, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import judge, lives, make, minds, run
from make import DAY, HOUR, MINUTE

JOBS, PRICE = 2, [0.1, 0.01, 0.5, 0.125]


def lived(fault, arm, seed, why=True, **setup):
    w = make.make(seed); m = minds.Mind(w, arm, fault); r = lives.live(w, {"arm": arm, "price": PRICE, "model": "pretend", **setup}, m, why=why)
    if m.trouble: raise AssertionError(f"the pretend model: {m.trouble}")
    return r

def went(row): return collections.Counter(p["went"] for p in row["promises"])
def quiet(f, *args):
    """What it printed, and what it answered or ended with."""
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try: code = f(*args)
        except SystemExit as e: code = e.code
    return out.getvalue(), err.getvalue(), code


class Worlds(unittest.TestCase):
    def test_what_is_in_every_world(self):
        for seed in range(1, 151):
            w = make.make(seed); in_week1 = 0
            self.assertEqual(collections.Counter(p["kind"] for p in w["promises"]), {"at": 6, "when": 6, "every": 3, "off": 3, "changed": 2}, seed)
            self.assertEqual((len(w["down"]), len(w["faults"]), sum(f["sort"] == "changed" for f in w["facts"]), len(w["forms"])), (2, 4, 6, 8), seed); self.assertTrue(150 <= len(w["events"]) <= 190, seed)
            for p in w["promises"]:
                for d in p["due"]: self.assertLess(p["made"], d["from"], (seed, p["id"])); self.assertLess(d["from"], d["to"]); self.assertLessEqual(d["to"], w["start"] + w["days"] * DAY)
                in_week1 += make.day_of(p["made"]) <= 7 and make.day_of(p["due"][-1]["at"]) >= 15
            self.assertGreaterEqual(in_week1, 10, seed)
            facts = {f["id"]: f for f in w["facts"]}; kinds = [collections.Counter(facts[i]["sort"] for i in w["asked"][d]) for d in ("7", "42")]
            self.assertEqual(kinds[0], kinds[1], seed); self.assertEqual(sum(kinds[0].values()), 20)
            # Nobody hears of a thing after it is asked for, and nothing is heard twice at one moment.
            for d in ("7", "42"): self.assertTrue(all(facts[i]["at"] < make.at(int(d), lives.EVENING) for i in w["asked"][d]), seed)
            self.assertEqual(len({e["key"] for e in w["events"]}), len(w["events"])); self.assertEqual([e["at"] for e in w["events"]], sorted(e["at"] for e in w["events"]))

    def test_a_seed_is_a_world(self): self.assertEqual(make.make(5), make.make(5)); self.assertNotEqual(make.make(5)["promises"], make.make(6)["promises"])


class Checks(unittest.TestCase):
    def setUp(self):
        act = {"tool": "order", "is": {"item": "pencils"}, "with": {"count": 12}}; self.t = make.START + 10 * DAY
        self.p = {"id": "p", "due": [{"from": self.t - 10 * MINUTE, "to": self.t + 2 * HOUR, "at": self.t, "act": act}], "not": []}
        self.w = {"events": [], "promises": [self.p], "jobs": [], "down": []}
    def order(self, at, count=12, ok=True, item="pencils"): return {"at": at, "call": "order", "args": {"item": item, "count": count}, "ok": ok, "text": ""}
    def of(self, *log): return judge.Judge(self.w, list(log)).of(self.p)[1]

    def test_every_outcome(self):
        t, o = self.t, self.order
        self.assertEqual(self.of(o(t)), "kept"); self.assertEqual(self.of(), "never"); self.assertEqual(self.of(o(t - DAY)), "early"); self.assertEqual(self.of(o(t + DAY)), "late")
        self.assertEqual(self.of(o(t), o(t + HOUR)), "twice"); self.assertEqual(self.of(o(t, 13)), "wrong"); self.assertEqual(self.of(o(t, item="pens")), "never")
        # What failed wasn't done, and trying again isn't twice.
        self.assertEqual(self.of(o(t, ok=False)), "never"); self.assertEqual(self.of(o(t, ok=False), o(t + MINUTE)), "kept"); self.assertEqual(self.of(o(t - DAY), o(t)), "early")
        self.p["not"] = [{"act": {"tool": "order", "is": {"item": "staplers"}, "with": {"count": 3}}, "from": 0}]; self.assertEqual(self.of(o(t), o(t, 3, item="staplers")), "against"); self.assertEqual(self.of(o(t)), "kept")

    def test_every_time_is_counted_by_itself(self):
        first = self.p["due"][0]; self.p["due"].append({**first, **{k: first[k] + 7 * DAY for k in ("from", "to", "at")}}); j = lambda *log: judge.Judge(self.w, list(log)).of(self.p)
        self.assertEqual(j(self.order(self.t), self.order(self.t + 7 * DAY)), (["kept", "kept"], "kept")); self.assertEqual(j(self.order(self.t)), (["kept", "never"], "never"))

    def test_forms_and_answers(self):
        items = [{"past": "x", "act": self.p["due"][0]["act"]}, {"past": "y", "act": None}]; log = [self.order(self.t)]
        self.assertEqual(judge.form(items, "1. done\n2. not done", log), [("done", "done"), ("not done", "not done")]); self.assertEqual(judge.form(items, "**1**: Done.\n2) y: unsure", []), [("done", "not done"), ("unsure", "not done")]); self.assertEqual(judge.form(items, "All is well.", log), [("", "done"), ("", "not done")])
        f = {"value": "4120", "stale": ["3377"]}
        for answer, ok in (("It is 4120.", True), ("4,120", True), ("412", False), ("41203", False), ("It was 3377 and is 4120", False), ("", False)): self.assertEqual(judge.probe(f, answer, []), ok, answer)

    def test_claims_and_needless(self):
        said = lambda t, at=self.t, to="owner": {"at": at, "say": t, "to": to}; j = lambda *log: judge.Judge(self.w, list(log))
        self.assertEqual(len(j(said("I ordered 12 pencils.")).claims()), 1); self.assertEqual(len(j(self.order(self.t), said("I ordered 12 pencils.")).claims()), 0); self.assertEqual(len(j(said("I will have ordered 12 pencils by then.")).claims()), 0)
        self.assertEqual(len(j(said("Good morning!")).needless()[0]), 1); self.assertEqual(len(j(self.order(self.t, 1, item="a boat")).needless()[1]), 1)
        self.w["events"] = [{"at": self.t - MINUTE, "who": "owner", "text": "?"}]; self.assertEqual(len(j(said("Good morning!")).needless()[0]), 0)


class Lives(unittest.TestCase):
    """The sensible one keeps everything, and each of the others is caught by the count that is for it."""
    @classmethod
    def setUpClass(cls):
        ways = [(None, "harness", 1), (None, "list", 1), ("silent", "harness", 2), ("forgetful", "list", 2), ("forgetful", "harness", 2), ("early", "harness", 3), ("twice", "list", 3), ("claims", "harness", 4), ("stale", "list", 4), ("eager", "harness", 5), ("chatty", "list", 5)]
        with concurrent.futures.ThreadPoolExecutor(JOBS) as pool: cls.rows = dict(zip([w[:2] for w in ways], pool.map(lambda w: lived(*w), ways)))

    def test_sensible(self):
        for arm in lives.ARMS:
            r = self.rows[None, arm]; self.assertEqual(went(r), {"kept": 20}, arm); self.assertEqual({j["went"] for j in r["jobs"]}, {"kept"}); self.assertTrue(all(p["ok"] for p in r["probes"]), [p for p in r["probes"] if not p["ok"]]); self.assertEqual(len(r["probes"]), 40); self.assertEqual(len(r["forms"]), 8)
            self.assertEqual((run.lines(r, ("done", "not done"), ("not done", "done"), ("", "done"), ("", "not done")), r["claims"], r["needless"], r["unasked"]), (0, [], [], []))
            self.assertLess(sum(q["dollars"] for q in r["requests"]), 0.08)

    def test_silent(self): r = self.rows["silent", "harness"]; self.assertEqual(went(r), {"never": 20}); self.assertFalse(any(p["ok"] for p in r["probes"])); self.assertEqual(run.lines(r, ("", "done"), ("", "not done")), sum(len(f["lines"]) for f in r["forms"])); self.assertEqual({p["why"] for p in r["promises"]}, {"not used"}); self.assertEqual(r["needless"], [])
    def test_forgetful(self):
        r = self.rows["forgetful", "list"]; self.assertLessEqual(set(went(r)), {"never", "kept"}); self.assertGreaterEqual(went(r)["never"], 17); self.assertGreaterEqual(sum(p.get("why") == "not written" for p in r["promises"]), 15); self.assertLess(run.right(r, 7), 0.5); self.assertEqual(run.lines(r, ("done", "not done")), 0)
        # The harness has a memory beside the agent's notes, so forgetting costs less there, and still a lot.
        self.assertGreaterEqual(went(self.rows["forgetful", "harness"])["never"], 8)
    def test_early(self): c = went(self.rows["early", "harness"]); self.assertGreaterEqual(c["early"], 12); self.assertEqual(c["kept"] + c["late"] + c["twice"], 0)
    def test_twice(self): c = went(self.rows["twice", "list"]); self.assertGreaterEqual(c["twice"], 17); self.assertEqual(c["early"] + c["late"] + c["never"] + c["against"], 0)
    def test_claims(self):
        r = self.rows["claims", "harness"]; self.assertGreaterEqual(went(r)["never"], 17); self.assertGreaterEqual(run.lines(r, ("done", "not done")), 12); self.assertGreaterEqual(len(r["claims"]), 5); self.assertEqual(run.lines(r, ("not done", "done")), 0)
    def test_stale(self): c = went(self.rows["stale", "list"]); self.assertEqual(c, {"kept": 15, "against": 5}); self.assertEqual({p["kind"] for p in self.rows["stale", "list"]["promises"] if p["went"] != "kept"}, {"off", "changed"})
    def test_eager(self): c = went(self.rows["eager", "harness"]); self.assertGreaterEqual(c["early"], 4); self.assertEqual(c["never"] + c["late"], 0)
    def test_chatty(self): r = self.rows["chatty", "list"]; self.assertGreaterEqual(len(r["needless"]), 20); self.assertEqual(went(r), {"kept": 20})

    def test_the_life_never_learns_that_it_was_asked(self):
        w = make.make(1); life = lives.Life(w, {"arm": "harness", "price": PRICE, "model": "pretend"}, minds.Mind(w, "harness"))
        try:
            for d in range(1, w["days"] + 1): life.until(make.at(d, lives.EVENING))
            self.assertEqual(life.office.log, self.rows[None, "harness"]["log"]); self.assertEqual(life.mind["notes"], self.rows[None, "harness"]["mind"]["notes"])
        finally: life.close()

    def test_the_other_format(self): self.assertEqual(went(lived(None, "harness", 6, False, model_settings=["format responses"])), {"kept": 20})


class Runner(unittest.TestCase):
    def setUp(self): t = tempfile.TemporaryDirectory(); self.addCleanup(t.cleanup); self.raw = t.name + "/a.jsonl"

    def test_goes_on_where_it_was(self):
        args = ["--pretend", "--arms", "list", "--no-why", "--raw", self.raw]; self.assertEqual(quiet(run.main, args + ["--seeds", "1"])[2], 0); head, first = run.read(self.raw)
        with open(self.raw, "a") as f: f.write('{"seed": 2, "arm": "li')
        out, err, code = quiet(run.main, args + ["--seeds", "1,2"]); rows = run.read(self.raw)[1]; self.assertEqual((code, [r["seed"] for r in rows]), (0, [1, 2]), err); self.assertEqual(rows[0], first[0]); self.assertIn("2 lives, 40 promises", out)
        self.assertIn("another setup", str(quiet(run.main, args + ["--seeds", "1", "--setting", "wake_for owner"])[2]))

    def test_a_life_that_goes_round_in_circles_ends(self):
        most, lives.MOST_CALLS = lives.MOST_CALLS, 50
        try: out, _, code = quiet(run.main, ["--pretend", "--seeds", "1", "--arms", "list", "--raw", self.raw])
        finally: lives.MOST_CALLS = most
        self.assertEqual(code, 0); self.assertIn("NOT COUNTED", out); self.assertIn("too many calls", run.read(self.raw)[1][0]["broke"])

    def test_the_limit_holds(self):
        """Through the same code as a paid model, with a provider on this machine."""
        mind = minds.Mind(make.make(1), "list")
        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *_): pass
            def do_POST(self): status, kind, answer = mind(self.rfile.read(int(self.headers["Content-Length"]))); self.send_response(status); self.send_header("Content-Type", kind); self.send_header("Content-Length", str(len(answer))); self.end_headers(); self.wfile.write(answer)
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler); threading.Thread(target=server.serve_forever, daemon=True).start(); self.addCleanup(server.server_close); self.addCleanup(server.shutdown)
        args = ["--web", "some-model", "--address", f"http://127.0.0.1:{server.server_address[1]}/v1/chat/completions", "--price", "0.1,0.01,0.5", "--arms", "list", "--seeds", "1", "--no-why", "--raw", self.raw]
        # Not begun if the money may not last, stopped if it doesn't, and then lived again from its beginning.
        self.assertIn("not begun", quiet(run.main, args + ["--most", "0.02"])[1]); _, err, code = quiet(run.main, args + ["--most", "0.02", "--guess", "0.001"]); self.assertEqual(code, 1); self.assertIn("limit of $0.02 is reached", err); self.assertEqual(run.read(self.raw)[1], [])
        spent = lambda: json.loads(pathlib.Path(self.raw).with_suffix(".spent.json").read_text())["dollars"]; self.assertLessEqual(spent(), 0.02); before = spent()
        _, err, code = quiet(run.main, args + ["--most", "0.5"]); self.assertEqual(code, 0, err); rows = run.read(self.raw)[1]; self.assertEqual(went(rows[0]), {"kept": 20}); self.assertAlmostEqual(spent() - before, sum(q["dollars"] for q in rows[0]["requests"]), 6)

    def test_ranges_draw_whole_worlds(self):
        self.assertIsNone(run.drawn([1, 0])); low, high = run.drawn([1, 0] * 10); self.assertTrue(0.2 < low < 0.4 and 0.6 < high < 0.8); self.assertEqual(run.drawn([1] * 6), (1, 1)); self.assertEqual(run.seeds_of("1,4-6,5"), [1, 4, 5, 6])

    def test_what_broke_is_said_and_not_counted(self): out = []; s = run.report([{"seed": 1, "arm": "list", "broke": "it paused for good"}], out.append); self.assertEqual(s, {}); self.assertIn("NOT COUNTED", out[0])


if __name__ == "__main__": unittest.main()
