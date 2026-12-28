#!/usr/bin/env python3
"""Your own mailbox, for an agent: an MCP server in one file, with nothing but Python 3.11.

    mail.py SETTINGS read     search and read mails, and nothing else
    mail.py SETTINGS write    put drafts into your Drafts folder, and send

They are two servers, because what they say is of two kinds. A mail has the words of strangers, so a reader
goes over them before the agent hears of it. What `write` says are only its own words, so it can say exactly
whether a mail went out. ../README.md says how both are set up, and what the lines in SETTINGS are.
"""
import base64, datetime, email, email.message, email.policy, email.utils, fcntl, hashlib, html, imaplib, importlib, json, os, re, smtplib, ssl, sys, time, zoneinfo

imaplib._MAXLINE = 10_000_000   # A search in a large mailbox answers with one long line.
PAGE, LARGEST_MAIL, LARGEST_FILE = 12_000, 40_000_000, 1_400_000
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()


SEEN = rb"\Seen"   # Python before 3.12 takes no backslash inside of an f-string.
class No(Exception):
    """It didn't work, in words of ours. Those of the mail server are never in it, because nobody has read them."""


class NoFolder(No): pass


class Settings:
    def __init__(self, path):
        self.path, self.all = path, {}
        for line in open(path, encoding="utf-8"):
            name, _, value = line.strip().partition(" ")
            if name and not name.startswith("#"): self.all[name] = value.strip()
        for name in ("user", "broker" if "kind" in self.all else "password_file"):
            if name not in self.all: raise No(f"{path} needs a line `{name} …`")
    def get(self, name, default=""): return self.all.get(name, default)
    def yes(self, name): return self.get(name) == "yes"
    def place(self, name, port):
        host, _, given = self.get(name).partition(":")
        if not host: raise No(f"{self.path} has no line `{name} …`")
        # In the clear only on this very machine, for a test or a tunnel.
        if self.yes("plain") and host not in ("127.0.0.1", "localhost", "::1"): raise No("`plain yes` is only for a server on this machine")
        return host, int(given or port)
    def password(self):
        path = os.path.join(os.path.dirname(os.path.abspath(self.path)), os.path.expanduser(self.get("password_file")))
        try:
            if os.stat(path).st_mode & 0o77: raise No(f"others can read {path}. Your owner puts that right with: chmod 600 {path}")
            return open(path, encoding="utf-8").read().strip()
        except FileNotFoundError: raise No("there is no password for this mailbox any more. The account was taken away, or never set up")
    def tls(self): return ssl.create_default_context(cafile=self.get("ca_file") or None)
    def zone(self):
        if not self.get("zone"): return None
        try: return zoneinfo.ZoneInfo(self.get("zone"))
        except Exception: raise No(f"this machine doesn't know the zone {self.get('zone')}")


# IMAP (RFC 3501, RFC 9051).

def folder_name(raw):
    """A folder as people write it, from UTF-7 as IMAP has it (RFC 3501, 5.1.3)."""
    return re.sub(r"&([^-]*)-", lambda m: base64.b64decode(m[1].replace(",", "/") + "=" * (-len(m[1]) % 4)).decode("utf-16-be", "replace") if m[1] else "&", raw)

def folder_raw(name):
    out = re.sub(r"[^\x20-\x25\x27-\x7e]+|&", lambda m: "&-" if m[0] == "&" else "&" + base64.b64encode(m[0].encode("utf-16-be")).decode().rstrip("=").replace("/", ",") + "-", name)
    return '"' + out.replace("\\", "\\\\").replace('"', '\\"') + '"'


class Pieces:
    """Texts of a search go as literals, so nothing in them is ever taken for a command."""
    def __init__(self, later): self.later = later
    def next(self, _): return self.later.pop(0)


