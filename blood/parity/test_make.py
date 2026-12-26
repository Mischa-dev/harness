#!/usr/bin/env python3
"""python3 parity/test_make.py: the rules of make.py catch what they are for, and the smallest loop works."""
import copy, http.server, json, os, pathlib, subprocess, sys, tempfile, threading
import make

DATA = json.loads((make.HERE / "matrix.json").read_text())

def wrong(change):
    d = copy.deepcopy(DATA); change(d); return "\n".join(make.problems(d))

def row(d, status): return next(r for r in d["rows"] if r["ours"]["status"] == status)

def test_the_file_is_right():
    assert make.problems(DATA) == [], "\n".join(make.problems(DATA))
    assert len({r["id"] for r in DATA["rows"]}) == len(DATA["rows"])

def test_verified_needs_a_test_that_is_there():
    v = "verified end-to-end"
    def tests(*t): return lambda d: row(d, v)["ours"].update(test=list(t))
    assert "no test of it goes through" in wrong(tests())
    assert "has no test of that name" in wrong(tests("full/e2e.py::test_that_nobody_wrote"))
    assert "has no such file" in wrong(tests("full/nowhere.py::test_x"))
    # A test of a piece isn't a test of the whole.
    assert "no test of it goes through" in wrong(tests("walls/gate_tests.blood::allowed calls run"))
    assert "needs the name" in wrong(tests("full/e2e.py"))
    assert "says fixture-only" in wrong(lambda d: row(d, "fixture-only")["ours"].update(test=[]))
    # Nor can a gap be called done by its word alone.
    assert "no test of it goes through" in wrong(lambda d: row(d, "missing")["ours"].update(status=v))

def test_sealed_files_are_never_opened():
    for path in ("iq/final.json::x", "evals/final_tasks.py::test_x", "weeks/test_weeks_final.py::test_x", "cases/second_final/a.scenario"):
        assert "is sealed" in wrong(lambda d: row(d, "partial")["ours"].update(test=[path])), path
    assert "may name" in wrong(lambda d: row(d, "partial")["ours"].update(path=["iq/final.json"]))
    assert "may name" in wrong(lambda d: row(d, "partial")["ours"].update(path=["../../secrets"]))

def test_every_word_and_number_is_looked_at():
    assert "`done` is no status" in wrong(lambda d: d["rows"][0]["ours"].update(status="done"))
    assert "`yes` is no status" in wrong(lambda d: d["rows"][0]["competitors"]["pi"].update(support="yes"))
    assert "hermes: no address" in wrong(lambda d: d["rows"][0]["competitors"]["hermes"].update(evidence=""))
    assert "nobody here saw it" in wrong(lambda d: d["rows"][0]["competitors"]["pi"].update(support="verified end-to-end"))
    assert "not what was looked for" in wrong(lambda d: d["rows"][0]["competitors"]["pi"].update(support="unknown", evidence="", searched=""))
    assert "not the same competitors" in wrong(lambda d: d["rows"][0]["competitors"].pop("goose"))
    assert "no version or date" in wrong(lambda d: d["rows"][0]["competitors"]["pi"].update(date="today"))
    assert "four numbers" in wrong(lambda d: d["rows"][0]["priority"].update(cost=9))
    assert "the score is" in wrong(lambda d: d["rows"][0]["priority"].update(score=20))
    assert "twice" in wrong(lambda d: d["rows"].append(d["rows"][0]))
    assert "no next" in wrong(lambda d: d["rows"][0].update(next=""))
    assert "isn't there" in wrong(lambda d: d["rows"][0]["ours"].update(path=["no/such/folder"]))
    assert "and not what" in wrong(lambda d: row(d, "partial")["ours"].update(limits=""))

def test_the_page_has_to_be_what_the_file_says():
    with tempfile.TemporaryDirectory() as t:
        here = pathlib.Path(t); (here / "matrix.json").write_text(json.dumps(DATA))
        # The rules look at the repository, so only the page is somewhere else.
        text = make.page(DATA); assert text == make.page(copy.deepcopy(DATA)) and all(r["id"] in text for r in DATA["rows"])
    run = lambda *a: subprocess.run([sys.executable, str(make.HERE / "make.py"), *a], capture_output=True, text=True)
    assert run("--check").returncode == 0, run("--check").stderr
    assert "time-remind" in run("--show", "time-remind").stdout and run("--show", "nothing").returncode == 1 and run("--what").returncode == 1

def test_the_smallest_loop_reads_writes_runs_and_answers():
    asked = []
    class Model(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["content-length"]))); asked.append(body); n = sum(m["role"] == "tool" for m in body["messages"])
            steps = [("read", {"path": "a.txt"}), ("write", {"path": "b.txt", "text": "two"}), ("run", {"command": "cat a.txt b.txt"}), ("read", {"path": "gone"})]
            said = {"role": "assistant", "content": "done"} if n == len(steps) else {"role": "assistant", "content": None, "tool_calls": [{"id": f"c{n}", "type": "function", "function": {"name": steps[n][0], "arguments": json.dumps(steps[n][1])}}]}
            out = json.dumps({"choices": [{"message": said}]}).encode(); self.send_response(200); self.send_header("content-length", str(len(out))); self.end_headers(); self.wfile.write(out)
    s = http.server.HTTPServer(("127.0.0.1", 0), Model); threading.Thread(target=s.serve_forever, daemon=True).start()
    try:
        with tempfile.TemporaryDirectory() as t:
            (pathlib.Path(t) / "a.txt").write_text("one"); env = {**os.environ, "ASK": f"http://127.0.0.1:{s.server_port}/v1/chat/completions", "MODEL": "pretend", "NO_PROXY": "127.0.0.1", "no_proxy": "127.0.0.1"}
            go = lambda *a, **k: subprocess.run([sys.executable, str(make.HERE / "reference.py"), *a], cwd=t, env=env, capture_output=True, text=True, timeout=60, **k)
            out = go("do", "it"); assert out.stdout == "done\n", out
            got = [m["content"] for m in asked[-1]["messages"] if m["role"] == "tool"]; assert got[:3] == ["one", "written", "exit 0\nonetwo"] and "FileNotFoundError" in got[3], got
            assert "done" in go(input="hello\n").stdout
    finally: s.shutdown()

def test_the_fixtures_have_no_secret_and_can_be_read():
    top = make.HERE / "fixtures"; files = [p for p in top.rglob("*") if p.is_file()]; assert len(files) > 25
    for p in files:
        t = p.read_text(); assert not p.is_symlink() and "sk-" not in t and "PRIVATE KEY" not in t, p
        if p.suffix == ".json" and p.name != "openclaw.json": json.loads(t)
        if p.name == "SKILL.md": assert t.startswith("---\n") and "\nname: " in t and "\ndescription: " in t, p
    assert len(json.loads((top / "hermes-profile/home/cron/jobs.json").read_text())["jobs"]) == 5

if __name__ == "__main__":
    for name, f in list(globals().items()):
        if name.startswith("test_"): f(); print("ok  ", name[5:].replace("_", " "))
