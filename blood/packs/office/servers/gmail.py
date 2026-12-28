"""Gmail by its own interface, with the key of `harness sign in google --change`. mail.py starts this where the settings say `kind google`,
and has the tools, their words and all that is known about mails. Here is only what differs from IMAP and SMTP.

The key stays with the broker. This asks it on its socket, for the route in `route`, and never sees the key.

What it goes by was read on 26 December 2026 in Google's description for machines, revision 20261214:
https://gmail.googleapis.com/$discovery/rest?version=v1. ../README.md says what isn't in there and only believed."""
import base64, datetime, email, email.policy, hashlib, http.client, json, os, re, socket, time, urllib.parse
import mail
from mail import No, again_if_cut

WAITS, LARGEST, PAGES = (1, 4), 60_000_000, 20
# Its name in a mail of ours. Gmail may give a mail a Message-ID of its own.
MARK = "X-Office-Mail"
FOLDERS = {"inbox": "INBOX", "sent": "SENT", "drafts": "DRAFT", "spam": "SPAM", "trash": "TRASH", "starred": "STARRED", "important": "IMPORTANT"}


class Box:
    ROUTE, ROOT = "google-mail", "/gmail/v1/users/me/"
    def __init__(self, settings): self.s = settings
    def open(self): pass
    def close(self): pass
    def once(self, method, path, body, raw=False, **headers):
        """`(status, what it says)`. A body that is bytes says itself what it is, in `headers`. ConnectionError means that nobody knows what became of it."""
        c = http.client.HTTPConnection("localhost", timeout=float(self.s.get("patience", "60"))); c.sock = socket.socket(socket.AF_UNIX); c.sock.settimeout(c.timeout)
        try: c.sock.connect(self.s.get("broker"))
        except OSError: c.close(); raise No("the harness can't be reached, and only that has the key for this mailbox") from None
        try:
            c.request(method, f"/{self.s.get('route', self.ROUTE)}{self.ROOT}{path}", body if body is None or isinstance(body, bytes) else json.dumps(body), {"x-harness-for": "*", **({} if body is None else {"Content-Type": "application/json"}), **headers})
            r = c.getresponse(); all_ = r.read(LARGEST + 1)
            if len(all_) > LARGEST: raise No("that mail is too large to read here")
            if raw and r.status == 200: return 200, all_
            try: got = json.loads(all_) if all_.strip() else {}
            except ValueError:
                if r.status < 300: raise ConnectionError from None
                got = {}
            return r.status, got if isinstance(got, dict) else {}
        except (OSError, http.client.HTTPException): raise ConnectionError from None
        finally: c.close()
    def ask(self, method, path, body=None, **query):
        """What Gmail says, or None if it has no such thing. None of its words are passed on when something is wrong."""
        path += "?" + urllib.parse.urlencode(query, doseq=True, quote_via=urllib.parse.quote) if query else ""
        for wait in (*WAITS, None):
            status, got = self.once(method, path, body); e = got.get("error"); e = e if isinstance(e, dict) else {}
            why = {str(x.get("reason")) for k in ("errors", "details") for x in e.get(k) or () if isinstance(x, dict)}
            if status != 429 and not (status == 403 and why & {"rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded", "RATE_LIMIT_EXCEEDED"}): break
            if wait is None: raise No("Gmail says that this was too much at once, so it did nothing. Try again in some minutes")
            time.sleep(wait)
        if 200 <= status < 300: return got
        if status == 404 and e: return None
        # A route that isn't there any more is the broker's own 404.
        if status in (401, 404): raise No("Gmail doesn't let us in: the sign-in there is over, or was taken back. Your owner has to type `harness sign in google --change`, and then `harness restart`")
        if status == 403 and why & {"accessNotConfigured", "SERVICE_DISABLED"}: raise No("the Gmail API isn't switched on in your owner's project at Google. docs/signin.md has the steps")
        if status == 403: raise No("Gmail refused it. The sign-in may be only good for reading. Then your owner has to type `harness sign in google --change`")
        if status >= 500: raise ConnectionError
        raise No("Gmail refused that")
    def listed(self, most, **query):
        """The newest that fit, and whether there are more."""
        out, page = [], {}
        for _ in range(PAGES):
            got = self.ask("GET", "messages", maxResults=most - len(out), **query, **page) or {}
            out += [str(x["id"]) for x in got.get("messages") or ()]
            if len(out) >= most or not got.get("nextPageToken"): return out[:most], len(out) > most or bool(got.get("nextPageToken"))
            page = {"pageToken": got["nextPageToken"]}
        return out, True
    def head(self, id, *names):
        """`(what Gmail knows of it, these lines of its head)`"""
        got = self.ask("GET", f"messages/{plain(id)}", format="metadata", metadataHeaders=names)
        if not got: return None, None
        lines = "".join(f"{h['name']}: {' '.join(str(h['value']).split())}\r\n" for h in (got.get("payload") or {}).get("headers") or () if h["name"].lower() in {n.lower() for n in names})
        return got, email.message_from_string(lines + "\r\n", policy=email.policy.default)
    def numbers(self):
        try: return json.load(open(self.s.path + ".numbers", encoding="ascii"))
        except (OSError, ValueError): return {}
    def number(self, ids):
        """A short number for each mail. It stays the same for as long as it is among the last 5,000 that were shown."""
        all_ = self.numbers(); mine = {id: n for n, id in all_.items()}
        for id in ids:
            n = int(mine.get(id) or 10 ** 8 + int(hashlib.sha256(id.encode()).hexdigest()[:12], 16) % (9 * 10 ** 8))
            while all_.get(str(n), id) != id: n += 1
            all_.pop(str(n), None); all_[str(n)] = id; mine[id] = n
        path = self.s.path + ".numbers"
        with open(path + ".new", "w", encoding="ascii") as f: json.dump(dict(list(all_.items())[-5_000:]), f)
        os.rename(path + ".new", path); return [int(mine[id]) for id in ids]
    def id(self, n):
        if str(n) not in (all_ := self.numbers()): raise No(f"there is no mail {n} that was shown before. Search again")
        return all_[str(n)]


