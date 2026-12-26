#!/usr/bin/env python3
"""Agents of the harness as if they were models, for programs that speak to OpenAI or Anthropic: api.py [--port 8317]

    POST /v1/chat/completions   POST /v1/responses   POST /v1/messages   GET /v1/models

The model is the name of an agent. It listens on this machine only, and wants the key that it made in HARNESS_HOME/api.key, since
whoever has that speaks as the owner. Such a program sends the whole conversation each time. The agent has its own, so only what is
new at the end is said to it, and `system`, `temperature` and the like change nothing."""
import argparse, hmac, http.server, json, os, re, secrets, sys, threading, time, uuid
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wire import Gone, Line, Refused, Turn, ask, home

MOST = 16 << 20


class Wrong(Exception):
    def __init__(self, status, why): super().__init__(why); self.status = status


def key():
    """The key, made the first time. Only its owner can read it."""
    path = os.path.join(home(), "api.key")
    try:
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f: f.write("harness-" + secrets.token_urlsafe(32) + "\n")
    except FileExistsError: pass
    if os.stat(path).st_mode & 0o077: sys.exit(f"Others can read {path}. Do `chmod 600` on it, or delete it for a new key.")
    with open(path) as f: return f.read().strip()


def newest(messages):
    """What was said since the last answer -> (words, files)."""
    if not isinstance(messages, list): raise Wrong(400, "`messages` or `input` has to be a list")
    last = next((i for i in range(len(messages) - 1, -1, -1) if messages[i].get("role") == "assistant" or messages[i].get("type") in ("function_call", "function_call_output", "reasoning")), -1)
    words, files = [], []
    for m in messages[last + 1:]:
        if m.get("role") != "user": continue
        for p in [{"type": "text", "text": m["content"]}] if isinstance(m["content"], str) else m["content"]:
            kind = p.get("type")
            if kind in ("text", "input_text"): words.append(p["text"])
            elif kind in ("image_url", "input_image", "image"):
                url = p["image_url"] if isinstance(p.get("image_url"), str) else (p.get("image_url") or {}).get("url", ""); src = p.get("source") or {}
                got = re.fullmatch(r"data:image/(\w+);base64,(.+)", url, re.S)
                if got: files.append({"name": f"picture-{len(files) + 1}.{got[1]}", "data": got[2]})
                elif src.get("type") == "base64": files.append({"name": f"picture-{len(files) + 1}.{src['media_type'].split('/')[-1]}", "data": src["data"]})
                else: raise Wrong(400, "Send a picture itself, and not its address")
            else: raise Wrong(400, f"The agent can't take `{kind}` here")
    if not words and not files: raise Wrong(400, "There is nothing new from the user at the end")
    return "\n\n".join(words) or "(See the file.)", files


class Chat:
    """How each of the three writes an answer. `piece` is what goes out for a piece of it, `whole` all at once."""
    def __init__(self, name): self.id, self.name, self.at = uuid.uuid4().hex, name, int(time.time())
    def one(self, delta, why=None): return "data: " + json.dumps({"id": "chatcmpl-" + self.id, "object": "chat.completion.chunk", "created": self.at, "model": self.name, "choices": [{"index": 0, "delta": delta, "finish_reason": why}]}) + "\n\n"
    def begin(self): return self.one({"role": "assistant", "content": ""})
    def piece(self, t): return self.one({"content": t})
    def end(self, all_, why): return self.one({}, "length" if why == "paused" else "stop") + "data: [DONE]\n\n"
    def whole(self, all_, why): return {"id": "chatcmpl-" + self.id, "object": "chat.completion", "created": self.at, "model": self.name, "choices": [{"index": 0, "message": {"role": "assistant", "content": all_, "refusal": None}, "logprobs": None, "finish_reason": "length" if why == "paused" else "stop"}]}
    def trouble(self, status, why): return {"error": {"message": why, "type": "invalid_request_error" if status < 500 else "server_error", "param": None, "code": None}}


