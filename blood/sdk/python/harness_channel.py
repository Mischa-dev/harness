"""A way for people elsewhere to reach an agent: a chat, a mailbox, a phone line. One file, and it needs
nothing but Python 3.8 and a running harness. The same channel runs in a package, where the harness starts it in a sandbox
(`harness part new NAME channel` writes a first one), or by itself, started by you.

    from harness_channel import Channel

    pigeon = Channel("pigeon")

    @pigeon.speaks
    def send(message):
        loft.fly(message.to, message.text, once=message.id)

    @pigeon.listens
    def hear():
        for bird in loft.land():
            pigeon.bring(bird.sender, bird.number, bird.words, name=bird.calls_itself)
            loft.thank(bird)            # it is on the agent's disk, so the other side may forget it

    pigeon.run()

What it brings is only words with an account on them. Whose account that is, what they may do and whether a
reader goes first is in the file `people` of the home, and decided by the harness. Nothing is lost if this is
killed at any moment. Something may be sent twice then, always with the same `id`. See docs/channels.md.
"""
import base64, fcntl, http.client, json, os, socket, sys, tempfile, threading, time

__all__ = ["Channel", "Message", "Refused", "Later", "Never", "Broker", "Line"]

PRIVATE = 0o700
PATIENCE = 300  # The longest wait after something failed, in seconds.


def whole(path, known=None):
    """The text of a file that its owner may be saving at this moment, or `None` if there is none. An editor empties a file before it writes
    it, so what differs from `known` counts when it was the same a tenth of a second later."""
    def read():
        try:
            with open(path, encoding="utf-8", errors="replace") as f: return f.read()
        except FileNotFoundError: return None
    text = read()
    for _ in range(50):
        if text == known: break
        known = text; time.sleep(0.1); text = read()
    return text


class Refused(Exception):
    """The harness doesn't take this line, and wouldn't take it later."""


class Later(Exception):
    """The other side can't take it now. Raise it with the seconds that it asked for, if it did."""
    def __init__(self, why="", seconds=0): super().__init__(why); self.seconds = seconds


class Never(Exception):
    """The other side will never take this one, so the next can have its turn."""


class Message:
    """`to` is an account or place, without the channel's name. `id` is the same whenever this is sent again,
    and `again` that it may have arrived already, because it was tried before, first at `since`. `file` is `None` or has `path`, `name`, `type` and `size`.
    `question` is `None` or has `call`, `tool`, `with` and `why`: something that needs the owner's yes, which
    goes back with `Channel.answer`. Without `may_approve` a yes from there wouldn't count."""
    def __init__(self, **all): self.__dict__.update(all)


