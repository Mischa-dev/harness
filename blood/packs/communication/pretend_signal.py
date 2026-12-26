"""A pretend signal-cli with a pretend Signal behind it. It does what man/signal-cli-jsonrpc.5.adoc and man/signal-cli.1.adoc of
https://github.com/AsamK/signal-cli at eeb81bf8b1244a8e567c69c7548690090a636ccd, read on 2026-12-26, say. The names of the fields in
an envelope are only partly there, so the rest is from memory, and so is that a phone shows a message once that
comes twice from the same sender with the same moment.
"""
import base64, json, re, threading, time
from stand_in import Limit, StandIn

ME, NUMBER = "00000000-0000-4000-8000-00000000000b", "+15550100"


class Signal(StandIn):
    def __init__(self):
        super().__init__(); self.news = threading.Condition(self.turn); self.names, self.groups, self.events, self.sent, self.files = {ME: "Ada"}, {}, [], [], {}
        self.at, self.limit, self.typed, self.fetched, self.first, self.streams = 0, Limit(20, 2), 0, [], 0, 0
    def now(self): self.at = max(self.at + 1, int(time.time() * 1000)); return self.at

    def writes(self, user, text, group=None, files=(), mention=False, others=()):
        with self.news:
            t = self.now(); m = {"timestamp": t, "message": ("\ufffc " if mention else "") + text, "expiresInSeconds": 0, "viewOnce": False}
            if mention: m["mentions"] = [{"name": NUMBER, "number": NUMBER, "uuid": ME, "start": 0, "length": 1}]
            for u in others: m["message"] += " \ufffc"; m.setdefault("mentions", []).append({"name": self.names[u], "number": None, "uuid": u, "start": len(m["message"]) - 1, "length": 1})
            if group: m["groupInfo"] = {"groupId": group, "groupName": self.groups[group], "revision": 1, "type": "DELIVER"}
            for name, data in files: id = f"f{len(self.files)}.bin"; self.files[id] = data; m.setdefault("attachments", []).append({"id": id, "filename": name, "contentType": "text/plain", "size": len(data)})
            e = {"envelope": {"source": user, "sourceNumber": None, "sourceUuid": user, "sourceName": self.names[user], "sourceDevice": 1, "timestamp": t, "serverReceivedTimestamp": t, "dataMessage": m}, "account": NUMBER}
            self.event(e); return e
    def event(self, e):
        with self.news: self.events.append((str(self.now()), e)); self.events = self.events[-1000:]; self.news.notify_all()
    def said(self, where): return [m for m in self.sent if m["to"] == where]
    def drop(self):
        with self.news: self.first += 1; self.news.notify_all()
    def restart(self):
        """The ids are new, so it says all that it kept once more."""
        with self.news: self.events = [(str(self.now()), e) for _, e in self.events]
        self.drop()
    def close(self): self.drop(); super().close()

    def do(self, a):
        if a.path == "/api/v1/events" and a.method == "GET": return lambda handler: self.stream(a, handler)
        assert a.path == "/api/v1/rpc" and a.method == "POST", a.path
        v = a.json; assert v["jsonrpc"] == "2.0" and v["id"], v
        def no(code, words): return 200, {"jsonrpc": "2.0", "error": {"code": code, "message": words, "data": None}, "id": v["id"]}
        p = v.get("params", {})
        with self.turn:
            if v["method"] == "getUserStatus": got = [{"recipient": n, "number": n, "uuid": ME, "isRegistered": True} for n in p["recipient"]]
            elif v["method"] == "sendTyping": self.typed += 1; got = {}
            elif v["method"] == "getAttachment":
                assert "recipient" in p or "groupId" in p; self.fetched.append(p["id"])
                if self.files.get(p["id"]) is None: return no(-1, "Could not find attachment with ID: " + p["id"])
                got = {"data": base64.b64encode(self.files[p["id"]]).decode()}
            elif v["method"] == "send":
                if self.limit.take("")[0]: return no(-5, "Rate limited")
                t = p["timestamp"]; assert isinstance(t, int) and 0 < t <= time.time() * 1000, t
                to = p.get("groupId") or p["recipient"][0]
                if p.get("groupId") and to not in self.groups: return no(-1, "Invalid group id")
                if not p.get("groupId") and to not in self.names: return no(-1, "Unregistered user")
                assert len(p.get("message", "").encode()) <= 2000, "longer than fits into a message"
                files = []
                for d in p.get("attachments", []): m = re.fullmatch(r"data:([^;,]+);filename=([^;,]+);base64,(.*)", d); files.append((m[2], base64.b64decode(m[3])))
                assert p.get("message") or files
                if not any(m["at"] == t for m in self.sent): self.sent.append({"to": to, "text": p.get("message", ""), "at": t, "files": files})
                else: self.again += 1
                got = {"timestamp": t, "results": []}
            else: return no(-32601, "Method not implemented")
        return 200, {"jsonrpc": "2.0", "result": got, "id": v["id"]}
    again = 0

    def stream(self, a, handler):
        handler.send_response(200); handler.send_header("Content-Type", "text/event-stream"); handler.end_headers(); handler.wfile.flush(); handler.close_connection = True
        with self.news:
            run, last = self.first, a.headers.get("last-event-id"); ids = [i for i, _ in self.events]; n = ids[ids.index(last)] if last in ids else "0"
            self.streams += 1
            try:
                while run == self.first:
                    for id, e in [x for x in self.events if int(x[0]) > int(n)]:
                        handler.wfile.write(f"id:{id}\nevent:receive\ndata:{json.dumps(e)}\n\n".encode()); n = id
                    handler.wfile.write(b":\n"); handler.wfile.flush(); self.news.wait(15)
            finally: self.streams -= 1