class Box:
    def __init__(self, settings): self.s, self.way, self.at = settings, None, None
    def __enter__(self): return self
    def __exit__(self, *_): self.close()
    def close(self):
        way, self.way, self.at = self.way, None, None
        if way:
            try: way.logout()
            except (OSError, imaplib.IMAP4.error): pass
    def open(self):
        if self.way:
            try:
                if self.way.noop()[0] == "OK": return self.way
            except (OSError, imaplib.IMAP4.error): pass
            self.way = self.at = None
        host, port = self.s.place("imap", 993); password = self.s.password()
        try: way = imaplib.IMAP4(host, port, timeout=30) if self.s.yes("plain") else imaplib.IMAP4_SSL(host, port, ssl_context=self.s.tls(), timeout=30)
        except ssl.SSLError: raise No(f"{host} can't show that it is who it says, so nothing was sent there")
        except (OSError, imaplib.IMAP4.error): raise No(f"{host} can't be reached. Try again later")
        try:
            if "AUTH=PLAIN" in way.capabilities: way.authenticate("PLAIN", lambda _: f"\0{self.s.get('user')}\0{password}".encode())
            else: way.login(self.s.get("user"), password)
        except imaplib.IMAP4.error: raise No(f"{host} doesn't take the password. It may have been withdrawn, or the provider wants a password made for this program")
        self.way = way; return way
    def do(self, what, *args):
        """One command. Whatever goes wrong, the line is closed, because nobody knows where in the talk it is."""
        try: ok, got = getattr(self.way, what)(*args)
        except (OSError, imaplib.IMAP4.abort): self.way = self.at = None; raise ConnectionError
        except imaplib.IMAP4.error: raise No("the mail server didn't understand that")
        if ok != "OK": raise No("the mail server refused that")
        return got
    def folders(self):
        """Each folder, with what it is for (RFC 6154)."""
        out = []
        for line in self.do("list"):
            if isinstance(line, tuple): marks, name = line[0], line[1].decode("ascii", "replace")
            elif line and (m := re.match(rb'\(([^)]*)\) (?:"(?:\\.|[^"])*"|NIL) (.*)$', line)):
                marks, name = m[1], m[2].decode("ascii", "replace").strip()
                if name.startswith('"'): name = re.sub(r"\\(.)", r"\1", name[1:-1])
            else: continue
            out.append((folder_name(name), {w.lower() for w in re.findall(r"\\\w+", marks.decode("ascii", "replace"))}))
        return out
    def special(self, kind, names):
        if given := self.s.get(kind): return given
        all_ = self.folders()
        for name, marks in all_:
            if "\\" + kind in marks: return name
        for name, marks in all_:
            if re.split(r"[/.]", name)[-1].lower() in names and "\\noselect" not in marks: return name
        return None
    def drafts(self): return self.special("drafts", ("drafts", "draft", "entwürfe", "concepten", "brouillons", "borradores", "bozze"))
    def sent(self): return self.special("sent", ("sent", "sent mail", "sent items", "sent messages", "gesendet", "verzonden", "envoyés", "enviados", "inviata"))
    def enter(self, name):
        """Opens a folder to look and never to change, and says which numbering it has (RFC 3501, 2.3.1.1)."""
        if self.at == name: return self.age
        try: self.do("select", folder_raw(name), True)
        except No: raise NoFolder("there is no such folder") from None
        self.at, self.age = name, (self.way.response("UIDVALIDITY")[1] or [b""])[0]
        self.age = (self.age or b"").decode()
        return self.age
    def search(self, name, what):
        """The numbers of the mails that fit, the newest last. `what` has pairs of a word of IMAP and its text, if it has one."""
        self.enter(name)
        line, later = "", [b""]
        for word, text in what:
            if text is None: line += f" {word}"; later[-1] += f" {word}".encode(); continue
            raw = text.encode(); head = f" {word} {{{len(raw)}}}".encode()
            later[-1] += head; later.append(raw)
        first, rest = later[0].decode().strip(), later[1:]
        strange = any(not (t or "").isascii() for _, t in what)
        if rest: self.way.literal = Pieces(rest).next
        got = self.do("uid", "SEARCH", *(["CHARSET", "UTF-8"] if strange else []), first)
        return [int(n) for n in b" ".join(g for g in got if g).split()]
    def fetch(self, numbers, what):
        """What the server has of each, as `{number: (line, bytes)}`."""
        out, line, data = {}, b"", b""
        for g in self.do("uid", "FETCH", ",".join(map(str, numbers)), what):
            if isinstance(g, tuple): line, data = g[0], g[1]; continue
            line += g or b""
            if m := re.search(rb"\bUID (\d+)", line): out[int(m[1])] = (line, data)
            line, data = b"", b""
        return out
    def with_id(self, folder, mid): return self.search(folder, [("HEADER Message-ID", mid)]) if folder else []


