"""A pretend Slack. It is not Slack, and further from it than the others here are from theirs: docs.slack.dev couldn't be reached
from where this was written, so it does what Slack's own client libraries (slackapi/python-slack-sdk at
555d2d6ac02fcd999a766910cdf38d09f75fa18d and slackapi/node-slack-sdk at d1ef38fe73a2080506bfab7adb8753aae8ff7d60), the archived
slackapi/slack-api-specs, and the quotes that a web search gave on 2026-12-26 say that Slack does. Guesses are marked.
"""
import json, re, threading, time, urllib.parse
from stand_in import Limit, StandIn

BOT, APP = "xoxb-pretend-0123456789-bottoken", "xapp-1-PRETEND-0123456789-apptoken"
ME, TEAM = "U0BOT", "T0HOME"
# The scopes that `docs/messengers.md` has people give it. Without them a method is refused.
SCOPES = {"chat:write", "im:history", "im:write", "channels:history", "channels:read", "groups:history", "groups:read", "users:read", "files:read", "files:write", "app_mentions:read"}
NEEDS = {"chat.postMessage": "chat:write", "chat.update": "chat:write", "chat.delete": "chat:write", "chat.postEphemeral": "chat:write", "conversations.open": "im:write", "users.info": "users:read",
         "files.info": "files:read", "files.getUploadURLExternal": "files:write", "files.completeUploadExternal": "files:write", "conversations.info": "channels:read"}