class Channel:
    def __init__(self, name="", home=None, pieces=None):
        """`pieces(text)` gives a long text as the list of messages that it takes. Each then has an `id` and is noted by
        itself, so a crash in the middle doesn't send the first ones again. `speaks` gets them one by one.

        In a package the name is the one that its owner has it under, and `folder` the only one it can write into."""
        self.name, self._pieces = name, pieces or (lambda text: [text])
        self._send, self._hear, self._turn, self._ticks, self._last = None, [], threading.Lock(), threading.Lock(), 0
        self.inside = "HARNESS_SOCKET" in os.environ and home is None
        if self.inside:
            self.name, self.folder, self.home = os.environ["HARNESS_NAME"], os.environ["HARNESS_DATA"], None
            self._socket, self._settings = os.environ["HARNESS_SOCKET"], json.loads(os.environ.get("HARNESS_SETTINGS") or "{}")
            return
        self.home = home or os.environ.get("HARNESS_HOME") or os.path.expanduser("~/.harness")
        self.folder = os.path.join(self.home, "channels", name)
        if not os.path.exists(self.home + "/settings"): raise SystemExit(f"There is no harness at {self.home}. Make one with `harness init`.")
        os.makedirs(self.home + "/channels", PRIVATE, exist_ok=True)
        # That it is there makes `name:` an address.
        os.makedirs(self.folder, PRIVATE, exist_ok=True)
        self._socket, self._text = self.home + "/harness.sock", None

    def warn(self, what): print(f"{self.name}: {plain(str(what))}", file=sys.stderr, flush=True)

    def moment(self):
        """Now, and no two of them in the same millisecond, because some services know a message by who sent it and when.
        That holds as long as this runs. After a restart it only rests on a clock that wasn't set back.
        Get whole milliseconds with `round(since * 1000)`: `int` would make two of them the same again."""
        with self._ticks: self._last = max(int(time.time() * 1000), self._last + 1); return self._last / 1000

    # Bringing.

    def bring(self, account, key, text="", *, to=None, name="", at="", place="", optional=False, urgent=False, passed_on=False, files=()):
        """Hands words to an agent, and comes back once they are on its disk. False if nobody reads this
        account. The same `key` from the same account counts once, so try again whenever you aren't sure.

        `name` is what they call themselves. Where many people talk, `at` is the place that an answer goes
        to, and `place` what it is called. `C7/12` is a thread in the place `C7`. `optional`: it needs no answer, and can
        wait unless it is `urgent`. `passed_on`: they didn't write it.
        `files` have a `path`, or a `name` and `data` in base64.

        `/stop`, whatever follows it, and `/resume` alone are for the harness, and only count from the owner. What came of it is told
        through your `speaks`, one message at a time as always."""
        # Whoever says more than `/stop` wants a stop all the same. Going on needs the exact word.
        if text.split()[:1] == ["/stop"] and not passed_on: text, files = "/stop", ()
        if text.strip() in ("/stop", "/resume") and not passed_on and not files:
            stops = text.strip() == "/stop"
            try:
                if not (self.stop if stops else self.resume)(account, to, key): return False
                said = "Stopped." if stops else "Going on."
            except Refused as e: self.warn(f"{account} can't do that: {e}"); said = "Only my owner can do that."
            # Said here, because the agent has no part in this. Where words are a request, it also ends that. It is only a courtesy, so
            # whatever goes wrong with it mustn't keep the messages after this one.
            if self._send:
                try: self._give(Message(id=f"{key}-done", again=False, since=self.moment(), to=at or account, agent=to or self.agent(), may_approve=False, text=said, file=None, question=None))
                except Exception as e: self.warn(f"{account} couldn't be told `{said}`: {type(e).__name__}: {e}")
            return True
        line = {"by": self._address(account), "key": str(key), "news" if passed_on else "say": text, "name": name}
        if at: line["at"] = self._address(at)
        if place: line["in"] = place
        if optional: line["optional"] = True
        if urgent: line["urgent"] = True
        # A path would be one of the other side of the sandbox.
        if files: line["files"] = [with_bytes(f) for f in files] if self.inside else list(files)
        return "kept" in self._tell(to, line)

    def answer(self, account, agent, call, yes):
        """The owner's answer to a `question`, once the agent has it. False if it wasn't open any more, and `Refused` from somebody
        who can't allow anything. Anybody can write `yes 7`, so catch that, or the ones after it wait."""
        line, open_ = {"by": self._address(account), "answer": call, "yes": bool(yes), "key": f"answer-{call}"}, False
        while self._tell(agent, line).get("open"): open_ = True; time.sleep(0.1)
        return open_

    def stop(self, account, agent=None, key="stop"):
        """With the `key` of the message it came in, it counts once, however often it is brought. False if nobody reads this account."""
        return "done" in self._tell(agent, {"by": self._address(account), "stop": True, "key": str(key)})
    def resume(self, account, agent=None, key="resume"):
        return "done" in self._tell(agent, {"by": self._address(account), "resume": True, "key": str(key)})

    def _give(self, message):
        """Hearing and speaking go on at the same time, and whoever wrote `speaks` shouldn't have to think of that."""
        with self._turn: self._send(message)

    def _address(self, to): return f"{self.name}:{to}"

    def _tell(self, to, line):
        if to or not self.inside: line["to"] = to or self.agent()
        key, wait = f"{line['by']} {line['key']}", 0
        while True:
            try:
                with Line(self._socket) as l:
                    l.send(line)
                    for got in l.lines(30):
                        if key in (got.get("kept"), got.get("done"), got.get("dropped")) or "open" in got: return got
                        if got.get("trouble"):
                            if not got.get("later"): raise Refused(got["trouble"])
                            self.warn("the harness: " + got["trouble"]); break
            except OSError: pass  # It isn't running, or was ended in the middle.
            wait = min(max(wait * 2, 0.2), 30); time.sleep(wait)

    def agent(self):
        """The one people reach here: `to` in the channel's `settings`, or the only one there is."""
        to = self.setting("to")
        if self.inside: return to.split(" ")[0]
        if to: return to
        all_ = sorted(os.listdir(self.home + "/agents"))
        if len(all_) == 1: return all_[0]
        raise SystemExit(f"Which agent do people reach? Write `to NAME` into {self.folder}/settings.")

    def setting(self, name, default=""):
        """A line `name value` of the channel's `settings`. Keys don't belong there: see `Broker`."""
        if self.inside: return self._settings.get(name, default)
        text = self._text = whole(self.folder + "/settings", self._text)
        for l in (text or "").splitlines():
            if l.split("#")[0].split(None, 1)[:1] == [name]: return l.split("#")[0].strip()[len(name):].strip()
        return default

    # Taking out.

    def speaks(self, send):
        """`send(message)` gives one message to the other side, and returns once it is there."""
        self._send = send; return send

    def listens(self, hear):
        """`hear()` waits for news from the other side and brings it. It is called again and again."""
        self._hear.append(hear); return hear

    def run(self):
        """Carries messages until it is stopped."""
        if self.inside:
            for hear in self._hear: threading.Thread(target=self._keep, args=(hear,), daemon=True).start()
            return self._speak_inside()
        lock = open(self.folder + "/lock", "a")
        try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError: raise SystemExit("This channel is already running.")
        for hear in self._hear: threading.Thread(target=self._keep, args=(hear,), daemon=True).start()
        self._speak()

    def _keep(self, hear):
        wait = 0
        while True:
            try: hear(); wait = 0; continue
            except Exception as e:
                # That is also so for what the harness refuses: left to itself it would be brought again at once, for ever.
                wait = min(max(wait * 2, 1, getattr(e, "seconds", 0)), PATIENCE); self.warn(f"{type(e).__name__}: {e}. The next try is in {wait:g} s")
            time.sleep(wait)

    def _speak(self):
        wait = 0
        while True:
            try:
                with Line(self._socket) as l:
                    # What comes between looking and watching would wait for the next message, so watch first.
                    l.send({"watch": "#" + self.name})
                    for got in l.lines(30):
                        if got.get("kept") == "watch": break
                    while True:
                        wait = self.empty(wait)
                        for got in l.lines(wait or 60):
                            if "out" in got: break
            except OSError: wait = self.empty(wait); time.sleep(max(1, min(wait, 5)))

    def empty(self, wait=0):
        """Sends everything that waits. Answers after how many seconds to try again, or 0 if nothing is left."""
        going = self._noted()
        for letter in self._letters():
            going, failed, wait = self._pass(letter, going, wait)
            if failed: return wait
            try: os.rename(letter["path"], letter["path"][:-5] + ".sent")
            except FileNotFoundError: pass  # The agent was removed meanwhile.
        return 0

    def _pass(self, letter, going, wait=0):
        """One letter, message by message, from where it was. Gives what is noted now, why it has to wait or an empty text, and how long."""
        if going["id"] != letter["id"]: going = {"id": letter["id"], "part": 0, "tried": False, "at": 0}
        parts, letter["lost"] = letter["parts"], ""
        while going["part"] < len(parts):
            again, n = going["tried"], going["part"]
            if not again: going["tried"], going["at"] = True, self.moment(); self._note(going)
            try: self._give(Message(id=f"{letter['id']}-{n}", again=again, since=going["at"], to=letter["to"], agent=letter["agent"], may_approve=letter["may_approve"], **parts[n]))
            except Never as e: letter["lost"] = str(e) or "it wasn't taken"; self.warn(f"a message to {letter['to']} wasn't taken ({e}). It is in `harness log`")
            except Exception as e:
                wait = min(max(wait * 2, 1, getattr(e, "seconds", 0)), PATIENCE)
                self.warn(f"messages aren't taken ({type(e).__name__}: {e}). The next try is in {wait:g} s"); return going, f"{type(e).__name__}: {e}", wait
            wait, going["part"], going["tried"] = 0, n + 1, False
        self._note(going)
        return going, "", 0

    def _speak_inside(self):
        """There, what waits comes over the socket, in its order, and is given again until this says that it arrived."""
        wait = gone = 0
        while True:
            try:
                with Line(self._socket) as l:
                    gone = 0; l.send({"listen": True})
                    while True:
                        for v in l.lines(3600):
                            if "id" in v: self._take(l, v)
            except (OSError, ValueError) as e: self.warn(f"the harness: {e}")
            # It is there for as long as whoever started this. Without it, this is left over from a kill, and another does its work.
            gone = 0 if os.path.exists(self._socket) else gone + 1
            if gone > 3: raise SystemExit("Whoever started this channel is gone.")
            wait = min(max(wait * 2, 0.2), 30); time.sleep(wait)

    def _take(self, l, v):
        with tempfile.TemporaryDirectory() as room:
            for i, f in enumerate(v["line"].get("files", ())):
                if "data" not in f: continue
                # Its name is somebody's words, and no place to write to.
                f["path"] = f"{room}/{i}"
                with open(f["path"], "wb") as out: out.write(base64.b64decode(f.pop("data")))
            letter = {"id": v["id"], "to": v["for"][len(self.name) + 1:], "agent": v["agent"], "may_approve": v["may_approve"], "parts": parts_of(v["line"], v["agent"], v["first"], self._pieces)}
            going, wait = self._noted(), 0
            while True:
                going, failed, wait = self._pass(letter, going, wait)
                if not failed: break
                l.send({"later": v["id"], "why": failed[:200]}); time.sleep(wait)
        l.send({"lost": v["id"], "why": letter["lost"][:200]} if letter["lost"] else {"arrived": v["id"]})

    def _noted(self):
        going = {"id": "", "part": 0, "tried": False, "at": 0}
        try: going.update(json.load(open(self.folder + "/going", encoding="utf-8")))
        except (OSError, ValueError): pass
        return going

    def _note(self, going):
        with open(self.folder + "/going.new", "w", encoding="utf-8") as f: json.dump(going, f); f.flush(); os.fsync(f.fileno())
        os.rename(self.folder + "/going.new", self.folder + "/going")

    def _letters(self):
        found, main = [], None
        for agent in os.listdir(self.home + "/agents"):
            out = f"{self.home}/agents/{agent}/out"
            for file in os.listdir(out) if os.path.isdir(out) else ():
                path = f"{out}/{file}"
                try:
                    # The agent looks for this mark right after a crash. A day is long enough for that.
                    if file.endswith(".sent") and time.time() - os.stat(path).st_mtime > 86400: os.remove(path)
                    if not file.endswith(".json"): continue
                    v = json.load(open(path, encoding="utf-8"))
                except (OSError, ValueError): continue
                if not str(v.get("for", "")).startswith(self.name + ":"): continue
                who, main = v.get("agent") or agent, main or self.agent()
                found.append({"at": v.get("at", 0), "id": file[:-5], "path": path, "to": v["for"][len(self.name) + 1:], "agent": who,
                              "may_approve": bool(v.get("may_approve")), "parts": parts_of(v["line"], who, who == main, self._pieces)})
        return sorted(found, key=lambda l: (l["at"], l["id"]))