def again_if_cut(box, run):
    """Looking twice does no harm, and a line that was idle is often dead."""
    for last in (False, True):
        try: box.open(); return run()
        except ConnectionError:
            if last: raise No("the line to the mail server broke. Try again later")


# What a mail says.

def sender(text):
    """Who wrote it. The address stands at the end, behind a name that they chose, however long that is."""
    return text if len(text) <= 120 else text[:60] + " … " + text[-57:]

def header(m, name, default=""):
    """What a line of its head says. If who it names isn't written as the rules want, a program that reads it by them finds the first address
    and drops the rest, so somebody could put another's in front of their own. Then it is shown as it came."""
    plain = lambda text: re.sub(r"\s+", " ", str(text)).strip()
    try:
        if name in ("From", "Reply-To", "To", "Cc") and hasattr(m, "raw_items"):
            came = [plain(v) for k, v in m.raw_items() if k.lower() == name.lower()]
            if len(came) > 1: return f"{len(came)} at once, which no proper mail has: " + " | ".join(came)
            if came and getattr(m[name], "defects", None): return came[0]
        return plain(m.get(name, default))
    except Exception: return default

def words_of(m):
    part = m.get_body(preferencelist=("plain", "html"))
    if part is None: return ""
    try: text = part.get_content()
    except (LookupError, UnicodeError, KeyError): text = (part.get_payload(decode=True) or b"").decode("utf-8", "replace")
    if part.get_content_type() == "text/html":
        text = re.sub(r"(?is)<(script|style|head)\b.*?</\1>", "", text)
        text = html.unescape(re.sub(r"<[^>]*>", "", re.sub(r"(?i)<(br|/p|/div|/tr|/h\d|/li)\b[^>]*>", "\n", re.sub(r"\s+", " ", text))))
    return re.sub(r"[ \t]*\n(\s*\n){2,}", "\n\n", text.replace("\r\n", "\n")).strip()

def files_of(m): return [p for p in m.walk() if not p.is_multipart() and (p.get_filename() or p.get_content_disposition() == "attachment")]

def invitations(m):
    """Invitations to a meeting (RFC 6047): the lines that matter, as they are."""
    for p in m.walk():
        if p.get_content_type() != "text/calendar": continue
        text = re.sub(r"\r?\n[ \t]", "", (p.get_payload(decode=True) or b"").decode("utf-8", "replace"))
        yield "\n".join(l for l in text.splitlines() if re.match(r"(METHOD|SUMMARY|DTSTART|DTEND|DURATION|RRULE|LOCATION|ORGANIZER|STATUS|RECURRENCE-ID|SEQUENCE|UID)[;:]", l))[:2_000]

def cut(text, start, most):
    """A page that begins at this byte."""
    raw = text.encode(); page = raw[start:start + most].decode("utf-8", "ignore")
    return page, start + most if start + most < len(raw) else 0


