#!/usr/bin/env python3
"""Other coding programs as workers, through the real broker and a pretend model. They are stand-ins, which speak what the real ones write down
for scripts. DEVELOPER_CLI names a folder with real `codex`, `opencode` and `pi`, and then those are tried too. Claude Code was never tried."""
import http.server, signal, threading
from common import *
from test_server import World

class Model:
    """A provider in three languages, for programs that stream. `brain(question)` gives words, or (tool, arguments)."""
    def __init__(self, brain):
        me = self; self.asked, self.keys = [], []
        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *_): pass
            def do_POST(self):
                q = json.loads(self.rfile.read(int(self.headers["content-length"]))); me.asked.append((self.path, q)); me.keys.append(self.headers.get("authorization")); a = brain(q); words, tool = (a, None) if isinstance(a, str) else ("", a); out = []
                if self.path.endswith("/responses"):
                    item = {"type": "function_call", "id": "f1", "call_id": f"c{len(me.asked)}", "name": tool[0], "arguments": json.dumps(tool[1]), "status": "completed"} if tool else {"type": "message", "id": "m1", "role": "assistant", "status": "completed", "content": [{"type": "output_text", "text": words, "annotations": []}]}
                    for e in ({"type": "response.created", "response": {"id": "r"}}, {"type": "response.output_item.done", "output_index": 0, "item": item}, {"type": "response.completed", "response": {"id": "r", "status": "completed", "output": [item], "usage": {"input_tokens": 100, "output_tokens": 7, "total_tokens": 107}}}): out.append(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n")
                else:
                    delta = {"role": "assistant", "tool_calls": [{"index": 0, "id": f"c{len(me.asked)}", "type": "function", "function": {"name": tool[0], "arguments": json.dumps(tool[1])}}]} if tool else {"role": "assistant", "content": words}
                    if not q.get("stream"): out = [json.dumps({"id": "x", "object": "chat.completion", "choices": [{"index": 0, "message": {"role": "assistant", "content": words}, "finish_reason": "stop"}], "usage": {"prompt_tokens": 100, "completion_tokens": 7, "input_tokens": 100, "output_tokens": 7}})]
                    else: out = [f"data: {json.dumps({'id': 'x', 'object': 'chat.completion.chunk', 'model': 'm', 'choices': c, **u})}\n\n" for c, u in (([{"index": 0, "delta": delta, "finish_reason": None}], {}), ([{"index": 0, "delta": {}, "finish_reason": "tool_calls" if tool else "stop"}], {}), ([], {"usage": {"prompt_tokens": 100, "completion_tokens": 7, "total_tokens": 107}}))] + ["data: [DONE]\n\n"]
                raw = "".join(out).encode(); self.send_response(200); self.send_header("content-type", "text/event-stream" if q.get("stream") else "application/json"); self.send_header("content-length", str(len(raw))); self.end_headers(); self.wfile.write(raw)
        class Quiet(http.server.ThreadingHTTPServer): daemon_threads = True; handle_error = lambda *_: None
        self.server = Quiet(("127.0.0.1", 0), Handler); self.port = self.server.server_address[1]; threading.Thread(target=self.server.serve_forever, daemon=True).start()
    def close(self): self.server.shutdown(); self.server.server_close()

class Shop:
    """The server of the pack with coders, the real broker, and the model behind it."""
    def __init__(self, kinds, brain=lambda q: "the model says hello", programs=None, lines=(), see=()):
        self.model = Model(brain); self.w = w = World(files={**CALC, ".env": "KEY=not-for-it\n"}); w.kill(); h = w.top + "/home"; os.makedirs(h + "/keys"); open(h + "/keys/m", "w").write("k-0123456789"); os.chmod(h + "/keys/m", 0o600); open(h + "/broker.settings", "w").write(f"socket {h}/broker.sock\nroute model\nupstream http://127.0.0.1:{self.model.port}/v1\nkey_header Authorization: Bearer\nkey_file keys/m\n"); os.chmod(h + "/broker.settings", 0o600)
        self.broker = subprocess.Popen([os.environ["HARNESS_BIN"] + "/broker", h + "/broker.settings"], stderr=subprocess.DEVNULL); bin = w.top + "/bin"; os.makedirs(bin)
        for k in kinds: shutil.copy2(HERE + "/pretend_coder.py", f"{bin}/{k}")
        w.set("checkpoints no\n" + "".join(f"coder {k} {k}\n program {(programs or {}).get(k) or f'{bin}/{k}'}\n model cheap\n route model\n see {bin}\n" + "".join(f" {l}\n" for l in [*lines, *[f"see {s}" for s in see]]) for k in kinds)); end = time.time() + 10
        while not os.path.exists(h + "/broker.sock"): assert time.time() < end; time.sleep(0.01)
        w.up(); self.do = w.do
    def close(self):
        subprocess.run(["pkill", "-KILL", "-f", self.w.at + "/coders/"]); self.w.close(); self.broker.kill(); self.broker.wait(); self.model.close()

ALL = ("codex", "claude", "opencode", "pi")

def test_each_does_a_task_on_a_copy():
    s = Shop(ALL)
    try:
        for n, k in enumerate(ALL, 1):
            sh(s.w.work, "checkout", "-q", "."); got = s.do("coder", name=k, task="TASK write", wait=30); assert "ended with 0" in got and "the model says hello" in got and "nobody has checked it" in got and "changed: calc.py" in got and "new: notes.txt" in got and "a - b" in open(s.w.work + "/calc.py").read(), (k, got)
            assert "It asked its model 1 times, with 100 tokens in and 7 out" in got, got; got = s.do("work", number=n, do="diff"); assert "-    return a - b\n+    return a + b" in got and "+mine" in got and "--- /dev/null" in got, got
            got = s.do("bring", number=n, paths=["calc.py"]); assert "a + b" in open(s.w.work + "/calc.py").read() and not os.path.exists(s.w.work + "/notes.txt") and not os.path.lexists(s.w.work + "/leak"), got
        assert set(s.model.keys) == {"Bearer k-0123456789"} and [p for p, _ in s.model.asked] == ["/v1/responses", "/v1/messages", "/v1/chat/completions", "/v1/chat/completions"], (s.model.keys, [p for p, _ in s.model.asked])
        assert not subprocess.run(["grep", "-rl", "k-0123456789", s.w.at], capture_output=True, text=True).stdout, "the key is in the pack's files"
    finally: s.close()

def test_it_reaches_its_model_and_nothing_else():
    s = Shop(("codex",), lines=["requests 4"])
    try:
        got = s.do("coder", name="codex", task="TASK look", wait=30); v = json.loads(got.split("nobody has checked it:\n")[1].split("\n\n")[0]); assert v["other model"].startswith("403") and v["elsewhere"].startswith("404") and v["net"] == "Connection refused" and v["names of hosts"] == "no" and not v["env"] and ".env" not in v["git"] and ".git" not in v["git"] and not [n for n in v["names"] if "HARNESS" in n or "KEY" in n], v; assert "2 questions were refused" in got, got
        got = s.do("coder", name="codex", task="TASK many", wait=30); assert "eve eve eve 403 403 403" in got, got; assert len(s.model.asked) == 1 + 4
        assert "there is no `rm`" in s.do("coder", name="rm", task="x").lower() and "say in `task`" in s.do("coder", name="codex", task=" ").lower(); got = s.do("coder", name="codex", task="--help", wait=30); assert "the model says hello" in got, got
    finally: s.close()

def test_it_fails_hangs_and_is_stopped():
    s = Shop(("claude", "opencode"), lines=["seconds 2"])
    try:
        for k in ("claude", "opencode"): got = s.do("coder", name=k, task="TASK fail", wait=30); assert "IT SAYS THAT IT FAILED: the model is overloaded" in got or k == "claude" and "IT SAYS THAT IT FAILED: error_during_execution" in got, got
        got = s.do("coder", name="claude", task="TASK hang", wait=30); assert "after its 2 seconds were over" in got, got; s.w.kill(); s.w.set(open(s.w.at + "/dev").read().split("tell no\n")[1].replace("seconds 2", "seconds 100")); s.w.up()
        got = s.do("coder", name="claude", task="TASK hang"); got = s.do("coder", name="claude", task="x"); assert "1 jobs in `claude` already" in got, got; time.sleep(1); got = s.do("work", number=4, do="stop"); assert "somebody said so" in got, got
        # The harness is gone: it goes too, since its model and its owner are gone.
        s.do("coder", name="opencode", task="TASK hang"); end = time.time() + 10
        while not (there := subprocess.run(["pgrep", "-fx", r"sleep 71\.5"], capture_output=True, text=True).stdout): assert time.time() < end; time.sleep(0.05)
    finally: s.close()
    end = time.time() + 10
    while subprocess.run(["pgrep", "-fx", r"sleep 71\.5"], capture_output=True, text=True).stdout: assert time.time() < end, "it outlived everything"; time.sleep(0.05)

def test_with_the_harness():
    """Set up with setup.py, given a task with no question, told when it is over, and its work brought back and tested. The key stays with the broker."""
    m = Model(lambda q: "the model says hello"); told = []
    def brain(a):
        if not a.tools: return say("The reader says: " + ("a worker is over" if "ended with 0" in a.last else "it goes on" if "Job 1" in a.last else a.last[-900:]))
        if "a worker is over" in newest(a): told.append(newest(a))
    o = Owner(brain)
    try:
        plain = o.files(); bin = o.top + "/bin"; os.makedirs(bin); shutil.copy2(HERE + "/pretend_coder.py", bin + "/codex"); b = o.h.path + "/broker.settings"; mode = os.stat(b).st_mode; before = open(b).read(); open(b, "w").write(before + f"\nroute cheap\nupstream http://127.0.0.1:{m.port}/v1\nkey_header Authorization: Bearer\nkey_file keys/cheap\n"); open(o.h.path + "/keys/cheap", "w").write("k-0123456789"); os.chmod(o.h.path + "/keys/cheap", 0o600); mine = o.files()
        o.setup("worktree", "ada", o.repo); said = o.setup("coder", "ada", "cody", "codex", "--program", bin + "/codex", "--model", "cheap", "--route", "cheap"); assert "isn't in ada's own limits" in said, said; o.start(); work = o.work
        got = o.do("dev__coder", name="cody", task="TASK write", wait=0); assert "it goes on" in got or "a worker is over" in got, got; end = time.time() + 30
        while not told and time.time() < end: time.sleep(0.1)
        assert told, "nobody told the agent"; assert "a - b" in open(work + "/calc.py").read(), "it wrote into the agent's own files"; got = o.do("dev__work", number=1, do="diff"); assert "a + b" in got, got
        got = o.do("dev__bring", number=1, paths=["calc.py"]); assert "a + b" in open(work + "/calc.py").read() and "a - b" in open(o.repo + "/calc.py").read(), got; assert "GOOD" in o.do("run", program="/skills/developer/test") and set(m.keys) == {"Bearer k-0123456789"}, m.keys
        o.h.stop(); assert not any("k-0123456789" in str(v[0]) for k, v in o.files().items() if v != "empty" and not k.startswith("keys/")), "the key is somewhere else too"; o.setup("remove", "ada", "--erase"); now = o.files(); assert now == mine, {k for k in now.keys() | mine.keys() if now.get(k) != mine.get(k)}
    finally: o.close(); m.close()

def test_the_real_ones():
    at = os.environ.get("DEVELOPER_CLI")
    if not at: print("      NOT TRIED: DEVELOPER_CLI isn't set"); return
    sys.path.insert(0, PACK); import setup; real = {k: os.path.realpath(f"{at}/{k}") if k != "pi" else f"{at}/{k}" for k in ("codex", "opencode", "pi") if os.path.exists(f"{at}/{k}")}
    def brain(q):
        tools = {(t.get("function") or t).get("name"): t for t in q.get("tools", [])}; talk = q.get("messages") or q.get("input"); did = any(m.get("role") == "tool" or m.get("type") == "function_call_output" for m in talk)
        if not tools or did: return "I put add right."
        edit = "sed -i 's/a - b/a + b/' calc.py"
        for n, a in (("exec_command", {"cmd": edit}), ("shell_command", {"command": edit}), ("shell", {"command": ["sh", "-c", edit]}), ("bash", {"command": edit, "description": "put it right"})):
            if n in tools: return n, a
        return "NO TOOL FITS: " + ", ".join(map(str, tools))
    for k, p in real.items():
        s = Shop((k,), brain, {k: p}, see=setup.sees(p) or [os.path.dirname(p)])
        try:
            got = s.do("coder", name=k, task="put `add` in calc.py right", wait=120); ver = subprocess.run([p, "--version"], capture_output=True, text=True, env={**os.environ, "HOME": s.w.top}).stdout.strip(); assert "ended with 0" in got and "I put add right." in got and "changed: calc.py" in got, (k, got, open(s.w.at + "/coders/" + next(n for n in os.listdir(s.w.at + "/coders") if len(n) == 16) + "/output").read()[-3000:]); print(f"      {k} {ver}: {len(s.model.asked)} requests")
        finally: s.close()

if __name__ == "__main__": main(globals())