def parts_of(line, agent, known, pieces=lambda text: [text]):
    """One line of the harness as the messages it takes: its words, and then each of its files."""
    if "needs_yes" in line:
        question = {"call": line["needs_yes"], "tool": line.get("tool", ""), "with": line.get("with", ""), "why": line.get("why", "")}
        # All of it is there before anyone can say yes.
        *before, last = pieces(plain(f"{agent} needs your yes for {question['tool']}, because {question['why']}:\n\n{question['with']}"))
        return [{"text": p, "file": None, "question": None} for p in before] + [{"text": last, "file": None, "question": question}]
    text = f"{agent} paused, because {line['paused']}. It goes on after `resume`." if "paused" in line else line.get("said", "")
    if not known and "paused" not in line and text: text = f"{agent}: {text}"
    # One that couldn't be read any more has no path.
    for f in line.get("files", ()):
        if f.get("lost"): text += f"\n\n(The file {f['name']} isn't here: {f['lost']})"
    words = [{"text": p, "file": None, "question": None} for p in pieces(plain(text))] if text.strip() else []
    return words + [{"text": "", "file": f, "question": None} for f in line.get("files", ()) if not f.get("lost")]


def with_bytes(f):
    """A file as the harness takes it from a sandbox: a `name` and its bytes."""
    if "path" not in f: return f
    with open(f["path"], "rb") as b: data = base64.b64encode(b.read()).decode()
    return {"name": f.get("name") or os.path.basename(f["path"]), "data": data, **({"spoken": True} if f.get("spoken") else {})}