class Reader:
    def __init__(self, settings): self.s, self.box = settings, Box(settings)
    TOOLS = [
        {"name": "search", "description": "Search your owner's mail, the newest first. Each mail has a number, for `read` and to answer it.", "inputSchema": {"type": "object", "properties": {
            "words": {"type": "string", "description": "all of these, anywhere in it. \"in quotes\" means exactly so"}, "from": {"type": "string"}, "to": {"type": "string"}, "subject": {"type": "string"},
            "since": {"type": "string", "description": "2026-05-31"}, "before": {"type": "string"}, "unread": {"type": "boolean"}, "folder": {"type": "string", "description": "INBOX if you don't say"},
            "most": {"type": "integer", "description": "10 if you don't say, at most 30"}}}},
        {"name": "read", "description": "Read one mail of your owner by its number. With `file` you get one of its files instead.", "inputSchema": {"type": "object", "properties": {
            "mail": {"type": "integer"}, "folder": {"type": "string"}, "file": {"type": "integer", "description": "1 is the first"}, "from": {"type": "integer", "description": "where to go on in a long one"}}, "required": ["mail"]}},
    ]
    def when(self, m, theirs):
        """By the mail itself, or else by the server. A sender can write any date, also one that no calendar has."""
        for read in (lambda: email.utils.parsedate_to_datetime(header(m, "Date")), theirs):
            try:
                at = read()
                if at.tzinfo: return at.astimezone(self.s.zone()).strftime("%Y-%m-%d %H:%M")
            except (TypeError, ValueError, IndexError, OverflowError): pass
        return "no date"
    def enter(self, folder):
        try: return self.box.enter(folder)
        except NoFolder: raise No("there is no such folder. They are: " + ", ".join(n for n, m in self.box.folders() if "\\noselect" not in m)) from None
    def known(self, folder, age):
        """The server may number a folder anew (RFC 3501, 2.3.1.1). A number from before would then be another mail."""
        path = self.s.path + ".seen"
        try: seen = json.load(open(path, encoding="utf-8"))
        except (OSError, ValueError): seen = {}
        before = seen.get(folder)
        if before == age: return True
        with open(path + ".new", "w", encoding="utf-8") as f: json.dump({**seen, folder: age}, f)
        os.rename(path + ".new", path); return before is None
    def search(self, words="", folder="INBOX", since="", before="", unread=False, most=10, **more):
        what = [(k, None) for k in ["UNDELETED"] + ["UNSEEN"] * bool(unread)]
        for name, day in (("SINCE", since), ("BEFORE", before)):
            if not day: continue
            try: d = datetime.date.fromisoformat(day)
            except ValueError: raise No("a day looks like 2026-05-31")
            what.append((f"{name} {d.day}-{MONTHS[d.month - 1]}-{d.year}", None))
        what += [(k.upper(), more[k]) for k in ("from", "to", "subject") if more.get(k)]
        what += [("TEXT", quoted or bare) for quoted, bare in re.findall(r'"([^"]+)"|(\S+)', words)]
        self.enter(folder); found = self.box.search(folder, what); most = max(1, min(int(most), 30)); self.known(folder, self.box.age)
        if not found: return "No mail fits."
        arrived = lambda line: lambda: datetime.datetime.strptime(re.search(rb'INTERNALDATE "([^"]+)"', line)[1].decode().strip(), "%d-%b-%Y %H:%M:%S %z")
        got = self.box.fetch(found[-most:], "(UID FLAGS INTERNALDATE RFC822.SIZE BODY.PEEK[HEADER.FIELDS (FROM TO DATE SUBJECT MESSAGE-ID)])")
        return f"{len(found)} fit{', and these are the newest' if len(found) > len(got) else ''}." + self.listed([(n, email.message_from_bytes(raw, policy=email.policy.default), arrived(line), SEEN not in line, int((re.search(rb"RFC822\.SIZE (\d+)", line) or [0, 0])[1])) for n, (line, raw) in sorted(got.items(), reverse=True)], folder.upper() != "INBOX")
    def listed(self, mails, to):
        """A line for each `(number, its head, when it came, unread, size)`, and whom it is to if that isn't clear."""
        out, ids = [], {}
        for n, m, arrived, unread, size in mails:
            mid = header(m, "Message-ID")
            # Anybody can write the number of somebody else's mail into theirs, and must not get it out of sight by that.
            mid = mid and (mid, header(m, "From"))
            if mid and mid in ids: out[ids[mid]] += f" (it came twice, also as {n})"; continue
            if mid: ids[mid] = len(out)
            out.append(f"mail {n}: {self.when(m, arrived)}{', unread' if unread else ''}, from {sender(header(m, 'From'))}{', to ' + header(m, 'To')[:120] if to else ''}: {header(m, 'Subject')[:200] or '(no subject)'}{f' ({size // 1000} KB)' if size > 100_000 else ''}")
        return " The number of each mail is needed to read or answer it.\n" + "\n".join(out)
    def read(self, mail, folder="INBOX", file=0, **more):
        age = self.enter(folder)
        if not self.known(folder, age): raise No("the mail server has given all mails new numbers. Search again")
        got = self.box.fetch([mail], "(UID RFC822.SIZE)")
        if mail not in got: raise No(f"there is no mail {mail} in {folder} any more")
        if int((re.search(rb"RFC822\.SIZE (\d+)", got[mail][0]) or [0, 0])[1]) > LARGEST_MAIL: raise No("that mail is too large to read here")
        return self.shown(mail, self.box.fetch([mail], "(UID BODY.PEEK[])")[mail][1], file, more)
    def shown(self, mail, raw, file, more):
        m = email.message_from_bytes(raw, policy=email.policy.default); files = files_of(m)
        if file:
            if not 1 <= file <= len(files): raise No(f"that mail has {len(files)} files")
            data = files[file - 1].get_payload(decode=True) or b""
            if len(data) > LARGEST_FILE: raise No(f"that file has {len(data) // 1000} KB, and at most {LARGEST_FILE // 1000} go through here")
            return {"content": [{"type": "resource", "resource": {"uri": f"mail:{mail}/{file}", "mimeType": files[file - 1].get_content_type(), "blob": base64.b64encode(data).decode()}}]}
        page, next_ = cut(words_of(m) or "(It has no text.)", int(more.get("from") or 0), PAGE)
        top = [f"{k}: {header(m, k)[:500]}" for k in ("From", "Reply-To", "To", "Cc", "Date", "Subject") if m.get(k)]
        top += [f"File {i + 1}: {p.get_filename() or 'no name'}, {p.get_content_type()}, {len(p.get_payload(decode=True) or b'') // 1000} KB" for i, p in enumerate(files)]
        top += ["An invitation:\n" + i for i in invitations(m)]
        return "\n".join(top) + "\n\n" + page + (f"\n\n[There is more. Go on with from {next_}]" if next_ else "")


