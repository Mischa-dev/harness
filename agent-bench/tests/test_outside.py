"""The paid part on another machine, with a provider that is a small server in this file. Nothing here costs money or leaves the machine."""
import contextlib, http.server, io, json, os, pathlib, sys, tarfile, tempfile, threading, unittest
from unittest import mock
ROOT = pathlib.Path(__file__).resolve().parent.parent; sys.path[:0] = [str(ROOT / "outside")]
import outside
from agentbench import box

KEY = "made-up-key-for-this-test"


class Provider(http.server.ThreadingHTTPServer):
    daemon_threads = True
    def __init__(self):
        self.heads = []; me = self
        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_): pass
            def do_POST(self):
                b = json.loads(self.rfile.read(int(self.headers["Content-Length"]))); me.heads.append((dict(self.headers), b))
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
        code, said = self.do("stage", "a", "--jobs", "2"); self.assertEqual(code, 0, said); self.assertIn("4 of 4 runs. The stage is over", said); self.assertEqual({(h.get("X-Api-Key") or h.get("x-api-key"), b["output_config"]["effort"]) for h, b in self.p.heads}, {(KEY, "medium")})
        n = len(self.p.heads); self.do("stage", "a"); self.assertEqual(len(self.p.heads), n, "what is done is never paid for again"); self.assertAlmostEqual(outside.purse().spent(), n * (1000 * .1 + 10 * .5) / 1e6)
        code, said = self.do("pack", "--words"); self.assertEqual(code, 0, said); t = tarfile.open(said.splitlines()[0]); all_ = b"".join(t.extractfile(m).read() for m in t if m.isfile()); self.assertNotIn(KEY.encode(), all_); self.assertNotIn(str(self.places).encode(), all_)
        self.assertEqual(json.loads(t.extractfile("a.jsonl").read().splitlines()[0])["calls"][0]["status"].keys(), {"200"})
        for word in (KEY, "somebodys-laptop", "sk-ant-" + "x" * 20):
            with self.subTest(word): f = outside.TOP / "a" / "calls" / "minimal.x.0.jsonl"; f.write_text(f'"{word}"'); self.assertIn("Nothing was packed", self.do("pack", "--words")[1]); f.unlink()
    def test_a_stage_keeps_its_limit_when_it_goes_on(self):
        """It is enough for a few calls and not for all it wants to set aside at once. Starting again doesn't give it more."""
        self.ready(); self.do("open"); self.all["stages"][1]["most"] = 0.001; code, said = self.do("stage", "b", "--anyway"); self.assertIn("0 of 2 runs", said); self.assertEqual(self.p.heads, []); began = (outside.TOP / "b" / "began.json").read_text(); self.do("stage", "b", "--anyway"); self.assertEqual((outside.TOP / "b" / "began.json").read_text(), began); self.assertFalse((outside.TOP / "b" / "ended.json").exists())
    def test_no_held_out_tasks_before_their_plan(self): self.ready(); self.do("open"); self.assertIn("plan for the held-out tasks isn't there", self.do("stage", "c", "--anyway")[1])
    def test_the_limits_fit_under_the_ceiling(self):
        real = json.loads((ROOT / "outside" / "stages.json").read_text()); self.assertLessEqual(sum(s["most"] for s in real["stages"]), real["ceiling"]); self.assertEqual(real["ceiling"], 100)
        for s in real["stages"]: self.assertIn(s["model"], outside.gate.KNOWN); self.assertTrue(set(s["arms"]) <= set(real["arms"])); self.assertGreater(s["most"], s["guess"])


if __name__ == "__main__": unittest.main()
