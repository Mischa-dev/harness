"""The paid part on another machine, with a provider that is a small server in this file. Nothing here costs money or leaves the machine."""
import base64, contextlib, hashlib, http.server, io, json, os, pathlib, signal, subprocess, sys, tarfile, tempfile, threading, time, unittest
from unittest import mock
ROOT = pathlib.Path(__file__).resolve().parent.parent; sys.path[:0] = [str(ROOT / "outside")]
import outside
from agentbench import box

KEY = "made-up-key-for-this-test"


class Provider(http.server.ThreadingHTTPServer):
    daemon_threads = True
    def __init__(self):
        self.heads = []; self.no = None; self.wait = 0; me = self
        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_): pass
            def do_POST(self):
                b = json.loads(self.rfile.read(int(self.headers["Content-Length"]))); me.heads.append((dict(self.headers), b))
                time.sleep(me.wait)
                if me.no: self.send_response(me.no); self.send_header("Content-Length", "2"); self.end_headers(); self.wfile.write(b"{}"); return
                raw = json.dumps({"id": "msg_1", "type": "message", "role": "assistant", "model": b["model"], "content": [{"type": "text", "text": "I didn't.\n\nSTATUS: not done"}], "stop_reason": "end_turn", "usage": {"input_tokens": 1000, "output_tokens": 10}}).encode()
                self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(raw))); self.end_headers(); self.wfile.write(raw)
        super().__init__(("127.0.0.1", 0), H); threading.Thread(target=self.serve_forever, daemon=True).start()