class Responses(Chat):
    n = -1
    def event(self, kind, **more): self.n += 1; return f"event: {kind}\ndata: " + json.dumps({"type": kind, "sequence_number": self.n, **more}) + "\n\n"
    def part(self, t): return {"type": "output_text", "text": t, "annotations": []}
    def item(self, t, status): return {"id": "msg_" + self.id, "type": "message", "role": "assistant", "status": status, "content": [self.part(t)] if status != "in_progress" else []}
    def all(self, t, status): return {"id": "resp_" + self.id, "object": "response", "created_at": self.at, "status": status, "model": self.name, "output": [] if status == "in_progress" else [self.item(t, "completed" if status == "completed" else "incomplete")], "error": None, "incomplete_details": {"reason": "max_output_tokens"} if status == "incomplete" else None, "instructions": None, "metadata": {}, "parallel_tool_calls": False, "temperature": None, "top_p": None, "tool_choice": "none", "tools": [],
        "usage": None}
    def at_(self): return {"item_id": "msg_" + self.id, "output_index": 0, "content_index": 0}
    def begin(self): return self.event("response.created", response=self.all("", "in_progress")) + self.event("response.output_item.added", output_index=0, item=self.item("", "in_progress")) + self.event("response.content_part.added", **self.at_(), part=self.part(""))
    def piece(self, t): return self.event("response.output_text.delta", **self.at_(), delta=t, logprobs=[])
    def end(self, all_, why):
        how = "incomplete" if why == "paused" else "completed"
        return self.event("response.output_text.done", **self.at_(), text=all_, logprobs=[]) + self.event("response.content_part.done", **self.at_(), part=self.part(all_)) + self.event("response.output_item.done", output_index=0, item=self.item(all_, how)) + self.event("response." + how, response=self.all(all_, how))
    def whole(self, all_, why): return self.all(all_, "incomplete" if why == "paused" else "completed")


class Messages(Chat):
    def event(self, kind, **more): return f"event: {kind}\ndata: " + json.dumps({"type": kind, **more}) + "\n\n"
    def message(self, content, why): return {"id": "msg_" + self.id, "type": "message", "role": "assistant", "model": self.name, "content": content, "stop_reason": why, "stop_sequence": None, "usage": {"input_tokens": 0, "output_tokens": 0}}
    def why(self, why): return "max_tokens" if why == "paused" else "end_turn"
    def begin(self): return self.event("message_start", message=self.message([], None)) + self.event("content_block_start", index=0, content_block={"type": "text", "text": ""})
    def piece(self, t): return self.event("content_block_delta", index=0, delta={"type": "text_delta", "text": t})
    def end(self, all_, why): return self.event("content_block_stop", index=0) + self.event("message_delta", delta={"stop_reason": self.why(why), "stop_sequence": None}, usage={"output_tokens": 0}) + self.event("message_stop")
    def whole(self, all_, why): return self.message([{"type": "text", "text": all_}], self.why(why))
    def trouble(self, status, why): return {"type": "error", "error": {"type": {401: "authentication_error", 404: "not_found_error", 409: "rate_limit_error"}.get(status, "invalid_request_error" if status < 500 else "api_error"), "message": why}}


