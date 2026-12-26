"""A way to a model that speaks a format of its own. One file, and it needs nothing but Python 3.8. You write one function,
and the harness thinks with it:

    from harness_model import Broker, Busy, Call, Model, Refused, Usage

    quill = Model()

    @quill.answers
    def think(ask):
        for piece in Broker().lines("POST", "/quill/think", {"engine": ask.model, "turns": [(m.role, m.text) for m in ask.messages]}):
            yield piece                             # a text goes on right away
        yield Call("id-1", "write", {"path": "a"})  # it wants a tool used
        yield Usage(read=1000, wrote=50, cached=400)

    quill.run()

It can also give everything at once, as a list of these. `ask` has `model`, `system`, `messages`, `tools` and `limit`. Raise `Busy(seconds)` if
it may work later, and `Refused(why)` if it won't. Whatever else is raised also counts as no answer, and the harness tries again.
Your function runs in a thread for each question. The harness starts all of this in a sandbox. See docs/parts.md.
"""
import collections, http.client, http.server, json, os, socket, socketserver, sys, traceback

__all__ = ["Model", "Ask", "Said", "Call", "Usage", "Full", "Busy", "Refused", "Broker"]


class Busy(Exception):
    """It can't answer now. `seconds` is when to ask again, if it said so."""
    def __init__(self, seconds=0, why="it is busy"): super().__init__(why); self.seconds = seconds


class Refused(Exception):
    """It won't answer this, and not later either. `kind` is one word for it, and `key` says that it is the key that it doesn't like."""
    def __init__(self, why, kind="refused", key=False): super().__init__(why); self.kind, self.key = "wrong_key" if key else kind, key


# It wants the tool `name` used, with `arguments` as an object. The answer to it comes back with the same `id`.
Call = collections.namedtuple("Call", "id name arguments")
# Tokens. `cached` are those of `read` that it had already.
Usage = collections.namedtuple("Usage", "read wrote cached", defaults=(0,))
# It stopped because there was no more room.
Full = collections.namedtuple("Full", "")
# One message: `role` is user, assistant or tool. `calls` is what an assistant wanted, and `of` the `id` of the call that a tool answers.
# `pictures` are addresses that begin with `data:`.
Said = collections.namedtuple("Said", "role text calls of pictures")


class Ask:
    """What the harness wants to know. `raw` is all of it, as in Chat Completions."""
    def __init__(self, raw):
        self.raw, self.model, self.system, self.messages = raw, raw["model"], "", []
        self.limit = raw.get("max_tokens") or raw.get("max_completion_tokens") or 4096
        self.tools = [{"name": t["function"]["name"], "about": t["function"].get("description", ""), "takes": t["function"].get("parameters") or {"type": "object"}} for t in raw.get("tools") or ()]
        for m in raw["messages"]:
            said, pictures = words(m.get("content"))
            if m["role"] in ("system", "developer"): self.system += ("\n\n" if self.system else "") + said; continue
            calls = [Call(c["id"], c["function"]["name"], json.loads(c["function"].get("arguments") or "{}")) for c in m.get("tool_calls") or ()]
            self.messages.append(Said(m["role"], said, calls, m.get("tool_call_id", ""), pictures))


def words(content):
    if content is None or isinstance(content, str): return content or "", []
    return "\n".join(p["text"] for p in content if p.get("type") == "text"), [p["image_url"]["url"] for p in content if p.get("type") == "image_url"]


class Model:
    def __init__(self): self._think, self.settings = None, json.loads(os.environ.get("HARNESS_SETTINGS") or "{}")

    def setting(self, name, default=""):
        """What its owner set with `harness part set`."""
        return self.settings.get(name, default)

    def answers(self, think): self._think = think; return think

    def run(self, path=None):
        path = path or os.environ.get("HARNESS_MODEL")
        if not path: raise SystemExit("The harness starts this. Try it with: harness part test FOLDER")
        if os.path.exists(path): os.remove(path)
        server = Server(path, Door); server.think = self._think
        server.serve_forever()


class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads, request_queue_size = True, 64


