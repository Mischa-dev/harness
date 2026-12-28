"""Text messages, through Twilio, with a number that you rent there. Never tried with the real one. www.twilio.com couldn't be reached
from where this was written, so it is built from Twilio's OpenAPI description (twilio/twilio-oai at a3e11433), its counter of parts
(TwilioDevEd/message-segment-calculator at e33012a1), and from what a web search quotes of twilio.com/docs, all on 2026-12-26.
`docs/messengers.md` has a page for each claim. It is tested with `pretend_twilio.py`.

It asks Twilio for what came, so it needs no address. Only to send a picture Twilio has to fetch that from you.

An account is `sms:` and the number, such as `sms:+4915112345678`. **Who sends a text can be forged.** Twilio passes on what the
networks say.
"""
import base64, calendar, email.utils, json, os, re, secrets, time, urllib.parse
from gateway import Declined, Later, Never, Route, ask, put_file, utf16
from outside import Door, Paid, mask, masked

API, FILES = "https://api.twilio.com", ("mms.twiliocdn.com", "media.twiliocdn.com", "s3-external-1.amazonaws.com")       # Where it sends us for files is from memory.
BACK, REMEMBERS, LENT = 3 * 86400, 5000, 86400       # How far back it looks after a pause, how many messages it knows again, and how long a picture is there to be fetched.
# GSM 03.38, as Twilio's own counter has it. The second ones take two places.
ONE = set("\n\r !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz¡£¤¥§¿ÄÅÆÉÑÖØÜßàäåæÇèéìñòöøùüΓΔΘΛΞΠΣΦΨΩ")
TWO = set("\x0c[\\]^{|}~€")
# One of these in a text makes all of it cost more than twice as much.
PLAINER = str.maketrans({**dict.fromkeys("“”„«»", '"'), **dict.fromkeys("‘’‚`´", "'"), **dict.fromkeys("–—‑−", "-"), "…": "...", "•": "-", "\u00a0": " ", "\u202f": " ", "\t": " "})
# Alone in a text these make Twilio send that number nothing more, until it says START.
ENDS = {"STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "REVOKE", "OPTOUT"}
SOON = {"20429": 5, "14107": 5, "63038": 3600, "20005": 600}
WHY = {"21610": "they said STOP, and have to say START first", "21408": "your Twilio account may not send to that country", "21608": "a trial account only sends to numbers that you verified", "30034": "in the US the number has to be registered first (A2P 10DLC)",
       "30003": "the phone can't be reached", "30005": "there is no such number", "30006": "that number can't get texts", "30007": "a network took it for spam", "30032": "a toll-free number has to be verified first"}


def parts_of(text):
    """How many messages this is on the bill: 160 letters of the old alphabet or 70 of all others, and 153 or 67 each if there are more."""
    old = all(c in ONE or c in TWO for c in text); sizes = [1 + (c in TWO) for c in text] if old else [utf16(c) for c in text]
    if sum(sizes) <= (160 if old else 70): return 1
    most, count, used = 153 if old else 67, 1, 0
    for n in sizes:
        if used + n > most: count, used = count + 1, 0
        used += n
    return count


class Sms(Paid):
    name, title, longest, size, most, counts = "sms", "Twilio", 1600, staticmethod(lambda text: utf16(text.translate(PLAINER))), 100, "parts of texts"      # as long as it is when it goes out
    keys = {"key": "Your key"}

    def __init__(self, home=None): super().__init__(home); self.door, self.settle, self.checked, self.whole, self.patience, self.stuck = None, 3 if self.is_stand_in() else 20, 0, 0, 5 if self.is_stand_in() else 600, {}

    def ask_more(self, given):
        if not self.here.setting("number"):
            account, number = ask("Your Account SID (AC…):", False), ask("The number that you rent there, such as +15550100:", False)
            if not re.fullmatch(r"AC[0-9a-fA-F]{32}", account) or not re.fullmatch(r"\+\d{6,15}", number): raise SystemExit("One of these isn't right. Nothing was changed.")
            with open(self.folder + "/settings", "a") as f: f.write(f"to {self.here.agent()}\naccount {account}\nnumber {number}\n")
        name = ask("The SID of an API key (SK…), or nothing if you use the Auth Token:", False) or self.here.setting("account")
        word = ask("Its secret, or the Auth Token"); given["key"] = word and base64.b64encode(f"{name}:{word}".encode()).decode()

    def routes(self, given): return [Route("twilio", self.here.setting("service") or API, "Authorization: Basic", "key")]
    def why(self, said): code = str(said.get("code", "")); return code, WHY.get(code) or said.get("message", "")

    def api(self, method, path, form=None, **how):
        path = path if path.startswith("/") else f"/2010-04-01/Accounts/{self.here.setting('account')}/{path}"
        try: return self.call(method, "/twilio" + path, None if form is None else urllib.parse.urlencode(form).encode(), headers={"Content-Type": "application/x-www-form-urlencoded"}, **how)
        except Declined as e:
            if e.code not in SOON: raise
            raise Later(str(e), SOON[e.code]) from None

    def check(self):
        number = self.here.setting("number"); mine = next(iter(self.api("GET", "IncomingPhoneNumbers.json", query={"PhoneNumber": number})["incoming_phone_numbers"]), None)
        if not mine: raise Declined(0, "", f"{number} isn't a number of this account")
        if not (mine.get("capabilities") or {}).get("sms"): raise Declined(0, "", f"{number} can't do texts")
        # From now on nothing gets lost, even if this is only started tomorrow.
        if not self.notes.get("since"): self.notes["since"] = time.time(); self.notes.save()
        return f"signed in as {number}" + (f". Something else answers texts there too, at {urllib.parse.urlsplit(mine['sms_url']).hostname}. Empty that field on the number's page" if mine.get("sms_url") else "")

    # Hearing. Twilio keeps what came, so it is asked every few seconds. That costs nothing there.

    def listen(self):
        if not self.notes.get("since"): self.notes["since"] = time.time(); self.notes.save()
        if self.here.setting("address") and not self.door: self.door = Door(int(self.here.setting("port", "8795")), self.lend)
        every, wait = max(1, int(self.here.setting("every", "5"))), 1
        while True:
            try: self.poll(); self.outcomes(); wait = 1; time.sleep(every)
            except Later as e: self.warn(f"what came waits: {e}"); time.sleep(max(wait, min(e.seconds, 60))); wait = min(wait * 2, 30)

    def pages(self, **query):
        """What went over this number, the newest first."""
        path = "Messages.json"; query["PageSize"] = 50
        while path:
            got = self.api("GET", path, query=query); yield got["messages"]; path, query = got.get("next_page_uri"), None

    def poll(self):
        """Usually one page is enough. Now and then it looks further, because one could have been slow to appear."""
        seen, deep = self.notes.part("seen"), time.monotonic() >= self.whole; since = max(self.notes["since"] - 60, self.notes.get("floor", 0) + 1, time.time() - BACK); new = []
        for page in self.pages(To=self.here.setting("number")):
            fresh = [m for m in page if m.get("direction") == "inbound" and m["sid"] not in seen and when(m) >= since]; new += fresh
            if not page or when(page[-1]) < since or not fresh and not deep: break
        # One that is still coming in is looked at again. The others don't wait for it.
        for m in reversed(new):
            if m.get("status") == "receiving": continue
            try: self.take(m)
            except Later: raise
            except Exception as e: self.warn(f"a text that came was left: {type(e).__name__}")
            if len(seen) >= REMEMBERS: self.notes["floor"] = max(self.notes.get("floor", 0), seen[next(iter(seen))])
            self.notes.put("seen", m["sid"], when(m), REMEMBERS)
        if deep: self.whole = time.monotonic() + 600

    def take(self, m):
        who, text, files = str(m.get("from") or ""), m.get("body") or "", []
        if not re.fullmatch(r"[+\w.-]{2,40}", who) or not self.welcome(who) and not self.is_pairing(): return
        word = text.strip().upper()
        if word in ENDS:
            self.warn(f"{who} said {word}, so Twilio sends them nothing more until they say START")
            # That is what they meant, most likely.
            if word in ("STOP", "STOPALL") and self.is_owner(who): self.here.bring(who, m["sid"], "/stop")
            return
        if int(m.get("num_media") or 0) and self.welcome(who):
            for n, f in enumerate(self.media(m["sid"], files)):
                if f.get("content_type") != "application/smil": files.append((f"{n + 1}.{re.sub(r'[^a-z0-9]', '', f['content_type'].partition('/')[2])[:8] or 'bin'}", 0, lambda path, f=f: self.get(path, m["sid"], f["sid"])))
        self.heard(who, m["sid"], text, name=mask(who), files=files)

    def media(self, message, files):
        """What came with it. After ten minutes of errors it goes on without: one that can't be looked at mustn't keep the others."""
        try: return self.api("GET", f"Messages/{message}/Media.json")["media_list"]
        except (Later, Declined) as e:
            if isinstance(e, Later) and time.monotonic() - self.stuck.setdefault(message, time.monotonic()) < self.patience: raise
            why = str(e)
        def lost(path): raise Declined(0, "", why)
        files.append(("file", 0, lost)); return []

    def get(self, path, message, id):
        got = self.api("GET", f"Messages/{message}/Media/{id}", most=20_000_000, timeout=120, moved=True)
        put_file(path, got if isinstance(got, bytes) else self.direct(got, FILES))

    # Speaking.

    def post(self, to, text, id, again, since, code=None): return self.plain(to, text, id)
    def plain(self, to, text, id, free=False):
        text = text.translate(PLAINER).strip() or "-"
        return self.once(id, to, parts_of(text), lambda *_: self.send(to, Body=text), free, text=text)
    def send(self, to, **what): return self.api("POST", "Messages.json", {"To": to, "From": self.here.setting("number"), **what}, kind="send")["sid"]

    def look(self, id, was):
        """Twilio has no name of ours for a message, so it is found by who, when and what. How soon it is in the list, nobody says."""
        left = was["at"] + self.settle - time.time()
        if left > 0: raise Later("nobody knows yet whether a text went out", left)
        known = {o.get("ref") for o in self.notes.part("out").values()}
        for page in self.pages(To=was["to"], From=self.here.setting("number")):
            for m in page:
                if when(m) < was["at"] - 300: return ""
                # A trial account puts words of its own before each.
                if m.get("direction") != "inbound" and m["sid"] not in known and (m.get("body") or "").strip().endswith(was["text"]) and (int(m.get("num_media") or 0) > 0) == bool(was.get("file")): return m["sid"]
        return ""

    def upload(self, to, file, id, again, since):
        address, size = self.here.setting("address").rstrip("/"), os.path.getsize(file["path"])
        if not address.startswith("https://") and not self.is_stand_in() or not address: raise Never("a file can only be sent as a text if Twilio can fetch it from an address of yours. See `address` in docs/messengers.md")
        if size > (5_000_000 if file["type"] in ("image/jpeg", "image/png", "image/gif") else 500_000): raise Never("it is too large for a text")
        was = self.notes.part("out").get(id) or {}; name = was.get("file") or secrets.token_urlsafe(32)
        os.makedirs(self.folder + "/lent", 0o700, exist_ok=True)
        with open(file["path"], "rb") as f: put_file(f"{self.folder}/lent/{name}", f.read())
        self.notes.put("lent", name, {"type": file["type"] if re.fullmatch(r"[\w.+-]+/[\w.+-]+", file["type"]) else "application/octet-stream", "until": time.time() + LENT})
        self.picture(to, name, id)

    def picture(self, to, name, id): self.once(id, to, 3, lambda *_: self.send(to, MediaUrl=f"{self.here.setting('address').rstrip('/')}/media/{name}"), text="", file=name)

    def lend(self, path, query):
        """Whoever has the address gets the picture, so nobody can guess it, and it is gone after a day."""
        name = path.removeprefix("/media/"); f = self.notes.part("lent").get(name)
        if not re.fullmatch(r"[\w-]{43}", name) or not f or f["until"] < time.time(): return 404,
        try:
            with open(f"{self.folder}/lent/{name}", "rb") as data: return 200, data.read(), f["type"]
        except OSError: return 404,

    def outcomes(self):
        """Whether they arrived. Twilio takes a text first, and only finds out later that it can't be delivered."""
        if time.monotonic() < self.checked: return
        self.checked = time.monotonic() + (2 if self.is_stand_in() else 30)
        for name, f in list(self.notes.part("lent").items()):
            if f["until"] < time.time():
                try: os.unlink(f"{self.folder}/lent/{name}")
                except OSError: pass
                self.notes.put("lent", name, None)
        for id, one in [(i, o) for i, o in list(self.notes.part("out").items()) if o.get("ref") and not o.get("end")][:10]:
            old = time.time() - one["at"]
            try: got = self.api("GET", f"Messages/{one['ref']}.json")
            except Declined: got = {"status": "gone"}
            if got["status"] in ("failed", "undelivered"):
                code = str(got.get("error_code") or "")
                # Nobody was there when Twilio came for the picture, so it surely wasn't sent. Once more.
                if code == "11200" and one.get("file") in self.notes.part("lent") and not id.endswith("-b"):
                    try: self.picture(one["to"], one["file"], f"{id}-b"); self.notes.put("out", id, {**one, "end": True}); continue
                    except Later: continue        # The next look tries it again.
                    except (Declined, Never) as e: self.warn(f"a picture wasn't taken: {e}")
                self.warn(f"a text to {one['to']} didn't arrive: {code} {WHY.get(code) or masked(str(got.get('error_message') or got['status']))}"[:300])
            if got["status"] in ("failed", "undelivered", "delivered", "gone") or old > 3600: self.notes.put("out", id, {**one, "end": True, "text": ""})


def when(m):
    """`date_sent` is empty for one that no address of ours was told of, if I read that right, so this goes by when it was made."""
    try: return calendar.timegm(email.utils.parsedate(m.get("date_created") or m["date_sent"]))
    except (TypeError, KeyError, ValueError): return time.time()


if __name__ == "__main__": Sms.main()