def plain(id):
    if not re.fullmatch(r"[A-Za-z0-9_-]+", id): raise No("Gmail gave no answer that makes sense")
    return id


def bare(subject):
    """A subject without its `Re:`. Gmail takes a mail into a thread only if this is the same."""
    return re.sub(r"(?i)^((re|aw|antw|sv|fwd?|wg)\s*:\s*)+", "", subject).strip()


class Reader(mail.Reader):
    def __init__(self, settings): super().__init__(settings); self.box = Box(settings)
    def label(self, folder):
        """What a folder is there: a label. `all` is every mail, but what is in the trash or spam."""
        if folder.lower() == "all": return {}
        if id := FOLDERS.get(folder.lower()): return {"labelIds": id, **({"includeSpamTrash": "true"} if id in ("SPAM", "TRASH") else {})}
        own = [x for x in (self.box.ask("GET", "labels") or {}).get("labels") or () if x.get("type") == "user"]
        for x in own:
            if str(x.get("name")).lower() == folder.lower(): return {"labelIds": x["id"]}
        raise No("there is no such folder. They are: " + ", ".join(["all", *FOLDERS, *(str(x.get("name")) for x in own)]))
    def search(self, words="", folder="INBOX", since="", before="", unread=False, most=10, **more):
        # In quotes, so that nothing in it is taken for an order to the search.
        term = lambda text: '"' + " ".join(re.sub(r'["\\]', " ", str(text)).split()) + '"'; q = []
        for name, day, off in (("after", since, 1), ("before", before, 0)):
            if not day: continue
            try: q.append(f"{name}:{int(datetime.datetime.fromisoformat(day + 'T00:00').replace(tzinfo=self.s.zone()).timestamp()) - off}")
            except ValueError: raise No("a day looks like 2026-05-31")
        q += [f"{k}:{term(more[k])}" for k in ("from", "to", "subject") if more.get(k)]
        q += [term(quoted or bare) for quoted, bare in re.findall(r'"([^"]+)"|(\S+)', words)]
        where = self.label(folder)
        if unread: where = {**where, "labelIds": [*([where["labelIds"]] if where.get("labelIds") else []), "UNREAD"]}
        ids, rest = self.box.listed(max(1, min(int(most), 30)), **where, **({"q": " ".join(x for x in q if not x.endswith('""'))} if q else {}))
        out = []
        for id, n in zip(ids, self.box.number(ids)):
            got, m = self.box.head(id, "From", "To", "Date", "Subject", "Message-ID")
            if got: out.append((n, m, lambda got=got: datetime.datetime.fromtimestamp(int(got["internalDate"]) / 1000, datetime.timezone.utc), "UNREAD" in (got.get("labelIds") or ()), int(got.get("sizeEstimate") or 0)))
        if not out: return "No mail fits."
        return ("These are the newest that fit, and there are more." if rest else f"{len(out)} fit.") + self.listed(out, folder.upper() != "INBOX")
    def read(self, mail, folder="INBOX", file=0, **more):
        got = self.box.ask("GET", f"messages/{plain(self.box.id(mail))}", format="raw")
        if not got: raise No(f"there is no mail {mail} any more")
        return self.shown(mail, base64.urlsafe_b64decode(str(got.get("raw") or "") + "=="), file, more)


