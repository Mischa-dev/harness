"""Matrix, without end-to-end encryption: what is said in an encrypted room can't be read here, and it says so there. Never
tried with a real server: it is built from the specification and tested with `pretend_matrix.py`.

What is said here about Matrix is from https://github.com/matrix-org/matrix-spec at a54c00c461d4d116d1e09355b7d37e7fef2d03c2, read on
2026-12-26: content/client-server-api/_index.md and modules/{instant_messaging,event_replacements,threading}.md, data/api/client-server/
{sync,room_send,message_pagination,content-repo,authed-content-repo}.yaml and content/appendices.md.

`@ada:example.org` is `matrix:ada@example.org`, and `!abc:example.org` is `matrix:+room.abc+3aexample.org`. What an address can't
have is a `+` and two hex digits. A thread is the room, `/` and the event it began with.
"""
import hashlib, html, json, re, time, urllib.parse
from gateway import Declined, Gateway, Gone, Later, Route, ask

WAIT = 50                # How long the server may keep a question open until something happens, in seconds.
FORGETS = 600            # The specification doesn't say how long a server knows a transaction. After so long, look.


def coded(id): return re.sub(r"[^A-Za-z0-9._-]", lambda c: "".join(f"+{b:02x}" for b in c[0].encode()), id)
def decoded(id): return re.sub(r"(?:\+[0-9a-f]{2})+", lambda m: bytes.fromhex(m[0].replace("+", "")).decode("utf-8", "replace"), id)
def account(user): local, _, server = user[1:].partition(":"); return f"{coded(local)}@{coded(server)}"
def user_of(account): local, _, server = account.partition("@"); return f"@{decoded(local)}:{decoded(server)}"
def place(room): return "+room." + coded(room[1:])


