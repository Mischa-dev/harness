"""A pretend Google Chat with its Pub/Sub, and people behind it. It is not Google: developers.google.com couldn't be reached from where
this was written, so it does what the discovery documents of chat v1 (revision 20261213) and pubsub v1 (20261110) in
googleapis/google-api-python-client at 66adda09, and the quotes that a web search gave of developers.google.com/workspace/chat, both on
2026-12-26, say that Google does. Guesses are marked.
"""
import base64, functools, hashlib, json, random, re, secrets, threading, time, urllib.parse
from stand_in import Limit, StandIn

SUBSCRIPTION, MAIL, HOME = "projects/pretend/subscriptions/ada", "ada@pretend.iam.gserviceaccount.com", "0home"
SCOPES = {"https://www.googleapis.com/auth/chat.bot", "https://www.googleapis.com/auth/pubsub"}


def der(kind, body): n = len(body); return bytes([kind]) + (bytes([n]) if n < 128 else bytes([0x80 | len(b := n.to_bytes((n.bit_length() + 7) // 8))]) + b) + body
def whole(n): return der(2, n.to_bytes(n.bit_length() // 8 + 1))

@functools.cache
def a_key(bits=1024):
    """A key made for this run, in PKCS #8 as Google gives them: the file's text, the modulus and the exponent. Short ones are quicker to find."""
    def prime():
        while True:
            n = secrets.randbits(bits // 2) | 3 << bits // 2 - 2 | 1
            if all(n % p for p in (3, 5, 7, 11, 13, 17, 19, 23)) and n % 65537 != 1 and all(is_fine(n, random.randrange(2, n - 1)) for _ in range(20)): return n
    def is_fine(n, a):
        d, s = n - 1, 0
        while not d % 2: d, s = d // 2, s + 1
        x = pow(a, d, n); return x in (1, n - 1) or any((x := x * x % n) == n - 1 for _ in range(s - 1))
    p, q = prime(), prime(); n, e = p * q, 65537; d = pow(e, -1, (p - 1) * (q - 1))
    inner = der(0x30, b"".join(whole(v) for v in (0, n, e, d, p, q, d % (p - 1), d % (q - 1), pow(q, -1, p))))
    raw = base64.encodebytes(der(0x30, whole(0) + der(0x30, bytes.fromhex("06092a864886f70d0101010500")) + der(4, inner))).decode()
    return f"-----BEGIN PRIVATE KEY-----\n{raw}-----END PRIVATE KEY-----\n", n, e


class Google(StandIn):
    def __init__(self):
        super().__init__(); self.pem, self.n, self.e = a_key(); self.tokens, self.lasts, self.signed_in, self.users, self.spaces, self.all, self.media = {}, 3600, 0, {}, {}, [], {}
        self.count, self.queue, self.out, self.pulls, self.ack_after, self.news = 0, {}, {}, 0, 10, threading.Condition(self.turn)
        self.space("GARDEN", "Garden"); self.limit, self.forgets, self.fetched, self.private, self.kept = Limit(6, 3), False, [], [], []      # One write a second for each space. That short bursts are fine is a guess.
    def id(self): self.count += 1; return f"m{self.count:06}.m{self.count:06}"
    def user(self, id, name, domain=HOME, kind="HUMAN"): self.users[id] = {"name": f"users/{id}", "displayName": name, "type": kind, "domainId": domain, "email": f"{name.lower()}@home.example"}
    def space(self, id, name="", user=None): self.spaces[f"spaces/{id}"] = {"name": f"spaces/{id}", "spaceType": "DIRECT_MESSAGE" if user else "SPACE", "user": user, **({"displayName": name} if name else {"singleUserBotDm": True})}; return f"spaces/{id}"
    def dm(self, user): return next((s["name"] for s in self.spaces.values() if s["user"] == user), None) or self.space(f"DM{user}", user=user)
    def about(self, space): return {k: v for k, v in self.spaces[space].items() if k != "user"}

    # What people do there.

    def writes(self, user, text, space=None, thread=None, files=(), others=(), send=True):
        with self.turn:
            space = space or self.dm(user); id = self.id(); private = self.spaces[space]["user"]; marks = [{"type": "USER_MENTION", "startIndex": 0, "length": 4, "userMention": {"type": "MENTION", "user": {"name": "users/app", "displayName": "Ada", "type": "BOT"}}}] if text.startswith("@Ada") else []
            for u in others: text += f" @{self.users[u]['displayName']}"; marks.append({"type": "USER_MENTION", "startIndex": len(text) - len(self.users[u]["displayName"]) - 1, "length": len(self.users[u]["displayName"]) + 1, "userMention": {"type": "MENTION", "user": self.users[u]}})
            m = {"name": f"{space}/messages/{id}", "sender": self.users[user], "text": text, "argumentText": text.removeprefix("@Ada"), "createTime": self.now(), "space": self.about(space), "thread": {"name": thread or f"{space}/threads/{id.split('.')[0]}"}, **({"threadReply": True} if thread else {}), **({"annotations": marks} if marks else {})}
            for name, data in files: key = f"spaces/x/att=/{self.count}{name[:0]}+A"; self.media[key] = data; m.setdefault("attachment", []).append({"name": m["name"] + "/attachments/1", "contentName": name, "contentType": "text/plain", "source": "UPLOADED_CONTENT", "attachmentDataRef": {"resourceName": key}})
            self.all.append({**m, "by": user})
            # Only what is said in private or mentions it comes at all.
            e = {"type": "MESSAGE", "eventTime": self.now(), "token": "x", "message": m, "user": self.users[user], "space": self.about(space)}
            if send and (private or marks): self.tell(e)
            return e
    def presses(self, user, m, value):
        b = next(b for w in m["accessoryWidgets"] for b in w["buttonList"]["buttons"] if b["onClick"]["action"]["parameters"][0]["value"].startswith(value)); a = b["onClick"]["action"]
        self.tell({"type": "CARD_CLICKED", "eventTime": self.now(), "user": self.users[user], "space": self.about(m["space"]["name"]), "message": {k: v for k, v in m.items() if k not in ("by", "once")}, "action": {"actionMethodName": a["function"], "parameters": a["parameters"]}, "common": {"invokedFunction": a["function"], "parameters": {p["key"]: p["value"] for p in a["parameters"]}}})
    def now(self): t = time.time(); return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(t)) + f".{int(t % 1 * 1e6):06}Z"
    def said(self, space): return [m for m in self.all if m["by"] == "app" and m["space"]["name"] == space]

    # Pub/Sub: an event is there until somebody says that it has arrived, and comes again if nobody does in time, in any order.

    def tell(self, e, keep=True):
        with self.news:
            self.count += 1; self.queue[str(self.count)] = {"data": base64.b64encode(json.dumps(e).encode()).decode(), "messageId": str(self.count), "publishTime": self.now(), "until": 0}; self.news.notify_all()
            if keep: self.kept.append(e)
    def repeat(self, n): [self.tell(e, False) for e in self.kept[-n:]]
    def pull(self, v):
        assert set(v) <= {"maxMessages", "returnImmediately"} and 1 <= v["maxMessages"] <= 1000, v
        with self.news:
            self.pulls += 1; end = time.time() + (0 if v.get("returnImmediately") else 5)
            while True:
                now = time.time(); some = [(i, q) for i, q in self.queue.items() if q["until"] <= now][:v["maxMessages"]]
                if some or now >= end: break
                self.news.wait(min(0.3, end - now))
            random.shuffle(some); out = []
            for i, q in some: q["until"] = time.time() + self.ack_after; self.count += 1; ack = f"ack-{self.count}"; self.out[ack] = i; out.append({"ackId": ack, "message": {k: x for k, x in q.items() if k != "until"}})
            return 200, {"receivedMessages": out} if out else {}

    # The API

    def no(self, code, status, words): return code, {"error": {"code": code, "message": words, "status": status}}
    def named(self, a): return ("DELETE" if a.method == "DELETE" else a.method) + " " + a.path
    def token(self, a):
        v = dict(urllib.parse.parse_qsl(a.raw.decode())); assert a.headers["content-type"] == "application/x-www-form-urlencoded" and v["grant_type"] == "urn:ietf:params:oauth:grant-type:jwt-bearer" and "authorization" not in a.headers
        un = lambda t: base64.urlsafe_b64decode(t + "=" * (-len(t) % 4)); head, claims, mark = v["assertion"].split("."); h, c, now = json.loads(un(head)), json.loads(un(claims)), time.time(); assert "=" not in v["assertion"]
        assert h["alg"] == "RS256" and c["aud"] == "https://oauth2.googleapis.com/token" and set(c["scope"].split(" ")) == SCOPES, (h, c)
        size = (self.n.bit_length() + 7) // 8; want = b"\0\1" + b"\xff" * (size - 3 - 51) + b"\0" + bytes.fromhex("3031300d060960864801650304020105000420") + hashlib.sha256(f"{head}.{claims}".encode()).digest()
        if c["iss"] != MAIL or len(un(mark)) != size or pow(int.from_bytes(un(mark)), self.e, self.n).to_bytes(size) != want: return 400, {"error": "invalid_grant", "error_description": "Invalid JWT Signature."}
        if not c["iat"] - 1 <= now <= c["exp"] <= c["iat"] + 3600: return 400, {"error": "invalid_grant", "error_description": "Invalid JWT: Token must be a short-lived token"}
        self.signed_in += 1; t = f"ya29.pretend-{secrets.token_hex(12)}"; self.tokens[t] = now + self.lasts; return 200, {"access_token": t, "expires_in": 3600, "token_type": "Bearer"}

    def do(self, a):
        if a.path == "/token": return self.token(a)
        if self.tokens.get(a.headers.get("authorization", "").removeprefix("Bearer "), 0) < time.time(): return self.no(401, "UNAUTHENTICATED", "Request had invalid authentication credentials.")
        if a.path.startswith(f"/v1/{SUBSCRIPTION}:"):
            what = a.path.rpartition(":")[2]
            if what == "pull": return self.pull(a.json)
            with self.turn:
                for i in a.json["ackIds"]:
                    q = self.out.get(i)
                    if what == "acknowledge": self.queue.pop(q, None)
                    elif q in self.queue: self.queue[q]["until"] = time.time() + a.json["ackDeadlineSeconds"]
            return 200, {}
        with self.turn:
            if a.path.startswith("/v1/media/"):
                assert a.query.get("alt") == "media"; data = self.media.get(urllib.parse.unquote(a.path[10:])); self.fetched.append(a.path); return (200, data) if data is not None else self.no(404, "NOT_FOUND", "Attachment not found.")
            if a.path == "/v1/spaces" and a.method == "GET": return 200, {"spaces": []}
            if a.path == "/v1/spaces:findDirectMessage":
                s = next((s for s in self.spaces.values() if f"users/{s['user']}" == a.query["name"]), None); return (200, self.about(s["name"])) if s else self.no(404, "NOT_FOUND", "No direct message was found.")
            if m := re.fullmatch(r"/upload/v1/(spaces/\w+)/attachments:upload", a.path):
                assert a.query["uploadType"] == "multipart" and m[1] in self.spaces; edge = re.fullmatch(r"multipart/related; boundary=(\w+)", a.headers["content-type"])[1].encode(); _, about, data, end = a.raw.split(b"--" + edge); assert end == b"--\r\n"
                t = f"up{self.id()}"; self.media[t] = (json.loads(about.split(b"\r\n\r\n", 1)[1])["filename"], data.split(b"\r\n\r\n", 1)[1][:-2]); return 200, {"attachmentDataRef": {"attachmentUploadToken": t}}
            if m := re.fullmatch(r"/v1/(spaces/\w+)/messages", a.path): return self.create(m[1], a.query, a.json) if a.method == "POST" else self.no(403, "PERMISSION_DENIED", "Request had insufficient authentication scopes.")
            if m := re.fullmatch(r"/v1/(spaces/\w+/messages/[\w.-]+)", a.path): return self.change(m[1], a)
        return self.no(404, "NOT_FOUND", a.path)

    def words(self, v):
        if len(v.get("text", "").encode()) > 4096: return "Message is too long"
        if re.search(r"<users/", v.get("text", "")): self.wrong.append("this could call people")
        for w in v.get("accessoryWidgets", []):
            for b in w["buttonList"]["buttons"]:
                if not b["text"] or not b["onClick"]["action"]["function"]: return "Invalid button"
        return ""
    def create(self, space, q, v):
        assert set(q) <= {"requestId", "messageId", "messageReplyOption"} and set(v) <= {"text", "thread", "accessoryWidgets", "attachment", "privateMessageViewer"}, (q, v)
        if space not in self.spaces: return self.no(404, "NOT_FOUND", "Space not found")
        wait, _ = self.limit.take(space)
        if wait: return self.no(429, "RESOURCE_EXHAUSTED", "Quota exceeded for quota metric 'Message writes'")
        bad = self.words(v)
        if bad or not v.get("text") and not v.get("attachment"): return self.no(400, "INVALID_ARGUMENT", bad or "Message cannot be empty")
        if "messageId" in q and not re.fullmatch(r"client-[a-z0-9-]{1,56}", q["messageId"]): return self.no(400, "INVALID_ARGUMENT", "Invalid message ID")
        for m in self.all:
            if m.get("once") == (q.get("requestId"), space) and not self.forgets: return 200, {k: x for k, x in m.items() if k not in ("by", "once", "files")}
            if "messageId" in q and m["name"] == f"{space}/messages/{q['messageId']}": return self.no(409, "ALREADY_EXISTS", "The message ID is already used")
        # In a private conversation there are no threads.
        id = q.get("messageId") or self.id(); thread = (v.get("thread") or {}).get("name") or f"{space}/threads/{secrets.token_hex(4)}"
        if "thread" in v and q.get("messageReplyOption") != "REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD": self.wrong.append("it would begin a thread of its own")
        files = [self.media[x["attachmentDataRef"]["attachmentUploadToken"]] for x in v.get("attachment", [])]
        m = {"name": f"{space}/messages/{id}", "sender": {"name": "users/app", "type": "BOT", "displayName": "Ada"}, "text": v.get("text", ""), "createTime": self.now(), "space": self.about(space), "thread": {"name": thread}, "threadReply": "thread" in v, "accessoryWidgets": v.get("accessoryWidgets", []), "by": "app", "once": (q.get("requestId"), space), "files": files}
        if "privateMessageViewer" in v: self.private.append((v["privateMessageViewer"]["name"], v["text"]))
        else: self.all.append(m)
        return 200, {k: x for k, x in m.items() if k not in ("by", "once", "files")}
    def change(self, name, a):
        m = next((m for m in self.all if m["name"] == name), None)
        if not m: return self.no(404, "NOT_FOUND", "Message not found")
        if m["by"] != "app": return self.no(403, "PERMISSION_DENIED", "This Chat app can only change its own messages")
        if a.method == "DELETE": self.all.remove(m); return 200, {}
        assert a.method == "PATCH"; mask, v = a.query["updateMask"].split(","), a.json; assert set(mask) == set(v) <= {"text", "accessoryWidgets"}, (mask, v)
        bad = self.words(v)
        if bad: return self.no(400, "INVALID_ARGUMENT", bad)
        m.update(v); return 200, {k: x for k, x in m.items() if k not in ("by", "once", "files")}
