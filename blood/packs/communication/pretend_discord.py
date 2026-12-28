"""A pretend Discord. It is not Discord: it does what https://github.com/discord/discord-api-docs at
391bea74b9b5850901ccc1c61443f7adf31ce5d1, read on 2026-12-26, says that Discord does. The files are named where they are used,
and what they don't say is marked as a guess.
"""
import json, re, time, urllib.parse
from stand_in import Limit, StandIn

TOKEN = "MTIz.pretend.discord-token-0123456789"
ME, APP = "900", "900"


class Discord(StandIn):
    def __init__(self):
        super().__init__()
        self.users = {ME: {"id": ME, "username": "ada-bot", "global_name": None, "bot": True}}
        self.guild = {"id": "500", "name": "Garden", "roles": [{"id": "500", "name": "@everyone"}, {"id": "501", "name": "ada-bot", "tags": {"bot_id": ME}}]}
        self.channels, self.messages, self.nonces = {}, {}, {}
        self.last, self.sessions, self.interactions, self.identified = 0, {}, {}, []
        self.starts, self.allowed_content, self.beat, self.nonce_for = 1000, True, 41250, 180
        # topics/rate-limits.mdx gives no numbers. These are guesses in the size that people report.
        self.limit, self.all_limit, self.invalid = Limit(5, 5), Limit(50, 1), 0
        self.files = {}
        for id, name, type, parent in (("600", "general", 0, None), ("601", "secret", 0, None), ("700", "roses", 11, "600")): self.channels[id] = {"id": id, "name": name, "type": type, "parent_id": parent, "guild_id": "500", "last_message_id": None}

    def id(self, at=None):
        self.last = max(self.last + 1, (int((at or time.time()) * 1000) - 1420070400000) << 22); return str(self.last)      # reference.mdx, "Snowflakes"

    # What people do there.

    def user(self, id, name, bot=False): self.users[id] = {"id": id, "username": name.lower(), "global_name": name, "bot": bot}
    def dm(self, user):
        for c in self.channels.values():
            if c["type"] == 1 and c["recipients"][0]["id"] == user: return c["id"]
        id = self.id(); self.channels[id] = {"id": id, "type": 1, "recipients": [self.users[user]], "last_message_id": None}; return id

    def writes(self, user, text, channel=None, reply=None, files=(), send=True, webhook=None, flags=0):
        with self.turn:
            channel = channel or self.dm(user)
            m = {"id": self.id(), "channel_id": channel, "author": self.users[user], "content": text, "flags": flags, "type": 19 if reply else 0, "mention_roles": re.findall(r"<@&(\d+)>", text),
                 "mentions": [self.users[u] for u in re.findall(r"<@!?(\d+)>", text) if u in self.users], "attachments": [], "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ")}
            if webhook: m["webhook_id"] = webhook
            if reply: m["referenced_message"] = self.find(channel, reply)
            for name, data in files:
                id = self.id(); self.files[id] = data; m["attachments"].append({"id": id, "filename": name, "size": len(data), "url": f"{self.url}/attachments/{channel}/{id}/{name}?ex=1&hm=2"})
            self.messages.setdefault(channel, []).append(m); self.channels[channel]["last_message_id"] = m["id"]
            if send: self.tell("MESSAGE_CREATE", self.shown(m))
            return m

    def presses(self, user, message, custom_id):
        with self.turn:
            assert any(b["custom_id"] == custom_id for r in message.get("components", []) for b in r["components"]), "there is no such button"
            id, token = self.id(), "aW50ZXJhY3Rpb246" + self.id(); self.interactions[id] = {"token": token, "at": time.time(), "answer": None, "message": message}
            who = {"member": {"user": self.users[user]}} if self.channels[message["channel_id"]]["type"] != 1 else {"user": self.users[user]}
            self.tell("INTERACTION_CREATE", {"id": id, "application_id": APP, "type": 3, "token": token, "version": 1, "channel_id": message["channel_id"], "message": message, "data": {"component_type": 2, "custom_id": custom_id}, **who})
            return self.interactions[id]

    def find(self, channel, id): return next((m for m in self.messages.get(channel, []) if m["id"] == id), None)
    def said(self, channel): return [m for m in self.messages.get(channel, []) if m["author"]["id"] == ME]
    def shown(self, m):
        """events/gateway.mdx, "Message Content Intent": without it these are empty, except where the bot is meant."""
        out = {**m, **({"guild_id": "500", "member": {"nick": None}} if self.channels[m["channel_id"]]["type"] != 1 else {})}
        if not self.reads_all and self.channels[m["channel_id"]]["type"] != 1 and m["author"]["id"] != ME and not any(u["id"] == ME for u in m["mentions"]): out.update(content="", attachments=[], components=[])
        return out
    reads_all = False

    def tell(self, what, d):
        with self.turn:
            for s in self.sessions.values():
                s["seq"] += 1; e = {"op": 0, "t": what, "s": s["seq"], "d": d}; s["kept"].append(e)
                if s["peer"]:
                    try: s["peer"].say(e)
                    except OSError: s["peer"] = None
    def repeat(self, n=1):
        """The last events again, with the numbers they had."""
        for s in self.sessions.values():
            for e in s["kept"][-n:]: s["peer"].say(e)
    def reconnect(self):
        for p in list(self.peers): p.say({"op": 7, "d": None})
    def forget(self):
        """The sessions are over, as after a few minutes without a connection."""
        self.sessions = {}; self.drop()

    # events/gateway.mdx and events/gateway-events.mdx

    def talk(self, p, asked):
        if asked.query.get("v") != "10" or asked.query.get("encoding") != "json": return p.close(4012, "Invalid API version")
        p.say({"op": 10, "s": None, "t": None, "d": {"heartbeat_interval": self.beat, "_trace": ["pretend"]}})
        s, heard, count = None, time.monotonic(), Limit(120, 60)
        while True:
            text = p.hear(self.beat * 1.5 / 1000)
            if text is None:
                if s and s["peer"] is p:
                    s["peer"] = None
                    # "Initiating a Disconnect": 1000 and 1001 end the session.
                    if p.code in (1000, 1001): self.sessions.pop(s["id"], None)
                return
            if len(text.encode()) > 4096: return p.close(4002, "too long")
            if count.take(0)[0]: return p.close(4008, "Rate limited")
            try: v = json.loads(text); op, d = v["op"], v.get("d")
            except (ValueError, KeyError): return p.close(4002, "Decode error")
            if op == 1:
                assert d is None or isinstance(d, int), d
                if self.answers_beats: p.say({"op": 11})
            elif op == 2:
                if s: return p.close(4005, "Already authenticated")
                assert set(d["properties"]) == {"os", "browser", "device"}, d
                if d["token"] != self.token: return p.close(4004, "Authentication failed")
                self.starts -= 1; self.identified.append(time.time()); self.reads_all = bool(d["intents"] & 1 << 15)
                if self.reads_all and not self.allowed_content: return p.close(4014, "Disallowed intent(s)")
                with self.turn:
                    s = {"id": f"session-{self.id()}", "seq": 0, "kept": [], "peer": None}; self.sessions = {s["id"]: s}; s["peer"] = p
                    self.tell("READY", {"v": 10, "user": self.users[ME], "guilds": [{"id": "500", "unavailable": True}], "session_id": s["id"], "resume_gateway_url": self.gate(), "application": {"id": APP, "flags": 0}})
                    self.tell("GUILD_CREATE", {**self.guild, "channels": [c for c in self.channels.values() if c["type"] == 0], "threads": [c for c in self.channels.values() if c["type"] == 11]})
            elif op == 6:
                if d["token"] != self.token: return p.close(4004, "Authentication failed")
                with self.turn:
                    s = self.sessions.get(d["session_id"])
                    if not s: p.say({"op": 9, "d": False, "s": None, "t": None}); continue
                    if d["seq"] is None or d["seq"] > s["seq"]: return p.close(4007, "Invalid seq")
                    s["peer"] = p
                    for e in s["kept"]:
                        if e["s"] > d["seq"]: p.say(e)
                    self.tell("RESUMED", {})
            elif not s: return p.close(4003, "Not authenticated")
            else: return p.close(4001, "Unknown opcode")
    answers_beats = True
    def gate(self): return f"ws://127.0.0.1:{self.port}/gate"

    # The rest of it.

    def no(self, status, code, message): return status, {"message": message, "code": code}

    def do(self, a):
        if a.path.startswith("/attachments/"):
            assert "authorization" not in a.headers, "a key for an address that needs none"
            data = self.files.get(a.path.split("/")[3]); return (200, data) if data is not None and a.query.get("hm") else (404, b"")
        assert a.path.startswith("/api/v10/"), a.path
        path = urllib.parse.unquote(a.path[8:])
        # reference.mdx, "User Agent"
        if not re.fullmatch(r"DiscordBot \(https?://\S+, \S+\).*", a.headers.get("user-agent", "")): return 403, b"blocked", {}
        m = re.fullmatch(r"/interactions/(\d+)/([^/]+)/callback", path)
        if m and a.method == "POST": return self.callback(*m.groups(), a.json)
        if a.headers.get("authorization") != f"Bot {self.token}": self.invalid += 1; return self.no(401, 0, "401: Unauthorized")
        wait, _ = self.all_limit.take("")
        if wait: return 429, {"message": "You are being rate limited.", "retry_after": wait, "global": True}, {"Retry-After": int(wait) + 1, "X-RateLimit-Global": "true", "X-RateLimit-Scope": "global"}
        bucket = a.method + "/".join(path.split("/")[:4]); wait, left = self.limit.take(bucket)
        head = {"X-RateLimit-Limit": self.limit.most, "X-RateLimit-Remaining": left, "X-RateLimit-Reset-After": f"{self.limit.reset(bucket):.3f}", "X-RateLimit-Bucket": str(abs(hash(bucket)))}
        if wait: self.limited += 1; return 429, {"message": "You are being rate limited.", "retry_after": round(wait, 3), "global": False}, {**head, "Retry-After": int(wait) + 1, "X-RateLimit-Scope": "user"}
        got = self.route(a, path); return got[0], got[1], head
    limited, token = 0, TOKEN

    def route(self, a, path):
        with self.turn:
            if path == "/gateway/bot": return 200, {"url": self.gate(), "shards": 1, "session_start_limit": {"total": 1000, "remaining": self.starts, "reset_after": 14_400_000, "max_concurrency": 1}}
            if path == "/users/@me": return 200, self.users[ME]
            if path == "/guilds/500": return 200, self.guild
            if path == "/users/@me/channels":
                user = a.json.get("recipient_id")
                return (200, self.channels[self.dm(user)]) if user in self.users else self.no(400, 50033, "Invalid Recipient(s)")
            m = re.fullmatch(r"/channels/(\d+)(/messages|/typing)?(?:/(\d+))?", path)
            if not m: return self.no(404, 0, "404: Not Found")
            c, what, id = self.channels.get(m[1]), m[2], m[3]
            if not c: return self.no(404, 10003, "Unknown Channel")
            if m[1] == "601": return self.no(403, 50001, "Missing Access")
            if not what: return 200, c
            if what == "/typing": self.typed += 1; return 204, None
            here = self.messages.setdefault(m[1], [])
            if a.method == "GET":
                n = int(a.query.get("limit", 50)); assert 1 <= n <= 100, n
                some = [x for x in here if int(x["id"]) > int(a.query.get("after", 0))]
                return 200, [self.shown(x) for x in (some[:n] if "after" in a.query else some[-n:])][::-1]       # newest first
            if a.method == "POST": return self.create(c, here, a)
            x = self.find(m[1], id)
            if not x: return self.no(404, 10008, "Unknown Message")
            if x["author"]["id"] != ME: return self.no(403, 50005, "Cannot edit a message authored by another user")
            if a.method == "DELETE": here.remove(x); return 204, None
            wrong = self.check(a.json, x["attachments"])
            if wrong: return wrong
            x.update({k: v.strip() if k == "content" else v for k, v in a.json.items() if k in ("content", "components")}); x["edits"] = x.get("edits", 0) + 1; return 200, x
    typed = 0

    def check(self, v, files):
        text = v.get("content") or ""
        # resources/message.mdx, "Create Message"
        if len(text) > 2000: return self.no(400, 50035, "Invalid Form Body")
        if not text.strip() and not files: return self.no(400, 50006, "Cannot send an empty message")
        if v.get("allowed_mentions") != {"parse": []}: self.wrong.append(f"this could call people: {v}")
        for r in v.get("components", []):
            assert r["type"] == 1 and 1 <= len(r["components"]) <= 5, r
            for b in r["components"]: assert b["type"] == 2 and 1 <= len(b["custom_id"]) <= 100 and len(b["label"]) <= 80, b

    def create(self, c, here, a):
        if c["type"] == 1 and c["recipients"][0]["id"] in self.closed: return self.no(403, 50007, "Cannot send messages to this user")
        files = []
        if a.headers["content-type"].startswith("multipart/"):
            form = a.form(); v = json.loads(form.pop("payload_json")[1]); assert [f["filename"] for f in v["attachments"]] == [n for n, _ in form.values()], v
            for i, (name, data) in enumerate(form.values()):
                assert f"files[{i}]" in form
                if len(data) > 20 << 20: return self.no(413, 40005, "Request entity too large")
                id = self.id(); self.files[id] = data; files.append({"id": id, "filename": name, "size": len(data), "url": f"{self.url}/attachments/{c['id']}/{id}/{name}?ex=1&hm=2"})
        else: v = a.json
        wrong = self.check(v, files)
        if wrong: return wrong
        n = v.get("nonce"); assert n is None or len(str(n)) <= 25, n
        # "it will be checked for uniqueness in the past few minutes"
        if v.get("enforce_nonce") and n in self.nonces and time.time() - self.nonces[n][0] < self.nonce_for: self.again += 1; return 200, self.nonces[n][1]
        m = {"id": self.id(), "channel_id": c["id"], "author": self.users[ME], "content": (v.get("content") or "").strip(), "type": 0, "mentions": [], "mention_roles": [], "attachments": files, "components": v.get("components", []), "flags": v.get("flags", 0)}
        here.append(m); c["last_message_id"] = m["id"]
        if n: self.nonces[n] = (time.time(), m)
        self.tell("MESSAGE_CREATE", self.shown(m)); return 200, m
    again, closed = 0, ()

    def callback(self, id, token, v):
        with self.turn:
            i = self.interactions.get(id)
            # interactions/receiving-and-responding.mdx: "you must send an initial response within 3 seconds"
            if not i or i["token"] != token or time.time() - i["at"] > 3: return self.no(404, 10062, "Unknown interaction")
            if i["answer"]: return self.no(400, 40060, "Interaction has already been acknowledged")
            wrong = self.check(v["data"], [])
            if wrong: return wrong
            i["answer"] = v
            if v["type"] == 7: i["message"].update({k: x for k, x in v["data"].items() if k in ("content", "components")})
            else: assert v["type"] == 4 and v["data"]["flags"] & 64, v
            return 204, None
