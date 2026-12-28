"""Slack, over Socket Mode. Never tried with the real one: it is built from what is written about it, and tested with `pretend_slack.py`.

docs.slack.dev couldn't be reached from where this was written. On 2026-12-26 it was read at second hand:
  slackapi/python-slack-sdk at 555d2d6ac02fcd999a766910cdf38d09f75fa18d   slack_sdk/web/client.py, slack_sdk/socket_mode/builtin/client.py
  slackapi/node-slack-sdk at d1ef38fe73a2080506bfab7adb8753aae8ff7d60     packages/socket-mode/src/SocketModeClient.ts, packages/web-api
  slackapi/slack-api-specs, web-api/slack_web_openapi_v2.json             archived, so old
and what a web search quotes of the pages Socket Mode, Events API, Rate limits, chat.postMessage and conversations.history.

An account is `slack:U…`, a channel `slack:C…`, and a thread `slack:C…/1700000000.000100`.
"""
import json, os, re, threading, time, urllib.parse
from gateway import Declined, Gateway, Gone, Later, Route, pieces_of
from websocket import Closed

QUIET = 60      # After so many seconds without a word, ask whether anybody is there.
KEY = {"invalid_auth", "not_authed", "account_inactive", "token_revoked", "token_expired"}
SOON = {"internal_error", "fatal_error", "service_unavailable", "request_timeout", "ratelimited", "rate_limited"}


def escaped(text): return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


