"""For the test of a channel or a model in a package: pretends to be the harness and the other side, without network.
`harness part test FOLDER` runs `test.py` in the sandbox that the program gets later. Python 3.8 and nothing else.

    from harness_rehearse import Channel, Model

    with Channel({"POST /loft/letters": lambda body: (200, {})}) as c:
        c.say("sam", "Hello")               # an agent says something to loft:sam
        c.sent("POST /loft/letters")        # and this is what your channel sent
        c.brought()                         # the next words that it brought
"""
import base64, http.server, json, os, queue, socket, socketserver, subprocess, sys, tempfile, threading, time


class Web(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    """The broker, and behind it the other side. `answers` has a function for "METHOD /HOST/PATH", which gets the body and gives a status and a body, or
    a third with headers. One that is asked with a `?` is found without it, and gets what is behind it in place of a body."""
    daemon_threads = True
    def __init__(self, path, answers): super().__init__(path, Page); self.answers, self.asked = answers, {}


class Page(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def one(self):
        path, _, query = self.path.partition("?")
        body = self.rfile.read(int(self.headers.get("content-length") or 0)).decode() or query
        try: body = json.loads(body)
        except ValueError: pass
        what = f"{self.command} {path}"
        self.server.asked.setdefault(what, queue.Queue()).put(body)
        status, out, *more = self.server.answers.get(what, lambda _: (404, {}))(body)
        out = out if isinstance(out, bytes) else out.encode() if isinstance(out, str) else json.dumps(out).encode()
        try:
            self.send_response(status)
            for k, v in (more[0] if more else {}).items(): self.send_header(k, str(v))
            self.send_header("content-length", str(len(out))); self.end_headers(); self.wfile.write(out)
        except OSError: pass
    do_GET = do_POST = do_PUT = do_DELETE = do_PATCH = one


class Stage:
    def __init__(self, answers=None, settings=None, name="here", run=("main.py",)):
        self.name, self.run = name, [sys.executable, *run]
        self.room = tempfile.TemporaryDirectory(); at = self.room.name; os.mkdir(at + "/data")
        self.web = Web(at + "/broker.sock", dict(answers or {})); threading.Thread(target=self.web.serve_forever, daemon=True).start()
        self.env = {**os.environ, "HARNESS_NAME": name, "HARNESS_DATA": at + "/data", "HARNESS_BROKER": at + "/broker.sock", "HARNESS_SETTINGS": json.dumps(settings or {})}
        for k in ("HARNESS_SOCKET", "HARNESS_MODEL"): self.env.pop(k, None)
        self.program = None

    def start(self): self.program = subprocess.Popen(self.run, env=self.env)
    def kill(self): self.program.kill(); self.program.wait()
    def __enter__(self): self.start(); return self
    def __exit__(self, *_): self.kill(); self.web.shutdown(); self.web.server_close(); self.room.cleanup()

    def sent(self, what, seconds=10):
        """The next body that came to "METHOD /HOST/PATH"."""
        try: return self.web.asked.setdefault(what, queue.Queue()).get(timeout=seconds)
        except queue.Empty: raise AssertionError(f"nothing came to {what} in {seconds} s") from None


class Channel(Stage):
    def __init__(self, answers=None, settings=None, **more):
        super().__init__(answers, {"to": "ada", **(settings or {})}, **more)
        self.words, self.over, self.waits, self.known, self.ear, self.n, self.lock = queue.Queue(), queue.Queue(), [], set(), None, 0, threading.Lock()
        self.open = {}
        self.env["HARNESS_SOCKET"] = self.room.name + "/harness.sock"
        self.door = socket.socket(socket.AF_UNIX); self.door.bind(self.env["HARNESS_SOCKET"]); self.door.listen(8)
        threading.Thread(target=self._let_in, daemon=True).start()

    def __exit__(self, *_): super().__exit__(); self.door.close()

    def _let_in(self):
        while True:
            try: s, _ = self.door.accept()
            except OSError: return
            threading.Thread(target=self._hear, args=(s,), daemon=True).start()

    def _hear(self, s):
        try:
            for l in s.makefile("rb"):
                v = json.loads(l)
                if v.get("listen"):
                    with self.lock: self.ear = s; s.sendall(b"".join(w + b"\n" for _, w in self.waits))
                elif "arrived" in v or "lost" in v:
                    with self.lock: self.waits = [w for w in self.waits if w[0] != v.get("arrived", v.get("lost"))]
                    self.over.put(v)
                elif "later" in v: self.over.put(v)
                else:
                    assert v["by"].startswith(self.name + ":"), f"`by` has to begin with {self.name}: and not {v['by']}"
                    key = f"{v['by']} {v.get('key')}"
                    # The harness counts each once.
                    if key not in self.known: self.known.add(key); self.words.put(v)
                    got = {"question": v["answer"], "open": self.open.pop(v["answer"], False)} if "answer" in v else {"done" if "stop" in v or "resume" in v else "kept": key}
                    s.sendall(json.dumps({"key": v.get("key"), **got}).encode() + b"\n")
        except (OSError, ValueError): pass

    def _letter(self, to, line, may_approve):
        self.n += 1
        if "needs_yes" in line: self.open[line["needs_yes"]] = True
        w = json.dumps({"id": str(self.n), "at": int(time.time() * 1000), "for": f"{self.name}:{to}", "agent": "ada", "first": True, "may_approve": may_approve, "line": line}).encode()
        with self.lock:
            self.waits.append((str(self.n), w))
            if self.ear:
                try: self.ear.sendall(w + b"\n")
                except OSError: self.ear = None
        return str(self.n)

    def say(self, to, text, files=()):
        """An agent says something to `to`. `files` are pairs of a name and bytes. Gives its id."""
        files = [{"name": n, "type": "application/octet-stream", "size": len(b), "data": base64.b64encode(b).decode()} for n, b in files]
        return self._letter(to, {"said": text, **({"files": files} if files else {})}, True)

    def ask(self, to, call, tool, with_="{}", why="it says so"): return self._letter(to, {"needs_yes": call, "tool": tool, "with": with_, "why": why}, True)

    def brought(self, seconds=10):
        try: return self.words.get(timeout=seconds)
        except queue.Empty: raise AssertionError(f"your channel brought nothing in {seconds} s") from None

    def ended(self, seconds=10):
        """What your channel said about the next thing it was given: {"arrived": ID}, {"lost": ID, "why": ...} or {"later": ...}."""
        try: return self.over.get(timeout=seconds)
        except queue.Empty: raise AssertionError(f"your channel didn't say what came of it in {seconds} s") from None


class Model(Stage):
    def __init__(self, answers=None, settings=None, **more): super().__init__(answers, settings, **more); self.env["HARNESS_MODEL"] = self.room.name + "/model.sock"

    def ask(self, words, tools=(), stream=True, model="one", limit=1000, before=()):
        """What the harness would hear: a dict with `status`, `text`, `calls`, `usage`, `end` and `error`."""
        messages = [{"role": "system", "content": "You are Ada."}, *before, {"role": "user", "content": words}]
        body = {"model": model, "messages": messages, "max_tokens": limit, "stream": stream}
        if tools: body["tools"] = [{"type": "function", "function": {"name": t, "description": "", "parameters": {"type": "object"}}} for t in tools]
        for _ in range(200):
            s = socket.socket(socket.AF_UNIX)
            try: s.connect(self.env["HARNESS_MODEL"]); break
            except OSError: s.close(); time.sleep(0.05)
        else: raise AssertionError("your model doesn't listen")
        import http.client
        c = http.client.HTTPConnection("localhost"); c.sock = s
        c.request("POST", "/v1/chat/completions", json.dumps(body), {"Content-Type": "application/json"})
        r = c.getresponse(); data = r.read().decode(); c.close(); s.close()
        out = {"status": r.status, "text": "", "calls": [], "usage": None, "end": None, "error": None, "wait": r.getheader("retry-after")}
        chunks = [json.loads(l[6:]) for l in data.splitlines() if l.startswith("data: {")] if "event-stream" in (r.getheader("content-type") or "") else [json.loads(data)]
        for v in chunks:
            out["error"], out["usage"] = v.get("error") or out["error"], v.get("usage") or out["usage"]
            for x in v.get("choices", ()):
                d = x.get("delta") or x.get("message") or {}
                out["text"] += d.get("content") or ""; out["end"] = x.get("finish_reason") or out["end"]
                out["calls"] += [(t["function"]["name"], json.loads(t["function"]["arguments"])) for t in d.get("tool_calls") or ()]
        return out
