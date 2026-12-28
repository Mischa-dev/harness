"""What every messenger here has in common, so that a new one is only the talk with its service.

    class Pigeon(Gateway):
        name, title, longest = "pigeon", "Pigeon Post", 500
        keys = {"key": "The key to the loft"}
        def routes(self, given): return [Route("pigeon", "https://loft.example", "Authorization: Bearer", "key")]
        def listen(self): ...           # hear until the connection ends, and hand each message to `self.heard`
        def post(self, to, text, id, again, since, code=None): ...     # say it, and answer what the service calls it
    if __name__ == "__main__": Pigeon.main()

It stands on `sdk/python/harness_channel.py`, which has the order, the retries and the notes about what was sent. Here are
pairing, groups and threads, approvals by a button or in words, splitting, files, answers that grow while they are
written, one worker that takes events in their order, what to remember over a restart, and slowing down.

Who may do what isn't decided here. The file `people` of the home is read only to save work and to keep back what
might go too far: nothing is fetched for somebody nobody reads, and only the owner sees an answer before it is done.
"""
import collections, fcntl, getpass, hashlib, hmac, http.client, json, os, pathlib, queue, re, secrets, shutil, subprocess, sys, threading, time, traceback, urllib.error, urllib.parse, urllib.request
sys.path.insert(0, os.environ.get("HARNESS_SDK") or str(pathlib.Path(__file__).resolve().parents[2] / "sdk/python"))
from harness_channel import Broker, Channel, Later, Line, Never, Refused
import websocket
from websocket import is_here

__all__ = ["Gateway", "Route", "Declined", "Gone", "Later", "Unsure", "Never", "Refused", "ask", "pieces_of", "put_file", "utf16"]

MOST_FILE = 20_000_000       # What the harness takes, in bytes.
WORDS_FIRST = 24             # An answer that grows is only begun with this many letters, since that is what a phone shows of it.
SPARE = 80                   # Room in each message for what is added to it, such as how to answer a question.
Route = collections.namedtuple("Route", "name upstream header key")


class Declined(Exception):
    """The service understood, and doesn't do it. `code` is its own word for why."""
    def __init__(self, status, code="", why=""): super().__init__(" ".join(str(w) for w in (status if status >= 400 else "", code, why) if w)[:300]); self.status, self.code = status, str(code)


class Unsure(Later):
    """It may have been done, and it may not. The others that are `Later` were surely not done."""


class Gone(Exception):
    """The message that was to be changed isn't there any more."""


def utf16(text): return len(text.encode("utf-16-le", "replace")) // 2