class Writer(mail.Writer):
    """Each mail is first made as a draft, and then that draft is sent. Gmail does that once: a draft that was sent is none any more.
    So whether it is still there says whether it went out, also after a kill."""
    # Whether a draft that is still there is sure not to be on its way.
    SURE = True
    def __init__(self, settings): super().__init__(settings); self.box = Box(settings); self.thread = None
    def answered(self, n):
        got, m = self.box.head(self.box.id(n), "Message-ID", "References", "Subject")
        if not got: raise No(f"there is no mail {n} any more, so it can't be answered. Search again, or leave out `answers`")
        self.thread = str(got.get("threadId") or ""), bare(mail.header(m, "Subject")); return m
    def mail(self, *args, **what): self.thread = None; m, mid, people = super().mail(*args, **what); m[MARK] = mid[1:41]; return m, mid, people
    def make(self, m):
        got = self.box.ask("POST", "drafts", {"message": {"raw": base64.urlsafe_b64encode(m.as_bytes()).decode(), **({"threadId": self.thread[0]} if self.thread and self.thread[0] and m["References"] and self.thread[1] == bare(mail.header(m, "Subject")) else {})}})
        if not got: raise No("Gmail refused that")
        return f"draft={plain(str(got['id']))}/{plain(str(got['message']['id']))}"
    def marked(self, label, mid):
        """The mail with our mark, among the newest there."""
        return any((self.box.head(id, MARK)[1] or {}).get(MARK) == mid[1:41] for id in self.box.listed(25, labelIds=label)[0])
    def look_for(self, mid, label="SENT"):
        end = time.time() + float(self.s.get("look_for", "8"))
        while True:
            try:
                if self.marked(label, mid): return True
            except (No, ConnectionError): pass
            if time.time() >= end: return False
            time.sleep(0.5)
    def is_draft(self, state): return self.box.ask("GET", "drafts/" + state[6:].split("/")[0], format="minimal")
    def hand(self, state): return self.box.ask("POST", "drafts/send", {"id": state[6:].split("/")[0]})
    def went(self, state, mid): return self.look_for(mid)
    def withdrawn(self, state):
        """Takes the draft away, if it is there. Then it never went out, and never will. One that the owner has changed since is theirs."""
        id, was = state[6:].split("/"); got = self.box.ask("GET", f"drafts/{id}", format="minimal")
        if not got: return False
        return (got.get("message") or {}).get("id") != was or self.box.ask("DELETE", f"drafts/{id}") is not None
    def draft(self, **what):
        m, mid, _ = again_if_cut(self.box, lambda: self.mail("draft", 0, **what))
        with mail.Book(self.s.path + ".sent") as book:
            state = book.all.get(mid, ("", 0))[0]
            if state == "began" and again_if_cut(self.box, lambda: self.marked("DRAFT", mid)) or state.startswith("draft=") and again_if_cut(self.box, lambda: self.is_draft(state)): return "The same draft is there already."
            book.note(mid, "began")
            try: book.note(mid, self.make(m))
            except ConnectionError:
                if not self.look_for(mid, "DRAFT"): raise No("the answer got lost, and the draft isn't there")
        return "It is in the Drafts folder. Nothing was sent."
    def try_to_send(self, again, **what):
        with mail.Book(self.s.path + ".sent") as book:
            n = 0
            while True:
                m, mid, _ = again_if_cut(self.box, lambda: self.mail("send", n, **what)); state, at = book.all.get(mid, ("", 0))
                if state.startswith("draft="):
                    # Somebody was cut off here before.
                    if self.went(state, mid): book.note(mid, "sent"); state = "sent"
                    elif self.SURE and again_if_cut(self.box, lambda: self.withdrawn(state)): book.note(mid, "refused"); state = "refused"
                    elif not again: raise No(self.unknown(at))
                # From a time when this mailbox was used with a password.
                if state == "began" and not again: raise No(self.unknown(at))
                if state in ("", "refused"): break
                if not again: return f"Not sent, because exactly this went out already on {self.day(at)}. If it is meant to go out once more, say `again`."
                n += 1
            try: state = self.make(m)
            except ConnectionError: raise No("nothing was sent: the line broke before the mail was on its way. A draft of it may be there")
            book.note(mid, state); wrong = None
            try:
                if self.hand(state): book.note(mid, "sent"); return "Sent."
            except ConnectionError: pass
            except No as e: wrong = e
            # A refusal is one. After anything else it is looked up.
            if not wrong and self.went(state, mid): book.note(mid, "sent"); return "Sent. The answer got lost, but the mail is there among those that went out."
            try: gone = (wrong or self.SURE) and again_if_cut(self.box, lambda: self.withdrawn(state))
            except No: gone = False
            if wrong: book.note(mid, "refused"); raise No(f"nothing was sent: {wrong}" + ("" if gone else ". A draft of it is left"))
            if gone: book.note(mid, "refused"); raise No("nothing was sent: the line broke, and the mail was still a draft. That draft is taken away again")
            raise No(self.unknown(time.time()))
