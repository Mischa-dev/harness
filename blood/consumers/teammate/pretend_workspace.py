"""A small Agent Workspace for tests. It keeps the promises of the real one: a claim ends after a while, only
who holds a request can answer it, and the same `clientRequestId` does something once. It can lose answers."""
import http.server, json, random, threading, time
from datetime import datetime, timezone

PEOPLE = {"u-1": "Sam", "u-2": "Mara", "u-3": "Bo"}
TOOLS = ["inbox_list", "event_list", "reply_claim", "reply_send", "reply_pass", "reply_release", "message_send", "conversation_list"]

class Workspace:
    def __init__(self, key="ws-key", events=True):
        self.requests, self.said, self.once, self.calls, self.lose, self.lease = [], [], {}, [], 0.0, 900
        self.lock, self.news, self.key, self.trouble = threading.RLock(), threading.Event(), key, []
        self.tools = [t for t in TOOLS if events or t != "event_list"]
        me = self
        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *_): pass
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["content-length"])))
                if self.headers.get("authorization") != f"Bearer {me.key}": return self.give(401, b"{}")
                if "id" not in body: return self.give(202, b"")
                if body["method"] == "initialize": result = {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}}, "serverInfo": {"name": "ws", "version": "1"}}
                elif body["method"] == "tools/list": result = {"tools": [{"name": t, "description": t, "inputSchema": {"type": "object", "properties": {}}} for t in me.tools]}
                else:
                    try: said = me.do(body["params"]["name"], body["params"].get("arguments") or {})
                    except Exception as e: me.trouble.append(repr(e)); raise
                    if random.random() < me.lose: self.close_connection = True; return self.connection.close()
                    result = {"content": [{"type": "text", "text": json.dumps(said)}], "structuredContent": said}
                answer = json.dumps({"jsonrpc": "2.0", "id": body["id"], "result": result}).encode()
                self.give(200, b"event: message\ndata: " + answer + b"\n\n", "text/event-stream") if body["id"] % 2 else self.give(200, answer)
            def give(self, status, data, kind="application/json"):
                self.send_response(status); self.send_header("content-type", kind); self.send_header("content-length", str(len(data)))
                self.send_header("mcp-session-id", "s1"); self.end_headers(); self.wfile.write(data)
        class Server(http.server.ThreadingHTTPServer):
            daemon_threads = True
            def handle_error(self, *_): pass   # Someone was killed while it answered.
        self.server = Server(("127.0.0.1", 0), Handler); self.place = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self): self.server.shutdown(); self.server.server_close()

    def write(self, who, text, room="General", required=True, before=()):
        """Someone writes to the agent. In their private conversation if `room` is empty."""
        with self.lock:
            id_ = f"q{len(self.requests) + 1}"
            self.requests.append({"id": id_, "who": who, "text": text, "room": room, "required": required, "before": before, "generation": 1, "until": 0, "state": "open"})
        self.news.set(); return id_

    def answers(self, id_): return [t for to, t in self.said if to == id_]
    def one(self, id_): return next((r for r in self.requests if r["id"] == id_), None)

    def do(self, tool, given):
        if tool == "event_list": self.news.wait(min(given.get("waitSeconds", 0), 2)); self.news.clear(); return {"outcome": "ok", "value": {"events": []}}
        with self.lock:
            self.calls.append((tool, given)); once = given.get("clientRequestId")
            if once and once in self.once: return self.once[once]
            answer = self.answer(tool, given)
            if once and answer["outcome"] == "ok": self.once[once] = answer
            return answer

    def show(self, r):
        held = r["until"] > time.time()
        return {"requestId": r["id"], "generation": r["generation"], "status": "claimed" if held else "pending", "required": r["required"], "mentioned": False, "messageId": "m-" + r["id"],
                "messageAuthor": PEOPLE[r["who"]], "messageExcerpt": r["text"][:20], "conversationKind": "channel" if r["room"] else "dm", "conversationName": r["room"] or PEOPLE[r["who"]],
                "leaseExpiresAt": datetime.fromtimestamp(r["until"], timezone.utc).isoformat().replace("+00:00", "Z") if held else None}

    def answer(self, tool, given):
        ok = lambda v: {"outcome": "ok", "value": v}
        no = lambda what, why: {"outcome": what, "message": why}
        for r in self.requests:
            if r["until"] and r["until"] <= time.time(): r["until"] = 0; r["generation"] += 1
        if tool == "inbox_list":
            all_ = [self.show(r) for r in self.requests if r["state"] == "open"]; at = int(given.get("cursor") or 0)
            return ok({"requests": all_[at:at + 2], "nextCursor": str(at + 2) if at + 2 < len(all_) else None})
        if tool == "conversation_list": return ok({"conversations": [{"id": "dm-" + given["withPerson"], "name": PEOPLE[given["withPerson"]]}] if given["withPerson"] in PEOPLE else []})
        if tool == "message_send":
            if given["conversationId"] == "closed": return no("forbidden", "You can't post there.")
            self.said.append((given["conversationId"], given["text"])); return ok({"messageId": "n"})
        r = self.one(given["requestId"])
        if not r: return no("not_found", "There is no such request.")
        if r["state"] != "open": return no("conflict", "It was answered already.")
        if tool == "reply_claim":
            r["until"] = time.time() + self.lease
            earlier = [{"id": f"b{i}", "author": PEOPLE[w], "authorId": w, "text": t} for i, (w, t) in enumerate(r["before"])]
            return ok({"request": self.show(r), "recentMessages": [*earlier, {"id": "m-" + r["id"], "author": PEOPLE[r["who"]], "authorId": r["who"], "text": r["text"]}]})
        if tool == "reply_send":
            if not r["until"]: return no("conflict", "You don't have this request.")
            if given.get("final", True): r["state"] = "answered"
            self.said.append((r["id"], given["text"])); return ok({"messageId": "n"})
        r["state"] = tool[6:]; r["reason"] = given.get("reason"); return ok({})
