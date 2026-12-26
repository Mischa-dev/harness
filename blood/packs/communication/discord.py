"""Discord. Never tried with the real one: it is built from its documentation and tested with `pretend_discord.py`.

What is said here about Discord is from https://github.com/discord/discord-api-docs at 391bea74b9b5850901ccc1c61443f7adf31ce5d1,
read on 2026-12-26: developers/events/gateway.mdx, gateway-events.mdx, topics/rate-limits.mdx, topics/opcodes-and-status-codes.mdx,
resources/message.mdx, resources/channel.mdx, interactions/receiving-and-responding.mdx and reference.mdx.

An account is `discord:USER`, a channel `discord:c.CHANNEL`, and a thread `discord:c.CHANNEL/THREAD`.
"""
import hashlib, json, random, re, secrets, threading, time
from gateway import Declined, Gateway, Gone, Later, Route, utf16
from websocket import Closed

EPOCH = 1420070400000                          # reference.mdx, "Snowflakes"
GUILDS, IN_GUILDS, IN_PRIVATE, CONTENT = 1 << 0, 1 << 9, 1 << 12, 1 << 15
OVER = {4004: "it doesn't take the token", 4010: "wrong shard", 4011: "it wants shards, which this can't do", 4012: "it doesn't speak version 10 any more",
        4013: "wrong intents", 4014: "`overhear yes` needs the Message Content Intent, which is switched on in the Developer Portal"}
VOICE = 1 << 13
ALLOWED = 1 << 10 | 1 << 11 | 1 << 15 | 1 << 16 | 1 << 38      # see, send, attach, read history, send in threads


def moment(seconds): return max(0, int(seconds * 1000) - EPOCH) << 22


