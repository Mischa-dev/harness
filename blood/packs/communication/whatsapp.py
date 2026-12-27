"""WhatsApp, through Meta's own Cloud API, with a number of its own. Never through anything that pretends to be a phone: that can
cost you your account.

Never tried with the real one. developers.facebook.com couldn't be reached from where this was written, so it is built from Meta's
OpenAPI description (facebook/openapi at e96a1c9d, business-messaging-api_v23.0.yaml), and from what a web search quotes of
developers.facebook.com/documentation/business-messaging/whatsapp, both on 2026-12-26. `docs/messengers.md` has a page for each claim.
It is tested with `pretend_whatsapp.py`.

Meta has to reach this, so it needs an address of yours with TLS in front of it. An account is `whatsapp:` and the number without its
plus, or Meta's own id for somebody who hides it, such as `whatsapp:US.13491208655302741918`.
"""
import hashlib, hmac, json, os, re, secrets, shutil, threading, time, urllib.parse
from gateway import Declined, Later, Never, Route, ask, put_file, secret
from outside import DOUBT, Door, Paid, mask, signed

VERSION, GRAPH, MEDIA = "v23.0", "https://graph.facebook.com", "https://lookaside.fbsbx.com"     # Where files are is from memory.
OPEN, KEEPS = 24 * 3600 - 60, 30 * 86400        # How long after their last message somebody can be answered, and what waits is kept.
QUESTION, WAITING, REMEMBERS = 1024, 10_000, 2000     # The longest text above buttons, the most events that wait here for the harness, and how many messages it knows again.
# support/error-codes. Those that go away with time or with help, by how many seconds to wait. None of them was sent.
SOON = {"4": 60, "80007": 60, "130429": 5, "131056": 6, "131048": 600, "133016": 600, "0": 60, "190": 60, "131042": 300, "368": 600}
HINTS = {"0": "Meta doesn't take the token", "190": "the token has expired, or was taken back. Put in another with `setup`", "131042": "Meta says there is something wrong with how you pay"}
KINDS = {"image/jpeg": ("image", 5_000_000), "image/png": ("image", 5_000_000), "video/mp4": ("video", 16_000_000), "audio/ogg": ("audio", 16_000_000), "audio/mpeg": ("audio", 16_000_000), "audio/mp4": ("audio", 16_000_000)}