class Matrix(Gateway):
    # An event may have 65,536 bytes, and one that changes another has the words twice.
    name, title, longest, size = "matrix", "Matrix", 12_000, staticmethod(lambda text: len(text.encode("utf-8", "replace")))
    keys = {"key": "The access token"}
    edits, types = 3.0, 10.0

    def __init__(self, home=None): super().__init__(home); self.me, self.my_name, self.rooms, self.of = self.notes.get("me", ""), self.notes.get("my_name", ""), {}, self.notes.part("of")

    def ask_more(self, given):
        if not self.here.setting("service"):
            where = ask("The address of your homeserver, such as https://matrix.example.org:", False).rstrip("/")
            with open(self.folder + "/settings", "a") as f: f.write(f"to {self.here.agent()}\nservice {where}\n")
        who = ask("The bot's name there, such as ada (or nothing, if you have an access token):", False)
        if not who: return
        where, word = self.here.setting("service"), ask("Its password, which isn't kept")
        said = json.dumps({"type": "m.login.password", "identifier": {"type": "m.id.user", "user": who}, "password": word, "initial_device_display_name": "harness"}).encode()
        try: given["key"] = json.loads(self.direct(where + "/_matrix/client/v3/login", (urllib.parse.urlsplit(where).hostname,), said))["access_token"]
        except (Later, Declined) as e: raise SystemExit(f"{e}. Nothing was changed.") from None

    def routes(self, given): return [Route("matrix", self.here.setting("service"), "Authorization: Bearer", "key")]
    def api(self, method, path, body=None, **how): return self.call(method, f"/matrix/_matrix/client/v3{path}", body, **how)
    def why(self, said): return said.get("errcode", ""), said.get("error", "")

    def check(self):
        self.me = self.api("GET", "/account/whoami")["user_id"]
        try: self.my_name = self.api("GET", f"/profile/{self.me}/displayname").get("displayname", "")
        except Declined: pass
        self.notes.update(me=self.me, my_name=self.my_name)
        # From now on nothing gets lost, even if this is only started tomorrow.
        if not self.notes.get("since"): self.first()
        self.notes.save(); return f"signed in as {self.me}"

    def first(self): got = self.sync("", 0); self.invited(got); self.notes["since"] = got["next_batch"]

    # Hearing.

    KINDS = ["m.room.message", "m.room.encrypted", "m.room.member", "m.room.name"]
    def sync(self, since, wait):
        some = {"presence": {"types": []}, "account_data": {"types": []}, "room": {"account_data": {"types": []}, "ephemeral": {"types": []}, "state": {"types": ["m.room.member", "m.room.name"], "lazy_load_members": True}, "timeline": {"types": self.KINDS, "limit": 50}}}
        return self.api("GET", "/sync", query={"filter": json.dumps(some), "timeout": wait * 1000, **({"since": since} if since else {})}, timeout=wait + 40)

    def listen(self):
        if not self.me: self.check()
        if not self.notes.get("since"): self.first()
        since = self.notes["since"]
        while True:
            got = self.sync(since, 5 if self.notes.part("invited") else WAIT)
            self.later(self.invited, got)
            for room, r in got.get("rooms", {}).get("join", {}).items():
                t = r.get("timeline", {})
                if t.get("limited"): self.later(self.between, room, since, t.get("prev_batch"))
                for e in [*r.get("state", {}).get("events", []), *t.get("events", [])]: self.later(self.take, room, e)
            since = got["next_batch"]; self.later(self.reached, since)
            self.todo.join()      # There is no hurry: the server keeps what comes, and this way it is never far ahead.

    def reached(self, since):
        if since != self.notes.get("since"): self.notes["since"] = since; self.notes.save()

    def between(self, room, since, at):
        """What didn't fit. Newest first, so it is turned around."""
        found = []
        while at:
            got = self.api("GET", f"/rooms/{room}/messages", query={"dir": "b", "from": at, "to": since, "limit": 100, "filter": json.dumps({"types": self.KINDS})})
            found += got.get("chunk", []); at = got.get("end") if got.get("chunk") else None
        for e in reversed(found): self.take(room, e)

    def invited(self, got):
        """It only goes where somebody asks it to whom it reads, or where a number may be said. For an hour it waits for that."""
        asked = self.notes.part("invited")
        for room, r in got.get("rooms", {}).get("invite", {}).items():
            for e in r.get("invite_state", {}).get("events", []):
                if e.get("type") == "m.room.member" and e.get("state_key") == self.me: self.notes.put("invited", room, (e["sender"], time.time()), 100)
        for room, (by, at) in list(asked.items()):
            if time.time() - at > 3600: self.notes.put("invited", room, None)
            elif self.welcome(account(by)) or self.is_pairing():
                try: self.api("POST", f"/rooms/{room}/join", {})
                except Declined as e: self.warn(f"{by} asked it into a room, and that didn't work: {e}")
                self.notes.put("invited", room, None)

    def there(self, room):
        """Who is in a room, by what they are called, and the room's own name."""
        if room not in self.rooms:
            who = {id: (about or {}).get("display_name") or id for id, about in self.api("GET", f"/rooms/{room}/joined_members")["joined"].items()}
            try: name = self.api("GET", f"/rooms/{room}/state/m.room.name").get("name") or "a room"
            except Declined: name = "a room"
            self.rooms[room] = (who, name)
        return self.rooms[room]

    def take(self, room, e):
        what, by, c = e.get("type"), e.get("sender", ""), e.get("content") or {}
        if what in ("m.room.member", "m.room.name"): self.rooms.pop(room, None); return
        if by == self.me or not by.startswith("@"): return
        who = account(by)
        if any(len(p) > 100 for p in (who, place(room))): return self.warn("an address of more than 100 letters can't be used")
        if not self.welcome(who) and not self.is_pairing(): return
        everybody, name = self.there(room); private = len(everybody) <= 2
        if what == "m.room.encrypted":
            if self.is_known(who) and room not in self.notes.part("told"):
                self.notes.put("told", room, 1); self.say_in(room, {"msgtype": "m.notice", "m.mentions": {}, "body": "This room is encrypted, and I can't read that. Please make one without encryption, and invite me there."}, f"told-{room}")
            return
        if what != "m.room.message" or c.get("msgtype") not in ("m.text", "m.emote", "m.image", "m.file", "m.audio", "m.video"): return      # `m.notice` is from other bots, which nobody should answer
        about = c.get("m.relates_to") or {}
        if about.get("rel_type") == "m.replace": return
        text = c.get("body") or ""
        # Older apps say again what they reply to.
        if about.get("m.in_reply_to") and text.startswith("> "): text = re.sub(r"\A(?:> .*\n)+\n?", "", text)
        mine = (self.me, *([self.my_name] if self.my_name else []))
        meant = private or (self.me in (c["m.mentions"].get("user_ids") or []) if isinstance(c.get("m.mentions"), dict) else any(n in text for n in mine))
        # An app writes what they call themselves into the words, and says beside it who that is.
        called = {html.unescape(name): urllib.parse.unquote(id) for id, name in re.findall(r'<a href="https://matrix\.to/#/([^"?/]+)[^"]*">([^<]+)</a>', str(c.get("formatted_body") or ""))}
        for id in (c["m.mentions"].get("user_ids") or []) if isinstance(c.get("m.mentions"), dict) else (): called.setdefault(everybody.get(id, ""), id)
        for name, id in called.items():
            if name.strip("@ ") and id.startswith("@") and id != self.me: text = re.sub(rf"(?<!\w){re.escape(name)}(?!\w)", lambda _, to=self.called(account(id), name).removeprefix("" if name[0] == "@" else "@"): to, text)
        for n in mine: text = re.sub(rf"\A\s*@?{re.escape(n)}[:,]?\s+", "", text)
        files = []
        if c.get("msgtype") not in ("m.text", "m.emote") and str(c.get("url", "")).startswith("mxc://"):
            file = c.get("filename") or c.get("body") or "file"
            if text == file: text = ""
            files = [(file.rsplit("/", 1)[-1], int((c.get("info") or {}).get("size") or 0), lambda path: self.get(path, c["url"][6:]))]
        if private and self.of.get(who) != room: self.notes.put("of", who, room)
        at = "" if private else place(room) + ("/" + coded(about["event_id"][1:]) if about.get("rel_type") == "m.thread" and about.get("event_id") else "")
        # `team` is for the people of this server.
        self.heard(who, e["event_id"], text, name=everybody.get(by, by), at=at, title="" if private else name, private=private, meant=meant, outside=by.partition(":")[2] != self.me.partition(":")[2], files=files)

    def get(self, path, media):
        try: self.save(path, f"/matrix/_matrix/client/v1/media/download/{media}")
        except Declined as e:      # before version 1.11
            if e.code != "M_UNRECOGNIZED": raise
            self.save(path, f"/matrix/_matrix/media/v3/download/{media}")

    # Speaking.

    def room(self, to):
        if to.startswith("+room."): return "!" + decoded(to[6:].split("/")[0])
        if to not in self.of or not self.is_private(self.of[to], user_of(to)): self.notes.put("of", to, self.api("POST", "/createRoom", {"is_direct": True, "invite": [user_of(to)], "preset": "trusted_private_chat"})["room_id"])
        return self.of[to]

    def is_private(self, room, user):
        """Whether nobody else is there now. A room can fill up, so the server is asked each time before something is said for one alone."""
        try: return set(self.api("GET", f"/rooms/{room}/joined_members")["joined"]) <= {self.me, user}
        except Declined: return False

    def say_in(self, room, content, id, what="send/m.room.message"):
        """The same transaction is the same event, however often it is sent. That is the whole protection against saying it twice."""
        return self.api("PUT", f"/rooms/{room}/{what}/{hashlib.sha256(id.encode()).hexdigest()[:32]}", content, kind="send")["event_id"]

    def put(self, to, content, id, again, since):
        room, thread = self.room(to), to.partition("/")[2]; content["m.mentions"] = {}      # So nobody's phone rings because of a name in it.
        if thread: root = "$" + decoded(thread); content["m.relates_to"] = {"rel_type": "m.thread", "event_id": root, "is_falling_back": True, "m.in_reply_to": {"event_id": root}}
        return again and time.time() - since > FORGETS and self.said_before(room, id, since) or f"{room} {self.say_in(room, content, id)}"

    def said_before(self, room, id, since):
        """An event tells the one who sent it, and nobody else, which transaction it came with."""
        at, one = "", hashlib.sha256(id.encode()).hexdigest()[:32]
        while True:
            got = self.api("GET", f"/rooms/{room}/messages", query={"dir": "b", "limit": 100, **({"from": at} if at else {})})
            for e in got.get("chunk", []):
                if (e.get("unsigned") or {}).get("transaction_id") == one: return f"{room} {e['event_id']}"
                if e.get("origin_server_ts", 0) < (since - 60) * 1000: return ""
            at = got.get("end")
            if not at or not got.get("chunk"): return ""

    def post(self, to, text, id, again, since, code=None): return self.put(to, {"msgtype": "m.text", "body": text}, id, again, since)

    def edit(self, to, ref, text, id):
        room, _, event = ref.rpartition(" ")
        if room != self.room(to): raise Gone
        self.say_in(room, {"msgtype": "m.text", "body": "* " + text, "m.mentions": {}, "m.new_content": {"msgtype": "m.text", "body": text, "m.mentions": {}}, "m.relates_to": {"rel_type": "m.replace", "event_id": event}}, id)

    def delete(self, to, ref, id): room, _, event = ref.rpartition(" "); self.say_in(room or self.room(to), {}, id, f"redact/{event}")

    def upload(self, to, file, id, again, since):
        with open(file["path"], "rb") as f: data = f.read()
        kind = file["type"] if re.fullmatch(r"[\w.+-]+/[\w.+-]+", file["type"]) else "application/octet-stream"
        url = self.call("POST", "/matrix/_matrix/media/v3/upload", data, query={"filename": file["name"]}, headers={"Content-Type": kind}, timeout=120)["content_uri"]
        self.put(to, {"msgtype": "m.image" if kind.startswith("image/") else "m.file", "body": file["name"], "filename": file["name"], "url": url, "info": {"mimetype": kind, "size": len(data)}}, id, again, since)

    def typing(self, to): self.api("PUT", f"/rooms/{self.room(to)}/typing/{self.me}", {"typing": True, "timeout": 15_000})


if __name__ == "__main__": Matrix.main()