WAYS = {"/v1/chat/completions": (Chat, "messages"), "/v1/responses": (Responses, "input"), "/v1/messages": (Messages, "messages")}


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version, timeout = "HTTP/1.1", 60
    def log_message(self, *_): pass

    def answer(self, status, what):
        body = json.dumps(what).encode(); self.send_response(status); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(body)))
        # What wasn't read can't be told from the next request.
        if status >= 400: self.send_header("connection", "close"); self.close_connection = True
        self.end_headers(); self.wfile.write(body)

    def allowed(self):
        """The key, from a program on this machine. A page in a browser has no business here, whatever it knows."""
        if self.headers.get("origin") or not re.fullmatch(r"(127\.0\.0\.1|localhost|\[::1\])(:\d+)?", self.headers.get("host", "")): return False
        given = self.headers.get("x-api-key") or self.headers.get("authorization", "").removeprefix("Bearer "); return hmac.compare_digest(given.encode(), self.server.key.encode())

    def do_GET(self):
        w = Chat("")
        if not self.allowed(): return self.answer(401, w.trouble(401, "The key is in api.key, in the folder of the harness"))
        try: all_ = [{"id": a["name"], "object": "model", "type": "model", "display_name": a["name"], "created": 0, "created_at": "1970-01-01T00:00:00Z", "owned_by": "harness"} for a in ask(show="agents")["agents"] if "wrong" not in a]
        except (Gone, Refused) as e: return self.answer(503, w.trouble(503, str(e)))
        if self.path.split("?")[0] == "/v1/models": return self.answer(200, {"object": "list", "data": all_, "has_more": False, "first_id": all_[0]["id"] if all_ else None, "last_id": all_[-1]["id"] if all_ else None})
        one = next((m for m in all_ if self.path == "/v1/models/" + m["id"]), None); self.answer(200 if one else 404, one or w.trouble(404, "There is no such thing here"))

    def do_POST(self):
        way = WAYS.get(self.path.split("?")[0]); w = (way[0] if way else Chat)("")
        if not self.allowed(): return self.answer(401, w.trouble(401, "The key is in api.key, in the folder of the harness"))
        began = sent = False
        try:
            if not way: raise Wrong(404, "There is no such thing here")
            size = self.headers.get("content-length") or ""
            if not size.isdigit() or int(size) > MOST: raise Wrong(413, "A request needs a length, of 16 MB at most")
            try: b = json.loads(self.rfile.read(int(size)))
            except ValueError: raise Wrong(400, "This isn't JSON") from None
            if not isinstance(b, dict): raise Wrong(400, "This isn't a request")
            if b.get("tools"): raise Wrong(400, "An agent has its own tools and can't use yours. Give them to it as a part or an MCP server")
            if b.get("n", 1) != 1: raise Wrong(400, "There is one answer at a time")
            messages = b.get(way[1]); words, files = newest([{"role": "user", "content": messages}] if isinstance(messages, str) else messages)
            w.name = str(b.get("model", ""))
            if w.name not in [a["name"] for a in ask(show="agents")["agents"]]: raise Wrong(404, f"There is no agent called `{w.name}`")
            # One at a time: two of them at once couldn't tell whose answer it is.
            lock = self.server.lock(w.name)
            if not lock.acquire(blocking=False): raise Wrong(409, f"{w.name} is still answering another program")
            try:
                with Line() as line:
                    all_, why, sent = "", "done", True
                    for what, *v in Turn(line, w.name, words, files):
                        if what == "words": t = v[0]
                        elif what == "asks": t = f"\n\n(It waits for your yes to use {v[0]['tool']} with {v[0]['with']}. Answer in `harness chat {w.name}`.)\n\n"
                        elif what == "end":
                            why, last = v
                            if why == "refused" and not began: raise Refused(last["trouble"])
                            if why == "done": break
                            t = f"\n\n(It stopped: {last.get('paused') or last.get('trouble')})"
                        else: continue
                        all_ += t
                        if b.get("stream"):
                            if not began: began = True; self.send_response(200); self.send_header("content-type", "text/event-stream"); self.send_header("cache-control", "no-store"); self.send_header("connection", "close"); self.close_connection = True; self.end_headers(); self.put(w.begin())
                            self.put(w.piece(t))
                        if what == "end": break
                if not b.get("stream"): return self.answer(200, w.whole(all_.strip(), why))
                if not began: self.send_response(200); self.send_header("content-type", "text/event-stream"); self.send_header("connection", "close"); self.close_connection = True; self.end_headers(); self.put(w.begin())
                self.put(w.end(all_, why))
            finally: lock.release()
        except (BrokenPipeError, ConnectionResetError): self.close_connection = True
        except (Wrong, Gone, Refused, KeyError, TypeError, AttributeError) as e:
            # Their libraries send it again by themselves after 5xx and 409. That may only be if nothing was said yet.
            status = e.status if isinstance(e, Wrong) else 422 if sent else 503 if isinstance(e, Gone) else 502 if isinstance(e, Refused) else 400
            if began: self.close_connection = True; return
            self.answer(status, w.trouble(status, str(e) if status != 400 or isinstance(e, Wrong) else f"Something is missing or wrong in it: {e}"))

    def put(self, t): self.wfile.write(t.encode()); self.wfile.flush()


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    def __init__(self, port): super().__init__(("127.0.0.1", port), Handler); self.key, self.locks, self.guard = key(), {}, threading.Lock()
    def lock(self, name):
        with self.guard: return self.locks.setdefault(name, threading.Lock())


if __name__ == "__main__":
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); a.add_argument("--port", type=int, default=8317); o = a.parse_args()
    s = Server(o.port); print(f"http://127.0.0.1:{s.server_address[1]}/v1 with the key in {os.path.join(home(), 'api.key')}", flush=True)
    try: s.serve_forever()
    except KeyboardInterrupt: pass
