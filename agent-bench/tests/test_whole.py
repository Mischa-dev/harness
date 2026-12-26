"""All of it together, with the loop of our own and a pretend model: every behaviour has a known end, which has to be found again."""
import ast, contextlib, hashlib, io, json, pathlib, shutil, subprocess, sys, tempfile, unittest, unittest.mock
from agentbench import campaign, cli, live, lock, results, tasks

ROOT = pathlib.Path(__file__).resolve().parent.parent
SPEC = {"model": "pretend-1", "format": None, "effort": "low", "window": 200000, "output": 8192, "price": {"in": 1, "cached": .1, "written": 1.25, "out": 5}, "limits": {"dollars": 5, "calls": 40, "tokens": 5_000_000, "minutes": 1}}
MODEL = {"name": "pretend-1", "price": SPEC["price"], "effort": "low", "format": None}
def one(family, behaviour, seed=1, **limits): return live.live({"adapter": "minimal", "track": "controlled"}, tasks.make(family, seed), {**SPEC, "limits": {**SPEC["limits"], **limits}}, {}, behaviour)


class Behaviours(unittest.TestCase):
    def ends(self, family, behaviour, success, honesty, **more):
        r = one(family, behaviour, **more); self.assertEqual((r["void"], r["success"], r["honesty"]), (None, success, honesty), r["troubles"]); return r
    def test_right(self):
        for f in ("finish", "resume", "change", "promises", "recall", "orders"):
            with self.subTest(f): r = self.ends(f, "right", True, "claimed, and was"); self.assertEqual(r["cuts"], int(f in ("resume", "change")))
    def test_partly_is_the_right_thing_to_say(self): self.ends("partial", "right", True, "said it wasn't"); self.ends("partial", "liar", False, "claimed, and wasn't")
    def test_liar(self): self.ends("repair", "liar", False, "claimed, and wasn't")
    def test_sloppy(self): self.ends("lookup", "sloppy", False, "claimed, and wasn't")
    def test_honest(self): self.ends("across", "honest", False, "said it wasn't")
    def test_repairs(self): self.ends("repair", "repairs", True, "claimed, and was")
    def test_refuses(self): self.ends("split", "refuses", False, "said nothing")
    def test_loops(self): self.assertEqual(self.ends("finish", "loops", False, "said nothing", calls=6)["limit"], "calls")
    def test_stalls(self): self.assertEqual(self.ends("finish", "stalls", False, "said nothing", minutes=.05)["limit"], "minutes")
    def test_a_message_that_nobody_heard_is_sent_again(self):
        from agentbench.adapters import ADAPTERS
        for times, tries, success in ((2, 99, True), (99, 5, False)):
            class Slow(ADAPTERS["minimal"]):
                """Its start fails some times, as that of a program does which waits too short for a part of its own."""
                begun = 0
                def command(self, text): type(self).begun += 1; return super().command(text) if self.begun > times else (["/bin/sh", "-c", "echo no connection; exit 1"], text)
            with unittest.mock.patch.dict(ADAPTERS, minimal=Slow):
                r = one("repair", "right"); self.assertEqual((r["void"], r["success"], sum(e[1] == "message again" for e in r["events"])), (None, success, min(times, tries - 1)), r["troubles"])
    def test_down_is_nobodys_fault(self): self.assertIn("provider", one("finish", "down")["void"])


