"""A small Agent Workspace for tests. A claim starts a generation, and even renewing it counts as reading.
The same `clientRequestId` does something once. The server can lose its answer after posting a reply."""
import http.server, json, random, threading, time
from datetime import datetime, timezone

PEOPLE = {"u-1": "Sam", "u-2": "Mara", "u-3": "Bo"}
TOOLS = ["inbox_list", "event_list", "reply_claim", "reply_send", "reply_pass", "reply_release", "message_send", "conversation_list"]

class Workspace:
    def __init__(self, key="ws-key", events=True):
        self.requests, self.said, self.once, self.calls, self.lose, self.lease = [], [], {}, [], 0.0, 900
        self.lock, self.news, self.key, self.trouble = threading.RLock(), threading.Event(), key, []
        self.lose_reply, self.lost, self.resume = None, threading.Event(), threading.Event()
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
                    if me.lose_reply and body["params"]["name"] == "reply_send" and said.get("value", {}).get("status") == me.lose_reply:
                        # The change is committed. Let the test kill the bridge before a byte gets back.
                        me.lose_reply = None; me.lost.set(); me.resume.wait(15)
                        self.close_connection = True; return self.connection.close()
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

    def close(self): self.resume.set(); self.server.shutdown(); self.server.server_close()

    def write(self, who, text, room="General", required=True, before=(), later=(), mentioned=False, thread=()):
        """Someone writes to the agent. In their private conversation if `room` is empty."""
        with self.lock:
            id_ = f"q{len(self.requests) + 1}"
            self.requests.append({"id": id_, "who": who, "text": text, "room": room, "required": required, "mentioned": mentioned,
                                  "before": before, "later": list(later), "thread": thread, "seen": 0, "generation": 0, "until": 0, "state": "open"})
        self.news.set(); return id_

    def add(self, id_, who, text):
        """Another teammate speaks without giving this agent another request."""
        with self.lock: self.one(id_)["later"].append((who, text))
        self.news.set()

    def answers(self, id_): return [t for to, t in self.said if to == id_]
    def one(self, id_): return next((r for r in self.requests if r["id"] == id_), None)
    def calls_for(self, id_, tool): return [a for name, a in self.calls if name == tool and a.get("requestId") == id_]

    def do(self, tool, given):
        if tool == "event_list":
            with self.lock: self.calls.append((tool, given))
            self.news.wait(min(given.get("waitSeconds", 0), 2)); self.news.clear()
            return {"outcome": "ok", "value": {"events": []}}
        with self.lock:
            self.calls.append((tool, given)); once = given.get("clientRequestId")
            if once and once in self.once:
                name, args, answer = self.once[once]
                assert (name, args) == (tool, given), (name, args, tool, given)
                return answer
            answer = self.answer(tool, given)
            if once and answer["outcome"] == "ok" and answer["value"].get("status") != "not_sent":
                self.once[once] = (tool, given, answer)
            return answer

    def show(self, r):
        held = r["until"] > time.time()
        return {"requestId": r["id"], "generation": r["generation"], "status": "claimed" if held else "pending", "required": r["required"], "mentioned": r["mentioned"], "messageId": "m-" + r["id"],
                "messageAuthor": PEOPLE[r["who"]], "messageExcerpt": r["text"][:20], "conversationKind": "channel" if r["room"] else "dm", "conversationName": r["room"] or PEOPLE[r["who"]],
                "leaseExpiresAt": datetime.fromtimestamp(r["until"], timezone.utc).isoformat().replace("+00:00", "Z") if held else None}

    def answer(self, tool, given):
        ok = lambda v: {"outcome": "ok", "value": v}
        no = lambda what, why: {"outcome": what, "message": why}
        for r in self.requests:
            if r["until"] and r["until"] <= time.time(): r["until"] = 0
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
        def messages(which):
            return [{"id": f"{which}{i}", "author": PEOPLE[w], "authorId": w, "text": t} for i, (w, t) in enumerate(r[which])]
        later = messages("later")
        teammates = [{"name": "Bo", "handle": "bo", "about": "shipping", "now": "replied"}] if later else []
        if tool == "reply_claim":
            if r.get("withdrawn"):
                r["state"] = "withdrawn"
                return no("conflict", "That request was taken back.")
            if not r["until"]: r["generation"] += 1
            r["until"] = time.time() + self.lease
            r["seen"] = len(later)
            asked = {"id": "m-" + r["id"], "author": PEOPLE[r["who"]], "authorId": r["who"], "text": r["text"]}
            if r.get("removed"): asked.update(removed=True, text="")
            earlier = messages("before")
            recent = [asked, *messages("thread")] if r["room"] else [*earlier, asked]
            return ok({"request": self.show(r), "recentMessages": recent, "channelMessages": earlier if r["room"] else [],
                       "laterMessages": later, "teammates": teammates})
        if given.get("generation", r["generation"]) != r["generation"]: return no("conflict", "The claim changed.")
        if tool == "reply_send":
            if not r["until"]: return no("conflict", "You don't have this request.")
            if given.get("checkFirst") and not r["required"] and r["seen"] < len(later):
                unseen, r["seen"] = later[r["seen"]:], len(later)
                return ok({"requestId": r["id"], "status": "not_sent", "saidSince": unseen, "teammates": teammates})
            if given.get("final", True): r["state"] = "answered"
            self.said.append((r["id"], given["text"])); return ok({"messageId": "n", "status": "replied" if given.get("final", True) else "claimed"})
        if tool == "reply_pass" and r["required"]: return no("conflict", "This needs an answer.")
        r["state"] = tool[6:]; r["reason"] = given.get("reason"); return ok({})
