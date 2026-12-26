"""Google Chat, where it is the way into a workplace: a Chat app of your own, which hears through Cloud Pub/Sub. That is the way that
Google describes for an app behind a firewall, so it needs no address. Teams has no such way that is finished.

Never tried with the real one. developers.google.com couldn't be reached from where this was written, so it is built from Google's
discovery documents (chat v1 at revision 20261213, pubsub v1 at 20261110, both in googleapis/google-api-python-client at 66adda09),
and from what a web search quotes of developers.google.com/workspace/chat, all on 2026-12-26. `docs/messengers.md` has a page for each
claim. It is tested with `pretend_google.py`.

An account is `googlechat:` and somebody's number at Google, and a space `googlechat:s.` and its id.
"""
import base64, hashlib, json, os, re, secrets, threading, time, urllib.parse
from gateway import Declined, Gateway, Gone, Later, Route, ask, secret

CHAT, PUBSUB, TOKENS = "https://chat.googleapis.com", "https://pubsub.googleapis.com", "https://oauth2.googleapis.com/token"
SCOPES = "https://www.googleapis.com/auth/chat.bot https://www.googleapis.com/auth/pubsub"


class GoogleChat(Gateway):
    name, title, longest, size = "googlechat", "Google Chat", 4000, staticmethod(lambda text: len(plain(text).encode("utf-8", "replace")))
    keys = {"account": "The key of the service account"}
    has_buttons, edits = True, 3.0

    def __init__(self, home=None): super().__init__(home); self.until, self.turn = 0, threading.Lock()

    def ask_more(self, given):
        if not self.here.setting("subscription"):
            name = ask("The subscription, such as projects/my-project/subscriptions/ada:", False)
            if not re.fullmatch(r"projects/[\w.:-]+/subscriptions/[\w.~+%-]+", name): raise SystemExit("That is no subscription. Nothing was changed.")
            with open(self.folder + "/settings", "a") as f: f.write(f"to {self.here.agent()}\nsubscription {name}\n")
        file = ask("The file with the service account's key (JSON), which you can delete afterwards:", False)
        try:
            with open(os.path.expanduser(file), encoding="utf-8") as f: v = json.load(f)
            numbers_in(v["private_key"]); given["account"] = json.dumps({k: v[k] for k in ("client_email", "private_key_id", "private_key")})
        except (OSError, ValueError, KeyError, IndexError, TypeError): raise SystemExit("There is no key of a service account in that file. Nothing was changed.") from None

    def routes(self, given):
        if not os.path.exists(self.folder + "/token"): secret(self.folder + "/token", "none-yet\n")
        pretend = self.here.setting("service"); return [Route("chat", pretend or CHAT, "Authorization: Bearer", "token"), Route("pubsub", pretend or PUBSUB, "Authorization: Bearer", "token")]

    # The key signs a request for a token that is good for an hour. The broker gets only that one.

    def sign_in(self):
        with self.turn:
            if time.monotonic() < self.until: return
            with open(self.folder + "/account", encoding="utf-8") as f: v = json.load(f)
            where = self.here.setting("service") + "/token" if self.is_stand_in() else TOKENS
            ask_ = signed({"iss": v["client_email"], "scope": SCOPES, "aud": TOKENS, "iat": int(time.time()), "exp": int(time.time()) + 3600}, v["private_key"], v["private_key_id"])
            form = urllib.parse.urlencode({"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": ask_}).encode()
            try: got = json.loads(self.direct(where, ("oauth2.googleapis.com",), form, "application/x-www-form-urlencoded"))
            except Declined: raise Later("Google doesn't take the key. Put in another with `setup`, or see whether the clock is right", 60) from None
            secret(self.folder + "/token", got["access_token"] + "\n")
            # The broker looks at its keys again when its settings are a new file.
            with open(self.folder + "/broker.settings", encoding="utf-8") as f: secret(self.folder + "/broker.settings", f.read())
            self.until = time.monotonic() + max(60, int(got.get("expires_in", 3600)) - 300)

    def api(self, method, path, body=None, **how):
        self.sign_in()
        try: return self.call(method, path, body, **how)
        except Later:
            if self.until: raise
        self.sign_in(); return self.call(method, path, body, **how)         # The token was over before its time, so nothing was done.
    def told(self, kind, status, got):
        if status == 401: self.until = 0
    def why(self, said): e = said.get("error") or {}; return e.get("status", ""), e.get("message", "")

    def check(self):
        self.sign_in(); at = f"/pubsub/v1/{self.here.setting('subscription')}"
        some = self.api("POST", at + ":pull", {"maxMessages": 1, "returnImmediately": True}).get("receivedMessages")
        if some: self.api("POST", at + ":modifyAckDeadline", {"ackIds": [m["ackId"] for m in some], "ackDeadlineSeconds": 0})
        self.api("GET", "/chat/v1/spaces", query={"pageSize": 1})
        with open(self.folder + "/account", encoding="utf-8") as f: return "signed in as " + json.load(f)["client_email"]

    # Hearing. Pub/Sub keeps an event until it is told that it has arrived, and that is when it is on disk.

    def listen(self):
        at, wait = f"/pubsub/v1/{self.here.setting('subscription')}", 1
        while True:
            began = time.monotonic(); some = self.api("POST", at + ":pull", {"maxMessages": 50}, kind="pull", timeout=120).get("receivedMessages") or []; done = []
            try:
                for id, e in sorted(((m["ackId"], event(m)) for m in some), key=lambda x: str(x[1].get("eventTime", ""))):
                    try: self.take(e)
                    except Later: raise
                    except Exception as x: self.warn(f"something that came was left: {type(x).__name__}")
                    done.append(id)
                wait = 1
            except Later as x: self.warn(f"what came waits: {x}"); time.sleep(max(wait, min(x.seconds, 60))); wait = min(wait * 2, 30)
            if done: self.api("POST", at + ":acknowledge", {"ackIds": done}, kind="pull")
            if not some and time.monotonic() - began < 1: time.sleep(1)      # It should wait by itself.

    def take(self, e):
        what, m, space = e.get("type"), e.get("message") or {}, e.get("space") or (e.get("message") or {}).get("space") or {}
        if what == "CARD_CLICKED": return self.pressed(e)
        by = m.get("sender") or e.get("user") or {}; who = str(by.get("name", "")).removeprefix("users/")
        # Bots that answer each other never stop.
        if what not in ("MESSAGE", "ADDED_TO_SPACE") or by.get("type") != "HUMAN" or not re.fullmatch(r"\d{1,40}", who): return
        # Two people have a DIRECT_MESSAGE too, and an app can be in it. Google leaves out what is false, so only what is said counts.
        private = space.get("spaceType") == "DIRECT_MESSAGE" and (space.get("singleUserBotDm") is True or space.get("type") == "DM")
        if private and self.welcome(who) and self.notes.part("rooms").get(who) != space["name"]: self.notes.put("rooms", who, space["name"], 2000)
        if not m.get("name"): return
        text = (m.get("argumentText") if m.get("argumentText") is not None else m.get("text")) or ""
        for a in m.get("annotations") or []:
            u = (a.get("userMention") or {}).get("user") or {}
            if u.get("type") == "HUMAN" and u.get("displayName"): text = text.replace("@" + u["displayName"], self.called(u["name"].removeprefix("users/"), u["displayName"]), 1)
        at = "" if private else "s." + space["name"].removeprefix("spaces/")
        if at and m.get("threadReply"): at += "/" + m["thread"]["name"].rpartition("/")[2]
        # `team` is for the people of the owner's own company.
        if self.is_owner(who) and by.get("domainId") and self.notes.get("domain") != by["domainId"]: self.notes["domain"] = by["domainId"]; self.notes.save()
        files = [(f.get("contentName") or "file", 0, lambda path, f=f: self.get(path, f)) for f in m.get("attachment") or []]
        self.heard(who, m["name"].rpartition("/")[2], text, name=by.get("displayName") or "", at=at, title="" if private else space.get("displayName") or "a space", private=private,
                   outside=not by.get("domainId") or by["domainId"] != self.notes.get("domain"), files=files)

    def get(self, path, f):
        name = (f.get("attachmentDataRef") or {}).get("resourceName")
        if not name: raise Declined(0, "", "it is in Google Drive, where I can't read")
        self.sign_in(); self.save(path, f"/chat/v1/media/{urllib.parse.quote(name, safe='/')}?alt=media")

    def pressed(self, e):
        who, m, given = str((e.get("user") or {}).get("name", "")).removeprefix("users/"), e.get("message") or {}, {p.get("key"): p.get("value") for p in (e.get("action") or {}).get("parameters") or []} or (e.get("common") or {}).get("parameters") or {}
        code = re.fullmatch(r"(yes|no) (\d{6})", str(given.get("say", ""))); own = f"{who} {m.get('name')} {e.get('eventTime')}"
        if not code or own in self.notes.part("own"): return
        said, text = self.decide(who, code[2], code[1] == "yes") if self.welcome(who) else ("Only my owner can allow that.", None)
        self.notes.put("own", own, 1)
        try:
            if text: self.change(m["name"], {"text": plain(text), "accessoryWidgets": []})
            else: self.api("POST", f"/chat/v1/{m['space']['name']}/messages", {"text": said, "privateMessageViewer": {"name": f"users/{who}"}}, query={"requestId": self.once(own)})
        except (Later, Declined, Gone) as x: self.warn(f"a press was heard, and the message couldn't be changed: {x}")

    # Speaking.

    def once(self, id): h = hashlib.sha256(f"{self.home} {id}".encode()).hexdigest(); return f"{h[:8]}-{h[8:12]}-4{h[13:16]}-a{h[17:20]}-{h[20:32]}"

    def room(self, to):
        if to.startswith("s."): return "spaces/" + to[2:].split("/")[0]
        if not self.notes.part("rooms").get(to): self.notes.put("rooms", to, self.api("GET", "/chat/v1/spaces:findDirectMessage", query={"name": f"users/{to}"})["name"], 2000)
        return self.notes.part("rooms")[to]

    def put(self, to, id, **body):
        """With the same `requestId` it is the same message, and if that is forgotten, its name is taken already."""
        room, thread, one = self.room(to), to.partition("/")[2], self.once(id); query = {"requestId": one, "messageId": f"client-{one}"}
        if thread: body["thread"] = {"name": f"{room}/threads/{thread}"}; query["messageReplyOption"] = "REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD"
        try: return self.api("POST", f"/chat/v1/{room}/messages", body, query=query, kind=room)["name"]
        except Declined as e:
            if e.code != "ALREADY_EXISTS": raise
            return f"{room}/messages/client-{one}"

    def post(self, to, text, id, again, since, code=None):
        ask_ = {"accessoryWidgets": [{"buttonList": {"buttons": [{"text": t, "onClick": {"action": {"function": "answer", "parameters": [{"key": "say", "value": f"{w} {code}"}]}}} for w, t in (("yes", "Yes"), ("no", "No"))]}}]} if code else {}
        return self.put(to, id, text=plain(text), **ask_)

    def change(self, ref, body):
        try: self.api("PATCH", f"/chat/v1/{ref}", body, query={"updateMask": ",".join(sorted(body))}, kind=ref.partition("/messages/")[0])
        except Declined as e:
            if e.status == 404: raise Gone from None
            raise
    def edit(self, to, ref, text, id): self.change(ref, {"text": plain(text)})
    def delete(self, to, ref, id):
        try: self.api("DELETE", f"/chat/v1/{ref}")
        except Declined as e:
            if e.status != 404: raise

    def upload(self, to, file, id, again, since):
        with open(file["path"], "rb") as f: data = f.read()
        edge, kind = secrets.token_hex(16), file["type"] if re.fullmatch(r"[\w.+-]+/[\w.+-]+", file["type"]) else "application/octet-stream"
        body = f"--{edge}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{json.dumps({'filename': file['name']})}\r\n--{edge}\r\nContent-Type: {kind}\r\n\r\n".encode() + data + f"\r\n--{edge}--\r\n".encode()
        ref = self.api("POST", f"/chat/upload/v1/{self.room(to)}/attachments:upload", body, query={"uploadType": "multipart"}, headers={"Content-Type": f"multipart/related; boundary={edge}"}, timeout=120)["attachmentDataRef"]
        self.put(to, id, attachment=[{"attachmentDataRef": ref}])