class Slack(StandIn):
    def __init__(self):
        super().__init__(); self.bot, self.app, self.scopes = BOT, APP, set(SCOPES)
        self.users = {ME: {"id": ME, "team_id": TEAM, "name": "ada", "is_bot": True, "profile": {"display_name": "ada"}}}
        self.rooms = {"C0GARDEN": {"id": "C0GARDEN", "name": "garden", "members": {ME}}, "C0OTHER": {"id": "C0OTHER", "name": "other", "members": set()}}
        self.messages, self.files, self.uploads, self.tickets, self.links, self.waiting, self.pressed = {}, {}, {}, set(), {}, {}, {}
        self.count, self.limited, self.told, self.kept = 0, 0, [], []
        self.post_limit = Limit(4, 2)       # "about one a second in a channel, with short bursts": the burst is a guess
        self.retry = [0, 1, 2]              # The real ones: at once, after a minute, after five.

    def ts(self): self.count += 1; return f"{time.time():.3f}{self.count % 1000:03}"
    def id(self, kind): self.count += 1; return f"{kind}0{self.count:08}"

    # What people do there.

    def user(self, id, name, team=TEAM, **more): self.users[id] = {"id": id, "team_id": team, "name": name.lower(), "is_bot": False, "profile": {"display_name": name, "real_name": name}, **more}
    def dm(self, user):
        for r in self.rooms.values():
            if r.get("user") == user: return r["id"]
        id = self.id("D"); self.rooms[id] = {"id": id, "is_im": True, "user": user, "members": {ME, user}}; return id

    def writes(self, user, text, room=None, thread=None, files=(), send=True, clip=None):
        with self.turn:
            room = room or self.dm(user)
            m = {"type": "message", "user": user, "text": text, "ts": self.ts(), "team": self.users[user]["team_id"], "client_msg_id": self.id("m")}
            if thread: m["thread_ts"] = thread
            if files: m["subtype"] = "file_share"; m["files"] = [{**self.file(name, data), **({"subtype": "slack_audio", "user": clip} if clip else {})} for name, data in files]
            self.messages.setdefault(room, []).append(m)
            if send: self.deliver(room, m)
            return m
    def file(self, name, data):
        id = self.id("F"); self.files[id] = {"data": data, "about": {"id": id, "name": name, "size": len(data), "mimetype": "text/plain", "channels": [], "groups": [], "ims": [],
                                                                     "url_private_download": f"{self.url}/files/files-pri/{TEAM}-{id}/download/{urllib.parse.quote(name.lower())}"}}
        return self.files[id]["about"]

    def deliver(self, room, m):
        """What it is subscribed to: `message.im` and `app_mention`."""
        im = self.rooms[room].get("is_im")
        if im: self.send("events_api", self.event({**m, "channel": room, "channel_type": "im"}))
        elif f"<@{ME}>" in m["text"] and ME in self.rooms[room]["members"]: self.send("events_api", self.event({**{k: v for k, v in m.items() if k != "subtype"}, "type": "app_mention", "channel": room}))
    def event(self, e): return {"token": "x", "team_id": TEAM, "api_app_id": "A1", "event": e, "type": "event_callback", "event_id": self.id("Ev"), "event_time": int(time.time())}

    def send(self, kind, payload, attempt=0, reason=""):
        """Events go to one connection, and again if nobody says within 3 seconds that they have them."""
        id = self.id("env"); line = {"type": kind, "envelope_id": id, "payload": payload, "accepts_response_payload": kind != "events_api", **({"retry_attempt": attempt, "retry_reason": reason} if kind == "events_api" else {})}
        self.kept.append(line); self.waiting[id] = False
        there = bool(self.links)
        if there:
            try: next(reversed(self.links.values())).say(line)
            except OSError: there = False
        def later():
            time.sleep(self.patience if there else 0)
            if not self.waiting.get(id) and attempt < len(self.retry): time.sleep(self.retry[attempt]); self.waiting.get(id) or self.send(kind, payload, attempt + 1, "timeout" if there else "no_connection")
        if kind == "events_api": threading.Thread(target=later, daemon=True).start()
        return id
    patience = 3

    def presses(self, user, room, m, value):
        assert any(e["value"] == value for b in m.get("blocks", []) if b["type"] == "actions" for e in b["elements"]), "there is no such button"
        at = time.time(); id = self.send("interactive", {"type": "block_actions", "user": {"id": user, "team_id": TEAM}, "channel": {"id": room}, "message": m, "container": {"type": "message", "message_ts": m["ts"], "channel_id": room},
                                "actions": [{"type": "button", "action_id": value.split()[0], "value": value, "block_id": "x", "action_ts": self.ts()}], "trigger_id": "1.2", "response_url": f"{self.url}/actions/secret"})
        self.pressed[id] = at; return id

    def said(self, room): return [m for m in self.messages.get(room, []) if m["user"] == ME]
    def repeat(self, n):
        for l in [l for l in self.kept if l["type"] == "events_api"][-n:]: self.send("events_api", l["payload"], 1, "timeout")
    def refresh(self):
        for p in list(self.links.values()): p.say({"type": "disconnect", "reason": "refresh_requested", "debug_info": {"host": "applink-1"}})

    # Socket Mode

    def door(self, a):
        t = a.query.get("ticket")
        if a.path != "/link/" or t not in self.tickets: return 408
        self.tickets.discard(t); return 0       # each address is good for one connection
    def talk(self, p, a):
        assert len(self.links) < 10, "up to 10 connections"
        me = self.id("L"); p.say({"type": "hello", "num_connections": len(self.links) + 1, "debug_info": {"host": "applink-1", "approximate_connection_time": 3600}, "connection_info": {"app_id": "A1"}}); self.links[me] = p
        try:
            while (text := p.hear(None)) is not None:
                v = json.loads(text); assert set(v) <= {"envelope_id", "payload"}, v
                assert v["envelope_id"] in self.waiting, "it takes what nobody sent"
                self.waiting[v["envelope_id"]] = True; at = self.pressed.pop(v["envelope_id"], None)
                if at and time.time() - at > 3: self.wrong.append("a press wasn't taken within 3 seconds")
        finally: self.links.pop(me, None)

    # The Web API

    def do(self, a):
        if a.path.startswith("/upload/"):
            assert "authorization" not in a.headers, "a key for an address that needs none"
            u = self.uploads.get(a.path[8:])
            if not u: return 404, b"no"
            assert len(a.raw) == u["length"], (len(a.raw), u); u["data"] = a.raw; return 200, b"OK - " + str(len(a.raw)).encode()
        key = a.headers.get("authorization", "")
        if a.path.startswith("/files/files-pri/"):
            f = self.files.get(a.path.split("/")[3].split("-")[1])
            # Whoever may not have it gets the page to sign in.
            if key != f"Bearer {self.bot}" or "files:read" not in self.scopes: return 200, b"<!DOCTYPE html><title>Sign in</title>"
            return (200, f["data"]) if f and f["data"] is not None else (404, b"")
        assert a.path.startswith("/api/") and a.method == "POST", a.path
        method = a.path[5:]
        if not a.headers["content-type"].startswith("application/x-www-form-urlencoded"): return 200, {"ok": False, "error": "invalid_post_type"}
        v = dict(urllib.parse.parse_qsl(a.raw.decode(), keep_blank_values=True))
        if key != f"Bearer {self.app if method == 'apps.connections.open' else self.bot}": return 200, {"ok": False, "error": "invalid_auth"}
        if NEEDS.get(method) and NEEDS[method] not in self.scopes: return 200, {"ok": False, "error": "missing_scope", "needed": NEEDS[method], "provided": ",".join(self.scopes)}
        if method == "chat.postMessage":
            wait, _ = self.post_limit.take(v.get("channel"))
            if wait: self.limited += 1; return 429, {"ok": False, "error": "ratelimited"}, {"Retry-After": int(wait) + 1}
        with self.turn:
            got = getattr(self, "do_" + method.replace(".", "_"))(v)
            return 200, {"ok": False, "error": got} if isinstance(got, str) else {"ok": True, **got}

    def do_auth_test(self, v): return {"user_id": ME, "team_id": TEAM, "user": "ada", "team": "Home", "bot_id": "B1"}
    def do_apps_connections_open(self, v): t = self.id("ticket"); self.tickets.add(t); return {"url": f"ws://127.0.0.1:{self.port}/link/?ticket={t}&app_id=A1"}
    def do_users_info(self, v): return {"user": self.users[v["user"]]} if v["user"] in self.users else "user_not_found"
    def do_conversations_info(self, v): return {"channel": {k: x for k, x in self.rooms[v["channel"]].items() if k != "members"}} if v["channel"] in self.rooms else "channel_not_found"
    def do_conversations_open(self, v): return {"channel": {"id": self.dm(v["users"])}} if v["users"] in self.users else "user_not_found"

    def _in(self, v): r = self.rooms.get(v.get("channel")); return "channel_not_found" if not r else "not_in_channel" if ME not in r["members"] else ""
    def _page(self, v, some):
        """Newest first for a history, and the oldest first for a thread; `replies` has the first one always."""
        n, at = int(v.get("limit", 100)), int(v.get("cursor") or 0); assert n <= 999, n
        some = [m for m in some if float(m["ts"]) > float(v.get("oldest", 0))]
        page = [{k: x for k, x in m.items() if k != "metadata" or v.get("include_all_metadata") == "true"} for m in some[at:at + n]]
        return {"messages": page, "has_more": at + n < len(some), "response_metadata": {"next_cursor": str(at + n) if at + n < len(some) else ""}}
    def do_conversations_history(self, v): return self._in(v) or self._page(v, [m for m in self.messages.get(v["channel"], []) if m.get("thread_ts", m["ts"]) == m["ts"]][::-1])
    def do_conversations_replies(self, v): return self._in(v) or self._page(v, [m for m in self.messages.get(v["channel"], []) if v["ts"] in (m["ts"], m.get("thread_ts"))])

    def _text(self, v):
        """docs.slack.dev, "Formatting text": & < > have to be escaped, or they mean something."""
        t = v.get("text", "")
        if not t and not v.get("blocks"): return "no_text"
        if re.search(r"<[@#!h]", t): self.wrong.append(f"this could call people: {t[:200]}")
        if len(t) > 4000: self.wrong.append("longer than is advised")
        for b in json.loads(v.get("blocks") or "[]"):
            if b["type"] == "section" and not 1 <= len(b["text"]["text"]) <= 3000 or b["type"] == "actions" and any(len(e["value"]) > 2000 or len(e["text"]["text"]) > 75 for e in b["elements"]): return "invalid_blocks"
        return ""
    def do_chat_postMessage(self, v):
        no = self._in(v) or self._text(v)
        if no: return no
        if v.get("thread_ts") and not any(m["ts"] == v["thread_ts"] for m in self.messages.get(v["channel"], [])): return "thread_not_found"
        if v.get("unfurl_links") != "false" or v.get("unfurl_media") != "false": self.wrong.append("a preview would fetch what an agent wrote")
        meta = json.loads(v["metadata"]); assert set(meta) == {"event_type", "event_payload"}, meta
        m = {"type": "message", "user": ME, "bot_id": "B1", "text": v["text"], "ts": self.ts(), "metadata": meta, "blocks": json.loads(v.get("blocks") or "[]")}
        if v.get("thread_ts"): m["thread_ts"] = v["thread_ts"]
        self.messages.setdefault(v["channel"], []).append(m)
        if self.rooms[v["channel"]].get("is_im"): self.send("events_api", self.event({**m, "channel": v["channel"], "channel_type": "im"}))
        return {"ts": m["ts"], "channel": v["channel"], "message": m}
    def _mine(self, v): return next((m for m in self.messages.get(v["channel"], []) if m["ts"] == v["ts"]), None)
    def do_chat_update(self, v):
        m = self._mine(v); no = self._in(v) or ("message_not_found" if not m else "cant_update_message" if m["user"] != ME else self._text(v))
        if no: return no
        m["text"] = v["text"]; m["blocks"] = json.loads(v.get("blocks") or "[]"); m["edits"] = m.get("edits", 0) + 1; return {"ts": m["ts"], "channel": v["channel"], "text": m["text"]}
    def do_chat_delete(self, v):
        m = self._mine(v)
        if not m: return "message_not_found"
        self.messages[v["channel"]].remove(m); return {"ts": v["ts"], "channel": v["channel"]}
    def do_chat_postEphemeral(self, v): self.told.append((v["user"], v["text"])); return {"message_ts": self.ts()}

    def do_files_info(self, v): f = self.files.get(v["file"]); return {"file": f["about"]} if f else "file_not_found"
    def do_files_getUploadURLExternal(self, v): t = self.id("up"); self.uploads[t] = {"id": self.id("F"), "name": v["filename"], "length": int(v["length"]), "data": None}; return {"upload_url": f"{self.url}/upload/{t}", "file_id": self.uploads[t]["id"]}
    def do_files_completeUploadExternal(self, v):
        no = self._in({"channel": v["channel_id"]})
        if no: return no
        for f in json.loads(v["files"]):
            u = next((u for u in self.uploads.values() if u["id"] == f["id"]), None)
            if not u or u["data"] is None or u["id"] in self.files: return "file_not_found"       # a guess for one that was completed before
            about = {**self.file(u["name"], u["data"]), "id": u["id"], "shares": {"public": {v["channel_id"]: [{"ts": self.ts()}]}}, "ims": [v["channel_id"]]}; self.files[u["id"]] = {"data": u["data"], "about": about}
            self.messages.setdefault(v["channel_id"], []).append({"type": "message", "subtype": "file_share", "user": ME, "bot_id": "B1", "text": "", "ts": self.ts(), "files": [about], **({"thread_ts": v["thread_ts"]} if v.get("thread_ts") else {})})
        return {"files": [{"id": f["id"]} for f in json.loads(v["files"])]}
