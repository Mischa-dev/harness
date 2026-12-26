"""A pretend Twilio with phones behind it. It is not Twilio: www.twilio.com couldn't be reached from where this was written, so it does
what twilio/twilio-oai at a3e11433 (twilio_api_v2010) and the quotes that a web search gave of twilio.com/docs, both on 2026-12-26,
say that Twilio does. Guesses are marked.
"""
import base64, email.utils, http.client, re, threading, time, urllib.parse
from stand_in import Limit, StandIn

ACCOUNT, KEY, SECRET, NUMBER = "AC" + "0a" * 16, "SK" + "0b" * 16, "pretend0123456789secret", "+15550100"
ENDS, STARTS = {"STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "REVOKE", "OPTOUT"}, {"START", "UNSTOP", "YES"}


class Twilio(StandIn):
    def __init__(self):
        super().__init__(); self.secret, self.all, self.media, self.phones, self.blocked, self.dead = SECRET, [], {}, set(), set(), set()
        self.count, self.fetched, self.limit, self.slow, self.sms_url, self.trial, self.receiving, self.tokens, self.lent = 0, [], Limit(10, 1), 0.4, "", "", 0, {}, []      # `slow`: how long until a message is in the list, a guess
    def sid(self, kind): self.count += 1; return f"{kind}{self.count:032x}"
    def date(self, t=None): return email.utils.formatdate(t or time.time(), usegmt=False).replace("-0000", "+0000")

    # What people do there.

    def writes(self, number, text, files=(), send=True, at=None):
        with self.turn:
            word = text.strip().upper(); self.phones.add(number)
            if word in ENDS: self.blocked.add(number)
            if word in STARTS: self.blocked.discard(number)
            m = self.message(number, NUMBER, text, "inbound", "received", at); m["num_media"] = str(len(files))
            for name, data in files: id = self.sid("ME"); self.media[id] = {"of": m["sid"], "data": data, "type": "text/plain" if name.endswith("txt") else "application/octet-stream"}
            if self.receiving: m["status"] = "receiving"; threading.Timer(self.receiving, m.update, kwargs={"status": "received"}).start()
            if send: self.all.append(m)
            return m
    def message(self, from_, to, text, direction, status, at=None):
        return {"sid": self.sid("MM" if direction == "mms" else "SM"), "from": from_, "to": to, "body": text, "direction": direction, "status": status, "date_created": self.date(at), "date_sent": self.date(at) if direction != "inbound" else None, "date_updated": self.date(at),
                "num_segments": "1", "num_media": "0", "error_code": None, "error_message": None, "price": None, "price_unit": "USD", "account_sid": ACCOUNT, "api_version": "2010-04-01", "uri": "", "at": time.time()}
    def said(self, number): return [m for m in self.all if m["to"] == number and m["direction"] == "outbound-api"]

    # The API

    def no(self, status, code, words): return status, {"code": code, "message": words, "more_info": f"https://www.twilio.com/docs/errors/{code}", "status": status}
    def do(self, a):
        if a.path.startswith("/signed/"):
            assert "authorization" not in a.headers, "a key for an address that needs none"
            f = self.media.get(a.path[8:]); self.fetched.append(a.path); return (200, f["data"]) if f and f["data"] is not None else (404, b"")
        if a.headers.get("authorization") != "Basic " + base64.b64encode(f"{KEY}:{self.secret}".encode()).decode(): return self.no(401, 20003, "Authenticate")
        top = f"/2010-04-01/Accounts/{ACCOUNT}/"; assert a.path.startswith(top), a.path; rest = a.path[len(top):]
        with self.turn:
            if rest == "IncomingPhoneNumbers.json" and a.method == "GET": return 200, {"incoming_phone_numbers": [{"phone_number": NUMBER, "capabilities": {"sms": True, "mms": True, "voice": True}, "sms_url": self.sms_url}] if a.query["PhoneNumber"] == NUMBER else []}
            if rest == "Messages.json": return self.send(dict(urllib.parse.parse_qsl(a.raw.decode(), keep_blank_values=True, strict_parsing=True)), a) if a.method == "POST" else self.list(a.query)
            if m := re.fullmatch(r"Messages/(\w+)\.json", rest):
                one = next((x for x in self.all if x["sid"] == m[1]), None); return (200, self.shown(one)) if one else self.no(404, 20404, "The requested resource was not found")
            if m := re.fullmatch(r"Messages/(\w+)/Media\.json", rest): return 200, {"media_list": [{"sid": i, "content_type": f["type"], "parent_sid": m[1]} for i, f in self.media.items() if f["of"] == m[1]], "next_page_uri": None}
            if m := re.fullmatch(r"Messages/(\w+)/Media/(\w+)", rest):
                assert self.media[m[2]]["of"] == m[1]; return 307, b"", {"Location": f"{self.url}/signed/{m[2]}"}
        return self.no(404, 20404, "The requested resource was not found")
    def shown(self, m): return {k: v for k, v in m.items() if k not in ("at", "file")}

    def list(self, q):
        """Newest first, and the next page by an address of its own."""
        if "PageToken" in q: some, n, at = self.tokens[q["PageToken"]]
        else:
            assert set(q) <= {"To", "From", "PageSize", "DateSent", "DateSent<", "DateSent>"}, q; n, at = int(q.get("PageSize", 50)), 0; assert 1 <= n <= 1000
            some = [m for m in reversed(self.all) if m["at"] < time.time() - self.slow and all(m[k.lower()] == q[k] for k in ("To", "From") if k in q)]
        next_ = None
        if at + n < len(some): t = f"PASM{len(self.tokens)}"; self.tokens[t] = (some, n, at + n); next_ = f"/2010-04-01/Accounts/{ACCOUNT}/Messages.json?PageSize={n}&Page=1&PageToken={t}"
        return 200, {"messages": [self.shown(m) for m in some[at:at + n]], "page_size": n, "next_page_uri": next_, "uri": ""}

    def send(self, v, a):
        assert a.headers["content-type"] == "application/x-www-form-urlencoded"; extra = set(v) - {"To", "From", "Body", "MediaUrl"}; assert not extra, extra
        if not re.fullmatch(r"\+[1-9]\d{6,14}", v.get("To", "")): return self.no(400, 21211, f"Invalid 'To' Phone Number: {v.get('To')}")
        if v.get("From") != NUMBER: return self.no(400, 21606, "The From phone number is not a valid, SMS-capable inbound phone number for your account")
        if not v.get("Body") and not v.get("MediaUrl"): return self.no(400, 21602, "Message body is required")
        if len(v.get("Body", "").encode("utf-16-le")) // 2 > 1600: return self.no(400, 21617, "The concatenated message body exceeds the 1600 character limit")
        if v["To"] in self.blocked: return self.no(400, 21610, "Attempt to send to unsubscribed recipient")
        if self.limit.take("")[0]: return self.no(429, 20429, "Too Many Requests")
        m = self.message(NUMBER, v["To"], self.trial + v.get("Body", ""), "outbound-api", "queued"); m["file"] = None; self.all.append(m)
        if "MediaUrl" in v: m["num_media"] = "1"; threading.Thread(target=self.fetch, args=(m, v["MediaUrl"]), daemon=True).start()
        elif v["To"] in self.dead: m.update(status="undelivered", error_code=30003, error_message="Unreachable destination handset")
        else: m["status"] = "delivered"
        return 201, self.shown(m)

    def fetch(self, m, url):
        """It gets a picture from the address it was given, without any key."""
        u = urllib.parse.urlsplit(url); line = http.client.HTTPConnection(u.hostname, u.port, timeout=5)
        try: line.request("GET", u.path); r = line.getresponse(); m["file"] = ("", r.read()) if r.status == 200 and r.getheader("content-type") == "image/png" else None; m["status"] = "delivered" if m["file"] else "failed"; m["error_code"] = None if m["file"] else 11200; self.lent.append(u.path)
        except (OSError, http.client.HTTPException): m.update(status="failed", error_code=11200)
        finally: line.close()