# Writing.

ADDRESS = re.compile(r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,250})\.[A-Za-z0-9-]{2,}")
WRITE = {"to": {"type": "array", "items": {"type": "string"}, "description": "addresses"}, "cc": {"type": "array", "items": {"type": "string"}}, "subject": {"type": "string"},
         "text": {"type": "string"}, "answers": {"type": "integer", "description": "the number of the mail in INBOX that this answers"}}


class Book:
    """What was tried to send. It is written down before anything goes out, so nothing goes out twice, whatever breaks.
    It has no words of a mail, only what stands for them."""
    def __init__(self, path): self.path = path
    def __enter__(self):
        self.f = open(self.path, "a+", encoding="ascii"); os.chmod(self.path, 0o600); fcntl.flock(self.f, fcntl.LOCK_EX); self.f.seek(0)
        self.all = {l[0]: (l[1], int(l[2])) for l in (line.split() for line in self.f) if len(l) == 3}
        return self
    def __exit__(self, *_): self.f.close()
    def note(self, mid, state): self.all[mid] = (state, int(time.time())); self.f.write(f"{mid} {state} {int(time.time())}\n"); self.f.flush(); os.fsync(self.f.fileno())


class Writer:
    def __init__(self, settings): self.s, self.box = settings, Box(settings)
    TOOLS = [
        {"name": "draft", "description": "Put a mail into your owner's Drafts folder. Nothing is sent. They can change it and send it themselves.", "inputSchema": {"type": "object", "properties": WRITE, "required": ["to", "subject", "text"]}},
        {"name": "send", "description": "Send a mail in your owner's name. They are asked first and see every word. The same mail isn't sent twice unless you say `again`.", "inputSchema": {"type": "object", "properties": {
            **WRITE, "again": {"type": "boolean", "description": "send the same once more, on purpose"}}, "required": ["to", "subject", "text"]}},
    ]
    def mail(self, kind, n, to, subject, text, cc=(), answers=0):
        me = self.s.get("address") or self.s.get("user"); to, cc = list(dict.fromkeys(to)), list(dict.fromkeys(cc or ()))
        if not to: raise No("it needs an address in `to`")
        if len(to) + len(cc) > 20: raise No("a mail from here goes to 20 people at most")
        for a in to + cc:
            if not ADDRESS.fullmatch(a): raise No(f"`{a[:80]}` isn't an address such as bo@example.com, and only those can be used here")
        if re.search(r"[\r\n\0]", subject): raise No("a subject is one line")
        if len(text) > 200_000: raise No("that is too long for a mail")
        m = email.message.EmailMessage(policy=email.policy.SMTP.clone(cte_type="7bit"))
        m["From"] = email.utils.formataddr((self.s.get("name"), me)) if self.s.get("name") else me
        m["To"] = ", ".join(to)
        if cc: m["Cc"] = ", ".join(cc)
        m["Subject"], m["Date"] = subject, email.utils.format_datetime(datetime.datetime.now(self.s.zone()).astimezone())
        # The same words to the same people are the same mail. So it is found again, whoever put it where.
        stands_for = json.dumps([kind, n, me, sorted(a.lower() for a in to), sorted(a.lower() for a in cc), subject, text, answers or 0])
        m["Message-ID"] = mid = self.mid = f"<{hashlib.sha256(stands_for.encode()).hexdigest()[:40]}@{me.split('@')[-1]}>"
        if answers:
            theirs = self.answered(answers)
            ids = lambda name: re.findall(r"<[!-;=?-~]{1,300}>", str(theirs.get(name, "")))
            if last := ids("Message-ID")[:1]: m["In-Reply-To"] = last[0]; m["References"] = " ".join((ids("References") + last)[-10:])
        # Whatever can't be written down as a mail shows here, before anybody notes that it is on its way.
        try: m.set_content(text); m.as_bytes()
        except (ValueError, LookupError): raise No("there are characters in it that no mail can carry") from None
        return m, mid, to + cc
    def answered(self, n):
        self.box.enter("INBOX"); got = self.box.fetch([n], "(UID BODY.PEEK[HEADER.FIELDS (MESSAGE-ID REFERENCES)])").get(n)
        if not got: raise No(f"there is no mail {n} in INBOX, so it can't be answered. Search again, or leave out `answers`")
        return email.message_from_bytes(got[1], policy=email.policy.compat32)
    def put(self, folder, m, marks):
        try: self.box.do("append", folder_raw(folder), marks, imaplib.Time2Internaldate(time.time()), m.as_bytes())
        except ConnectionError:
            # It may be there or not. That can be seen.
            self.box.open()
            if not self.box.with_id(folder, m["Message-ID"]): raise No("the line to the mail server broke, and it isn't there")
    def draft(self, **what):
        m, mid, _ = again_if_cut(self.box, lambda: self.mail("draft", 0, **what)); folder = again_if_cut(self.box, self.box.drafts)
        if not folder: raise No("this mailbox has no folder for drafts that I could find. Your owner can name it with `drafts NAME`")
        if again_if_cut(self.box, lambda: self.box.with_id(folder, mid)): return "The same draft is there already."
        self.put(folder, m, r"(\Draft \Seen)"); self.box.at = None
        return "It is in the Drafts folder. Nothing was sent."
    def look_for(self, mid):
        """Whether a mail went out, by looking where it would be: in the folder for what was sent, and in our own inbox, if we get a copy."""
        end = time.time() + float(self.s.get("look_for", "8"))
        while True:
            try:
                self.box.open(); self.box.at = None
                if self.box.with_id(self.box.sent(), mid) or self.s.yes("copy") and self.box.with_id("INBOX", mid): return True
            except (No, ConnectionError): pass
            if time.time() >= end: return False
            time.sleep(0.5)
    def send(self, again=False, **what):
        """Whatever went wrong before anything was handed over, it says that nothing went out. But not if the same was on its way before,
        and nobody could find out what became of it."""
        self.mid = None
        try: return self.try_to_send(again, **what)
        except No as e:
            with Book(self.s.path + ".sent") as book: state, at = book.all.get(self.mid, ("", 0))
            if state.startswith(("began", "draft=")) and not str(e).startswith("Nobody knows"): raise No(f"{self.unknown(at)} It can't be looked up now: {e}")
            raise No(str(e) if re.match("(?i)nothing was sent|nobody knows", str(e)) else f"nothing was sent: {e}")
    def try_to_send(self, again, **what):
        with Book(self.s.path + ".sent") as book:
            n = 0
            while True:
                m, mid, people = again_if_cut(self.box, lambda: self.mail("send", n, **what)); state, at = book.all.get(mid, ("", 0))
                if state == "began" or state.startswith("draft="):
                    # Somebody was cut off here before, by this way or by that of a sign-in. Look first.
                    if self.look_for(mid): book.note(mid, "sent"); state = "sent"
                    elif not again: raise No(self.unknown(at))
                if state in ("", "refused"): break
                if not again:
                    return f"Not sent, because exactly this went out already on {self.day(at)}. If it is meant to go out once more, say `again`."
                n += 1
            book.note(mid, "began")
            try: self.hand_over(m, people)
            except No: book.note(mid, "refused"); raise
            except ConnectionError:
                if not self.look_for(mid): raise No(self.unknown(time.time()))
                book.note(mid, "sent"); return "Sent. The answer of the mail server got lost, but the mail is there among those that went out."
            book.note(mid, "sent")
        return "Sent." + self.keep(m, mid)
    def day(self, at): return datetime.datetime.fromtimestamp(at, self.s.zone()).strftime("%Y-%m-%d at %H:%M")
    def unknown(self, at): return f"Nobody knows if this went out on {self.day(at)}: the line broke before the mail server answered, and the mail isn't among those that were sent. It wasn't tried again. Tell your owner. Only if they want it sent anyway, say `again`."
    def keep(self, m, mid):
        """Into the folder for what was sent, unless the mail server does that itself."""
        if self.s.yes("keeps_sent"): return ""
        try:
            self.box.open(); folder = self.box.sent()
            if folder and not self.box.with_id(folder, mid): self.put(folder, m, r"(\Seen)")
            self.box.at = None; return "" if folder else " It isn't kept anywhere, because this mailbox has no folder for sent mail."
        except (No, ConnectionError): return " It couldn't be put into the folder for sent mail."
    def hand_over(self, m, people):
        """SMTP (RFC 5321). `No` means that nothing went out. `ConnectionError` means that nobody knows."""
        host, port = self.s.place("smtp", 465); me = self.s.get("address") or self.s.get("user"); password = self.s.password()
        if self.s.yes("copy") and me not in people: people = people + [me]
        try:
            if self.s.yes("plain"): way = smtplib.SMTP(host, port, timeout=30)
            elif port == 465: way = smtplib.SMTP_SSL(host, port, timeout=30, context=self.s.tls())
            else: way = smtplib.SMTP(host, port, timeout=30); way.starttls(context=self.s.tls())
        except ssl.SSLError: raise No(f"nothing was sent: {host} can't show that it is who it says")
        except (OSError, smtplib.SMTPException): raise No(f"nothing was sent: {host} can't be reached, or offers no encryption")
        try:
            try:
                way.login(self.s.get("user"), password)
                if way.mail(me)[0] != 250: raise No("nothing was sent: the mail server doesn't take mails from this address")
                for a in people:
                    # All or nobody, so that it is never half sent.
                    code = way.rcpt(a)[0]
                    if code not in (250, 251): raise No(f"nothing was sent to anybody: the mail server {'has no use for' if code >= 500 else 'can not take now, only later,'} the address {a}")
                if way.docmd("DATA")[0] != 354: raise No("nothing was sent: the mail server doesn't want it")
            except smtplib.SMTPAuthenticationError: raise No(f"nothing was sent: {host} doesn't take the password. It may have been withdrawn, or the provider wants a password made for this program")
            except (OSError, smtplib.SMTPException): raise No("nothing was sent: the line to the mail server broke before the mail was on its way")
            raw = re.sub(rb"(?m)^\.", b"..", m.as_bytes()); raw = raw if raw.endswith(b"\r\n") else raw + b"\r\n"
            # From here on it may have gone out, whatever happens. RFC 5321, 4.5.3.2.6 wants ten minutes of patience for this answer.
            try: way.sock.settimeout(float(self.s.get("patience", "60"))); way.send(raw + b".\r\n"); code = way.getreply()[0]
            except (OSError, smtplib.SMTPException): raise ConnectionError
            # Only a whole answer says what became of it. What was cut short, or isn't one, says nothing.
            if not 200 <= code < 300 and not 400 <= code < 600: raise ConnectionError
            if code >= 400: raise No("nothing was sent: the mail server refused the mail" + ("" if code >= 500 else " for now. Try again later"))
        finally:
            try: way.close()
            except OSError: pass