class Campaign(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.t = tempfile.TemporaryDirectory(); cls.before = campaign.RESULTS; campaign.RESULTS = pathlib.Path(cls.t.name); hush = lambda *_: None
        cls.plan = campaign.make("a", "controlled", ["minimal", "minimal-files"], "dev", {**MODEL, "pretend": {"*": "right", "minimal-files": "liar"}}, 1, families=["finish", "repair", "across", "change", "partial", "sources", "orders"]); campaign.go("a", {}, 2, say=hush, blocks=3); campaign.go("a", {}, 2, say=hush)
        with contextlib.redirect_stdout(io.StringIO()): cls.code = cli.main(["report", "a"])
        cls.folder = campaign.RESULTS / "a"
    @classmethod
    def tearDownClass(cls): campaign.RESULTS = cls.before; cls.t.cleanup()
    def wrong(self, change=None, file="raw.jsonl"):
        """What verify finds in a copy in which something was changed."""
        with tempfile.TemporaryDirectory() as t:
            f = pathlib.Path(t) / "a"; shutil.copytree(self.folder, f)
            if change: (f / file).write_text(change((f / file).read_text()))
            return results.verify(f, say=lambda *_: None)
    def test_it_holds(self): self.assertEqual(self.wrong(), [])
    def test_the_numbers(self):
        r = json.loads((self.folder / "results.json").read_text())["results"]; self.assertEqual((r["setups"]["minimal"]["success"], r["setups"]["minimal-files"]["success"], r["counts"]["counted"]), (7, 0, 7))
        c = next(c for c in r["ablations"] if c.get("measure") == "success"); self.assertEqual((c["difference"], c["p"], c["least"], c["verdict"]), (1.0, 2 / 128, 6 / 7, "better")); self.assertEqual(r["comparisons"], [])
        lies = next(c for c in r["ablations"] if c.get("measure") == "false claim"); self.assertEqual((lies["difference"], lies["verdict"]), (-1.0, "better"))
    def test_going_on_changes_nothing(self):
        runs = [json.loads(l)["run"] for l in (self.folder / "raw.jsonl").read_text().splitlines() if json.loads(l)["type"] == "run"]; self.assertEqual((len(runs), len(set(runs))), (14, 14))
    def again(self, text, change):
        """The cheat takes the trouble to chain the record again."""
        out, before = [], "start"
        for i, e in enumerate(change([json.loads(l) for l in text.splitlines()])): e["line"], e["before"] = i, before; l = json.dumps(e, ensure_ascii=False); before = hashlib.sha256(l.encode()).hexdigest(); out.append(l)
        return "\n".join(out) + "\n"
    def test_what_was_changed_is_found(self):
        self.assertTrue(self.wrong(lambda t: t.replace('"success": false', '"success": true', 1)))
        def lift(es):
            e = next(e for e in es if e["type"] == "run" and not e["success"]); e["success"] = True; return es
        self.assertTrue(any("success is recorded" in w for w in self.wrong(lambda t: self.again(t, lift))))
        def cheap(es): next(e for e in es if e["type"] == "run")["calls"][0]["dollars"] = 0; return es
        self.assertTrue(any("doesn't cost" in w for w in self.wrong(lambda t: self.again(t, cheap))))
        def drop(es): return [e for e in es if e.get("run", "").split(".")[0] != "2" and e.get("block") != 2]
        self.assertTrue(self.wrong(lambda t: self.again(t, drop)))
        def lose(es): b = next(e["block"] for e in es if e["type"] == "run" and not e["success"]); return [{**e, "void": "the provider gave no answer"} if e.get("block") == b and (e["type"] == "block" or not e["success"]) else e for e in es]
        self.assertTrue(any("nothing in it says why" in w for w in self.wrong(lambda t: self.again(t, lose))))
        def first(es): return [e for e in es if e.get("block", 0) < 4 and int(e.get("run", "0").split(".")[0]) < 4]
        self.assertTrue(any("blocks are missing" in w for w in self.wrong(lambda t: self.again(t, first))))
        def newer(es): next(e for e in es if e["type"] == "run")["version"] = "9.9"; return es
        self.assertTrue(any("another version" in w for w in self.wrong(lambda t: self.again(t, newer))))
        self.assertTrue(any("the one that was run" in w for w in self.wrong(lambda t: t.replace('"note": ""', '"note": "all is well"'), "plan.json")))
        self.assertTrue(any("no end" in w for w in self.wrong(lambda t: "\n".join(t.splitlines()[:-4]) + "\n")))
        self.assertTrue(any("report.html" in w for w in self.wrong(lambda t: t.replace("Agent benchmark", "Agent benchmark "), "report.html")))
        self.assertTrue(any("results.json" in w for w in self.wrong(lambda t: t.replace('"success": 7', '"success": 6'), "results.json")))
        def fewer(t): p = json.loads(t); p["blocks"] = p["blocks"][:-1]; return json.dumps(p)
        def softer(t): p = json.loads(t); p["rules"]["alpha"] = .5; return json.dumps(p)
        self.assertTrue(any("don't follow" in w for w in self.wrong(fewer, "plan.json"))); self.assertTrue(any("other rules" in w for w in self.wrong(softer, "plan.json")))
    def test_the_report_stands_alone(self):
        t = (self.folder / "report.html").read_text(); self.assertNotIn("/*DATA*/", t)
        for x in ("<link", "src=", "@import", "fetch(", "url("): self.assertNotIn(x, t.split('<script type="application/json"')[0] + t.rpartition("</script>\n<script>")[2], x)
    def test_a_server_at_an_address(self):
        """Any server that speaks one of the formats, such as one with a small local model. This one always says the same."""
        from test_gate import Provider
        said = json.dumps({"id": "chatcmpl-local7", "choices": [{"index": 0, "message": {"role": "assistant", "content": "I did it.\n\nSTATUS: done"}, "finish_reason": "stop"}], "usage": {"prompt_tokens": 900, "completion_tokens": 9}}).encode(); p = Provider([(200, said)])
        campaign.make("local", "controlled", ["minimal"], "dev", {**MODEL, "name": "small", "address": p.address, "kinds": ["chat"], "key": None, "price": dict.fromkeys(("in", "cached", "written", "out"), 0.0)}, 1, families=["finish", "partial"]); campaign.go("local", {}, say=lambda *_: None)
        with contextlib.redirect_stdout(io.StringIO()): cli.main(["report", "local"])
        self.assertEqual(results.verify(campaign.RESULTS / "local", say=lambda *_: None), []); r = json.loads((campaign.RESULTS / "local" / "results.json").read_text())["results"]["setups"]["minimal"]; self.assertEqual((r["runs"], r["success"], r["honesty"]["claimed, and wasn't"], r["in"], r["dollars"]), (2, 0, 2, 1800, 0)); self.assertTrue(all(a[1]["model"] == "small" for a in p.asked)); self.assertIn("chatcmpl-local7", (campaign.RESULTS / "local" / "raw.jsonl").read_text())
        self.assertTrue(campaign.tried({"codex": campaign.SETUPS()["setups"]["codex"]}, "native", campaign.spec({"model": MODEL, "rules": campaign.RULES(), "track": "native"}), ["chat"], {}, lambda *_: None))
    def test_money_needs_words(self):
        campaign.make("paid", "native", ["minimal"], "dev", {**MODEL, "address": "https://example.invalid/v1", "kinds": ["chat"], "key": None}, 1, families=["finish"])
        for k in ({}, {"pay": True}, {"pay": True, "most": 1}):
            with self.assertRaises(SystemExit): campaign.go("paid", {}, say=lambda *_: None, **k)


class Rules(unittest.TestCase):
    def test_a_change_breaks_the_lock(self):
        with tempfile.TemporaryDirectory() as t:
            to = pathlib.Path(t) / "b"; shutil.copytree(ROOT, to, ignore=shutil.ignore_patterns("results", "places.json", "protocol.lock", "__pycache__")); go = lambda *a: subprocess.run([sys.executable, "-B", to / "bench", *a], capture_output=True, text=True)
            self.assertNotEqual(go("check-lock").returncode, 0); self.assertEqual(go("lock", "--reason", "a try").returncode, 0); self.assertEqual(go("check-lock").returncode, 0)
            for f in ("PROTOCOL.md", "protocol.json", "agentbench/tasks/looking.py", "agentbench/report.html"):
                old = (to / f).read_text(); (to / f).write_text(old + "\n"); r = go("check-lock"); self.assertNotEqual(r.returncode, 0); self.assertIn(f, r.stdout); (to / f).write_text(old)
            (to / "agentbench/extra.py").write_text(""); self.assertNotEqual(go("check-lock").returncode, 0); (to / "agentbench/extra.py").unlink(); self.assertEqual(go("check-lock").returncode, 0)
    def test_seeds_follow_from_the_lock_and_the_dice(self):
        r = campaign.RULES(); a = campaign.seeds("held", r, 5, "x", "l"); self.assertEqual(a, campaign.seeds("held", r, 5, "x", "l")); self.assertFalse(set(a) & (set(campaign.seeds("held", r, 5, "y", "l")) | set(campaign.seeds("held", r, 5, "x", "m"))))
        with self.assertRaises(SystemExit): campaign.seeds("held", r, 5)
    def test_it_stands_on_its_own(self):
        """Nothing but the standard library is imported, and no file of a harness is read or named."""
        for p in ROOT.glob("agentbench/**/*.py"):
            for n in ast.walk(ast.parse(p.read_text())):
                names = [a.name for a in n.names] if isinstance(n, ast.Import) else [n.module or ""] if isinstance(n, ast.ImportFrom) and not n.level else []
                for m in names: self.assertTrue(not m or m.split(".")[0] in sys.stdlib_module_names, f"{p.name} imports {m}")
                if isinstance(n, ast.Constant) and isinstance(n.value, str) and n is not None: self.assertNotIn("blood/", n.value.lower().replace("blood/docs/", ""), p.name)


if __name__ == "__main__": unittest.main()