class Door(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def address_string(self): return "the harness"

    def give(self, status, what, wait=0):
        out = json.dumps(what).encode()
        self.send_response(status); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(out)))
        if wait: self.send_header("retry-after", f"{wait:g}")
        self.end_headers(); self.wfile.write(out)

    def do_GET(self): self.give(200, {"object": "list", "data": []})   # The harness asks now and then whether it is still there.

    def do_POST(self):
        self.begun = False
        try:
            try: ask = Ask(json.loads(self.rfile.read(int(self.headers.get("content-length") or 0))))
            except (KeyError, TypeError, ValueError) as e: raise Refused(f"this can't be understood: {e!r}", "not_understood")
            pieces = self.server.think(ask)
            pieces = iter([pieces] if isinstance(pieces, (str, Call, Usage, Full)) else pieces or ())
            try: self.streamed(ask, pieces) if ask.raw.get("stream") else self.give(200, whole(ask, pieces))
            finally: getattr(pieces, "close", lambda: None)()
        except (BrokenPipeError, ConnectionResetError): pass    # It was interrupted, and what `think` had open is closed.
        except Busy as e: self.no(429, "busy", e, e.seconds)
        except Refused as e: self.no(401 if e.key else 400, e.kind, e)
        except Exception as e:
            traceback.print_exc(file=sys.stderr); self.no(502, "failed", f"{type(e).__name__}: {e}")

    def no(self, status, kind, why, wait=0):
        what = {"error": {"message": str(why), "type": kind, "code": None}}
        try: self.event(what) if self.begun else self.give(status, what, wait)
        except OSError: pass

    def event(self, what):
        if not self.begun:
            self.begun = True
            self.send_response(200); self.send_header("content-type", "text/event-stream"); self.send_header("connection", "close"); self.end_headers()
        self.wfile.write(b"data: " + json.dumps(what).encode() + b"\n\n"); self.wfile.flush()

    def streamed(self, ask, pieces):
        calls, full = 0, False
        for p in pieces:
            if isinstance(p, Usage): self.event({"choices": [], "usage": usage(p)}); continue
            if isinstance(p, Full): full = True; continue
            if isinstance(p, Call): delta = {"tool_calls": [{"index": calls, **call(p)}]}; calls += 1
            else: delta = {"content": p}
            self.event({"object": "chat.completion.chunk", "model": ask.model, "choices": [{"index": 0, "delta": delta, "finish_reason": None}]})
        self.event({"object": "chat.completion.chunk", "model": ask.model, "choices": [{"index": 0, "delta": {}, "finish_reason": end(calls, full)}]})
        self.wfile.write(b"data: [DONE]\n\n")


def usage(u): return {"prompt_tokens": u.read, "completion_tokens": u.wrote, "total_tokens": u.read + u.wrote, "prompt_tokens_details": {"cached_tokens": u.cached}}
def call(c): return {"id": c.id, "type": "function", "function": {"name": c.name, "arguments": json.dumps(c.arguments)}}
def end(calls, full): return "length" if full else "tool_calls" if calls else "stop"


def whole(ask, pieces):
    text, calls, count, full = "", [], None, False
    for p in pieces:
        if isinstance(p, Usage): count = p
        elif isinstance(p, Full): full = True
        elif isinstance(p, Call): calls.append(call(p))
        else: text += p
    message = {"role": "assistant", "content": text, **({"tool_calls": calls} if calls else {})}
    return {"object": "chat.completion", "model": ask.model, "choices": [{"index": 0, "message": message, "finish_reason": end(calls, full)}], **({"usage": usage(count)} if count else {})}


class Broker:
    """The way to the service, through a broker that alone has the key. The first word of a path is the name of one of the package's `hosts`."""
    def __init__(self, path=None, timeout=600): self.path, self.timeout = path or os.environ["HARNESS_BROKER"], timeout

    def open(self, method, path, body=None, headers=()):
        """The answer as `http.client` has it, for you to read and close. What isn't a yes is `Busy` or `Refused`."""
        c = http.client.HTTPConnection("localhost", timeout=self.timeout)
        c.sock = socket.socket(socket.AF_UNIX); c.sock.settimeout(self.timeout)
        try:
            c.sock.connect(self.path)
            c.request(method, path, None if body is None else json.dumps(body).encode(), {"Content-Type": "application/json", "Connection": "close", **dict(headers)})
            r = c.getresponse()
        except (OSError, http.client.HTTPException) as e: c.close(); raise Busy(0, f"it can't be reached: {e}")
        if r.status < 400: return r
        said = r.read(2000).decode("utf-8", "replace"); c.close()
        if r.status in (408, 425, 429) or r.status >= 500:
            try: wait = max(0.0, float(r.getheader("retry-after") or 0))
            except ValueError: wait = 0
            raise Busy(wait, f"it answers {r.status}: {said}")
        raise Refused(f"it answers {r.status}: {said}", key=r.status in (401, 403))

    def lines(self, method, path, body=None, headers=()):
        """The lines of the answer, as they come."""
        with self.open(method, path, body, headers) as r:
            for l in r: yield l.decode("utf-8", "replace").rstrip("\r\n")

    def json(self, method, path, body=None, headers=()):
        with self.open(method, path, body, headers) as r: return json.loads(r.read())