class Slack(Gateway):
    name, title, longest, size = "slack", "Slack", 3900, staticmethod(lambda text: len(escaped(text)))     # 4,000 is what is advised, and 40,000 where it is cut off
    keys = {"bot": "The bot's token (OAuth & Permissions, xoxb-…)", "app": "The app's token (Basic Information, App-Level Tokens, connections:write, xapp-…)"}
    has_buttons, edits = True, 2.0

    def __init__(self, home=None): super().__init__(home); self.rooms, self.known, self.titles = {}, {}, {}

    def routes(self, given):
        test = self.here.setting("service")
        return [Route("slack", (test or "https://slack.com") + "/api", "Authorization: Bearer", "bot"), Route("slack-app", (test or "https://slack.com") + "/api", "Authorization: Bearer", "app"),
                Route("slack-files", test + "/files" if test else "https://files.slack.com", "Authorization: Bearer", "bot")]

    def api(self, method, route="slack", kind="", **given):
        """Not every method takes JSON, but all take a form."""
        form = {k: v if isinstance(v, str) else json.dumps(v) for k, v in given.items() if v is not None}
        got = self.call("POST", f"/{route}/{method}", urllib.parse.urlencode(form).encode(), kind=f"{method} {kind}", headers={"Content-Type": "application/x-www-form-urlencoded"})
        if got.get("ok"): return got
        e = str(got.get("error", ""))
        if e in SOON: raise Later(f"Slack answered {e}")
        if e in KEY: raise Later("Slack doesn't take the key. Put in another with `setup`", 60)
        raise Declined(200, e, f"needs {got['needed']}" if got.get("needed") else "")

    def check(self):
        me = self.api("auth.test"); self.api("apps.connections.open", "slack-app")
        self.notes.update(me=me["user_id"], team=me["team_id"], born=self.notes.get("born") or f"{time.time():.6f}"); self.notes.save()
        return f"signed in as {me.get('user', me['user_id'])} at {me.get('team', me['team_id'])}. Invite it to a channel with /invite"

    # Hearing.

    def listen(self):
        with self.socket(self.api("apps.connections.open", "slack-app")["url"], [".slack.com"]) as ws:
            asked = False
            while True:
                text = ws.receive(10 if asked else QUIET)
                if text is None:
                    if asked and ws.pongs == pongs: raise Later("Slack fell silent")
                    if not asked: pongs = ws.pongs; ws.ping()
                    asked = not asked; continue
                asked = False; got = json.loads(text); what = got.get("type")
                if what == "hello": self.later(self.catch_up)
                # It says so some seconds before, and does it every few hours anyway.
                elif what == "disconnect": return
                elif what == "events_api": self.later(self.take, got["payload"], lambda id=got["envelope_id"]: ack(ws, id))
                elif what == "interactive": threading.Thread(target=self.pressed, args=(got["payload"], lambda id=got["envelope_id"]: ack(ws, id)), daemon=True).start()
                elif "envelope_id" in got: ack(ws, got["envelope_id"])

    def take(self, payload, ack):
        if payload.get("event", {}).get("type") in ("message", "app_mention"): self.message(payload["event"])
        # Only now, when it is on our disk. If this doesn't reach Slack, it sends it once more, and that counts once.
        ack()

    def catch_up(self):
        """What was said while nobody was here. Slack tries again for a while, but not for ever."""
        places = [a.split(":", 1)[1] for a in list(self.people.look().all) if a.startswith("slack:")]
        for p in places:
            try:
                room = self.room(p); after = float(self.notes.part("seen").get(room) or self.notes.get("born") or time.time()) - 60; more = ""
                some = []
                while True:
                    got = self.api("conversations.history", channel=room, oldest=f"{after:.6f}", limit="200", cursor=more or None); some += got.get("messages", [])
                    more = (got.get("response_metadata") or {}).get("next_cursor", "")
                    if not more: break
                for m in sorted(some, key=lambda m: float(m["ts"])): self.message({**m, "channel": room})
            except Declined: continue      # It isn't in there.

    def person(self, id):
        if id not in self.known or time.time() - self.known[id]["at"] > 3600:
            try: u = self.api("users.info", user=id)["user"]
            except Declined: u = {"is_stranger": True}
            p = u.get("profile") or {}
            self.known[id] = {"at": time.time(), "bot": bool(u.get("is_bot")), "name": p.get("display_name") or p.get("real_name") or u.get("name") or id,
                              # Guests, and people of another company in a shared channel. If it can't be told, they are.
                              "outside": bool(u.get("is_stranger") or u.get("is_restricted") or u.get("is_ultra_restricted")) or u.get("team_id") != self.notes.get("team")}
        return self.known[id]

    def titled(self, room):
        if room not in self.titles:
            try: self.titles[room] = "#" + self.api("conversations.info", channel=room)["channel"].get("name", room)
            except Declined: self.titles[room] = "a channel"
        return self.titles[room]

    def plain(self, text):
        """docs.slack.dev, "Formatting text": `<@U1>`, `<#C1|name>`, `<!here>` and `<address|words>`."""
        def one(x):
            what, _, label = x[1].partition("|")
            if what[0] == "@": return self.called(what[1:], label or self.person(what[1:])["name"])
            if what[0] == "#": return "#" + (label or what[1:])
            if what[0] == "!": return "@" + (label or what[1:]).lstrip("@")
            return what if not label or label in what else f"{label} ({what})"
        text = re.sub(rf"^\s*<@{self.notes.get('me')}(\|[^>]*)?>[,:]?\s*", "", text)
        return re.sub(r"<([^<>]+)>", one, text).replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")

    def message(self, m):
        who, room, me = m.get("user", ""), m["channel"], self.notes.get("me")
        if not who or who == me or m.get("bot_id") or m.get("subtype") not in (None, "file_share", "thread_broadcast"): return
        private = room.startswith("D"); meant = private or f"<@{me}" in m.get("text", "")
        # Before anything is asked about them: most of what is said in a channel is for nobody here.
        if not self.welcome(who) and not self.is_pairing() or not meant and self.here.setting("overhear", "no") != "yes": return
        p = self.person(who)
        if p["bot"]: return
        if private: self.rooms[who] = room
        at = "" if private else room + (f"/{m['thread_ts']}" if m.get("thread_ts") else "")
        files = [(f.get("name") or f["id"], f.get("size", 0), lambda path, f=f: self.get(path, f), f.get("subtype") == "slack_audio" and f.get("user") == who) for f in m.get("files", [])]
        self.heard(who, f"{room}-{m['ts']}", self.plain(m.get("text", "")), name=p["name"], at=at, title="" if private else self.titled(room), private=private, meant=meant, outside=p["outside"], files=files)
        if float(m["ts"]) > float(self.notes.part("seen").get(room, 0)): self.saw(room, m["ts"])

    def get(self, path, f):
        if f.get("file_access") == "check_file_info": f = self.api("files.info", file=f["id"])["file"]
        u = urllib.parse.urlsplit(f.get("url_private_download") or f.get("url_private") or "")
        if not (u.hostname == "files.slack.com" or self.is_stand_in()): raise Declined(0, "", "it is somewhere else")
        self.save(path, "/slack-files" + u.path.removeprefix("/files" if self.is_stand_in() else ""))
        # Without the scope `files:read` it gives the page to sign in, and says that this is fine.
        if f.get("size") and os.path.getsize(path) != f["size"]: raise Declined(200, "", "it gave something else. Does the app have files:read?")

    def pressed(self, d, ack):
        """A press that isn't taken within 3 seconds shows a warning, so this isn't in line with the rest."""
        a = (d.get("actions") or [{}])[0]; code = re.fullmatch(r"(yes|no) (\d{6})", a.get("value") or "")
        if d.get("type") != "block_actions" or not code: return ack()
        who, room, ts = d["user"]["id"], d["channel"]["id"], d["message"]["ts"]
        said, text = self.decide(who, code[2], code[1] == "yes") if self.welcome(who) else ("Only my owner can allow that.", None)
        ack()
        try:
            if text: self.api("chat.update", kind=room, channel=room, ts=ts, text=escaped(text), blocks=[])
            else: self.api("chat.postEphemeral", kind=room, channel=room, user=who, text=escaped(said))
        except (Later, Declined) as e: self.warn(f"they weren't told: {e}")

    # Speaking.

    def room(self, to):
        """The conversation of a place, or the one with a person."""
        if to[0] in "CDG": return to.split("/")[0]
        if to not in self.rooms: self.rooms[to] = self.api("conversations.open", users=to)["channel"]["id"]
        return self.rooms[to]

    def there(self, room, thread, id, since):
        """Whether it was taken before we knew: each message says which one it is, where only apps look."""
        after, more = f"{since - 60:.6f}", ""
        while True:
            got = self.api("conversations.replies" if thread else "conversations.history", channel=room, ts=thread or None, oldest=after, limit="200", include_all_metadata="true", cursor=more or None)
            for m in got.get("messages", []):
                if ((m.get("metadata") or {}).get("event_payload") or {}).get("id") == id: return m["ts"]
            more = (got.get("response_metadata") or {}).get("next_cursor", "")
            if not more: return ""

    def post(self, to, text, id, again, since, code=None):
        room, thread = self.room(to), to.partition("/")[2]
        ts = self.there(room, thread, id, since) if again else ""
        if not ts:
            # Not more than about one each second in a channel.
            blocks = [*({"type": "section", "text": {"type": "mrkdwn", "text": escaped(p)}} for p in pieces_of(text, 2900, self.size)),
                      {"type": "actions", "elements": [{"type": "button", "action_id": w, "value": f"{w} {code}", "style": s, "text": {"type": "plain_text", "text": w.capitalize()}} for w, s in (("yes", "primary"), ("no", "danger"))]}] if code else None
            ts = self.api("chat.postMessage", kind=room, channel=room, text=escaped(text), thread_ts=thread or None, blocks=blocks, unfurl_links="false", unfurl_media="false",
                          metadata={"event_type": "harness_message", "event_payload": {"id": id}})["ts"]
        return f"{room} {ts}"

    def edit(self, to, ref, text, id):
        room, ts = ref.split()
        try: self.api("chat.update", kind=room, channel=room, ts=ts, text=escaped(text))
        except Declined as e: raise Gone if e.code == "message_not_found" else e

    def delete(self, to, ref, id):
        room, ts = ref.split()
        try: self.api("chat.delete", kind=room, channel=room, ts=ts)
        except Declined as e: raise Gone if e.code == "message_not_found" else e

    def upload(self, to, file, id, again, since):
        """In three steps, and only the last one shows it. The file has a name from the first on, so we can ask what became of it."""
        room, thread, f = self.room(to), to.partition("/")[2], self.notes.part("files").get(id)
        if f:
            try: got = self.api("files.info", file=f)["file"]
            except Declined: got = {}
            if got.get("shares") or room in [*got.get("channels", []), *got.get("groups", []), *got.get("ims", [])]: return
        with open(file["path"], "rb") as o: data = o.read()
        up = self.api("files.getUploadURLExternal", filename=file["name"], length=str(len(data)))
        self.direct(up["upload_url"], ("files.slack.com",), data); self.notes.put("files", id, up["file_id"], 100)
        self.api("files.completeUploadExternal", files=[{"id": up["file_id"], "title": file["name"]}], channel_id=room, thread_ts=thread or None)


def ack(ws, id):
    try: ws.send(json.dumps({"envelope_id": id}))
    except Closed: pass


if __name__ == "__main__": Slack.main()