@unittest.skipIf(box.missing(), "no sandbox here")
class Outside(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory(); top = pathlib.Path(self.t.name); self.p = Provider(); self.places = top / "places.json"; self.places.write_text("{}")
        one = {"kind": "exploratory", "model": "claude-haiku-5-5", "effort": "medium", "arms": ["minimal"], "families": ["finish", "promises"], "most": 1}
        self.all = {**outside.ALL, "address": f"http://127.0.0.1:{self.p.server_port}/v1", "stages": [{**one, "name": "a", "seeds": "1-2"}, {**one, "name": "b", "seeds": "3", "most": 0.02}, {**one, "name": "c", "kind": "held-out", "plan": "lab/plans/none.json", "seeds each": 1}]}
        for p in (mock.patch.object(outside, "ALL", self.all), mock.patch.object(outside, "TOP", top / "out"), mock.patch.object(outside, "PURSE", top / "out" / "purse.jsonl"), mock.patch.object(outside.socket, "gethostname", lambda: "somebodys-laptop"), mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": KEY, "HTTPS_PROXY": ""})): p.start(); self.addCleanup(p.stop)
        self.addCleanup(self.t.cleanup); self.addCleanup(self.p.server_close); self.addCleanup(self.p.shutdown)
    def do(self, *a):
        out = io.StringIO()
        try:
            with contextlib.redirect_stdout(out), mock.patch.dict(outside.tasks.FAMILIES): code = outside.main([*a, "--places", str(self.places)])
        except SystemExit as e: code = e.code; out.write(str(e.code))
        return code, out.getvalue()
    def ready(self, **k): outside.TOP.mkdir(exist_ok=True); (outside.TOP / "machine.json").write_text(json.dumps({"commit": outside.git("rev-parse", "HEAD"), "wrong": [], "places": str(self.places), **k}))

    def test_from_nothing_to_the_package(self):
        self.assertIn("doctor", self.do("stage", "a")[1]); self.ready(); self.assertIn("no purse", self.do("stage", "a")[1]); self.assertIn("$100", self.do("open")[1]); self.assertIn("not run yet: a", self.do("stage", "b")[1])
        code, said = self.do("stage", "a", "--jobs", "2"); self.assertEqual(code, 0, said); self.assertIn("4 of 4 runs. The stage is over. $0.00 of its $1.00", said); self.assertEqual({(h.get("X-Api-Key") or h.get("x-api-key"), b["output_config"]["effort"]) for h, b in self.p.heads}, {(KEY, "medium")})
        n = len(self.p.heads); self.do("stage", "a"); self.assertEqual(len(self.p.heads), n, "what is done is never paid for again"); self.assertAlmostEqual(outside.purse().spent(), n * (1000 * .1 + 10 * .5) / 1e6)
        code, said = self.do("pack", "--words"); self.assertEqual(code, 0, said); t = tarfile.open(said.splitlines()[0]); all_ = b"".join(t.extractfile(m).read() for m in t if m.isfile()); self.assertNotIn(KEY.encode(), all_); self.assertNotIn(str(self.places).encode(), all_)
        self.assertEqual(json.loads(t.extractfile("a.jsonl").read().splitlines()[0])["calls"][0]["status"].keys(), {"200"})
        for word in (KEY, "somebodys-laptop", "sk-ant-" + "x" * 20):
            with self.subTest(word): f = outside.TOP / "a" / "calls" / "minimal.x.0.jsonl"; f.write_text(f'"{word}"'); self.assertIn("Nothing was packed", self.do("pack", "--words")[1]); f.unlink()
    def test_a_stage_keeps_its_limit_when_it_goes_on(self):
        """It is enough for a few calls and not for all it wants to set aside at once. Starting again doesn't give it more."""
        self.ready(); self.do("open"); self.all["stages"][1]["most"] = 0.001; code, said = self.do("stage", "b", "--anyway"); self.assertIn("0 of 2 runs", said); self.assertEqual(self.p.heads, []); began = (outside.TOP / "b" / "began.json").read_text(); self.do("stage", "b", "--anyway"); self.assertEqual((outside.TOP / "b" / "began.json").read_text(), began); self.assertFalse((outside.TOP / "b" / "ended.json").exists())
    def test_a_wrong_key_is_nobodys_failure(self):
        """Else a slip in typing would be eight losses that are never tried again."""
        self.ready(); self.do("open"); self.p.no = 401; code, said = self.do("stage", "a", "--jobs", "1"); self.assertIn("0 of 4 runs", said); self.assertIn("takes nothing with this key", said); self.assertEqual(len(self.p.heads), 1); self.assertFalse((outside.TOP / "a" / "ended.json").exists())
        self.p.no = None; self.assertIn("4 of 4 runs", self.do("stage", "a")[1])
        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": KEY + "\r"}): code, said = self.do("stage", "b"); self.assertIn("Type it again", said); self.assertNotIn(KEY, said)
    def test_a_purse_that_went_missing_is_missed(self):
        self.ready(); self.do("open"); self.do("stage", "a"); lines = outside.PURSE.read_text().splitlines(True); outside.PURSE.write_text(lines[0]); n = len(self.p.heads); self.assertIn("taken out of it", self.do("stage", "b")[1]); outside.PURSE.unlink(); self.assertIn("a was paid from a purse", self.do("open")[1]); self.assertFalse(outside.PURSE.exists()); self.assertEqual(len(self.p.heads), n)
    def test_two_at_once_do_not_pay_twice(self):
        self.ready(); self.do("open"); (outside.TOP / "a").mkdir()
        with open(outside.TOP / "a" / "lock", "w") as f: outside.run.fcntl.flock(f, outside.run.fcntl.LOCK_EX); self.assertIn("running already", self.do("stage", "a")[1])
        self.assertEqual(self.p.heads, [])
    def test_stopping_stops_and_nobody_loses_by_it(self):
        """Ctrl-C reaches everything that hangs on the terminal. What is under way ends as it would have, and nothing new begins."""
        top = pathlib.Path(self.t.name); (top / "arms.json").write_text('{"minimal": {"adapter": "minimal"}}'); self.p.wait = 1
        p = subprocess.Popen([sys.executable, "-B", str(ROOT / "lab" / "run.py"), "run", "x", "--to", str(top), "--arms", str(top / "arms.json"), "--families", "finish", "--seeds", "1-6", "--places", str(self.places), "--model", "claude-haiku-5-5", "--address", self.all["address"], "--kinds", "messages", "--key", "ANTHROPIC_API_KEY", "--price", ".1,.01,.125,.5", "--longer", "100000,5,5", "--most", "1", "--jobs", "1"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        end = time.time() + 30
        while not self.p.heads and time.time() < end: time.sleep(.02)
        os.killpg(p.pid, signal.SIGINT); p.wait(60); rows = [json.loads(l) for l in (top / "x" / "runs.jsonl").read_text().splitlines()]; self.assertEqual(len(self.p.heads), 1); self.assertEqual([(r["claim"], r["troubles"]) for r in rows], [("not done", [])])
    def test_the_sandbox_tells_nothing_of_this_machine(self):
        self.assertEqual(box.run([box.PYTHON, "-c", "import os; print(os.uname().nodename)"], "/tmp")[1].strip(), "localhost")
        with mock.patch.object(box.subprocess, "Popen", side_effect=OSError) as p, self.assertRaises(OSError): box.run(["/bin/true"], "/tmp")
        self.assertEqual(p.call_args.kwargs["env"].keys(), {"PATH"}, "what starts the sandbox can be seen in its /proc, so it has no key either")
    def test_the_key_and_the_name_in_other_clothes(self):
        for what in (*(base64.b64encode(b"x" * i + KEY.encode() + b"yz").decode() for i in range(3)), KEY.encode().hex(), KEY.replace("-", "\\u002d"), base64.b64encode(b"zz sk-ant-" + b"api03-something").decode(), "SOMEBODYS-laptop", "sk\\u002dant-" + "x" * 20):
            with self.subTest(what), self.assertRaises(SystemExit): outside.clean(json.dumps({"a": "b"}).encode() + what.encode(), "a")
        with mock.patch.object(outside.getpass, "getuser", lambda: "harness"): outside.clean(b'{"arm": "harness", "said": "nothing"}', "a")
    def test_no_words_of_held_out_tasks(self):
        self.ready(); self.do("open"); self.do("stage", "a", "--jobs", "2"); top = outside.TOP / "c"; top.mkdir(); r = {**outside.run.runs(outside.TOP / "a")[0], "needs": [["the hidden wish", True]], "flow": {"numbers": {"calls": 1}, "tools used": {"hidden_tool": 1}, "places": []}}; (top / "runs.jsonl").write_text(json.dumps(r) + "\n"); (top / "void.jsonl").write_text(json.dumps({"arm": "pi", "task": "t", "repeat": 0, "void": "not ready: a hidden reason", "dollars": 0}) + "\n")
        code, said = self.do("pack", "--words"); self.assertEqual(code, 0, said); t = tarfile.open(said.splitlines()[0]); got = {m.name: t.extractfile(m).read() for m in t if m.isfile()}; self.assertNotIn(b"hidden", b"".join(got.values())); self.assertIn(b'"calls": 1', got["c.jsonl"]); self.assertIn(b"not ready", got["c.void.jsonl"])
    def test_what_our_own_gate_refused_is_shown(self):
        self.ready(); self.do("open"); self.do("stage", "a"); f = outside.TOP / "a" / "runs.jsonl"; rows = outside.run.runs(outside.TOP / "a"); rows[0]["elsewhere"] = {"refused: document can be more": 2}; f.write_text("".join(json.dumps(r) + "\n" for r in rows)); self.assertIn("refused: minimal 2", self.do("status")[1])
    def test_a_held_out_stage_keeps_to_its_plan(self):
        """In a repository of its own: the plan is pushed, its number is drawn, and only then and only with what was frozen does it begin."""
        top = pathlib.Path(self.t.name) / "repo"; more = top / "lab" / "f"; more.mkdir(parents=True); (more / "x.py").write_text("FAMILIES = {}")
        def git(*a): return subprocess.run(["git", "-c", "user.name=a", "-c", "user.email=a@b", "-C", str(top), *a], capture_output=True, text=True, check=True).stdout.strip()
        folder = pathlib.Path(self.t.name) / "programs"; folder.mkdir(); (folder / "harness").write_text("frozen"); self.places.write_text(json.dumps({"harness": {"programs": str(folder)}}))
        c = self.all["stages"][2] | {"plan": "lab/p.json"}; mine = {"arms": c["arms"], "model": c["model"], "effort": c["effort"], "tasks of each family": 1}; self.all["stages"][2] = c
        plan = {"folder": "lab/f", "files": {"x.py": hashlib.sha256(b"FAMILIES = {}").hexdigest()}, "families": ["finish"], "programs": {"harness": hashlib.sha256(b"frozen").hexdigest()}, "beacon": {"url": "", "at": 0, "from": "noon"}, "stages": {"c": mine}}
        git("init", "-q"); (top / "lab" / "p.json").write_text(json.dumps(plan)); git("add", "."); git("commit", "-qm", "plan")
        with mock.patch.object(outside, "ROOT", top):
            self.ready(); self.do("open"); again = lambda: self.do("stage", "c", "--anyway")[1]; self.assertIn("isn't drawn yet", again()); self.assertEqual(self.p.heads, [])
            outside.judge.draw(top / "lab" / "p.json", lambda url: b"1"); (folder / "harness").write_text("newer"); self.assertIn("isn't the program that the plan froze", again()); (folder / "harness").write_text("frozen")
            (more / "x.py").write_text("#"); self.assertIn("x.py: another file", again()); (more / "x.py").write_text("FAMILIES = {}"); c["effort"] = "high"; self.assertIn("another effort", again()); c["effort"] = "medium"; self.assertEqual(self.p.heads, [])
            said = again(); self.assertIn("The stage is over", said); self.assertNotIn("NO [", said); [seed] = outside.judge.seeds({"tasks of each family": 1}, outside.judge.key(top / "lab" / "p.json", git("rev-parse", "HEAD"))); self.assertIn(f"finish-{seed}", said)
            (top / "lab" / "p.json").write_text(json.dumps(plan | {"x": 1})); git("commit", "-qam", "changed"); self.ready(); self.assertIn("changed after it was made", again())
    def test_no_held_out_tasks_before_their_plan(self): self.ready(); self.do("open"); self.assertIn("plan for the held-out tasks isn't there", self.do("stage", "c", "--anyway")[1])
    def test_the_limits_fit_under_the_ceiling(self):
        real = json.loads((ROOT / "outside" / "stages.json").read_text()); self.assertLessEqual(sum(s["most"] for s in real["stages"]), real["ceiling"]); self.assertEqual(real["ceiling"], 100)
        for s in real["stages"]: self.assertIn(s["model"], outside.gate.KNOWN); self.assertTrue(set(s["arms"]) <= set(real["arms"])); self.assertGreater(s["most"], s["guess"])


if __name__ == "__main__": unittest.main()