def plain(text):
    """Without what could move a cursor or turn the text around."""
    return "".join(c for c in text if c in "\n\t" or not (c < " " or "\x7f" <= c < "\xa0" or "\u202a" <= c <= "\u202e" or "\u2066" <= c <= "\u2069"))


class Line:
    """The socket of the harness, or the home that it is in: a JSON object on each line, both ways."""
    def __init__(self, home):
        self.wire = socket.socket(socket.AF_UNIX); self.rest = b""
        try: self.wire.connect(home if home.endswith(".sock") else home + "/harness.sock")
        except OSError: self.wire.close(); raise

    def __enter__(self): return self
    def __exit__(self, *_): self.wire.close()
    def send(self, line): self.wire.sendall(json.dumps(line).encode() + b"\n")

    def lines(self, seconds):
        """What comes, until nothing did for so long."""
        self.wire.settimeout(seconds)
        while True:
            while b"\n" in self.rest:
                line, self.rest = self.rest.split(b"\n", 1); yield json.loads(line)
            try: more = self.wire.recv(65536)
            except socket.timeout: return
            if not more: raise ConnectionError("the harness ended")
            self.rest += more


class Broker(http.client.HTTPConnection):
    """The way to the other side through a broker, which alone has the key. In a package it is the package's own, and the first word of a
    path is the name of one of its `hosts`. Outside it is the one of the harness, and that word is a `route` in its `broker.settings`."""
    def __init__(self, path=None, timeout=120):
        super().__init__("localhost", timeout=timeout)
        self.path = path or os.environ.get("HARNESS_BROKER") or (os.environ.get("HARNESS_HOME") or os.path.expanduser("~/.harness")) + "/broker.sock"
    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX); self.sock.settimeout(self.timeout); self.sock.connect(self.path)

    def ask(self, method, path, body=None, headers=()):
        """The status, the headers and the body of the answer."""
        data = None if body is None else body if isinstance(body, bytes) else json.dumps(body).encode()
        try:
            self.request(method, path, data, {"Content-Type": "application/json", **dict(headers)})
            r = self.getresponse(); return r.status, r.headers, r.read()
        except Exception: self.close(); raise

    def json(self, method, path, body=None, headers=()):
        """The answer as JSON. A no is `Later` if another try may help, and `Never` if not. Any thread can use this at any time."""
        with_ = Broker(self.path, self.timeout)
        try: status, has, out = with_.ask(method, path, body, headers)
        except (OSError, http.client.HTTPException) as e: raise Later(f"it can't be reached: {e}")
        finally: with_.close()
        if status in (408, 425, 429) or status >= 500: raise Later(f"it answers {status}", seconds_in(has.get("retry-after")))
        if status >= 400: raise Never(f"it answers {status}")
        return json.loads(out) if out.strip() else None


def seconds_in(text):
    try: return max(0.0, min(float(text), 3600))
    except (TypeError, ValueError): return 0