def pieces_of(text, longest, size=len):
    """A long text as messages of at most `longest`, cut where it hurts least. A block of code goes on in the next one."""
    out, fence = [], ""
    while True:
        head = fence + "\n" if fence else ""
        if size(head + text) <= longest: return [*out, head + text] if text.strip() or not out else out
        room, low, high = longest - size(head) - 4, 1, len(text)
        while low < high:       # The most letters that fit, however the service counts.
            mid = (low + high + 1) // 2
            if size(text[:mid]) <= room: low = mid
            else: high = mid - 1
        cut = low
        for mark in ("\n\n", "\n", ". ", " "):
            at = text.rfind(mark, low // 3, low)
            if at > 0: cut = at + len(mark); break
        piece, text = text[:cut], text[cut:]
        for line in piece.split("\n"):
            if line.lstrip().startswith("```"): fence = "" if fence else line.strip()[:20]
        if piece.strip(): out.append(head + piece.rstrip("\n ") + ("\n```" if fence else ""))
        if not fence: text = text.lstrip("\n")


class People:
    """The file `people`, read the way the harness does. Several threads ask at once, so one that comes while it is read waits:
    in a list that is only begun the owner would be a stranger, and their words would be left."""
    def __init__(self, home): self.turn = threading.RLock(); self.file, self.was, self.all, self.teams, self.strangers, self.wrong = home + "/people", 0, {}, set(), 0, False
    def look(self):
        with self.turn: return self._look()
    def _look(self):
        try: s = os.stat(self.file); now = (s.st_mtime_ns, s.st_size, s.st_ino)
        except OSError: now = None
        if now == self.was: return self
        all_, teams, strangers, wrong, who = {}, set(), 0, False, None
        try: lines = open(self.file, encoding="utf-8", errors="replace").read().splitlines() if now else []
        except OSError: lines, wrong = [], True
        for l in lines:
            word, _, value = l.strip().partition(" "); value = value.strip()
            if not word or word.startswith("#"): continue
            if word == "person": who = value
            elif word == "account" and who: all_.setdefault(value, who)
            elif word == "team": teams.add(value)
            elif word == "strangers" and value.isdigit(): strangers = int(value)
            elif word != "approve": wrong = True
        self.was, self.all, self.teams, self.strangers, self.wrong = now, all_, teams, strangers, wrong
        return self
    def name(self, account):
        """What the owner calls them, `""` for a colleague who isn't in the file, `None` for a stranger."""
        whole = account.split("/")[0]
        with self.turn: return self.all[whole] if whole in self.all else "" if account.split(":")[0] in self.teams else None


class Notes(dict):
    """What has to be there after a restart. It is only ever behind, never ahead: whatever is heard again counts once."""
    def __init__(self, file):
        self.file, self.turn = file, threading.RLock()
        try: super().__init__(json.load(open(file, encoding="utf-8")))
        except (OSError, ValueError): super().__init__()
    def __setitem__(self, k, v):
        with self.turn: super().__setitem__(k, v)      # Another thread may be writing it all down.
    def part(self, name):
        with self.turn: return self.setdefault(name, {})
    def put(self, name, key, value, most=500):
        with self.turn:
            p = self.part(name); p.pop(key, None)
            if value is not None: p[key] = value
            while len(p) > most: del p[next(iter(p))]
            self.save()
    def save(self):
        with self.turn: secret(self.file, json.dumps(self))


class Pace:
    """When each kind of request may be made again. The empty kind holds for all of them."""
    def __init__(self): self.until = {}
    def slow(self, kind, seconds): self.until[kind] = max(self.until.get(kind, 0), time.monotonic() + seconds)
    def left(self, kind): return max(self.until.get(k, 0) for k in ("", kind)) - time.monotonic()
    def wait(self, kind, most=5):
        left = self.left(kind)
        if left > most: raise Later("it asked for a pause", left)
        if left > 0: time.sleep(left)
        if len(self.until) > 1000: self.until = {k: t for k, t in list(self.until.items()) if t > time.monotonic()}


class Gateway:
    name = title = ""
    longest, size = 2000, staticmethod(len)
    keys = {}                # What `setup` asks for: a file's name in the channel's folder, and the words to ask with.
    has_buttons = False
    edits = 0.0              # The shortest time between two changes of a message, in seconds. 0 if it can't change them.
    types = 0.0              # How often to say that an answer is being written. 0 if it can't be said.
    agent = "harness"        # What it calls itself to the service.

    def __init__(self, home=None):
        self.here = Channel(self.name, home, pieces=lambda text: pieces_of(text, self.longest - SPARE, self.size))
        self.home, self.folder, self.warn = self.here.home, self.here.folder, self.here.warn
        self.people, self.notes, self.pace = People(self.home), Notes(self.folder + "/notes.json"), Pace()
        self.todo, self.asked = queue.Queue(1000), collections.OrderedDict()
        self.brush, self.live, self.left, self.busy = threading.Condition(threading.RLock()), None, None, {}
        self.here.speaks(self._say); self.here.listens(self._hear)

    # What a messenger has to bring. Only `routes`, `listen` and `post` are needed.

    def routes(self, given):
        """What the broker adds a key to: a list of `Route`. `given` are the answers from `setup`."""
        return []
    def listen(self):
        """Hears until the connection ends. Coming back is fine, and so is any error."""
        raise NotImplementedError
    def post(self, to, text, id, again, since, code=None):
        """Says it, and answers what the service calls this message. With `again` it may be there already, said after `since`.
        With `code` it is a question, and with `has_buttons` the two of them are `yes CODE` and `no CODE`."""
        raise NotImplementedError
    def edit(self, to, ref, text, id):
        """Changes it, or raises `Gone`."""
        raise NotImplementedError
    def delete(self, to, ref, id): raise NotImplementedError
    def upload(self, to, file, id, again, since): raise Never(f"files can't be sent to {self.title}")
    def typing(self, to): pass
    def check(self):
        """Whether the keys are right. Answers in words who we are there."""
        return "ready"
    def ask_more(self, given): """What `setup` has to know besides the keys."""

    # Asking the service, through the broker that has the key.

    def call(self, method, path, body=None, *, kind="", headers=(), most=0, timeout=60, query=None, moved=False):
        """What it answers, from JSON, or with `most` up to that many bytes as they are. `Later` if it can't now, `Unsure` if it may
        have done it all the same, and `Declined` if it doesn't want to. With `moved` it is the address, if the service says that it is
        somewhere else."""
        self.pace.wait(kind)
        if query: path += "?" + urllib.parse.urlencode(query)
        line, asked = Broker(self.folder + "/broker.sock", timeout), False
        try:
            line.connect(); asked = True
            data = None if body is None else body if isinstance(body, bytes) else json.dumps(body).encode()
            line.request(method, path, data, {"Content-Type": "application/json", "User-Agent": self.agent, **dict(headers)})
            r = line.getresponse(); raw = r.read(most + 1) if most else r.read(); status, got = r.status, r.headers
        # Its own words could have the path in them, and a path may hold a ticket.
        except Exception as e: raise (Unsure if asked else Later)(f"{self.title} can't be reached: {type(e).__name__}") from None
        finally: line.close()
        self.told(kind, status, got)
        if status == 429:
            wait = told_to_wait(got, raw); self.pace.slow(kind, wait); raise Later(f"{self.title} says to slow down", wait)
        # The broker says of its own errors whether the service may have seen the question.
        if status >= 500: raise (Later if got.get("x-broker-sent") == "no" else Unsure)(f"{self.title} answered {status}", told_to_wait(got, raw, 0))
        if status == 401: raise Later(f"{self.title} doesn't take the key. Put in another with `setup`", 60)
        if most and status < 300: return raw
        if moved and status < 400: return got.get("location") or ""
        try: said = json.loads(raw) if raw.strip() else {}
        except ValueError:
            if status == 413: raise Declined(status, "", "too large") from None
            raise Unsure(f"{self.title} answered {status} with something else than JSON") from None
        if status >= 300: raise Declined(status, *self.why(said if isinstance(said, dict) else {}))
        return said

    def why(self, said):
        """The code and the words in an answer that says no."""
        return said.get("code", ""), said.get("message", "")
    def told(self, kind, status, got):
        """For what a service says in its headers about the next request."""

    # Hearing.

    def _hear(self):
        since = time.monotonic()
        try: self.listen()
        except Exception as e:
            # One that lasted a while is no sign of trouble, so the next try comes at once.
            if time.monotonic() - since < 60 or getattr(e, "seconds", 0): raise
            self.warn(f"{type(e).__name__}: {e}. Connecting again")

    def later(self, do, *given):
        """Has the worker do it, after all that came before. Waits if there is too much."""
        self.todo.put((do, given))

    def _work(self):
        while True:
            do, given = self.todo.get()
            # Ten minutes for whatever is wrong there. After that the others go first.
            for wait in (1, 3, 10, 30, *[60] * 9, 0):
                try: do(*given); break
                except Later as e:
                    if not wait: self.warn(f"something that came was left: {e}"); break
                    time.sleep(max(wait, min(e.seconds, 60)))
                except Refused as e: self.warn(f"the harness: {e}"); break
                # One that can't be read mustn't keep the others. What was in it isn't said, only where it went wrong.
                except Exception as e: self.warn(f"something that came was left: {type(e).__name__} at line {traceback.extract_tb(e.__traceback__)[-1].lineno}"); break
            self.todo.task_done()

    def welcome(self, who):
        """Whether anyone reads this account. When the file is wrong the harness says so, and has us wait until it is right."""
        p = self.people.look(); return p.wrong or p.strangers > 0 or p.name(f"{self.name}:{who}") is not None
    def is_known(self, who):
        """In the file by name, and not only as a colleague."""
        return bool(self.people.look().name(f"{self.name}:{who}"))
    def called(self, who, name):
        """Somebody in the words of another. What a stranger calls themselves is for the reader alone, and here nobody would read it first."""
        known = self.people.look().name(f"{self.name}:{who}"); return "@" + (known or (name if known == "" else "") or f"{self.name}:{who}")
    def is_owner(self, who): return self.people.look().name(f"{self.name}:{who}") == "owner"

    def heard(self, who, key, text, *, name="", at="", title="", private=True, meant=True, outside=False, files=()):
        """A message, from the account `who`. Its answer goes to `at`, or to them. `private`: nobody else is there. `meant`: it
        is for the agent, and not only said near it. `outside`: `team` doesn't make them a colleague. `files` are a name, a
        size and a function that writes it to a path. Comes back once it is on disk."""
        text, to, own = text.strip(), at or who, f"{who} {key}"
        if own in self.notes.part("own"): return
        if self._pair(who, to if not private else "", text, key): self.notes.put("own", own, 1); return
        if not self.welcome(who): return
        code = re.fullmatch(r"(yes|no)\W+(\d{6})\W*", text, re.I)
        if code and code[2] in self.notes.part("asked"):
            self._tell(to, self.decide(who, code[2], code[1].lower() == "yes")[0], key); self.notes.put("own", own, 1); return
        known = self.people.name(f"{self.name}:{who}") is not None
        if not meant and not (known and self.here.setting("overhear", "no") == "yes"): return
        if text.lower().split()[:1] == ["!stop"] or text.lower() == "!resume": text = "/" + text[1:].lower()     # Some don't let anything through that begins with a slash.
        if not text and not files: return
        fetched = [self._fetch(*f) for f in list(files)[:10]]
        try:
            self._expect(who, key, to, private, meant and known)
            # Anybody may name a thread or a room. Where the owner has a name for the place, that one counts.
            self.here.bring(who, key, text, name=name, at=at, place=at and self.people.name(f"{self.name}:{at}") or title, optional=not meant, files=fetched,
                            passed_on=outside and not self.is_known(who))
        finally:
            for f in fetched:
                if "path" in f: os.unlink(f["path"])

    def _fetch(self, name, size, get, spoken=False):
        """`spoken`: a voice note that whoever sent this recorded themselves. Only for a service where one that was passed on looks different."""
        if size > MOST_FILE: return {"name": name, "lost": "it is larger than 20 MB"}
        os.makedirs(self.folder + "/in", 0o700, exist_ok=True); path, why = f"{self.folder}/in/{secrets.token_hex(8)}", ""
        for wait in (1, 4, 0):
            try: get(path); return {"name": name, "path": path, **({"spoken": True} if spoken else {})}
            except Declined as e: why = str(e); break
            except (Later, OSError) as e:
                why = str(e) if isinstance(e, Later) else type(e).__name__
                if wait: time.sleep(min(max(wait, getattr(e, "seconds", 0)), 30))
        try: os.unlink(path)
        except OSError: pass
        return {"name": name, "lost": f"{self.title} didn't give it ({why})"}

    def save(self, path, where):
        """For `files`: gets `where` through the broker, and writes it to `path`."""
        put_file(path, self.call("GET", where, most=MOST_FILE, timeout=120))

    def fetch(self, path, url, hosts):
        """The same for an address that needs no key, if it is at one of `hosts`."""
        put_file(path, self.direct(url, hosts))

    def direct(self, url, hosts, data=None, kind="application/octet-stream"):
        """Past the broker, so without a key: gets what is there, or puts something there."""
        url = urllib.parse.quote(url, safe="%/:?#[]@!$&'()*+,;=~")      # Names of files are in it.
        u = urllib.parse.urlsplit(url)
        if not (u.scheme == "https" and u.hostname in hosts or u.scheme == "http" and is_here(u.hostname or "") and self.is_stand_in()): raise Declined(0, "", "it is somewhere else")
        try:
            with urllib.request.build_opener(Stay).open(urllib.request.Request(url, data, {"User-Agent": self.agent, "Content-Type": kind}), timeout=120) as r: return r.read(MOST_FILE + 1)
        except urllib.error.HTTPError as e:
            if e.code < 500 and e.code != 429: raise Declined(e.code) from None
            raise Later(f"{self.title} answered {e.code}") from None
        except (OSError, http.client.HTTPException) as e: raise Later(f"{self.title} can't be reached: {type(e).__name__}") from None

    def is_stand_in(self):
        """Whether `service` in the settings is a pretend one on this machine, for tests."""
        u = urllib.parse.urlsplit(self.here.setting("service")); return u.scheme == "http" and is_here(u.hostname or "")

    def socket(self, url, hosts):
        """A WebSocket to one of `hosts`, or to what is under them if they begin with a dot."""
        host = urllib.parse.urlsplit(url).hostname or ""
        if not (url.startswith("wss://") and any(host == h or h[0] == "." and host.endswith(h) for h in hosts) or is_here(host) and self.is_stand_in()): raise Later(f"{self.title} sends us to somewhere else", 300)
        return websocket.connect(url)

    def saw(self, where, id):
        """How far this conversation was heard."""
        self.notes.put("seen", where, id)

    # Making an account someone's, as `channel/pairing.blood` does it.

    def offer(self, who, place=False):
        if not who or who != who.strip() or len(who) > 60 or any(c in who for c in "\n("): raise SystemExit("That is no name for a person.")
        # What is for the owner alone would go there.
        if place and who == "owner": raise SystemExit("A group can't be you. Give it a name of its own.")
        number = str(10_000_000 + secrets.randbelow(90_000_000)); self._pairing(who, number, int(time.time() * 1000) + 3_600_000, 0, place); return number
    def _pairing(self, who, number, until, tries, place): secret(self.folder + "/pairing", json.dumps({"who": who, "number": number, "until": until, "tries": tries, "place": bool(place)}) + "\n")

    def is_pairing(self):
        try: p = json.load(open(self.folder + "/pairing", encoding="utf-8")); return p if p["tries"] < 5 and time.time() * 1000 < p["until"] else None
        except (OSError, ValueError, KeyError): return None

    def _pair(self, who, place, text, key):
        """Whether it was a number for this. One for a person counts in private only, and one for a place only there."""
        p = self.is_pairing()
        if not p: return False
        if place and not p["place"] and p["number"] in text:
            # Whoever is there has read it, and could be the first to send it in private.
            self._pairing(p["who"], p["number"], 0, 5, False); self._tell(place, "Everybody here could read that number, so it doesn't count any more. Make a new one, and send me that in private.", key); return True
        if not re.fullmatch(r"\d{8}", text): return False
        account = f"{self.name}:{(place or who).split('/')[0]}"
        if not hmac.compare_digest(text, p["number"]): self._pairing(p["who"], p["number"], p["until"], p["tries"] + 1, p["place"]); return True
        if p["place"] and not place: self._tell(who, "This number is for a place where several are.", key); return True
        if self.people.look().name(account): return False
        add_person(self.home, p["who"], account); self._pairing(p["who"], p["number"], 0, 5, p["place"])
        self._tell(place or who, f"This is {p['who']} from now on." if place else "This account is yours from now on." if p["who"] == "owner" else f"Hello {p['who']}.", key); return True

    def _tell(self, to, text, key):
        """A word of our own. It is a courtesy, so whatever goes wrong with it is only noted. Only a service that is busy is asked again."""
        id_, first = "t" + hashlib.sha256(f"{key} {text}".encode()).hexdigest()[:20], self.here.moment()
        for left in (2, 1, 0):
            try: return self.post(to, text, id_, left < 2, first)
            except Later as e:
                if left and e.seconds <= 10: time.sleep(max(e.seconds, 0.5)); continue
                why = e
            except Exception as e: why = e
            return self.warn(f"{to} couldn't be told something: {why if isinstance(why, (Later, Never, Declined)) else type(why).__name__}")

    # Approvals.

    def _code(self, m):
        """Six digits for this question, the same whenever it is sent again. They are drawn and not worked out from its id, which anybody
        can guess: where a sender can be forged, only the one who saw them can say yes."""
        with self.notes.turn:
            asked = self.notes.part("asked"); n = next((c for c, q in asked.items() if q["id"] == m.id), "")
            while not n or asked.get(n, {"id": m.id})["id"] != m.id: n = f"{secrets.randbelow(1_000_000):06}"
            self.notes.put("asked", n, {"id": m.id, "agent": m.agent, "call": m.question["call"], "text": m.text}, 100); return n

    def decide(self, who, code, yes):
        """Somebody said yes or no. Answers what to tell them, and the question as it reads from now on, or `None` if it stays open."""
        q = self.notes.part("asked").get(code)
        if not q: return "I don't know this question any more.", None
        try: open_ = self.here.answer(who, q["agent"], q["call"], yes)
        except Refused: return "Only my owner can allow that.", None
        said = ("Allowed." if yes else "Not allowed.") if open_ else "That isn't open any more."
        self.notes.put("asked", code, None); return said, f"{q['text']}\n\n{said}"

    # Speaking.

    def _say(self, m):
        with self.brush:
            self.busy.pop(m.to, None)
            try:
                if m.file: self.upload(m.to, m.file, m.id, m.again, m.since)
                elif m.question and m.may_approve:
                    code = self._code(m)
                    self.post(m.to, m.text if self.has_buttons else f"{m.text}\n\nAnswer `yes {code}` or `no {code}`.", m.id, m.again, m.since, code)
                elif m.question: self.post(m.to, f"{m.text}\n\nAnswer it with `harness talk {m.agent}`.", m.id, m.again, m.since)
                elif not self._finish(m): self.post(m.to, m.text, m.id, m.again, m.since)
            except Declined as e: raise Never(str(e)) from None
            finally: self.brush.notify_all()

    def _finish(self, m):
        """Puts these words where the answer was growing, if it was."""
        d = self.notes.part("drafts").get(m.to)
        if self.live and self.live["to"] == m.to: self.live = None
        if not d or d["agent"] != m.agent or d.get("done", m.id) != m.id: return False
        try:
            # It was killed after it began, and before it knew what the service calls it.
            if not d["ref"]: d["ref"] = self.post(m.to, d["text"], d["id"], True, d["since"])
            self.notes.put("drafts", m.to, {**d, "done": m.id})
            self.edit(m.to, d["ref"], m.text, f"{m.id}-e"); return True
        except (Gone, Declined): self.notes.put("drafts", m.to, None); return False

    # An answer that grows. Only the owner gets one, in private: the words haven't been through the walls yet.

    def _expect(self, who, key, to, private, waits):
        with self.brush:
            d = self.notes.part("drafts").get(to)
            # Left from before a restart, and its answer never came. The next one belongs under the newer message.
            if d and "done" not in d and not any(l and l["to"] == to for l in (self.live, self.left)) and not self._waits(to): self._drop(to, d)
            if waits and self.types: self.busy[to] = time.monotonic() + 60; self.brush.notify_all()
            self.asked[f"{self.name}:{who} {key}"] = to if private and self.edits and self.is_owner(who) and self.here.setting("stream", "yes") == "yes" else ""
            while len(self.asked) > 1000: self.asked.popitem(False)

    def _follow(self):
        """Watches the agent at work."""
        while True:
            try:
                with Line(self.home) as l:
                    l.send({"to": self.here.agent()})
                    for got in l.lines(None): self._saw(got)
            except (OSError, ValueError): pass
            time.sleep(5)

    def _saw(self, got):
        if got.get("from") != self.here.agent(): return
        with self.brush:
            for to in self.busy: self.busy[to] = time.monotonic() + 60
            if "heard" in got:
                # A turn answers one address. If this isn't ours, or not for the owner alone, it may be anyone's.
                to = self.asked.get(got.get("key"), "")
                if not self.live or self.live["to"] != to: self._leave(); self.live = {"to": to, "text": "", "new": False} if to else None
            elif "resting" in got or "paused" in got: self.busy.clear(); self._leave()
            elif "said" in got: self._leave()
            elif not self.live: return
            elif "words" in got:
                if self.live["new"]: self.live.update(text="", new=False)
                self.live["text"] += got["words"]; self.brush.notify_all()
            elif "no_answer" in got: self.live["text"] = ""
            elif "calling" in got: self.live["new"] = True      # What comes next are other words.

    def _leave(self):
        """The turn is over. If no answer takes the place of what was shown, it goes away, a moment later."""
        if self.live: self.left, self.live = {**self.live, "over": time.monotonic() + 5}, None; self.brush.notify_all()

    def _waits(self, to):
        """Whether something for them is on its way out."""
        return any(l["to"] == to for l in self.here._letters())

    def _drop(self, to, d):
        try:
            if not d["ref"]: d["ref"] = self.post(to, d["text"], d["id"], True, d["since"])
            self.delete(to, d["ref"], d["id"] + "-d")
        except (Gone, Declined, NotImplementedError): pass
        except Later: return       # It stays noted, and whoever writes next tries it again.
        self.notes.put("drafts", to, None)

    def _paint(self):
        shown, pause, next_, typed = "", self.edits, 0, 0
        while True:
            with self.brush:
                now, wake, drafts = time.monotonic(), [], self.notes.part("drafts")
                self.busy = {to: end for to, end in self.busy.items() if end > now}
                if self.busy and now - typed >= self.types:
                    typed = now
                    for to in list(self.busy):
                        try: self.typing(to)
                        except Exception: self.busy.pop(to, None)
                if self.busy: wake.append(typed + self.types)
                if self.left:
                    to = self.left["to"]; d = drafts.get(to)
                    if not d or "done" in d: self.left = None
                    elif now < self.left["over"]: wake.append(self.left["over"])
                    else:
                        self.left = None
                        if not self._waits(to): self._drop(to, d)
                live = self.live
                if live and len(live["text"].strip()) >= WORDS_FIRST:
                    d = drafts.get(live["to"]); begun = d and "done" not in d and d["id"] == live.get("draft")
                    text = pieces_of(live["text"], self.longest - SPARE, self.size)[0].rstrip() + " …"
                    if not begun: shown, pause = "", self.edits
                    # What was said before this goes out first. `_say` wakes us then.
                    if not begun and (d and "done" not in d or self._waits(live["to"])): text = shown
                    if text != shown and now >= next_:
                        try:
                            if begun and d["ref"]: self.edit(live["to"], d["ref"], text, f"{d['id']}-{int(now * 1000)}")
                            else:
                                if not begun: d = {"id": "d" + secrets.token_hex(8), "ref": "", "text": text, "agent": self.here.agent(), "since": self.here.moment()}; live["draft"] = d["id"]; self.notes.put("drafts", live["to"], d)
                                d["ref"] = self.post(live["to"], d["text"], d["id"], bool(begun), d["since"]); self.notes.save()
                            shown = text
                        except Gone: self.notes.put("drafts", live["to"], None)
                        except (Later, Declined) as e: pause = max(pause, getattr(e, "seconds", 30))
                        # The longer it takes, the rarer they get: a service counts them, and some keep each one for ever.
                        next_ = time.monotonic() + pause; pause = min(pause * 1.3, 15)
                    if text != shown: wake.append(next_)
                self.brush.wait(max(0.05, min(wake) - time.monotonic()) if wake else None)

    # Running.

    def _broker(self):
        """Its own broker, which alone knows the keys that go into requests. It ends when this does, however that is."""
        program, wait = beside("broker"), 1
        while True:
            began = time.monotonic()
            subprocess.run([program, "child", self.folder + "/broker.settings"], stdin=self._alive[0], stdout=subprocess.DEVNULL, check=False)
            wait = 1 if time.monotonic() - began > 60 else min(wait * 2, 300); time.sleep(wait)

    def start_broker(self):
        if not os.path.exists(self.folder + "/broker.settings"): return
        try: os.unlink(self.folder + "/broker.sock")
        except OSError: pass
        self._alive = os.pipe(); threading.Thread(target=self._broker, daemon=True).start()
        for _ in range(1000):
            # Its file is there a moment before anyone listens.
            try: line = Broker(self.folder + "/broker.sock"); line.connect(); line.close(); return
            except OSError: time.sleep(0.01)

    def only_one(self):
        self._lock = open(self.folder + "/running", "a")
        try: fcntl.flock(self._lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError: raise SystemExit("This channel is already running.") from None

    def run(self):
        os.umask(0o077); self.only_one(); shutil.rmtree(self.folder + "/in", ignore_errors=True)
        self.here.agent(); self.start_broker()
        for t in [self._work, *([self._follow, self._paint] if self.edits or self.types else [])]: threading.Thread(target=t, daemon=True).start()
        self.here.run()

    def setup(self):
        self.only_one(); given = {}
        self.ask_more(given)
        for file, words in self.keys.items():
            if file not in given: given[file] = ask(words)
            if not given[file]: raise SystemExit("Without that it can't work. Run `setup` again.")
            secret(f"{self.folder}/{file}", given[file] + "\n")
        routes = self.routes(given)
        if routes: secret(self.folder + "/broker.settings", f"socket {self.folder}/broker.sock\n" + "".join(f"\nroute {r.name}\nupstream {r.upstream}\nkey_header {r.header}\nkey_file {self.folder}/{r.key}\n" for r in routes))
        if not os.path.exists(self.folder + "/settings"): secret(self.folder + "/settings", f"# The agent that people reach here.\nto {self.here.agent()}\n")
        self.start_broker()
        try: print(f"{self.title}: {self.check()}. Next: python3 {sys.argv[0]} pair owner")
        except (Later, Declined) as e: raise SystemExit(f"{e}. What you gave is kept. Run `setup` again to put in something else.") from None

    def unit(self):
        folder = os.path.dirname(beside("broker"))
        return (f"[Unit]\nDescription=Agents reached through {self.title}\nAfter=harness.service\nWants=harness.service\n\n[Service]\nExecStart=\"{sys.executable}\" \"{os.path.abspath(sys.argv[0])}\"\n"
                f"Environment=\"HARNESS_HOME={os.path.abspath(self.home)}\" \"HARNESS_BIN={folder}\"\nRestart=always\nRestartSec=10\nUMask=0077\n\n[Install]\nWantedBy=default.target\n")

    @classmethod
    def main(cls):
        words = sys.argv[1:]; me = f"python3 {sys.argv[0]}"
        if words and (words[0] not in ("setup", "pair", "unit", "remove") or (words[0] == "pair") != (len(words) > 1)):
            raise SystemExit(f"{me}                       carry messages, until it is stopped\n{me} setup                 put in the keys, and see whether they are right\n{me} pair owner            a number that makes an account yours\n"
                             f"{me} pair Bo               or somebody's\n{me} pair --place General  or a group's\n{me} unit                  what systemd needs to keep it running\n{me} remove                take it away")
        it = cls()
        if not words: it.run()
        elif words[0] == "setup": it.setup()
        elif words[0] == "unit": print(it.unit(), end="")
        elif words[0] == "pair":
            place = words[1] == "--place"; who = " ".join(words[2 if place else 1:]); number = it.offer(who, place)
            print(f"Send this number {f'where several are, and that place is {who} from then on' if place else 'to it in private, and that account is ' + ('yours' if who == 'owner' else 'the one of ' + who)}. It is good for an hour: {number}")
        else:
            it.only_one()
            print(f"This takes away {it.folder} with its keys, the {it.name}: accounts in {it.home}/people, and what waits to go out there.")
            if ask("Type yes:", False) != "yes": raise SystemExit("Nothing was changed.")
            for line in take_out(it.home, it.name): print("  " + line)
            print(f"Done. The key still works at {cls.title} until you end it there.")


class Stay(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_): return None


def told_to_wait(got, raw, otherwise=5):
    """What a service says about when to come back, in seconds. After an hour it is asked again, whatever it said."""
    try: return max(0.1, min(float(got.get("retry-after") or json.loads(raw)["retry_after"]), 3600))
    except (ValueError, KeyError, TypeError): return otherwise

def ask(words, hidden=True):
    if sys.stdin.isatty() and hidden: return getpass.getpass(words + ": ").strip()
    print(words, end=" ", flush=True); return sys.stdin.readline().strip()

def put_file(path, data):
    if len(data) > MOST_FILE: raise Declined(413, "", "it is larger than 20 MB")
    with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as f: f.write(data)

def secret(path, text):
    """A file that nobody else can read, not even for a moment."""
    try: os.unlink(path + ".new")
    except FileNotFoundError: pass
    with open(os.open(path + ".new", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as f: f.write(text); f.flush(); os.fsync(f.fileno())
    os.rename(path + ".new", path)

# What pairing writes into `people`.
HEAD = "# Who may reach your agents from elsewhere. `strangers 20` would let that many messages of anyone\n# else be read in an hour, by a reader that can do nothing.\n"
MINE = "# Whether you can allow things from there. Whoever holds your phone can, too.\napprove yes\n"

def add_person(home, who, account):
    new = not os.path.exists(home + "/people")
    with open(home + "/people", "a", encoding="utf-8") as f:
        if new: f.write(HEAD)
        f.write(f"\nperson {who}\naccount {account}\n" + (MINE if who == "owner" else "")); f.flush(); os.fsync(f.fileno())

def without(people, name):
    """The text of `people` without one channel. What pairing wrote goes whole. Of what you wrote yourself only its accounts do."""
    word, parts = lambda l: (l.split() or [""])[0], [[]]
    for l in people.splitlines(True):
        if word(l) == "team" and l.split()[1:] == [name]: continue
        if word(l) in ("person", "strangers", "team"): parts.append([parts[-1].pop()] if parts[-1] and not parts[-1][-1].strip() else [])      # The empty line in front belongs to it.
        parts[-1].append(l)
    kept = []
    for p in parts:
        rest = [l for l in p if not (word(l) == "account" and l.split(None, 1)[1].startswith(name + ":"))]
        if rest != p and not [l for l in rest if l.strip() and word(l) != "person" and l not in MINE.splitlines(True)]: continue
        kept += rest
    return "".join(kept)

def take_out(home, name):
    """All that a channel left in a home. Answers what that was. The folder goes last, so whoever is stopped in the middle can do it again."""
    did, file = [], home + "/people"
    if os.path.exists(file):
        was = open(file, encoding="utf-8").read(); now = without(was, name)
        if now != was:
            if now == HEAD: os.unlink(file)
            else: mode = os.stat(file).st_mode & 0o777; secret(file, now); os.chmod(file, mode)
            did.append(f"its accounts in {file}")
    letters = 0
    for f in pathlib.Path(home, "agents").glob("*/out/*"):
        try: to = json.loads(f.read_text(encoding="utf-8")).get("for", "")
        except (OSError, ValueError, AttributeError): continue
        if to.startswith(name + ":"): letters += f.suffix == ".json"; f.unlink(missing_ok=True)
    if letters: did.append(f"{letters} thing{'s' * (letters != 1)} that waited to go out")
    shutil.rmtree(f"{home}/channels/{name}", ignore_errors=True); did.append(f"{home}/channels/{name}")
    try: os.rmdir(home + "/channels")
    except OSError: pass         # There are others.
    return did

def held(folder):
    """Whether the channel in this folder is running."""
    try:
        with open(folder + "/running") as f: fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except FileNotFoundError: return False
    except OSError: return True
    return False

def beside(name):
    """A program of the harness."""
    for folder in (os.environ.get("HARNESS_BIN"), os.path.dirname(os.path.realpath(shutil.which("harness") or "/")), str(pathlib.Path(__file__).resolve().parents[2] / "bin")):
        if folder and os.access(f"{folder}/{name}", os.X_OK): return f"{folder}/{name}"
    raise SystemExit(f"`{name}` isn't next to `harness`. Say where with HARNESS_BIN=/the/folder")
