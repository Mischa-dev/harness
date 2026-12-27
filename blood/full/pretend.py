"""A pretend model provider for tests: an HTTP server whose answers come from a Python function, and a
home for a harness that uses it. Nothing here reaches a real service."""
import http.server, json, os, shutil, socket, subprocess, tempfile, threading, time

BIN = os.environ.get("HARNESS_BIN") or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "bin")
KEY = "sk-pretend-0123456789abcdef"

def say(text): return {"text": text}
def slowly(*pieces, pause=0.05): return {"text": "".join(pieces), "pieces": pieces, "pause": pause}
def call(name, /, **arguments): return {"calls": [(name, arguments)]}

class Provider:
    """`brain(asked)` answers `say(...)`, `call(...)`, or an HTTP status to fail with."""
    def __init__(self, brain):
        self.asked, self.brain, self.delay, self.trouble = [], brain, 0, None
        provider = self
        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *_): pass
            def do_POST(self):
                body = self.rfile.read(int(self.headers["content-length"]))
                responses = self.path.endswith("/responses")
                asked = Asked(json.loads(body), len(body), self.headers.get("authorization", ""))
                provider.asked.append(asked)
                time.sleep(provider.delay)
                try: answer = provider.brain(asked)
                except Exception as e: provider.trouble = repr(e); answer = 400
                # A number is a refusal, and a pair is one with the provider's own words.
                why = "pretend trouble"
                if isinstance(answer, tuple): answer, why = answer
                status = answer if isinstance(answer, int) else 200
                if responses and status == 200:
                    wrong = refused_by_responses(asked.body)
                    if wrong: provider.trouble = wrong; status = 400
                if status != 200: out = {"error": {"message": why}}
                elif responses:
                    self.send_response(200); self.send_header("content-type", "text/event-stream"); self.send_header("connection", "close"); self.end_headers()
                    self.wfile.write(responses_events(answer, len(provider.asked), len(body)).encode()); self.close_connection = True; return
                else:
                    calls = [{"id": f"c{len(provider.asked)}-{i}", "type": "function", "function": {"name": n, "arguments": json.dumps(a)}}
                             for i, (n, a) in enumerate(answer.get("calls", []))]
                    message = {"role": "assistant", "content": answer.get("text", "")}
                    if calls: message["tool_calls"] = calls
                    if "pieces" in answer: self.stream(answer, len(body)); return
                    out = {"id": "x", "object": "chat.completion", "choices": [{"index": 0, "message": message, "finish_reason": "tool_calls" if calls else "stop"}],
                           "usage": {"prompt_tokens": len(body) // 4, "completion_tokens": 20}}
                raw = json.dumps(out).encode()
                try:
                    self.send_response(status); self.send_header("content-type", "application/json")
                    self.send_header("content-length", str(len(raw))); self.end_headers(); self.wfile.write(raw)
                except OSError: pass
            def stream(self, answer, size):
                self.send_response(200); self.send_header("content-type", "text/event-stream"); self.send_header("connection", "close"); self.end_headers(); self.close_connection = True
                def event(**e):
                    self.wfile.write(f"data: {json.dumps({'id': 'x', 'object': 'chat.completion.chunk', **e})}\n\n".encode()); self.wfile.flush()
                try:
                    for p in answer["pieces"]: event(choices=[{"index": 0, "delta": {"content": p}, "finish_reason": None}]); time.sleep(answer["pause"])
                    event(choices=[{"index": 0, "delta": {}, "finish_reason": "stop"}]); event(choices=[], usage={"prompt_tokens": size // 4, "completion_tokens": 20})
                    self.wfile.write(b"data: [DONE]\n\n")
                except OSError: pass
        class Server(http.server.ThreadingHTTPServer):
            daemon_threads = True
            request_queue_size = 256
        self.server = Server(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
    def close(self): self.server.shutdown(); self.server.server_close()

class Asked:
    def __init__(self, body, size, authorization):
        self.body, self.size, self.authorization = body, size, authorization
        self.messages = [{"role": "system", "content": body.get("instructions", "")}, *map(as_message, body["input"])] if "input" in body else body["messages"]
        self.system = "".join(text(m) for m in self.messages if m["role"] == "system")
        self.tools = [t.get("function", t)["name"] for t in body.get("tools", [])]
        self.last = text(self.messages[-1])
        self.all = json.dumps(body)

def text(m):
    c = m.get("content") or ""
    return c if isinstance(c, str) else "".join(p.get("text", "") for p in c)

def as_message(item):
    """An item of Responses as the message it would be in Chat Completions."""
    kind = item.get("type", "message")
    return item if kind == "message" else {"role": "tool", "content": item["output"]} if kind == "function_call_output" else {"role": "assistant", "content": ""}

def reasoning(n): return {"id": f"rs_{n}", "type": "reasoning", "summary": [], "encrypted_content": f"sealed-{n}=="}

def refused_by_responses(body):
    """What the real one refuses, or an empty string."""
    if body.get("store") is not False or "reasoning.encrypted_content" not in body.get("include", []): return "it would keep this, or not send the reasoning"
    items, calls, answered = body["input"], [], []
    for i, item in enumerate(items):
        kind = item.get("type", "message")
        if kind == "reasoning":
            if item != reasoning(item["id"][3:]): return f"changed reasoning: {item}"
            if i + 1 == len(items) or items[i + 1].get("role") != "assistant" and items[i + 1].get("type") != "function_call": return "reasoning without what it led to"
        elif kind == "function_call":
            calls.append(item["call_id"])
            if items[i - 1] != reasoning(item["call_id"][1:].replace("-", "_")): return f"a call without its reasoning: {item}"
        elif kind == "function_call_output": answered.append(item["call_id"])
        elif item["role"] == "assistant" and item.get("phase") not in ("commentary", "final_answer"): return f"no phase: {item}"
    return "" if calls == answered else f"calls {calls} and results {answered}"

def responses_events(answer, n, size):
    """The stream of an answer in which the model reasons before each thing it does."""
    calls, items = answer.get("calls", []), []
    if answer.get("text"):
        items += [reasoning(f"{n}_t"), {"id": f"msg_{n}", "type": "message", "status": "completed", "role": "assistant", "phase": "commentary" if calls else "final_answer",
                                        "content": [{"type": "output_text", "text": answer["text"], "annotations": []}]}]
    for i, (name, arguments) in enumerate(calls):
        items += [reasoning(f"{n}_{i}"), {"id": f"fc_{n}_{i}", "type": "function_call", "status": "completed", "call_id": f"c{n}-{i}", "name": name, "arguments": json.dumps(arguments)}]
    usage = {"input_tokens": size // 4, "input_tokens_details": {"cached_tokens": 0}, "output_tokens": 20, "output_tokens_details": {"reasoning_tokens": 10}}
    events = []
    for i, item in enumerate(items):
        events.append({"type": "response.output_item.added", "output_index": i, "item": {**item, "content": [], "arguments": ""}})
        if item["type"] == "message": events.append({"type": "response.output_text.delta", "item_id": item["id"], "output_index": i, "content_index": 0, "delta": answer["text"]})
        events.append({"type": "response.output_item.done", "output_index": i, "item": item})
    events.append({"type": "response.completed", "response": {"id": f"resp_{n}", "object": "response", "status": "completed", "error": None, "output": items, "usage": usage}})
    return "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events)

class Home:
    def __init__(self, brain, agent="", servers=None, root="", programs=BIN):
        self.bin = programs
        self.provider = Provider(brain)
        self.path = tempfile.mkdtemp(prefix="harness-test-") + "/home"
        self.env = {**os.environ, "HARNESS_HOME": self.path}
        out = self.run("init", f"http://127.0.0.1:{self.provider.port}", "pretend", stdin=KEY)
        assert out.returncode == 0, out.stderr
        self.edit("settings", lambda s: s.replace("input 0", "input 1").replace("output 0", "output 2"))
        self.agent = self.path + "/agents/ada"
        self.edit("agents/ada/settings", lambda s: s + "gather 0\n" + agent)
        if servers: open(self.path + "/servers", "w").write(json.dumps({"servers": servers}))
        self.host = None
    def edit(self, name, how):
        path = f"{self.path}/{name}"; text = open(path).read(); open(path, "w").write(how(text))
    def run(self, *args, stdin=None):
        return subprocess.run([self.bin + "/harness", *args], env=self.env, input=stdin or "", capture_output=True, text=True, timeout=60)
    def door(self):
        try: s = os.stat(self.path + "/harness.sock"); return s.st_ino, s.st_ctime_ns
        except FileNotFoundError: return None
    def start(self):
        # One that was killed leaves its socket behind. A program that it was just starting shares that for a moment more, so whoever connects at
        # once can be let in and hung up on. It happened 8 times in 3,000. The harness has to cope with the old socket, so it stays, and we wait for the new one.
        old, self.killed = getattr(self, "killed", None), None
        self.host = subprocess.Popen([self.bin + "/harness", "start"], env=self.env, stderr=open(self.path + "/harness.log", "a"))
        end = time.time() + 20
        while time.time() < end:
            try:
                if old and self.door() == old: raise ConnectionError("still the old one")
                return Client(self.path + "/harness.sock")
            except OSError:
                assert self.host.poll() is None, open(self.path + "/harness.log").read()
                time.sleep(0.001)
        raise TimeoutError("the harness doesn't answer")
    def kill(self): self.host.kill(); self.host.wait(); self.host = None; self.killed = self.door()
    def stop(self):
        if self.host: self.host.terminate(); self.host.wait()
        self.host = None
    def close(self):
        self.stop()
        # `harness new` and talking start one of their own, which would go on for ever without its folder.
        if os.path.exists(self.path + "/harness.sock"):
            try: self.run("stop")
            except subprocess.TimeoutExpired: print("a harness didn't stop:", self.path)
        self.provider.close()
        if self.provider.trouble: print("the pretend model broke:", self.provider.trouble)
        shutil.rmtree(os.path.dirname(self.path))

class Client:
    def __init__(self, path):
        self.s = socket.socket(socket.AF_UNIX); self.s.connect(path); self.s.settimeout(8); self.f = self.s.makefile("rb")
        self.seen = []
    def send(self, **line): self.s.sendall(json.dumps(line).encode() + b"\n")
    def until(self, key, within="", trouble=False):
        while True:
            try: raw = self.f.readline()
            except TimeoutError: raise TimeoutError(f"waited for {key} {within!r} and got {self.seen[-12:]}") from None
            if not raw: raise ConnectionError("the harness hung up")
            line = json.loads(raw); self.seen.append(line)
            assert trouble or "trouble" not in line, line
            if key in line and within in str(line[key]): return line
    def ask(self, text, name="ada", **more):
        self.send(to=name, say=text, **more); return self.until("said")["said"]
    def close(self): self.s.close()

def is_there(pid):
    """It can go between any two looks at it, and one that only waits to be collected is gone too."""
    try: return open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split()[0] != "Z"
    except (FileNotFoundError, ProcessLookupError): return False