def event(m):
    try: v = json.loads(base64.b64decode(m["message"]["data"])); return v if isinstance(v, dict) else {}
    except (KeyError, TypeError, ValueError, RecursionError): return {}

def plain(text):
    """`<users/all>` would ring everybody's phone, whoever talked her into writing it."""
    return re.sub(r"<(?=\s*users/)", "<\u200b", text)


# Signing with RSA (RFC 8017, 8.2.1), because Python can't do it by itself.

def read(der, at=0):
    """One value of DER: what kind it is, what is in it, and where the next begins."""
    kind, n = der[at], der[at + 1]; at += 2
    if n > 127: k = n & 127; n = int.from_bytes(der[at:at + k]); at += k
    return kind, der[at:at + n], at + n

def numbers_in(pem):
    """The modulus and both exponents of a key as Google gives it (PKCS #8)."""
    der = base64.b64decode(re.search(r"-----BEGIN PRIVATE KEY-----([\s\S]+?)-----END PRIVATE KEY-----", pem)[1]); _, all_, _ = read(der)
    _, _, at = read(all_); _, _, at = read(all_, at); _, key, _ = read(all_, at); _, key, _ = read(key); at, out = 0, []
    for _ in range(4): _, v, at = read(key, at); out.append(int.from_bytes(v))
    return out[1:]

def rsa(data, pem):
    n, e, d = numbers_in(pem); size = (n.bit_length() + 7) // 8; end = bytes.fromhex("3031300d060960864801650304020105000420") + hashlib.sha256(data).digest()
    m = int.from_bytes(b"\0\1" + b"\xff" * (size - 3 - len(end)) + b"\0" + end)
    # Times a random number, so that how long this takes says nothing about the key.
    r = secrets.randbelow(n - 2) + 2; s = pow(m * pow(r, e, n) % n, d, n) * pow(r, -1, n) % n
    if pow(s, e, n) != m: raise ValueError("this key doesn't fit together")
    return s.to_bytes(size)

def signed(claims, pem, id):
    part = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()
    text = part(json.dumps({"alg": "RS256", "typ": "JWT", "kid": id}).encode()) + "." + part(json.dumps(claims).encode()); return text + "." + part(rsa(text.encode(), pem))


if __name__ == "__main__": GoogleChat.main()