class Discord(Gateway):
    name, title, longest, size = "discord", "Discord", 2000, staticmethod(utf16)
    keys = {"key": "The bot's token (Developer Portal, Bot, Reset Token)"}
    has_buttons, edits, types = True, 1.5, 8.0
    agent = "DiscordBot (https://harness.invalid, 1)"     # reference.mdx, "User Agent": without one like this it may be blocked

    def __init__(self, home=None):
        super().__init__(home)
        self.me, self.roles, self.places, self.rooms = "", set(self.notes.get("roles", [])), {}, {}
        self.fresh, self.saved, self.waiting = False, 0, set()
        # seq is what the worker is done with, so after a crash Discord says the rest again.
        # If it ended while it looked for what it had missed, only a new session begins that again.
        self.session = {"id": "", "url": "", "seq": None, **({} if self.notes.get("gap") else self.notes.part("session"))}

    def routes(self, given): return [Route("discord", self.here.setting("service", "https://discord.com"), "Authorization: Bot", "key")]
    def api(self, method, path, body=None, **how): return self.call(method, f"/discord/api/v10{path}", body, kind=how.pop("kind", f"{method} {'/'.join(path.split('?')[0].split('/')[:4])}"), **how)

    def told(self, kind, status, got):
        """topics/rate-limits.mdx, "Header Format"."""
        try: wait = float(got.get("x-ratelimit-reset-after") or got.get("retry-after") or 0)
        except ValueError: return
        if got.get("x-ratelimit-global"): self.pace.slow("", wait)
        elif got.get("x-ratelimit-remaining") == "0": self.pace.slow(kind, wait)

    def check(self):
        me = self.api("GET", "/users/@me")
        # From now on nothing gets lost, even if this is only started tomorrow.
        if not self.notes.get("last"): self.notes["last"] = str(moment(time.time())); self.notes.save()
        return f"signed in as {me['username']}. To have it on a server, open https://discord.com/oauth2/authorize?client_id={me['id']}&scope=bot&permissions={ALLOWED}"

    # Hearing.

    def listen(self):
        s, resume = self.session, bool(self.session["id"])
        if not resume:
            g = self.api("GET", "/gateway/bot"); left = g.get("session_start_limit", {})
            # Past this limit Discord takes the token away from everybody.
            if left.get("remaining") == 0: raise Later("Discord allows no new session yet", left.get("reset_after", 60_000) / 1000)
            s["url"] = g["url"]
        try: ws = self.socket(s["url"].rstrip("/") + "/?v=10&encoding=json", [".discord.gg"])
        except ConnectionError:
            # events/gateway.mdx, "Disconnecting": if that fails, begin anew.
            if resume: self.forget()
            raise
        with ws:
            beat = answered = None
            try:
                while True:
                    now = time.monotonic()
                    if beat is not None and now >= beat:
                        if not answered: ws.close(4000); raise Later("Discord fell silent")
                        ws.send(json.dumps({"op": 1, "d": s["seq"]})); beat, answered = now + every, False
                    text = ws.receive(60 if beat is None else max(0, beat - now))
                    if text is None:
                        if beat is None: raise Later("Discord says nothing")
                        continue
                    got = json.loads(text); op, d = got["op"], got.get("d")
                    if op == 10:
                        every = d["heartbeat_interval"] / 1000; beat, answered = time.monotonic() + every * random.random(), True
                        token = open(self.folder + "/key", encoding="utf-8").read().strip()
                        intents = GUILDS | IN_GUILDS | IN_PRIVATE | (CONTENT if self.here.setting("overhear", "no") == "yes" else 0)
                        ws.send(json.dumps({"op": 6, "d": {"token": token, "session_id": s["id"], "seq": s["seq"]}} if resume else
                                           {"op": 2, "d": {"token": token, "intents": intents, "properties": {"os": "linux", "browser": "harness", "device": "harness"}}}))
                    elif op == 1: ws.send(json.dumps({"op": 1, "d": s["seq"]}))
                    elif op == 11: answered = True
                    elif op == 7: ws.close(4000); return
                    elif op == 9:
                        if not d: self.forget(); time.sleep(random.uniform(1, 5))       # gateway-events.mdx, "Invalid Session"
                        ws.close(4000); return
                    elif op == 0:
                        if got["t"] == "READY": s.update(id=d["session_id"], url=d["resume_gateway_url"], seq=got["s"])
                        # A press has to be answered within 3 seconds, however much else there is to do.
                        if got["t"] == "INTERACTION_CREATE": threading.Thread(target=self.pressed, args=(d,), daemon=True).start()
                        s["seq"] = got["s"]; self.later(self.take, got["t"], d, dict(s))
            except Closed as e:
                if e.code in OVER: self.forget(); raise Later(f"Discord ended it: {OVER[e.code]}", 300) from None
                if e.code in (1000, 1001, 4007, 4009): self.forget()
                raise

    def who_am_i(self):
        if not self.me: self.me = self.api("GET", "/users/@me")["id"]
        return self.me

    def forget(self): self.session.update(id="", url="", seq=None)

    def take(self, what, d, s):
        if what == "READY": self.me = d["user"]["id"]; self.places.clear(); self.begin({g["id"] for g in d.get("guilds", [])})
        elif what == "GUILD_CREATE":
            self.roles |= {r["id"] for r in d.get("roles", []) if (r.get("tags") or {}).get("bot_id") == self.who_am_i()}; self.notes["roles"] = sorted(self.roles)
            for c in [*d.get("channels", []), *d.get("threads", [])]:
                self.places[c["id"]] = {"name": c.get("name", ""), "type": c["type"], "parent": c.get("parent_id"), "in": d.get("name", "")}
                if d["id"] in self.waiting and int(c.get("last_message_id") or 0) > self.notes["gap"]: self.catch_up(c["id"], d["id"])
            self.waiting.discard(d["id"])
            if self.notes.get("gap") and not self.waiting: self.notes["gap"] = 0; self.fresh = True
        elif what in ("CHANNEL_CREATE", "CHANNEL_UPDATE", "THREAD_CREATE", "THREAD_UPDATE"):
            self.places[d["id"]] = {"name": d.get("name", ""), "type": d["type"], "parent": d.get("parent_id"), "in": self.places.get(d["id"], {}).get("in", "")}
        elif what == "MESSAGE_CREATE": self.message(d)
        # What nobody reads isn't worth a write each time. It comes again after a crash, and is left again.
        if self.fresh or what in ("READY", "RESUMED") or time.time() - self.saved > 60: self.fresh, self.saved = False, time.time(); self.notes["session"] = s; self.notes.save()

    def begin(self, guilds):
        """A new session, so nobody says again what came while there was none. Discord keeps that, and we ask for it."""
        last = int(self.notes.get("last", 0))
        # A minute more, because events may come in another order than they happened. What is known already counts once.
        self.notes["gap"] = self.notes.get("gap") or max(0, last - (60_000 << 22)); self.waiting = guilds if last else set()
        if not last: self.notes["last"] = str(moment(time.time())); self.notes["gap"] = 0; return
        for account in list(self.people.look().all):
            there, _, user = account.partition(":")
            if there == self.name and user.isdigit():
                try: self.catch_up(self.room(user), None)
                except Declined: pass
        if not guilds: self.notes["gap"] = 0

    def catch_up(self, channel, guild):
        after = self.notes["gap"]
        while True:
            try: some = self.api("GET", f"/channels/{channel}/messages", query={"after": after, "limit": 100})
            except Declined: return         # Not everything on a server is for the bot to read.
            for m in sorted(some, key=lambda m: int(m["id"])): self.message({**m, **({"guild_id": guild} if guild else {})})
            if len(some) < 100: return
            after = max(int(m["id"]) for m in some)

    def place(self, id):
        if id not in self.places:
            c = self.api("GET", f"/channels/{id}"); self.places[id] = {"name": c.get("name", ""), "type": c["type"], "parent": c.get("parent_id"), "in": self.api("GET", f"/guilds/{c['guild_id']}")["name"] if c.get("guild_id") else ""}
        return self.places[id]

    def message(self, m):
        a, guild, me = m["author"], m.get("guild_id"), self.who_am_i()
        # Bots that answer each other never stop. 0 is a message and 19 a reply; the others are things like a new member.
        if a["id"] == me or a.get("bot") or m.get("webhook_id") or m.get("type", 0) not in (0, 19): return
        meant = not guild or any(u["id"] == me for u in m.get("mentions", [])) or bool(self.roles & set(m.get("mention_roles", []))) \
            or ((m.get("referenced_message") or {}).get("author") or {}).get("id") == me
        if not meant and self.here.setting("overhear", "no") != "yes": return
        names, text, at, title = {u["id"]: u.get("global_name") or u["username"] for u in m.get("mentions", [])}, m.get("content", ""), "", ""
        text = re.sub(rf"^\s*<@!?{me}>[,:]?\s*", "", text)
        text = re.sub(r"<@!?(\d+)>", lambda x: self.called(x[1], names.get(x[1])), text)
        if guild:
            # Anybody can open a thread and call it what they like, so it goes by the channel that it is in.
            p = self.place(m["channel_id"]); of = self.place(p["parent"]) if p["type"] in (10, 11, 12) and p["parent"] else p; title = f"#{of['name']}" + (f" on {p['in']}" if p["in"] else "")
            at = f"c.{p['parent']}/{m['channel_id']}" if p["type"] in (10, 11, 12) and p["parent"] else f"c.{m['channel_id']}"
        else: self.rooms[a["id"]] = m["channel_id"]
        spoken = bool(m.get("flags", 0) & VOICE) and not m.get("message_snapshots")      # What is passed on is in a snapshot.
        files = [(f["filename"], f["size"], lambda path, url=f["url"]: self.fetch(path, url, ("cdn.discordapp.com", "media.discordapp.net")), spoken) for f in m.get("attachments", [])]
        self.heard(a["id"], m["id"], text, name=a.get("global_name") or a["username"], at=at, title=title, private=not guild, meant=meant, files=files)
        self.notes["last"] = str(max(int(m["id"]), int(self.notes.get("last", 0)))); self.fresh = True

    def pressed(self, d):
        code = re.fullmatch(r"(yes|no) (\d{6})", (d.get("data") or {}).get("custom_id", ""))
        if d.get("type") != 3 or not code: return
        who, m = (d.get("member") or d)["user"]["id"], d["message"]
        said, text = self.decide(who, code[2], code[1] == "yes") if self.welcome(who) else ("Only my owner can allow that.", None)
        body = {"type": 7, "data": self.body(text, components=[])} if text else {"type": 4, "data": self.body(said, flags=1 << 6)}      # 64: only they see it
        try: self.api("POST", f"/interactions/{d['id']}/{d['token']}/callback", body, kind="interactions")
        except (Later, Declined) as e:
            # It took longer than 3 seconds, or was said again after a restart. What was decided holds, so show that.
            if text:
                try: self.api("PATCH", f"/channels/{d['channel_id']}/messages/{m['id']}", self.body(text, components=[]))
                except (Later, Declined): self.warn(f"the buttons are still there: {e}")

    # Speaking.

    def room(self, to):
        if to.startswith("c."): return to[2:].split("/")[-1]
        if to not in self.rooms: self.rooms[to] = self.api("POST", "/users/@me/channels", {"recipient_id": to})["id"]
        return self.rooms[to]

    # Nobody is called by what an agent says, and links don't open: a preview would fetch an address that has who knows what in it.
    def body(self, text, **more): return {"content": text, "allowed_mentions": {"parse": []}, "flags": 1 << 2 | more.pop("flags", 0), **more}

    def there(self, room, to, id, since, is_it):
        """Whether it was taken before we knew. It is ours, was said since, and we don't know of it: what was sent here goes one after the other."""
        last, whose = self.notes.part("mine").get(to, ("0", ""))
        if whose == id: return last
        after = max(moment(since - 60), int(last))
        try: some = self.api("GET", f"/channels/{room}/messages", query={"after": after, "limit": 100})
        except Declined: return ""
        # The oldest: a later one that reads the same can't be ours, since nothing was sent after it.
        found = sorted((int(m["id"]) for m in some if m["author"]["id"] == self.who_am_i() and is_it(m))); return str(found[0]) if found else ""

    def put(self, to, body, id, again, since, is_it, file=None):
        room = self.room(to); ref = self.there(room, to, id, since, is_it) if again else ""
        if not ref:
            # Within a few minutes the same nonce gives the same message. After that only the look above helps.
            body.update(nonce=hashlib.sha256(id.encode()).hexdigest()[:24], enforce_nonce=True); how = {}
            if file:
                edge = secrets.token_hex(16); how = {"headers": {"Content-Type": f"multipart/form-data; boundary={edge}"}, "timeout": 120}
                name = re.sub(r"[^\w.() -]", "_", file["name"], flags=re.A)[:100] or "file"; body["attachments"] = [{"id": 0, "filename": name}]
                with open(file['path'], "rb") as f: data = f.read()
                body = (f"--{edge}\r\nContent-Disposition: form-data; name=\"payload_json\"\r\nContent-Type: application/json\r\n\r\n{json.dumps(body)}\r\n--{edge}\r\n"
                        f"Content-Disposition: form-data; name=\"files[0]\"; filename=\"{name}\"\r\nContent-Type: application/octet-stream\r\n\r\n").encode() + data + f"\r\n--{edge}--\r\n".encode()
            ref = self.api("POST", f"/channels/{room}/messages", body, **how)["id"]
        self.notes.put("mine", to, (ref, id)); return ref

    def post(self, to, text, id, again, since, code=None):
        buttons = {"components": [{"type": 1, "components": [{"type": 2, "style": 3, "label": "Yes", "custom_id": f"yes {code}"}, {"type": 2, "style": 4, "label": "No", "custom_id": f"no {code}"}]}]} if code else {}
        return self.put(to, self.body(text, **buttons), id, again, since, lambda m: m.get("content", "").strip() == text.strip())

    def upload(self, to, file, id, again, since):
        self.put(to, self.body(""), id, again, since, lambda m: any(a["size"] == file["size"] for a in m.get("attachments", [])), file)

    def edit(self, to, ref, text, id):
        try: self.api("PATCH", f"/channels/{self.room(to)}/messages/{ref}", self.body(text))
        except Declined as e: raise Gone if e.code == "10008" else e

    def delete(self, to, ref, id):
        try: self.api("DELETE", f"/channels/{self.room(to)}/messages/{ref}")
        except Declined as e: raise Gone if e.code == "10008" else e

    def typing(self, to): self.api("POST", f"/channels/{self.room(to)}/typing")


if __name__ == "__main__": Discord.main()
