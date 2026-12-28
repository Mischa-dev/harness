"""A pretend WhatsApp Cloud API with people behind it. It is not Meta: developers.facebook.com couldn't be reached from where this was
written, so it does what facebook/openapi at e96a1c9d (business-messaging-api_v23.0.yaml), and the quotes that a web search gave of
developers.facebook.com/documentation/business-messaging/whatsapp, both on 2026-12-26, say that Meta does. Guesses are marked.
"""
import hashlib, hmac, http.client, json, re, secrets, threading, time, urllib.parse
from stand_in import StandIn

TOKEN, SECRET = "EAApretend0123456789token", "pretend0123456789abcdef0123456789"
PHONE, ACCOUNT, NUMBER = "106540352242922", "102290129340398", "15550783881"
DAY = 24 * 3600


class WhatsApp(StandIn):
    def __init__(self):
        super().__init__(); self.token, self.secret, self.people, self.opened, self.sent, self.media, self.callback = TOKEN, SECRET, {}, {}, [], {}, None
        self.subscribed, self.templates, self.typed, self.fetched, self.kept, self.pair = False, {"knock"}, 0, [], [], {}
        self.count, self.late, self.quiet, self.pause, self.hung = 0, False, False, 0, []      # `late`: it only says afterwards that 24 hours are over

    def id(self, kind="wamid."): self.count += 1; return f"{kind}HBgL{self.count:012}"
    def user(self, number, name, id=None, hides=False): self.people[number] = {"name": name, "id": id or f"US.{abs(hash(number)) % 10**20:020}", "hides": hides}

    # What people do there.

    def writes(self, number, text, files=(), at=None, send=True, **more):
        with self.turn:
            p, at = self.people[number], int(at or time.time()); self.opened[number] = max(at, self.opened.get(number, 0)); some = []
            for name, data in files or [(None, None)]:
                m = {"id": self.id(), "timestamp": str(at), "from_user_id": p["id"], **({} if p["hides"] else {"from": number})}
                if name:
                    id = self.id("9"); self.media[id] = {"data": data, "type": "text/plain"}; kind = more.get("kind", "document")
                    m.update({"type": kind, kind: {"id": id, "mime_type": "audio/ogg; codecs=opus" if kind == "audio" else "text/plain", "sha256": hashlib.sha256(data).hexdigest(), **({"filename": name, "caption": text} if kind == "document" else {}), **({"voice": True} if more.get("voice") else {})}})
                else: m.update(type="text", text={"body": text})
                if more.get("forwarded"): m["context"] = {"forwarded": True}
                if more.get("group"): m["group_id"] = more["group"]
                some.append(m)
            event = self.event(messages=some, contacts=[{"profile": {"name": p["name"]}, "user_id": p["id"], **({} if p["hides"] else {"wa_id": number})}])
            if send: self.tell(event)
            return event
    def presses(self, number, m, yes):
        b = next(b["reply"] for b in m["body"]["interactive"]["action"]["buttons"] if b["reply"]["id"].startswith("yes" if yes else "no")); p = self.people[number]
        self.opened[number] = int(time.time())
        self.tell(self.event(messages=[{"id": self.id(), "from": number, "from_user_id": p["id"], "timestamp": str(int(time.time())), "type": "interactive", "context": {"id": m["id"]}, "interactive": {"type": "button_reply", "button_reply": b}}], contacts=[{"profile": {"name": p["name"]}, "wa_id": number, "user_id": p["id"]}]))
    def said(self, number): return [m for m in self.sent if m["to"] in (number, self.people.get(number, {}).get("id"))]

    # The webhook. Signed over the bytes that are sent, with everything but ASCII escaped, and again and again until somebody says 200.

    def event(self, **value): return {"object": "whatsapp_business_account", "entry": [{"id": ACCOUNT, "changes": [{"field": "messages", "value": {"messaging_product": "whatsapp", "metadata": {"display_phone_number": NUMBER, "phone_number_id": PHONE}, **value}}]}]}
    def tell(self, event, keep=True):
        if keep: self.kept.append(event)
        raw = json.dumps(event, separators=(",", ":")).replace("/", "\\/").encode(); threading.Thread(target=self.carry, args=(raw,), daemon=True).start()
    def carry(self, raw, signature=None, tries=400):
        for _ in range(tries):
            time.sleep(self.pause)
            got = self.knock("POST", "/whatsapp", raw, {"Content-Type": "application/json", "X-Hub-Signature-256": signature or "sha256=" + hmac.new(self.secret.encode(), raw, hashlib.sha256).hexdigest()})
            if got and got[0] == 200: return 200
            if self.over: return
            time.sleep(0.25)
        return got and got[0]
    def knock(self, method, path, raw=b"", headers=()):
        try:
            line = http.client.HTTPConnection("127.0.0.1", self.callback, timeout=5); line.request(method, path, raw, dict(headers)); r = line.getresponse(); got = r.status, r.read(); line.close(); return got
        except (OSError, http.client.HTTPException): return None
    over, where, slow = False, None, 0      # `where`: it says that files are somewhere else. `slow`: how long until it says what became of a message
    def close(self): self.over = True; super().close()
    def repeat(self, n):
        for e in self.kept[-n:]: self.tell(e, False)
    def status(self, m, status, **more): threading.Timer(self.slow, self.say_status, (m, status), more).start() if self.slow else self.say_status(m, status, **more)
    def say_status(self, m, status, **more): self.tell(self.event(statuses=[{"id": m["id"], "status": status, "timestamp": str(int(time.time())), "recipient_id": m["to"], **({"biz_opaque_callback_data": m["mark"]} if m["mark"] else {}), **more}]), False)

    # The Graph API

    def no(self, status, code, words, details=""): return status, {"error": {"message": f"(#{code}) {words}", "type": "OAuthException", "code": code, "error_data": {"messaging_product": "whatsapp", "details": details or words}, "fbtrace_id": "A"}}
    def do(self, a):
        if a.headers.get("authorization") != f"Bearer {self.token}": return self.no(401, 190, "Error validating access token: Session has expired")
        if a.path.startswith("/files/"):
            f = self.media.get(a.query.get("mid"))
            if not f or f["data"] is None or f.get("until", 0) < time.time(): return 404, b""
            self.fetched.append(a.query["mid"]); return 200, f["data"]
        _, version, *rest = a.path.split("/"); assert re.fullmatch(r"v2\d\.0", version), a.path; rest = "/".join(rest)
        with self.turn:
            if rest == PHONE and a.method == "GET": return 200, {"id": PHONE, **{k: {"display_phone_number": "+1 555 078 3881", "verified_name": "Ada"}[k] for k in a.query["fields"].split(",")}}
            if rest == f"{ACCOUNT}/subscribed_apps" and a.method == "POST": self.subscribed = True; return 200, {"success": True}
            if rest == f"{PHONE}/media" and a.method == "POST": return self.upload(a)
            if rest == f"{PHONE}/messages" and a.method == "POST": return self.message(a.json)
            if a.method == "GET" and rest in self.media:
                assert a.query.get("phone_number_id") == PHONE; f = self.media[rest]; f["until"] = time.time() + 300
                if f["data"] is None: return self.no(400, 100, "Unsupported get request. Object does not exist")
                return 200, {"id": rest, "messaging_product": "whatsapp", "mime_type": f["type"], "sha256": hashlib.sha256(f["data"]).hexdigest(), "file_size": str(len(f["data"])), "url": f"{self.where or self.url}/files/?mid={rest}&ext=1&hash=x"}
        return self.no(400, 100, "Unsupported request")

    def named(self, a): return "POST typing" if a.path.endswith("/messages") and b'"typing_indicator"' in a.raw else super().named(a)

    def upload(self, a):
        f = a.form(); name, data = f["file"]; type_ = f["type"][1].decode()
        assert f["messaging_product"][1] == b"whatsapp" and name
        if type_.split("/")[0] == "image" and (type_ not in ("image/jpeg", "image/png", "image/webp") or len(data) > 5_000_000) or type_.split("/")[0] in ("audio", "video") and len(data) > 16_000_000: return self.no(400, 131053, "Media upload error")
        id = self.id("8"); self.media[id] = {"data": data, "type": type_}; return 200, {"id": id}

    def message(self, v):
        bad = lambda why: self.no(400, 100, "Invalid parameter", why)
        if v.get("messaging_product") != "whatsapp": return bad("messaging_product")
        if v.get("status") == "read": assert set(v) == {"messaging_product", "status", "message_id", "typing_indicator"} and v["typing_indicator"] == {"type": "text"}, v; self.typed += 1; return 200, {"success": True}
        kind = v.get("type"); extra = set(v) - {"messaging_product", "recipient_type", "to", "recipient", "type", "biz_opaque_callback_data", kind}
        if extra or kind not in v or v.get("recipient_type") != "individual" or ("to" in v) == ("recipient" in v): return bad(f"{extra} {kind}")
        to = v.get("to") or next((n for n, p in self.people.items() if p["id"] == v["recipient"]), "")
        if "to" in v and not to.isdigit(): return bad("to is no number")
        if to not in self.people: return self.no(400, 131026, "Message undeliverable")
        if len(v.get("biz_opaque_callback_data", "")) > 512: return bad("biz_opaque_callback_data")
        one = v[kind]
        if kind == "text":
            if not 1 <= len(one["body"]) <= 4096: return bad("text.body")
            if one.get("preview_url"): self.wrong.append("a preview would fetch what an agent wrote")
        elif kind == "interactive":
            b = [x["reply"] for x in one["action"]["buttons"]]
            if one["type"] != "button" or not 1 <= len(one["body"]["text"]) <= 1024 or not 1 <= len(b) <= 3 or any(not 1 <= len(x["title"]) <= 20 or not 1 <= len(x["id"]) <= 256 for x in b) or len({x["title"] for x in b}) < len(b): return bad("interactive")
        elif kind == "template":
            if one["name"] not in self.templates: return self.no(404, 132001, "Template name does not exist in the translation")
        elif kind in ("image", "document", "audio", "video"):
            if one["id"] not in self.media: return self.no(400, 131053, "Media upload error")
            if self.media[one["id"]]["type"].split("/")[0] != kind and kind != "document" or len(one.get("caption", "")) > 1024: return bad(kind)
        else: return bad("type")
        over = kind != "template" and time.time() - self.opened.get(to, 0) > DAY
        if over and not self.late: return self.no(400, 131047, "Re-engagement message", "Message failed to send because more than 24 hours have passed since the customer last replied to this number.")
        m = {"id": self.id(), "to": to, "body": v, "mark": v.get("biz_opaque_callback_data", ""), "at": time.time(), "file": (one.get("filename", ""), self.media[one["id"]]["data"]) if "id" in one else None}
        if over: self.status(m, "failed", errors=[{"code": 131047, "title": "Re-engagement message", "error_data": {"details": "24 hours"}}])
        else:
            self.sent.append(m)
            if not self.quiet: self.status(m, "delivered"); self.status(m, "sent")         # in any order
        return 200, {"messaging_product": "whatsapp", "contacts": [{"input": to, "wa_id": to}], "messages": [{"id": m["id"]}]}
