"""A pretend Matrix homeserver. It is not one: it does what https://github.com/matrix-org/matrix-spec at
a54c00c461d4d116d1e09355b7d37e7fef2d03c2, read on 2026-12-26, says that one does (content/client-server-api/_index.md and
data/api/client-server/*.yaml). What the specification leaves open is marked as a guess.
"""
import html, json, re, threading, time, urllib.parse
from stand_in import HangUp, Limit, StandIn

TOKEN, PASSWORD = "syt_pretend_0123456789abcdef", "correct horse battery"
ME = "@ada:home.example"


class Matrix(StandIn):
    def __init__(self):
        super().__init__(); self.token, self.news = TOKEN, threading.Condition(self.turn)
        self.names, self.rooms, self.events, self.done, self.media, self.count = {ME: "Ada"}, {}, [], {}, {}, 0
        self.limit, self.limited, self.forgets, self.timeline = Limit(8, 2), 0, False, 0     # how many are too many is a guess
        self.typed = 0

    def id(self, kind): self.count += 1; return f"{kind}{self.count:05}abcDEF-_{'x' * 30}"
    def user(self, id, name): self.names[id] = name

    # What people do there.

    def make(self, by, *members, name="", encrypted=False, invite=True):
        with self.turn:
            room = f"!r{len(self.rooms)}OoP:home.example"; self.rooms[room] = {"in": {by, *members}, "asked": {}, "name": name, "encrypted": encrypted}
            for m in (by, *members): self.add(room, m, "m.room.member", {"membership": "join", "displayname": self.names[m]}, state=m)
            if name: self.add(room, by, "m.room.name", {"name": name}, state="")
            if invite: self.rooms[room]["asked"][ME] = (by, len(self.events)); self.add(room, by, "m.room.member", {"membership": "invite"}, state=ME)
            return room
    def dm(self, user):
        for id, r in sorted(self.rooms.items(), key=lambda r: ME not in r[1]["in"]):
            if not r["name"] and not r["encrypted"] and user in r["in"] | set(r["asked"]) and len(r["in"] | set(r["asked"])) == 2: return id
        return self.make(user)

    def add(self, room, by, kind, content, state=None, txn=None):
        with self.news:
            e = {"type": kind, "sender": by, "event_id": "$" + self.id("e"), "origin_server_ts": int(time.time() * 1000), "content": content, "room": room}
            if state is not None: e["state_key"] = state
            if txn: e["txn"] = txn
            self.events.append(e); self.news.notify_all(); return e

    def writes(self, user, text, room=None, thread=None, files=(), mention=False, encrypted=False, others=()):
        room = room or self.dm(user); c = {"msgtype": "m.text", "body": text, "m.mentions": {"user_ids": [ME]} if mention else {}}
        for name, data in files:
            m = self.id("m"); self.media[m] = data; c = {"msgtype": "m.file", "body": text or name, "filename": name, "url": f"mxc://home.example/{m}", "info": {"size": len(data)}, "m.mentions": {}}
        for u in others:
            # As an app writes it: the name in the words, and who that is beside it.
            c["body"] += f" {self.names[u]}"; c.setdefault("format", "org.matrix.custom.html"); c["formatted_body"] = html.escape(c["body"]).replace(html.escape(self.names[u]), f'<a href="https://matrix.to/#/{u}">{html.escape(self.names[u])}</a>')
        if thread: c["m.relates_to"] = {"rel_type": "m.thread", "event_id": thread}
        return self.add(room, user, "m.room.encrypted" if encrypted else "m.room.message", {"algorithm": "m.megolm.v1.aes-sha2", "ciphertext": "x"} if encrypted else c)

    def said(self, room):
        """What people see: with the changes in it, and without what was taken back."""
        with self.turn:
            out = {}
            for e in self.events:
                if e["room"] != room or e["sender"] != ME or e["type"] != "m.room.message": continue
                r = e["content"].get("m.relates_to", {})
                if r.get("rel_type") == "m.replace":
                    if r["event_id"] in out: out[r["event_id"]] = {**out[r["event_id"]], "content": {**out[r["event_id"]]["content"], **e["content"]["m.new_content"]}}
                elif not e.get("redacted"): out[e["event_id"]] = e
            return list(out.values())

    def shown(self, e):
        out = {k: v for k, v in e.items() if k not in ("room", "txn", "redacted")}
        # "The client-supplied transaction ID", for the device that sent it.
        if e.get("txn") and e["sender"] == ME: out["unsigned"] = {"transaction_id": e["txn"], "age": 5}
        if e.get("redacted"): out["content"] = {}
        return out

    # The client-server API

    def no(self, status, code, words="", **more): return status, {"errcode": code, "error": words or code, **more}

    def do(self, a):
        path = urllib.parse.unquote(a.path)
        if path == "/_matrix/client/v3/login" and a.method == "POST":
            v = a.json; assert v["type"] == "m.login.password" and v["identifier"]["type"] == "m.id.user", v
            return (200, {"access_token": self.token, "user_id": ME, "device_id": "D"}) if (v["identifier"]["user"], v["password"]) == ("ada", PASSWORD) else self.no(403, "M_FORBIDDEN", "Invalid username or password")
        if a.headers.get("authorization") != f"Bearer {self.token}": return self.no(401, "M_UNKNOWN_TOKEN", soft_logout=False) if a.headers.get("authorization") else self.no(401, "M_MISSING_TOKEN")
        if path == "/_matrix/media/v3/upload" and a.method == "POST":
            m = self.id("m"); self.media[m] = a.raw; assert a.headers["content-type"]; return 200, {"content_uri": f"mxc://home.example/{m}"}
        m = re.fullmatch(r"/_matrix/client/v1/media/download/home\.example/([\w-]+)", path)
        if m: self.fetched = [*self.fetched, path]; return (200, self.media[m[1]]) if self.media.get(m[1]) is not None else self.no(404, "M_NOT_FOUND")
        assert path.startswith("/_matrix/client/v3/"), path
        p, method = path[18:], a.method
        if p == "/account/whoami": return 200, {"user_id": ME, "device_id": "D"}
        if p == f"/profile/{ME}/displayname": return 200, {"displayname": "Ada"}
        if p == "/sync": return self.sync(a)
        if p == "/createRoom":
            v = a.json; room = self.make(ME, invite=False)
            for u in v["invite"]: self.rooms[room]["asked"][u] = (ME, len(self.events))
            return 200, {"room_id": room}
        m = re.fullmatch(r"/rooms/(![^/]+)/(.+)", p); assert m, p
        room, what = m[1], m[2]; r = self.rooms.get(room)
        if what == "join" and method == "POST":
            if not r or ME not in r["asked"] and ME not in r["in"]: return self.no(403, "M_FORBIDDEN", "You are not invited to this room.")
            if ME not in r["in"]: r["asked"].pop(ME); r["in"].add(ME); r["since"] = len(self.events); self.add(room, ME, "m.room.member", {"membership": "join"}, state=ME)
            return 200, {"room_id": room}
        if not r or ME not in r["in"]: return self.no(403, "M_FORBIDDEN", "User not in room")
        if what == "joined_members": return 200, {"joined": {u: {"display_name": self.names[u]} for u in r["in"]}}
        if what == "state/m.room.name": return (200, {"name": r["name"]}) if r["name"] else self.no(404, "M_NOT_FOUND", "Event not found.")
        if what == f"typing/{ME}": self.typed += 1; return 200, {}
        if what == "messages": return self.back(a, room)
        m = re.fullmatch(r"(send/m\.room\.message|redact/(\$[\w-]+))/(\w+)", what); assert m and method == "PUT", what
        with self.turn:
            # "The scope of a transaction ID is a device", and the same one gives the same answer.
            if not self.forgets and (room, m[3]) in self.done: return 200, {"event_id": self.done[room, m[3]]}
            wait, _ = self.limit.take(room)
            if wait: self.limited += 1; return *self.no(429, "M_LIMIT_EXCEEDED", "Too Many Requests", retry_after_ms=int(wait * 1000)), {"Retry-After": int(wait) + 1}
            if len(a.raw) > 65_536: return self.no(413, "M_TOO_LARGE")
            c = a.json
            if m[2]:
                e = next((e for e in self.events if e["event_id"] == m[2]), None)
                if not e: return self.no(404, "M_NOT_FOUND")
                e["redacted"] = True; n = self.add(room, ME, "m.room.redaction", {}, txn=m[3])
            else:
                if c.get("m.mentions") != {}: self.wrong.append(f"this could call people: {c}")
                assert c["msgtype"] in ("m.text", "m.notice", "m.image", "m.file") and isinstance(c["body"], str), c
                if c.get("url"): assert c["url"].rsplit("/", 1)[1] in self.media, c
                n = self.add(room, ME, "m.room.message", c, txn=m[3])
            self.done[room, m[3]] = n["event_id"]; return 200, {"event_id": n["event_id"]}
    fetched = []

    def sync(self, a):
        f = json.loads(a.query.get("filter", "{}")); kinds, most = f["room"]["timeline"]["types"], f["room"]["timeline"]["limit"]
        most = self.timeline or most; since, wait = int(a.query.get("since", "s0")[1:]), int(a.query.get("timeout", 0)) / 1000; first = "since" not in a.query; end = time.monotonic() + wait
        assert wait <= 60 and json.dumps(f), wait
        with self.news:
            while True:
                now, join, invite = len(self.events), {}, {}
                for room, r in self.rooms.items():
                    if ME in r["asked"] and r["asked"][ME][1] >= since: invite[room] = {"invite_state": {"events": [{"type": "m.room.member", "state_key": ME, "sender": r["asked"][ME][0], "content": {"membership": "invite"}}]}}
                    if ME not in r["in"]: continue
                    # When it has just come in, the server says what was said before, too.
                    begin = 0 if r.get("since", 0) >= since else since
                    some = [(i, e) for i, e in enumerate(self.events[begin:now], begin) if e["room"] == room and e["type"] in kinds]
                    if some:
                        cut = some[-most:]; join[room] = {"timeline": {"events": [self.shown(e) for _, e in cut], "limited": len(cut) < len(some), "prev_batch": f"t{cut[0][0]}"}, "state": {"events": []}}
                if join or invite or first or time.monotonic() >= end or self.stopped: return 200, {"next_batch": f"s{now}", "rooms": {"join": join, "invite": invite, "leave": {}}}
                self.news.wait(max(0.01, end - time.monotonic()))
                if self.cut: self.cut = False; raise HangUp
    cut = stopped = False
    def drop(self):
        with self.news: self.cut = True; self.news.notify_all()
    def close(self):
        with self.news: self.stopped = True; self.news.notify_all()
        super().close()

    def back(self, a, room):
        q = a.query; assert q["dir"] == "b" and int(q.get("limit", 10)) <= 1000
        kinds = json.loads(q["filter"])["types"] if "filter" in q else None; at = int(q["from"][1:]) if "from" in q else len(self.events); to = int(q["to"][1:]) if "to" in q else 0
        some = [(i, e) for i, e in enumerate(self.events) if to <= i < at and e["room"] == room and (not kinds or e["type"] in kinds)][::-1][:int(q.get("limit", 10))]
        return 200, {"chunk": [self.shown(e) for _, e in some], "start": q.get("from", "t0"), **({"end": f"t{some[-1][0]}"} if some else {})}
