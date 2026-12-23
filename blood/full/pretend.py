"""A pretend model provider for tests: an HTTP server whose answers come from a Python function, and a
home for a harness that uses it. Nothing here reaches a real service."""
import http.server, json, os, shutil, socket, subprocess, tempfile, threading, time

BIN = os.environ.get("HARNESS_BIN") or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "bin")
KEY = "sk-pretend-0123456789abcdef"

def say(text): return {"text": text}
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
                asked = Asked(json.loads(body), len(body), self.headers.get("authorization", ""))
                provider.asked.append(asked)
                time.sleep(provider.delay)
                try: answer = provider.brain(asked)
                except Exception as e: provider.trouble = repr(e); answer = 400
                status = answer if isinstance(answer, int) else 200
                if status != 200: out = {"error": {"message": "pretend trouble"}}
                else:
                    calls = [{"id": f"c{len(provider.asked)}-{i}", "type": "function", "function": {"name": n, "arguments": json.dumps(a)}}
                             for i, (n, a) in enumerate(answer.get("calls", []))]
                    message = {"role": "assistant", "content": answer.get("text", "")}
                    if calls: message["tool_calls"] = calls
                    out = {"id": "x", "object": "chat.completion", "choices": [{"index": 0, "message": message, "finish_reason": "tool_calls" if calls else "stop"}],
                           "usage": {"prompt_tokens": len(body) // 4, "completion_tokens": 20}}
                raw = json.dumps(out).encode()
                try:
                    self.send_response(status); self.send_header("content-type", "application/json")
                    self.send_header("content-length", str(len(raw))); self.end_headers(); self.wfile.write(raw)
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
        self.messages = body["messages"]
        self.system = "".join(text(m) for m in self.messages if m["role"] == "system")
        self.tools = [t["function"]["name"] for t in body.get("tools", [])]
        self.last = text(self.messages[-1])
        self.all = json.dumps(body)

def text(m):
    c = m.get("content") or ""
    return c if isinstance(c, str) else "".join(p.get("text", "") for p in c)

class Home:
    def __init__(self, brain, agent="", servers=None, root=""):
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
        return subprocess.run([BIN + "/harness", *args], env=self.env, input=stdin or "", capture_output=True, text=True, timeout=60)
    def start(self):
        self.host = subprocess.Popen([BIN + "/harness", "start"], env=self.env, stderr=open(self.path + "/harness.log", "a"))
        end = time.time() + 20
        while time.time() < end:
            try: return Client(self.path + "/harness.sock")
            except OSError:
                assert self.host.poll() is None, open(self.path + "/harness.log").read()
                time.sleep(0.001)
        raise TimeoutError("the harness doesn't answer")
    def kill(self): self.host.kill(); self.host.wait(); self.host = None
    def stop(self):
        if self.host: self.host.terminate(); self.host.wait()
        self.host = None
    def close(self):
        self.stop(); self.provider.close()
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