class WhatsApp(Paid):
    name, title, longest, types, most = "whatsapp", "WhatsApp", 4096, 20.0, 200
    keys = {"key": "The access token of a system user", "secret": "The app's secret"}

    def __init__(self, home=None):
        super().__init__(home); self.came, self.new, self.began = threading.Condition(), threading.Event(), time.time()
        self.inbox, self.patience, self.door, self.told_unsigned = self.folder + "/inbox", 8 if self.is_stand_in() else 120, None, False

    def ask_more(self, given):
        if not self.here.setting("phone"):
            phone, account = ask("The phone number's ID, which isn't the number:", False), ask("The WhatsApp Business account's ID:", False)
            if not (phone.isdigit() and account.isdigit()): raise SystemExit("Both are numbers. Nothing was changed.")
            with open(self.folder + "/settings", "a") as f: f.write(f"to {self.here.agent()}\nphone {phone}\naccount {account}\n")
        if not os.path.exists(self.folder + "/verify"): secret(self.folder + "/verify", secrets.token_hex(20) + "\n")

    def routes(self, given):
        pretend = self.here.setting("service"); return [Route("graph", pretend or GRAPH, "Authorization: Bearer", "key"), Route("media", pretend or MEDIA, "Authorization: Bearer", "key")]

    def why(self, said): e = said.get("error") or {}; return e.get("code", ""), (e.get("error_data") or {}).get("details") or e.get("message", "")

    def api(self, method, path, body=None, **how):
        """Meta says with a code of its own what is wrong, whatever the status is."""
        try: return self.call(method, f"/graph/{VERSION}/{path}", body, **how)
        except Declined as e:
            if e.code not in SOON: raise
            self.pace.slow(how.get("kind", ""), SOON[e.code]); raise Later(HINTS.get(e.code) or str(e), SOON[e.code]) from None

    def check(self):
        me = self.api("GET", self.here.setting("phone"), query={"fields": "display_phone_number,verified_name"})
        # Without this nothing ever comes, and nothing says why. Said twice it is the same.
        self.api("POST", f"{self.here.setting('account')}/subscribed_apps")
        return (f"signed in as {me.get('verified_name')}, {me.get('display_phone_number')}.\nGive Meta this as the callback URL, with your own address: https://YOUR.ADDRESS/whatsapp\n"
                f"and this as the verify token: {self._file('verify')}\nIt hears on 127.0.0.1:{self.port()}, which your address has to lead to")

    def _file(self, name): return open(f"{self.folder}/{name}", encoding="utf-8").read().strip()
    def port(self): return int(self.here.setting("port", "8794"))

    # Hearing. What Meta brings is on disk before it is told that it has arrived.

    def listen(self):
        os.makedirs(self.inbox, 0o700, exist_ok=True)
        if not self.door:
            for f in os.listdir(self.inbox):
                if not f.endswith(".json"): os.unlink(f"{self.inbox}/{f}")       # half written, so Meta wasn't told that it arrived
            self.door = Door(self.port(), self.verify, self.brought)
            # It can hear without a key, and wouldn't notice until somebody waits for an answer.
            try: self.api("GET", self.here.setting("phone"), query={"fields": "verified_name"})
            except (Later, Declined) as e: self.warn(str(e))
        wait = 1
        while True:
            self.new.clear()
            for file in sorted(f for f in os.listdir(self.inbox) if f.endswith(".json")):
                path = f"{self.inbox}/{file}"
                try:
                    with open(path, "rb") as f: got = json.loads(f.read())
                    for v in values(got): self.take(v)
                except Later as e: self.warn(f"what came waits: {e}"); time.sleep(max(wait, min(e.seconds, 60))); wait = min(wait * 2, 30); break
                except Exception as e: self.warn(f"something that came was left: {type(e).__name__}: {e}"[:200] if isinstance(e, (Declined, Never)) else f"something that came was left: {type(e).__name__}")
                os.unlink(path); wait = 1
            else:
                self.new.wait(600)
                for who in list(self.notes.part("held")): self.later(self.release, who)

    def verify(self, path, query):
        q = dict(urllib.parse.parse_qsl(query)); word = q.get("hub.challenge", "")
        if path != "/whatsapp" or q.get("hub.mode") != "subscribe" or not hmac.compare_digest(q.get("hub.verify_token", "").encode(), self._file("verify").encode()) or not re.fullmatch(r"[\w.-]{1,200}", word): return 403,
        return 200, word.encode()

    def brought(self, path, headers, raw):
        if path.partition("?")[0] != "/whatsapp": return 404,
        if not signed(raw, self._file("secret").encode(), headers.get("x-hub-signature-256", "")): return self.unsigned()
        try: some = values(json.loads(raw))
        except (ValueError, AttributeError, TypeError, RecursionError): return 400,
        some = [v for v in some if str((v.get("metadata") or {}).get("phone_number_id")) == self.here.setting("phone")]
        # These at once, because whoever is about to send something again waits for them.
        for v in some:
            for s in v.get("statuses") or []: self.status(s)
        if any(v.get("messages") for v in some):
            name = f"{self.inbox}/{time.time_ns():020}-{hashlib.sha256(raw).hexdigest()[:16]}"
            if len(os.listdir(self.inbox)) >= WAITING: return 503,         # Meta tries again for days.
            with open(os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f: f.write(raw); f.flush(); os.fsync(f.fileno())
            os.rename(name, name + ".json"); at = os.open(self.inbox, os.O_RDONLY); os.fsync(at); os.close(at)
            self.new.set()
        return 200,

    def unsigned(self):
        """With a wrong secret nothing is ever heard, and nothing would say why. Once, since anybody can bring this about."""
        if not self.told_unsigned: self.told_unsigned = True; self.warn("something came that wasn't signed with the app's secret, so it was left. If Meta sent it, that secret is wrong: run `setup` again. This is said once")
        return 401,

    def who(self, v, m):
        """The number, or Meta's id for somebody who hides it. Once both came together, either one is them. A number that comes with
        another id belongs to somebody else now, so they are nobody we know."""
        number, id = str(m.get("from") or ""), str(m.get("from_user_id") or "")
        if not id: id = next((str(c["user_id"]) for c in v.get("contacts") or [] if c.get("user_id") and (not number or c.get("wa_id") == number)), "")
        for one in (number, id):
            if one and not re.fullmatch(r"[A-Za-z0-9.]{3,90}", one): return ""
        if not id: return number
        if not number: return self.notes.part("numbers").get(id, id)
        had = next((i for i, n in self.notes.part("numbers").items() if n == number), "")
        if had and had != id: self.warn(f"{number} belongs to somebody else now, who is a stranger until you pair them"); return id
        # Not for strangers: enough of them would push out the ones that matter.
        if not had and (self.is_known(number) or self.is_pairing()): self.notes.put("numbers", id, number, 2000)
        return number

    def take(self, v):
        for m in sorted(v.get("messages") or [], key=lambda m: int(m.get("timestamp") or 0)):
            id, at = m["id"], int(m["timestamp"])
            # The harness knows the last thousand again. Whoever has a copy of an event, such as a proxy on its way, could bring an older one.
            if id in self.notes.part("ids") or at <= self.notes.get("floor", 0): continue
            try:
                if self.one(v, m) is False: continue          # Nobody reads them, so there is nothing to remember.
            except Later: raise
            except Exception as e: self.warn(f"a message that came was left: {type(e).__name__}")
            ids = self.notes.part("ids")
            if len(ids) >= REMEMBERS: self.notes["floor"] = max(self.notes.get("floor", 0), ids[next(iter(ids))])
            self.notes.put("ids", id, at, REMEMBERS)

    def one(self, v, m):
        who, kind = self.who(v, m), m.get("type", "")
        if m.get("group_id") or m.get("recipient_type") == "group": return self.warn("something in a group was left. This is for one person at a time")
        if not who or kind in ("reaction", "system", "ephemeral"): return
        if not self.welcome(who) and not self.is_pairing(): return False
        # From when they wrote it, and not from when it came: events come late, and in any order.
        w, at = self.notes.part("window").get(who) or {"at": 0}, min(int(m["timestamp"]), int(time.time()))
        if at >= w["at"]: self.notes.put("window", who, {"at": at, "id": m["id"]}, 2000)
        if self.notes.part("held").get(who):
            # Once is enough. Somebody who writes a lot would fill the line, and then nobody is heard.
            with self.todo.mutex: waits = (self.release, (who,)) in self.todo.queue
            if not waits: self.later(self.release, who)
        self.message(who, m, next((str((c.get("profile") or {}).get("name") or "") for c in v.get("contacts") or [] if who in (c.get("wa_id"), c.get("user_id"), self.notes.part("numbers").get(c.get("user_id")))), ""))

    def message(self, who, m, name):
        kind, one, files = m["type"], m.get(m["type"]) or {}, []
        if kind == "text": text = one.get("body", "")
        elif kind == "button": text = one.get("text", "")
        elif kind == "interactive":
            press = one.get("button_reply") or {}; code = re.fullmatch(r"(yes|no) (\d{6})", press.get("id", ""))
            if code:
                own = f"{who} {m['id']}"
                if own not in self.notes.part("own"): self._tell(who, self.decide(who, code[2], code[1] == "yes")[0], m["id"]); self.notes.put("own", own, 1)
                return
            text = press.get("title") or (one.get("list_reply") or {}).get("title", "")
        elif kind == "location": text = f"(Where they are: {one.get('latitude')}, {one.get('longitude')} {one.get('name', '')})"
        elif kind in ("image", "document", "audio", "video", "sticker"):
            text = one.get("caption", ""); ending = str(one.get("mime_type", "")).split(";")[0].rpartition("/")[2] or "bin"
            # What was passed on says so.
            files = [(one.get("filename") or f"{kind}.{ending}", 0, lambda path: self.get(path, one), bool(one.get("voice")) and not (m.get("context") or {}).get("forwarded"))]
        else: text = f"(Something came that can't be read here: {re.sub(r'[^a-z_]', '', kind)[:30]})"
        self.heard(who, m["id"], text, name=name, files=files)

    def get(self, path, one):
        about = self.api("GET", str(one["id"]), query={"phone_number_id": self.here.setting("phone")})
        if int(about.get("file_size") or 0) > 20_000_000: raise Declined(413, "", "it is larger than 20 MB")
        there, at = urllib.parse.urlsplit(self.here.setting("service") or MEDIA), urllib.parse.urlsplit(about["url"])
        # The key goes along, so only to where files are.
        if (at.scheme, at.netloc) != (there.scheme, there.netloc): raise Declined(0, "", f"it is at {at.hostname}, and I only know {there.hostname}")
        data = self.call("GET", f"/media{at.path}" + (f"?{at.query}" if at.query else ""), most=20_000_000, timeout=120)
        if about.get("sha256") and hashlib.sha256(data).hexdigest() != about["sha256"]: raise Later("it came broken")
        put_file(path, data)

    # What became of what was sent.

    def status(self, s):
        """It comes with the mark that we gave the message. That is the only way to find out whether one is there whose answer was lost."""
        with self.came:
            id, one = next(((i, o) for i, o in reversed(self.notes.part("out").items()) if o.get("mark") == s.get("biz_opaque_callback_data") or o.get("ref") == s.get("id")), ("", None))
            if not one: return
            one = {**one, "ref": s["id"]}; e = (s.get("errors") or [{}])[0]; code = str(e.get("code", ""))
            late = s.get("status") == "failed" and code == "131047"
            if late and one.get("text"): self.is_over(one["to"]); self.hold(one["to"], id, one["text"], one.get("code"))
            elif late and os.path.exists((one.get("file") or {}).get("path", "")): self.is_over(one["to"]); self.hold_file(one["to"], id, one["file"])
            else:
                if s.get("status") == "failed" and not one.get("failed"): one["failed"] = True; self.warn(f"a message to {one['to']} didn't arrive: {code} {(e.get('error_data') or {}).get('details') or e.get('title', '')}"[:300])
                # Its words are only kept as long as it may come back.
                self.notes.put("out", id, {k: x for k, x in one.items() if k not in ("text", "code", "file")})
            self.came.notify_all()

    def look(self, id, was):
        with self.came:
            self.came.wait_for(lambda: (self.notes.part("out").get(id) or {}).get("ref"), 4)
            now = self.notes.part("out").get(id)
        if not now: raise Later("it waits until they write", 1)
        if now.get("ref"): return now["ref"]
        if time.time() < max(was["at"], self.began) + self.patience: raise Later("nobody knows yet whether a message arrived", 3)
        return None

    # Speaking. Whoever hasn't written for 24 hours can't be written to, but with a template that Meta has read before.

    def is_open(self, to):
        """As far as we know. About somebody who never wrote to us, Meta knows better."""
        w = self.notes.part("window").get(to); return not w or not w.get("over") and time.time() < w["at"] + OPEN

    def body(self, to, mark, **what): return {"messaging_product": "whatsapp", "recipient_type": "individual", "to" if to.isdigit() else "recipient": to, "biz_opaque_callback_data": mark, **what}

    def post(self, to, text, id, again, since, code=None):
        if any(h["id"] == id for h in self.notes.part("held").get(to, [])): return "held"
        if not self.is_open(to) and id not in self.notes.part("out"): return self.hold(to, id, text, code)
        try: return self.words(to, text, id, code)
        except Declined as e:
            if e.code == "131047": self.is_over(to); return self.hold(to, id, text, code)
            raise

    def is_over(self, to):
        """Meta says so, whatever our clock says. Until they write again nothing more is tried."""
        self.notes.put("window", to, {**(self.notes.part("window").get(to) or {"at": 0, "id": ""}), "over": True}, 2000)

    def words(self, to, text, id, code=None, free=False):
        def send(mark, doubt):
            said = f"{DOUBT}\n\n{text}" if doubt else text
            if not code: what = {"type": "text", "text": {"body": said[:self.longest], "preview_url": False}}
            else: what = {"type": "interactive", "interactive": {"type": "button", "body": {"text": said}, "action": {"buttons": [{"type": "reply", "reply": {"id": f"{w} {code}", "title": t}} for w, t in (("yes", "Yes"), ("no", "No"))]}}}
            return self.api("POST", f"{self.here.setting('phone')}/messages", self.body(to, mark, **what), kind="send")["messages"][0]["id"]
        if code and len(text) > QUESTION - len(DOUBT) - 2: self.words(to, text, id + "-t"); text = "Do you allow what is above?"
        return self.once(id, to, 1, send, free, text=text, code=code)
    has_buttons = True
    def plain(self, to, text, id, free=False):
        if self.is_open(to): return self.words(to, text, id, free=free)

    def hold(self, to, id, text, code=None, file=None):
        """It waits until they write. With a template of yours they are asked to."""
        with self.notes.turn:
            all_ = [h for h in self.notes.part("held").get(to, []) if h["id"] != id]
            if len(all_) >= 50: self.warn(f"too much waits for {to}, so the oldest was left"); self.forget(all_.pop(0))
            self.notes.put("held", to, [*all_, {"id": id, "text": text, "code": code, "file": file, "at": time.time()}]); self.notes.put("out", id, None)
        self.warn(f"{to} hasn't written for 24 hours, so what is for them waits until they do")
        threading.Thread(target=self.knock, args=(to,), daemon=True).start(); return "held"

    def knock(self, to):
        name, _, language = self.here.setting("template").partition(" "); since = (self.notes.part("window").get(to) or {"at": 0})["at"]
        with self.notes.turn:                            # Two answers can be held at the same moment.
            if not name or self.notes.part("knocked").get(to) == since: return
            self.notes.put("knocked", to, since)         # First, because one too few is better than one too many: each costs.
        try: self.once(f"knock-{to}-{since}", to, 1, lambda mark, doubt: self.api("POST", f"{self.here.setting('phone')}/messages", self.body(to, mark, type="template", template={"name": name, "language": {"code": language.strip() or "en"}}), kind="send")["messages"][0]["id"])
        except Exception as e: self.warn(f"the template didn't go out: {e if isinstance(e, (Later, Declined, Never)) else type(e).__name__}")

    def forget(self, h):
        if h.get("file"):
            try: os.unlink(h["file"]["path"])
            except OSError: pass

    def release(self, who):
        """They wrote, so what waited goes out, in its order."""
        while self.is_open(who) and (all_ := self.notes.part("held").get(who)):
            h = all_[0]
            try:
                if time.time() - h["at"] > KEEPS: self.warn(f"what waited for {who} for more than 30 days was left")
                elif h["file"]: self.send_file(who, h["file"], h["id"])
                else: self.words(who, h["text"], h["id"], h["code"])
            except (Declined, Never) as e:
                if isinstance(e, Declined) and e.code == "131047": return self.is_over(who)
                self.warn(f"what waited for {who} wasn't taken: {e}")
            # If Meta took it, and then said that it was too late, it is there anew by now.
            with self.notes.turn: self.notes.put("held", who, [x for x in self.notes.part("held").get(who, []) if (x["id"], x["at"]) != (h["id"], h["at"])] or None)
            self.forget(h)

    def upload(self, to, file, id, again, since):
        if any(h["id"] == id for h in self.notes.part("held").get(to, [])): return
        if self.is_open(to) or id in self.notes.part("out"): return self.send_file(to, file, id)
        self.hold_file(to, id, file)

    def hold_file(self, to, id, file):
        os.makedirs(self.folder + "/held", 0o700, exist_ok=True); path = f"{self.folder}/held/{hashlib.sha256(id.encode()).hexdigest()[:20]}"
        with open(file["path"], "rb") as f: put_file(path, f.read())
        self.hold(to, id, "", file={"path": path, "name": file["name"], "type": file["type"]})

    def send_file(self, to, file, id):
        with open(file["path"], "rb") as f: data = f.read()
        kind, most = KINDS.get(file["type"], ("document", 100_000_000))
        if len(data) > most: kind = "document"
        def send(mark, doubt):
            edge, name = secrets.token_hex(16), re.sub(r'[\r\n"\\]', "_", file["name"]); type_ = file["type"] if re.fullmatch(r"[\w.+-]+/[\w.+-]+", file["type"]) else "application/octet-stream"
            form = b"".join(f'--{edge}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in (("messaging_product", "whatsapp"), ("type", type_)))
            form += f'--{edge}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: {type_}\r\n\r\n'.encode() + data + f"\r\n--{edge}--\r\n".encode()
            try: media = self.api("POST", f"{self.here.setting('phone')}/media", form, headers={"Content-Type": f"multipart/form-data; boundary={edge}"}, timeout=120)["id"]
            except Later as e: raise Later(str(e), e.seconds) from None        # Nobody sees what was only uploaded.
            return self.api("POST", f"{self.here.setting('phone')}/messages", self.body(to, mark, type=kind, **{kind: {"id": media, **({"filename": file["name"]} if kind == "document" else {}), **({"caption": DOUBT} if doubt and kind != "audio" else {})}}), kind="send")["messages"][0]["id"]
        self.once(id, to, 1, send, file={k: file[k] for k in ("path", "name", "type")})

    def typing(self, to):
        last = (self.notes.part("window").get(to) or {}).get("id")
        if last: self.api("POST", f"{self.here.setting('phone')}/messages", {"messaging_product": "whatsapp", "status": "read", "message_id": last, "typing_indicator": {"type": "text"}})


def values(got):
    """The parts of an event that are about messages."""
    return [c["value"] for e in got.get("entry") or [] for c in e.get("changes") or [] if c.get("field") == "messages" and isinstance(c.get("value"), dict)] if got.get("object") == "whatsapp_business_account" else []


if __name__ == "__main__": WhatsApp.main()