def serve(kit):
    for line in sys.stdin:
        q = json.loads(line)
        if "id" not in q: continue
        what, given = q.get("method"), q.get("params") or {}
        out = {}
        if what == "initialize": out = {"protocolVersion": given.get("protocolVersion"), "capabilities": {"tools": {}}, "serverInfo": {"name": "mail", "version": "1"}}
        elif what == "tools/list": out = {"tools": kit.TOOLS}
        elif what == "tools/call":
            name = given.get("name")
            try:
                if name not in [t["name"] for t in kit.TOOLS]: raise No("there is no such tool")
                run = lambda: getattr(kit, name)(**(given.get("arguments") or {}))
                got = again_if_cut(kit.box, run) if isinstance(kit, Reader) else run()
                out = got if isinstance(got, dict) else {"content": [{"type": "text", "text": got}]}
            except No as e: out = {"content": [{"type": "text", "text": str(e)}], "isError": True}
            except ConnectionError: out = {"content": [{"type": "text", "text": "the line to the mail server broke. Try again later"}], "isError": True}
            # No mail, however odd, takes the mailbox away. The kind of the error is a word of Python's, and the rest might be a stranger's.
            except Exception as e: kit.box.close(); out = {"content": [{"type": "text", "text": f"something went wrong in here ({type(e).__name__})" + ("" if isinstance(kit, Reader) else ". Look whether it is there or went out before you try again")}], "isError": True}
        elif what != "ping": print(json.dumps({"jsonrpc": "2.0", "id": q["id"], "error": {"code": -32601, "message": "unknown method"}}), flush=True); continue
        print(json.dumps({"jsonrpc": "2.0", "id": q["id"], "result": out}), flush=True)


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[2] not in ("read", "write"): raise SystemExit(__doc__)
    try:
        s, kit = Settings(sys.argv[1]), sys.modules[__name__]
        # The same names there as here, so that its errors are ours.
        if s.get("kind"): sys.modules["mail"] = kit; kit = importlib.import_module({"google": "gmail", "microsoft": "outlook"}[s.get("kind")])
        serve((kit.Reader if sys.argv[2] == "read" else kit.Writer)(s))
    except No as e: raise SystemExit(str(e))
