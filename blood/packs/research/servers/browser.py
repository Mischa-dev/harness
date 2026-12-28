#!/usr/bin/env python3
"""A browser with its owner's sign-ins, for an agent: an MCP server with nothing but Python 3.11 and a Chromium.

    browser.py FOLDER      with `settings` in it. ../README.md says how it is set up, and what the lines are

What a page says only comes out of `look` and `bring`, whose words a reader goes over. All else that is said here is in words of
ours, with numbers in it. Nothing is ever sent by a click: the request stops here, and `send` lets exactly that one go."""
import base64, collections, dataclasses, fcntl, hashlib, json, os, re, select, shutil, stat, sys, time, urllib.parse
import forms, mcp
from chromium import Chromium, Gone, find
from forms import Asked, clean
from gate import Gate, No, Site, site_of, split

PIECE, STEPS, TABS, HELD, LARGEST = 12_000, 30, 6, 8, 60_000_000
ONE, SETTLE, QUIET, PATIENCE, START = 12, 10, 0.4, 60, 45
KEYS = {"Enter": 13, "Escape": 27, "Tab": 9, "Backspace": 8, "Delete": 46, "ArrowUp": 38, "ArrowDown": 40, "ArrowLeft": 37, "ArrowRight": 39, "Home": 36, "End": 35, "PageUp": 33, "PageDown": 34, "Space": 32}
WORLD = "of-the-harness"
UNKNOWN = "Nobody knows whether it went out. Don't do it again: look on the site whether it is there, or let your owner look"
PAGE, BEFORE = (open(os.path.join(os.path.dirname(os.path.abspath(__file__)), f), encoding="utf-8").read() for f in ("page.js", "before.js"))

TOOLS = [
    mcp.tool("look", "See what the page in the browser says now, and what can be used there: each field, button and link has a number. Say what you want to know, and ask for the numbers that you need.",
             {"for": ("string", "such as: which times are free, and the numbers of the fields for name and date"), "from?": ("integer", "where to go on in a long page"), "of?": ("string", "`tabs`, `downloads`, or the mark of something that waits to be sent")}),
    mcp.tool("do", "Use the browser, one step after the other. A step is one of: go ADDRESS, click THING, fill THING = TEXT, choose THING = OPTION, tick THING, untick THING, press KEY, scroll down, scroll up, scroll THING, back, wait SECONDS, wait for WORDS, tab NUMBER, close tab. "
             "THING is the number from `look`, or the words on it. Nothing is sent by this. If a click would send something, it waits, and you get a mark for `send`. Call `look` right after it in the same answer to see what came of it.", {"steps": ("strings", "")}),
    mcp.tool("send", "Let what a click wanted to send go out, once. Your owner sees exactly what it is and says yes or no.", {"what": ("string", "the mark that `do` gave you")}),
    mcp.tool("attach", "Put a file of the work area into a field for files on the page. Your owner is asked.", {"to": ("string", "the number or the words of the field"), "path": ("string", "")}),
    mcp.tool("bring", "Get a picture of the page, or a file that was downloaded, as an attachment that you can hand to your owner.", {"what": ("string", "`picture`, or `download 1`")}),
]


class Slow(Exception): """The page doesn't answer."""


class Settings:
    def __init__(self, path):
        self.program, self.sites, self.others, self.rest, self.hold, self.root, self.memory, self.work, self.see, self.language, self.bwrap = "", [], True, 5, 60, False, 1500, "", [], "", "bwrap"
        for n, line in enumerate(open(path, encoding="utf-8"), 1):
            name, _, value = line.strip().partition(" "); value = value.strip()
            if not name or name.startswith("#"): continue
            try:
                if name == "site": self.sites.append(Site(value))
                elif name in ("program", "work", "language", "bwrap"): setattr(self, name, value)
                elif name == "see": self.see.append(value)
                elif name in ("rest", "hold", "memory"): setattr(self, name, float(value))
                elif name in ("others", "no_sandbox"): setattr(self, {"others": "others", "no_sandbox": "root"}[name], {"yes": True, "no": False}[value])
                else: raise ValueError
            except (ValueError, KeyError, No): raise No(f"line {n} of the browser's settings makes no sense. The owner has to look at it") from None


@dataclasses.dataclass
class Tab:
    target: str
    session: str
    worlds: dict = dataclasses.field(default_factory=dict)      # which world of ours belongs to which frame: (session, context)
    above: dict = dataclasses.field(default_factory=dict)       # the frame that a frame is in, and the element it is
    where: dict = dataclasses.field(default_factory=dict)       # in which frame a number is
    next: int = 1
    dialog: dict = None
    last: dict = None                                           # how it read before the last click
    said: list = dataclasses.field(default_factory=list)        # what the page put up in windows of its own
    crashed: bool = False
    running: set = dataclasses.field(default_factory=set)
    moved: int = 0
    leaving: bool = False                                       # another page is on its way
    setup: set = dataclasses.field(default_factory=set)         # what was asked of it when it came, and isn't answered yet


@dataclasses.dataclass
class Held:
    asked: Asked
    request: str
    shows: str
    site: str
    mine: int
    tab: Tab
    frame: str      # the frame that it would replace, if it would


class Journal:
    """What went out, and what became of it. Written down before it goes, so that after a crash nobody has to guess."""
    def __init__(self, path, alone=True):
        self.path, self.last = path, {}
        for line in open(path, encoding="utf-8") if os.path.exists(path) else ():
            try: v = json.loads(line); self.last[v["mark"]] = v
            except (ValueError, KeyError, TypeError): pass
        for v in self.last.values():
            if v["state"] == "going": v["state"] = "unknown"
        if alone and (len(self.last) > 400 or any(v["state"] == "unknown" for v in self.last.values())):
            keep = list(self.last.values())[-300:]; self.last = {v["mark"]: v for v in keep}
            with open(path + ".new", "w", opener=lambda p, f: os.open(p, f, 0o600)) as f: f.writelines(json.dumps(v) + "\n" for v in keep); f.flush(); os.fsync(f.fileno())
            os.replace(path + ".new", path)
    def note(self, mark, state, status=0):
        v = {"mark": mark, "at": int(time.time()), "state": state, "status": status}; self.last.pop(mark, None); self.last[mark] = v
        with open(self.path, "a", opener=lambda p, f: os.open(p, f, 0o600)) as f: f.write(json.dumps(v) + "\n"); f.flush(); os.fsync(f.fileno())
    def before(self, mark):
        v = self.last.get(mark)
        if not v or v["state"] == "nothing" or 400 <= v["status"] < 500: return ""
        when = time.strftime("%Y-%m-%d %H:%M", time.localtime(v["at"]))
        return f"EXACTLY THIS {'WENT OUT' if v['state'] == 'answered' and v['status'] < 400 else 'MAY HAVE GONE OUT'} ALREADY, on {when}. This would be once more."


def kind_of(path):
    """What a file is, by how it begins. Its name is whatever somebody called it."""
    with open(path, "rb") as f: b = f.read(512)
    for start, name in ((b"%PDF-", "a PDF"), (b"PK\x03\x04", "a zip or an office file"), (b"\x89PNG", "a picture"), (b"\xff\xd8\xff", "a picture"), (b"GIF8", "a picture"), (b"\x7fELF", "a program"), (b"MZ", "a program"), (b"#!", "a program")):
        if b.startswith(start): return name
    return "text" if b and b"\0" not in b else "something else"


def plain_name(name):
    """A name that is only a name: no folder, no ending in disguise, nothing that a shell or a person takes for something else."""
    name = re.sub(r"[^\w.() -]", "_", clean(name.replace("\\", "/").split("/")[-1], 200)).strip(" .-"); root, dot, end = name.rpartition(".")
    return (f"{(root if dot else name)[:80].strip(' .-') or 'file'}{('.' + end[:10]) if dot and end else ''}") or "file"


class Browser:
    def __init__(self, place):
        self.place = os.path.realpath(place); self.set = Settings(self.place + "/settings"); self.chrome = self.gate = self.lock = None; self.used = time.monotonic(); self.went = ""; self.reset()
        for d in ("profile", "coming", "downloads", "out", "held"): os.makedirs(f"{self.place}/{d}", 0o700, exist_ok=True)
        self.journal, self.yes = Journal(self.place + "/sent", False), {}
        for f in os.scandir(self.place + "/held"):
            if time.time() - f.stat().st_mtime > 86_400: os.remove(f.path)

    def reset(self):
        self.tabs, self.at, self.sessions, self.held, self.typed, self.files, self.acting, self.button, self.getforms = [], None, {}, collections.OrderedDict(), [], [], False, "", {}
        self.asked = set()      # Servers that were let through before.
        self.roots, self.inner = {}, set(); self.stopped, self.wants_file, self.later, self.mute, self.going, self.news, self.downloads, self.checked = collections.Counter(), False, [], set(), None, [], getattr(self, "downloads", []), 0

    # The browser itself

    def start(self, window=None):
        """`window` is for the owner alone: an address, and what the box needs to show something."""
        if self.chrome and not self.chrome.dead: return
        self.stop(False); self.reset()
        self.lock = open(self.place + "/lock", "w")
        # One whose harness was killed may still be waiting for the answer to what it sent, and writes that down.
        for left in range(100, -1, -1):
            try: fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB); break
            except OSError:
                if not left: self.lock.close(); self.lock = None; raise No("the browser's folder is in use, perhaps because the owner is signing in. Try again later") from None
                time.sleep(0.1)
        self.journal = Journal(self.place + "/sent")
        for f in os.listdir(self.place + "/profile"):
            if f.startswith("Singleton"): os.remove(f"{self.place}/profile/{f}")
        # A worker that a page left behind would answer requests without anyone seeing them.
        shutil.rmtree(self.place + "/profile/Default/Service Worker", ignore_errors=True)
        self.gate = Gate(self.place + "/gate", lambda: (self.set.sites, self.set.others or bool(window)), lambda host: host not in self.asked and forms.says(host, [t[1] for t in self.typed]))
        self.chrome = Chromium(self.place, find(self.set.program), self.place + "/gate", self.set.root, self.set.see, self.set.bwrap, self.set.language, window)
        try:
            # The first start after the machine's own can take long, while its disk is slow.
            self.ask("Browser.getVersion", seconds=START)
            if not window: self.ask("Fetch.enable", seconds=START, patterns=[{"urlPattern": "*"}])
            self.ask("Browser.setDownloadBehavior", seconds=START, behavior="allowAndName", downloadPath="/browser/coming", eventsEnabled=True)
            if os.path.exists(self.place + "/session"): self.ask("Storage.setCookies", seconds=START, cookies=json.load(open(self.place + "/session")))
            self.ask("Target.setAutoAttach", seconds=START, autoAttach=True, waitForDebuggerOnStart=True, flatten=True)
            if not self.until(lambda: self.tabs, 20): self.ask("Target.createTarget", seconds=START, url="about:blank"); self.until(lambda: self.tabs, 20)
            if not self.tabs: raise Gone()
            self.at = self.tabs[0]
            if window: self.ask("Page.navigate", self.at.session, seconds=60, url=window[0])
        except Slow:
            # Half of it is set up, and the next call must not take that for a browser that holds back what is sent.
            self.stop(False); raise No("the browser takes too long to start. Perhaps the machine is very busy. Try again in a while") from None
        except No: self.stop(False); raise
        except Gone:
            why = self.chrome.why(); self.stop(False)
            if "sandbox" in why.lower(): raise No("the browser couldn't set up its own sandbox. README.md of the pack says what the owner can do about it") from None
            raise No("the browser couldn't be started. The file `said` in its folder says why") from None

    def stop(self, kindly=True):
        """Ends it, and keeps the sign-ins that would be forgotten with it. It says how many things that waited are dropped."""
        dropped = len(self.held)
        if self.chrome:
            if kindly and not self.chrome.dead:
                try: self.remember()
                except (Gone, Slow, No): pass
            self.chrome.close(kindly); self.chrome = None
        if self.gate: self.gate.close(); self.gate = None
        if self.lock: self.lock.close(); self.lock = None
        self.reset(); return dropped

    def remember(self):
        """Some sign-ins are made to end with the browser, and this one ends whenever nobody needs it."""
        kept = [{k: c[k] for k in ("name", "value", "domain", "path", "secure", "httpOnly", "sameSite") if k in c} for c in self.ask("Storage.getCookies")["cookies"] if c.get("session")]
        with open(self.place + "/session.new", "w", opener=lambda p, f: os.open(p, f, 0o600)) as f: json.dump(kept, f)
        os.replace(self.place + "/session.new", self.place + "/session"); return len(kept)

    def ask(self, method, session=None, seconds=ONE, **params):
        n = self.chrome.send(method, session, **params); end = time.monotonic() + seconds; tab = self.sessions.get(session)
        while n not in self.chrome.answers:
            # While such a window is open, the page answers nothing, and so it is while its next page waits for a yes.
            if tab and (tab.dialog and method != "Page.handleJavaScriptDialog" or self.waits(session) and method != "Page.captureScreenshot"): self.mute.add(n); return None
            if tab and tab.crashed: raise No("the page crashed. `go` opens it anew")
            if time.monotonic() > end: self.mute.add(n); raise Slow()
            self.turn(min(0.2, max(0, end - time.monotonic())))
        got = self.chrome.answers.pop(n)
        if "error" in got: raise No("the browser says that this can't be done")
        return got["result"]

    def waits(self, session): return bool(self.held) and self.roots.get(session) in [h.frame for h in self.held.values()]

    def tell(self, method, session=None, **params): n = self.chrome.send(method, session, **params); self.mute.add(n); return n

    def turn(self, seconds):
        """Hears what the browser has to say, and answers what can't wait."""
        self.chrome.hear(seconds)
        for n in [n for n in self.mute if n in self.chrome.answers]: self.chrome.answers.pop(n); self.mute.discard(n)
        while self.chrome.events:
            v = self.chrome.events.pop(0); self.event(v["method"], v.get("params", {}), v.get("sessionId"))
        now = time.monotonic()
        for x in [x for x in self.later if x[0] <= now or self.known(x[1])]: self.later.remove(x); self.judge(x[1])
        if now - self.checked > 2:
            self.checked = now
            if self.chrome.memory() > self.set.memory:
                if self.going: raise Gone()   # Not even we know then whether it went.
                self.stop(False); raise No(f"the page wanted more memory than the {self.set.memory:.0f} MB that the owner allows, so the browser was closed{"" if self.went else ". Nothing was sent"}")

    def until(self, done, seconds):
        end = time.monotonic() + seconds
        while not done() and time.monotonic() < end: self.turn(0.05)
        return done()

    def event(self, what, p, session):
        tab = self.sessions.get(session)
        if what == "Fetch.requestPaused": self.paused(p)
        elif what == "Target.attachedToTarget": self.attached(p, session)
        elif what in ("Target.detachedFromTarget", "Target.targetDestroyed"):
            gone = self.sessions.pop(p.get("sessionId"), None)
            for t in [t for t in self.tabs if t.session == p.get("sessionId") or t.target == p.get("targetId")]:
                self.tabs.remove(t)
                if self.at is t: self.at = self.tabs[-1] if self.tabs else None
            if gone: gone.worlds = {k: w for k, w in gone.worlds.items() if w[0] != p.get("sessionId")}
        elif what == "Browser.downloadWillBegin":
            for t in self.tabs: t.leaving = False
            self.downloads.append({"guid": p["guid"], "name": plain_name(p.get("suggestedFilename", "")), "state": "comes", "size": 0})
        elif what == "Browser.downloadProgress":
            for d in self.downloads:
                if d["guid"] == p["guid"]: self.arrives(d, p)
        elif not tab: return
        elif what == "Runtime.executionContextCreated":
            c = p["context"]
            if c["name"] == WORLD: tab.worlds[c["auxData"]["frameId"]] = (session, c["id"])
        elif what == "Runtime.executionContextDestroyed": tab.worlds = {k: w for k, w in tab.worlds.items() if w != (session, p.get("executionContextId"))}
        elif what == "Runtime.executionContextsCleared": tab.worlds = {k: w for k, w in tab.worlds.items() if w[0] != session}
        elif what == "Page.frameAttached": self.inner.add(p["frameId"])
        elif what == "Page.javascriptDialogOpening":
            kind = p["type"]
            # A mere word of the page is taken note of. What asks something waits for an answer.
            if kind in ("alert", "beforeunload"):
                if kind == "alert" and len(tab.said) < 20: tab.said.append(clean(p["message"], 500))
                self.tell("Page.handleJavaScriptDialog", session, accept=True)
            else: tab.dialog = {"session": session, "text": clean(p["message"], 500), "kind": kind, "value": p.get("defaultPrompt", "")}
        elif what == "Page.javascriptDialogClosed": tab.dialog = None
        elif what == "Page.frameNavigated" and p["frame"]["id"] == tab.target: tab.moved += 1; tab.crashed = tab.leaving = False
        elif what in ("Page.navigatedWithinDocument", "Page.frameStoppedLoading") and p["frameId"] == tab.target: tab.leaving = False
        elif what == "Page.frameRequestedNavigation":
            if p["frameId"] == tab.target and p.get("disposition") == "currentTab": tab.leaving = True
            if p["reason"] == "formSubmissionGet": self.getforms[p["frameId"]] = p["url"].split("#")[0]
        elif what == "Page.fileChooserOpened": self.wants_file = True
        elif what == "Inspector.targetCrashed": tab.crashed = True; tab.worlds.clear()
        elif what == "Network.requestWillBeSent": tab.running.add(p["requestId"])
        elif what in ("Network.loadingFinished", "Network.loadingFailed"): tab.running.discard(p["requestId"])

    def attached(self, p, session):
        i, s = p["targetInfo"], p["sessionId"]; kind = i["type"]
        if kind == "page":
            if any(t.target == i["targetId"] for t in self.tabs): return self.tell("Target.detachFromTarget", sessionId=s)
            if len(self.tabs) >= TABS: self.stopped["tabs"] += 1; self.tell("Runtime.runIfWaitingForDebugger", s); return self.tell("Target.closeTarget", targetId=i["targetId"])
            tab = Tab(i["targetId"], s); self.tabs.append(tab)
            if self.at: self.news.append("tab")
            self.at = tab
        elif kind == "iframe": self.inner.add(i["targetId"]); tab = self.sessions.get(session)
        else:
            tab = None
            if "worker" in kind:
                for method, more in (("Runtime.evaluate", {"expression": BEFORE}), ("Target.setAutoAttach", {"autoAttach": True, "waitForDebuggerOnStart": True, "flatten": True})): self.tell(method, s, **more)
        if tab:
            self.sessions[s] = tab; self.roots[s] = i["targetId"]
            for method, more in (("Page.enable", {}), ("Runtime.enable", {}), ("Network.enable", {"maxTotalBufferSize": 5_000_000}), ("Network.setBypassServiceWorker", {"bypass": True}), ("Page.setInterceptFileChooserDialog", {"enabled": True}),
                                 ("Page.addScriptToEvaluateOnNewDocument", {"source": BEFORE, "runImmediately": True}), ("Page.addScriptToEvaluateOnNewDocument", {"source": PAGE, "worldName": WORLD, "runImmediately": True}), ("Target.setAutoAttach", {"autoAttach": True, "waitForDebuggerOnStart": True, "flatten": True})): tab.setup.add(self.tell(method, s, **more))
        self.tell("Runtime.runIfWaitingForDebugger", s)

    def arrives(self, d, p):
        d["size"] = int(max(p.get("receivedBytes", 0), p.get("totalBytes", 0)))
        if d["state"] != "comes": return
        if d["size"] > LARGEST or len(self.downloads) > 50 or d["size"] + sum(e.stat().st_size for e in os.scandir(self.place + "/downloads")) > 10 * LARGEST: d["state"] = "too large"; return self.tell("Browser.cancelDownload", guid=d["guid"])
        if p["state"] == "completed":
            n = 1 + max([int(f.split("-")[0]) for f in os.listdir(self.place + "/downloads") if f.split("-")[0].isdigit()], default=0); at = f"{self.place}/downloads/{n}-{d['name']}"
            os.replace(f"{self.place}/coming/{d['guid']}", at); os.chmod(at, 0o600); d.update(state="here", n=n, path=at, size=os.path.getsize(at)); self.news.append("download")
        elif p["state"] == "canceled": d["state"] = "broken off"

    # What a page wants to send

    def paused(self, p):
        if self.going and p["requestId"] == self.going["request"] and ("responseStatusCode" in p or "responseErrorReason" in p):
            self.going["status"], self.going["error"] = p.get("responseStatusCode", 0), p.get("responseErrorReason", "")
            gate = next((h["value"] for h in p.get("responseHeaders") or [] if h["name"].lower() == "x-gate"), "")
            if gate: self.going["error"], self.going["status"] = gate, 0
            # It has its answer, and where that leads to may need another line.
            self.gate.end()
            return self.tell("Fetch.continueRequest", requestId=p["requestId"])
        q = p["request"]
        # Whether a form asks for an address, and whose frame it is for, is said by the page's own process, and may come a moment later.
        if p["resourceType"] == "Document" and not self.known(p): self.later.append((time.monotonic() + 0.3, p)); return
        self.judge(p)

    def known(self, p):
        q = p["request"]; form = q["method"] != "GET" or not self.acting or "?" not in q["url"] or q["url"].split("#")[0] in self.getforms.values()
        return form and (p["frameId"] in self.inner or any(t.target == p["frameId"] for t in self.tabs))

    def judge(self, p):
        q = p["request"]; url = q["url"].split("#")[0]; top = p["resourceType"] == "Document" and p["frameId"] not in self.inner
        body, unseen = b"", False
        if q.get("hasPostData") or q.get("postData"):
            if q.get("postDataEntries"): body = b"".join(base64.b64decode(e.get("bytes", "")) for e in q["postDataEntries"]); unseen = any("bytes" not in e for e in q["postDataEntries"])
            elif "postData" in q: body = q["postData"].encode("utf-8", "surrogatepass")
            else: unseen = True
        kind = next((v for k, v in q["headers"].items() if k.lower() == "content-type"), "")
        a = Asked(q["method"].upper(), url, p["resourceType"], top, q["method"] == "GET" and p["resourceType"] == "Document" and url in self.getforms.values(), kind, body, unseen)
        # The file that is sent isn't in what the browser tells, only that there is one.
        if self.files and kind.startswith("multipart/"): a.unseen = True
        a.headers = " ".join(str(v) for v in q["headers"].values())
        what = forms.decide(a, self.set.sites, self.set.others, self.acting, [t[1] for t in self.typed], self.asked)
        if what == "go" and self.going: self.going["others"].append(p); return   # They could take the only line there is.
        if what == "go": self.asked.add((forms.split(url) or ("", ""))[1]); return self.tell("Fetch.continueRequest", requestId=p["requestId"])
        if what == "hold" and a.unseen and not self.files: what = "unseen"
        if top:
            for t in self.tabs: t.leaving = t.leaving and t.target != p["frameId"]
        if what != "hold": self.stopped[what] += 1; return self.fail(p["requestId"])
        mark = forms.mark(a, [f"{n} {d}" for n, _, d in self.files] if a.unseen else ())
        if mark in self.held or len(self.held) >= HELD: self.stopped["many"] += 1; return self.fail(p["requestId"])
        values = [v.strip() for _, v in forms.fields(a) or []]; site = site_of(self.set.sites, url)
        # What it filled in on the pages before this one is still kept from going elsewhere, but it isn't part of this.
        typed = [(k, v) for k, v, at in self.typed if self.at and at == (self.at.target, self.at.moved)]
        shows = forms.shows(a, typed, self.button, self.title(), [f"{n}, {s} bytes" for n, s, _ in self.files] if a.unseen else (), self.journal.before(mark))
        self.held[mark] = Held(a, p["requestId"], shows, site.name, sum(1 for _, v in typed if v.strip() and v.strip() in values), next((t for t in self.tabs if t.target == p["frameId"]), self.at), p["frameId"] if p["resourceType"] == "Document" else "")
        with open(f"{self.place}/held/{mark}", "w", opener=lambda x, f: os.open(x, f, 0o600)) as f: f.write(shows)
        self.news.append("held")

    def fail(self, request): self.tell("Fetch.failRequest", requestId=request, errorReason="Aborted")

    def drop(self):
        for h in self.held.values(): self.fail(h.request)
        self.held.clear()

    def title(self): return getattr(self, "titled", "")

    def release(self, mark):
        """The only line in here that lets something out. Whether it went is found out, or it is said that nobody knows. What became of
        it is kept in `went`, because the page that it leads to can break before anybody has heard it."""
        h = self.held.pop(mark); site = h.site; self.drop(); self.acting = True
        self.journal.note(mark, "going"); self.yes.pop(mark, None); self.going = {"request": h.request, "status": None, "error": "", "others": []}; self.gate.begin(h.asked.method, h.asked.url); once = self.gate.once
        try:
            try: self.ask("Fetch.continueRequest", requestId=h.request, interceptResponse=True)
            except No: self.journal.note(mark, "nothing"); return f"The page has given up on it meanwhile, so nothing was sent. Do the steps again, up to the click."
            # A browser that still waits could send it again later, when nobody looks any more.
            if not self.until(lambda: self.going["status"] is not None, PATIENCE): self.journal.note(mark, "unknown"); self.stop(False); return f"It was sent to {site}, and no answer came for {PATIENCE} seconds. {UNKNOWN}. The browser was closed."
            status, error = self.going["status"], self.going["error"]
        except (Gone, Slow): self.journal.note(mark, "unknown"); self.stop(False); return f"The browser ended while it was sending. {UNKNOWN}."
        finally:
            others = self.going["others"] if self.going else []; self.going = None
            if self.gate:
                self.gate.end()
                for p in others: self.judge(p)
        if error and self.gate.nothing(once): self.journal.note(mark, "nothing"); return f"{site} can't be reached, so nothing was sent."
        if not status: self.journal.note(mark, "unknown"); self.went = f"It was sent to {site}, and no answer came. {UNKNOWN}."; return self.went
        self.journal.note(mark, "answered", status); self.went = f"It was sent to {site}" + (f", once, and the site took it (its answer is {status})." if status < 400 else f", and the site refused it (its answer is {status})." if status < 500 else f", and something went wrong there (its answer is {status}). {UNKNOWN}.")
        self.settle(); return self.went + (" Look what the page says now." if status < 500 else "")

    # In the page

    def world(self, tab, frame):
        self.until(lambda: frame in tab.worlds or tab.dialog or tab.crashed, 3)
        if tab.crashed: raise No("the page crashed. `go` opens it anew")
        return tab.worlds.get(frame)

    def js(self, call, *args, frame=None, tab=None, raw=False):
        """Calls a function of page.js, in the world of its own that it has in each frame."""
        tab = tab or self.at; w = self.world(tab, frame or tab.target)
        if not w: return None
        try: got = self.ask("Runtime.evaluate", w[0], expression=f"__h.{call}({','.join(json.dumps(a) for a in args)})", contextId=w[1], returnByValue=not raw, userGesture=False)
        except No:
            if tab.crashed: raise
            return None   # The page went away while it was asked.
        if got is None or "exceptionDetails" in got: return None
        return got["result"] if raw else got["result"].get("value")

    def settle(self, most=SETTLE):
        """Until the page has what it wanted, or has had long enough for it."""
        self.until(lambda: not self.at or not self.at.setup & self.mute or self.at.dialog, most)
        # Once it has answered this, it has dealt with the click, and said so if it goes elsewhere.
        self.js("ready"); end, quiet = time.monotonic() + most, time.monotonic()
        while time.monotonic() < end and self.at:
            n = len(self.at.running), self.at.moved, len(self.tabs); waits = len(self.held); self.turn(0.05); now = time.monotonic()
            if (len(self.at.running), self.at.moved, len(self.tabs)) != n if self.at else True: quiet = now
            if self.at and (self.at.dialog or self.at.crashed or self.waits(self.at.session)): return
            if now - quiet > QUIET and not self.later and not (self.at and self.at.leaving) and (len(self.at.running) <= waits or now - quiet > 2.5):
                if self.js("ready") in ("complete", None) or now - quiet > 2.5: break
        if self.at and not self.at.dialog and not self.at.crashed:
            t = self.ask("Runtime.evaluate", self.at.session, expression="document.title", returnByValue=True); self.titled = str((t or {}).get("result", {}).get("value") or "")

    def number(self, tab, frame, got):
        for n in range(tab.next, got["next"]): tab.where[n] = frame
        tab.next = max(tab.next, got["next"]); return got

    def read(self, tab, frame=None, depth=0, budget=None):
        """What a person sees in this frame, and in those within it."""
        frame, budget = frame or tab.target, budget if budget is not None else [12]
        got = self.js("read", tab.next, frame=frame, tab=tab)
        if not got: return None
        self.number(tab, frame, got)
        for i in range(got["frames"]):
            inner = None
            if depth < 3 and budget[0] > 0:
                budget[0] -= 1; e = self.js("frame", i, frame=frame, tab=tab, raw=True); s = tab.worlds[frame][0]
                if e and e.get("objectId"):
                    node = self.ask("DOM.describeNode", s, objectId=e["objectId"]); child = (node or {}).get("node", {}).get("frameId")
                    if child: tab.above[child] = (frame, s, e["objectId"]); inner = self.read(tab, child, depth + 1, budget) if child in tab.worlds else None
            got["text"] = got["text"].replace(f"\x02{i}\x03", f"(a page within the page)\n{inner['text']}\n(its end)" if inner and inner["text"] else "(a page within the page, with nothing to see)")
            if inner: got["hidden"] += inner["hidden"]
        return got

    def offset(self, tab, frame):
        x = y = 0
        while frame in tab.above:
            up, s, element = tab.above[frame]
            r = self.ask("Runtime.callFunctionOn", s, objectId=element, functionDeclaration="function(){const r=this.getBoundingClientRect();return{x:r.x+this.clientLeft,y:r.y+this.clientTop}}", returnByValue=True)
            v = ((r or {}).get("result") or {}).get("value")
            if not v: raise No("the page changed while it was looked at. Look again")
            x += v["x"]; y += v["y"]; frame = up
        return x, y

    def thing(self, verb, words):
        """The number that is meant, its frame, and whether it has to be as it was when the agent looked."""
        tab, words = self.at, words.strip().strip("“”\"").strip()
        if not words: raise No("it has to say what is meant: a number from `look`, or the words on it")
        m = re.fullmatch(r"#?(\d+)|\[(\d+)\]", words)
        if m and (n := int(m[1] or m[2])) in tab.where: return n, tab.where[n], True
        for round in range(2):
            for frame in [tab.target] + [f for f in tab.above if f in tab.worlds]:
                got = self.js("fits", verb, words, tab.next, frame=frame)
                if not got: continue
                self.number(tab, frame, got)
                if got["many"] == 1: return got["numbers"][0], frame, False
                if got["many"]: raise No(f"{got['many']} things fit that: {', '.join(map(str, got['numbers']))}{' and more' if got['many'] > len(got['numbers']) else ''}. Say which by its number")
            if round == 0: self.read(tab)
        if m: raise No(f"there is nothing with the number {words}. Look at the page first")
        raise No({"fill": "no field is called that", "choose": "there is no choice called that", "tick": "there is no box called that", "attach": "there is no field for files called that"}.get(verb, "nothing that can be clicked says that") + ". Look what there is")

    def refused(self, n, k):
        return No({"gone": f"{n} isn't there any more, because the page changed. Look again", "changed": f"{n} isn't what it was when you looked: it says something else or leads elsewhere now. Nothing was clicked. Look again", "hidden": f"{n} can't be seen now", "off": f"{n} can't be used now",
                   "covered": f"something else lies over {n}, so a click wouldn't reach it. There may be a window in front that has to be closed first", "secret": "this field is for a password, a code or a card. Only your owner fills that in, by signing in themselves", "nofield": f"nothing can be typed into {n}", "nochoice": f"{n} has no list to choose from. Click it",
                   "none": "there is no such option. Look which there are", "many": f"{k.get('many')} options fit that. Use the exact words of one", "value": f"it takes a {k.get('kind') if k.get('kind') in ('date', 'time', 'month', 'week', 'range', 'color', 'datetime-local') else 'value'} and not that. A date is written like 2026-03-07, a time like 19:30"}.get(k["no"], "that doesn't work"))

    def click(self, n, frame, must, box=None):
        k = self.js("aim", n, must, frame=frame) or {"no": "gone"}
        if "no" in k: raise self.refused(n, k)
        if k["kind"] == "choice": raise No(f"{n} is a list. Use `choose {n} = OPTION`")
        if box is not None and k["on"] == box: self.js("done", frame=frame); return
        self.at.last = self.read(self.at); self.button, s = k["name"], self.at.session; dx, dy = self.offset(self.at, frame); at = {"x": k["x"] + dx, "y": k["y"] + dy}; tab = self.at
        self.acting = True
        for what in ("mouseMoved", "mousePressed", "mouseReleased"): self.ask("Input.dispatchMouseEvent", s, type=what, button="none" if what == "mouseMoved" else "left", clickCount=0 if what == "mouseMoved" else 1, **at)
        # Another frame has its own ears, so what lay over this one shows only by that nothing arrived.
        if not tab.dialog and frame in tab.worlds and self.js("done", frame=frame, tab=tab): raise No(f"something slid in front of {n} at the last moment, so the click was stopped. Look again")
        self.settle()
        if box is not None and self.at is tab and self.js("on", n, frame=frame) not in (box, None): raise No(f"{n} was clicked, and it isn't {'on' if box else 'off'} now. Look at it")

    def step(self, line):
        line = line.strip(); verb, _, rest = line.partition(" "); verb, rest = verb.lower(), rest.strip(); tab = self.at
        if tab.dialog and verb != "go": return self.window(verb, rest)
        if verb not in ("go", "tab", "wait", "close") and not tab.moved: raise No("no page is open yet. Begin with `go ADDRESS`")
        if verb == "go": return self.go(rest)
        if verb == "click": return self.click(*self.thing("click", rest))
        if verb in ("tick", "untick"): return self.click(*self.thing("tick", rest), box=verb == "tick")
        if verb in ("fill", "choose"):
            what, eq, v = rest.partition(" = ") if " = " in rest else rest.partition("=")
            if not eq: raise No(f"it is written `{verb} THING = {'TEXT' if verb == 'fill' else 'OPTION'}`")
            v = v.strip(); n, frame, must = self.thing(verb, what)
            if verb == "fill": return self.fill(n, frame, must, v)
            k = self.js("choose", n, v, must, frame=frame) or {"no": "gone"}; self.acting = True
            if "no" in k: raise self.refused(n, k)
            self.note(k["name"], k["value"]); return self.settle()
        if verb == "press":
            key = next((k for k in KEYS if k.lower() == rest.lower()), None)
            if not key: raise No(f"there is no key like that. There are {', '.join(KEYS)}")
            tab.last = self.read(tab); self.acting, self.button = True, f"the key {key}"
            more = {"key": " " if key == "Space" else key, "code": key, "windowsVirtualKeyCode": KEYS[key], **({"text": "\r"} if key == "Enter" else {"text": " "} if key == "Space" else {})}
            for what in ("keyDown", "keyUp"): self.ask("Input.dispatchKeyEvent", tab.session, type=what, **{k: v for k, v in more.items() if what == "keyDown" or k != "text"})
            return self.settle()
        if verb == "scroll":
            if rest in ("", "down", "up"): self.ask("Input.dispatchMouseEvent", tab.session, type="mouseWheel", x=640, y=500, deltaX=0, deltaY=-900 if rest == "up" else 900)
            else:
                n, frame, must = self.thing("scroll", rest); k = self.js("aim", n, must, frame=frame) or {"no": "gone"}; self.js("done", frame=frame)
                if "no" in k and k["no"] != "covered": raise self.refused(n, k)
            return self.settle(4)
        if verb == "back":
            h = self.ask("Page.getNavigationHistory", tab.session)
            if h["currentIndex"] < 2 and h["entries"][max(0, h["currentIndex"] - 1)]["url"] == "about:blank": raise No("there is no page before this one")
            self.ask("Page.navigateToHistoryEntry", tab.session, entryId=h["entries"][h["currentIndex"] - 1]["id"]); return self.settle()
        if verb == "wait":
            if m := re.fullmatch(r"(\d{1,2})( seconds?)?", rest): self.until(lambda: self.at is None or self.at.dialog, min(20, int(m[1]))); return self.settle(3)
            words = re.sub(r"^for\s+", "", rest).strip("“”\""); end = time.monotonic() + 20
            while words and time.monotonic() < end:
                if any(self.js("has", words, frame=f) for f in [tab.target, *tab.above] if f in tab.worlds): return self.settle(2)
                self.turn(0.2)
            raise No("those words didn't come up within 20 seconds")
        if verb == "tab":
            if not rest.isdigit() or not 1 <= int(rest) <= len(self.tabs): raise No(f"there {'is 1 tab' if len(self.tabs) == 1 else f'are {len(self.tabs)} tabs'}")
            self.at = self.tabs[int(rest) - 1]; self.tell("Target.activateTarget", targetId=self.at.target); return self.settle(3)
        if verb == "close" and rest == "tab":
            if len(self.tabs) == 1: raise No("it is the only tab")
            self.ask("Target.closeTarget", targetId=tab.target); self.until(lambda: tab not in self.tabs, 3); return None
        raise No("that is no step. There are go, click, fill, choose, tick, untick, press, scroll, back, wait, tab and close tab")

    def window(self, verb, rest):
        d = self.at.dialog
        if verb == "fill" and d["kind"] == "prompt": d["value"] = rest.partition("=")[2].strip(); return
        rest = rest.strip("“”\"[] ").lower()
        if verb not in ("click", "press") or rest not in ("1", "2", "ok", "yes", "cancel", "no", "enter", "escape"): raise No("the page has a window open that asks something. `click OK` or `click Cancel` first")
        self.acting, yes = True, rest in ("1", "ok", "yes", "enter"); self.at.dialog = None
        self.button = f"{self.button}”, and then “{'OK' if yes else 'Cancel'}” to “{d['text'][:150]}"
        self.ask("Page.handleJavaScriptDialog", d["session"], accept=yes, **({"promptText": d["value"]} if d["kind"] == "prompt" else {})); self.settle()

    def go(self, address):
        address = address.strip("<>“”\" "); address = address if "://" in address or address.startswith(("about:", "file:", "data:", "javascript:")) else "https://" + address
        if not split(address): raise No("only addresses that start with https:// or http:// can be opened")
        if not site_of(self.set.sites, address): raise No("that site isn't on your owner's list for the browser. They can add it with `setup.py site`. To only read a page, use the other tools that you have")
        self.until(lambda: not self.at.setup & self.mute, 20)   # A page that comes before all is set up would go unseen.
        tab = self.at; tab.dialog = None; self.typed, self.files, self.button = [], [], ""; was = tab.moved; self.getforms.clear(); unreached = self.gate.unreached
        if tab.crashed:
            self.ask("Target.createTarget", url="about:blank"); self.until(lambda: self.at is not tab, 3); self.tell("Target.closeTarget", targetId=tab.target); tab = self.at; was = 0; self.news = [n for n in self.news if n != "tab"]
        got = self.ask("Page.navigate", tab.session, seconds=35, url=address); self.settle()
        if got and got.get("errorText") and not self.news and tab.moved in (was, was + 1) and "ABORTED" not in got["errorText"]: raise No("the site can't be reached" if self.gate.unreached > unreached else "the site doesn't answer as it should")
        if self.gate.unreached > unreached and tab.moved == was + 1 and self.js("read", tab.next) and not self.js("read", tab.next)["text"]: raise No("the site can't be reached")

    def note(self, name, value):
        at = (self.at.target, self.at.moved); self.typed = [t for t in self.typed if (t[0], t[2]) != (name, at)][-60:] + [(name, value, at)]

    def fill(self, n, frame, must, v):
        k = self.js("focus", n, must, frame=frame) or {"no": "gone"}
        if "no" in k: raise self.refused(n, k)
        s = self.at.worlds[frame][0]
        if k["set"]:
            r = self.js("set", n, v, frame=frame) or {"no": "gone"}
            if "no" in r: raise self.refused(n, r)
        else:
            if k["had"]:
                for what in ("rawKeyDown", "keyUp"): self.ask("Input.dispatchKeyEvent", s, type=what, key="Backspace", code="Backspace", windowsVirtualKeyCode=8)
            if v: self.ask("Input.insertText", s, text=v)
        self.note(k["name"], v); self.settle(4); has = self.js("holds", n, frame=frame)
        if has is not None and has.replace("\r\n", "\n") != v: self.note(k["name"], has); raise No(f"the page made something else of what was typed into {n}: it has {len(has)} letters now, and not {len(v)}. Look at it")

    # The tools

    def do(self, a):
        steps = a.get("steps") or []
        if not isinstance(steps, list) or not all(isinstance(s, str) for s in steps) or not steps: raise No("`steps` is a list of texts, such as [\"go https://example.com\", \"click Menu\"]")
        if len(steps) > STEPS: raise No(f"these are {len(steps)} steps, and {STEPS} go at once")
        self.start()
        if not self.at: self.ask("Target.createTarget", url="about:blank"); self.until(lambda: self.at, 10)
        had = len(self.held); self.drop(); self.stopped.clear(); self.news, self.acting, self.wants_file = [], False, False; was, wrong = (self.at, self.at.moved), ""; done = 0
        end = time.monotonic() + 120
        for i, s in enumerate(steps, 1):
            if time.monotonic() > end: wrong = f"It stopped after step {done}, because the page is slow. The rest isn't done."; break
            try:
                self.acting = False; self.step(s); done = i
                if self.held and i < len(steps): wrong = f"It stopped after step {i}, because that wants to send something. The rest isn't done."; break
                if self.at is None: raise No("the last tab was closed")
            except No as e: wrong = f"Step {i} didn't work: {e}." + ("" if i == 1 else f" The {i - 1} before it {'is' if i == 2 else 'are'} done."); break
            except Slow:
                # Chromium gives a site that is opened again the process that it had, also if that one is stuck. So it is ended first.
                t = self.at; self.tell("Page.crash", t.session); ended = self.until(lambda: t.crashed or t not in self.tabs, 5); wrong = f"Step {i} didn't work: the page doesn't answer any more, so {'its tab' if ended else 'the browser'} was closed. Nothing was sent."
                # If nobody hears that it ended, only a new browser is sure to be without it.
                if not ended: self.stop(); break
                self.ask("Target.createTarget", url="about:blank"); self.until(lambda: self.at not in (t, None), 3); self.tell("Target.closeTarget", targetId=t.target); break
        out = [wrong or ("Done." if len(steps) == 1 else f"All {len(steps)} steps are done.")]
        for mark, h in list(self.held.items()):
            if self.yes.get(mark, 0) > time.time() and not self.journal.before(mark): out.append("Your owner said yes to exactly this before. " + self.release(mark)); break
        return " ".join(out + self.situation(was, had))

    def situation(self, was=None, had=0):
        """How things are, in our own words and numbers alone."""
        out, tab = [], self.at
        if had: out.append(f"What was waiting to be sent before is dropped, and nothing of it went out.")
        if self.held:
            out.append(f"NOTHING WAS SENT YET. The page wants to send {'something' if len(self.held) == 1 else f'{len(self.held)} things'}:")
            for mark, h in self.held.items():
                before = self.journal.before(mark)
                out.append(f"`{mark}` {'asks' if h.asked.method == 'GET' else 'goes to'} {h.site}, with {h.mine or 'none'} of what you filled in{'. THE SAME ' + ('WENT' if 'WENT OUT' in before else 'MAY HAVE GONE') + ' OUT BEFORE, so look first whether it is there already' if before else ''}.")
            out.append("If that is what you want, use `send` with the mark, and your owner is asked. The next `do` drops it.")
        for why, words in (("elsewhere", "It leads to a site that isn't on your owner's list, so it stayed where it was."), ("other", "{n} request{s} to other places {were} stopped, because {they} would have taken something there."), ("odd", "It leads to something that isn't a web page, so it stayed where it was."),
                           ("itself", "{n} request{s} that the page wanted to send by itself {were} stopped."), ("unseen", "It wants to send something that can't be read, so it was stopped."), ("many", "{n} more {were} stopped, because too much wanted to go out at once."), ("tabs", f"It wanted more than {TABS} tabs, and didn't get them.")):
            n = self.stopped.pop(why, 0)
            if n: out.append(words.format(n=n, s="" if n == 1 else "s", were="was" if n == 1 else "were", they="it" if n == 1 else "they"))
        if self.wants_file: out.append("It wants a file. Use `attach`."); self.wants_file = False
        for d in self.downloads:
            if d["state"] == "here" and not d.get("told"): d["told"] = True; out.append(f"Download {d['n']} is here: {d['size']} bytes, {kind_of(d['path'])}.")
            if d["state"] in ("too large", "broken off") and not d.get("told"): d["told"] = True; out.append(f"A download was {d['state']}, so it isn't here.")
        if not tab: return out
        if tab.crashed: return out + ["The page crashed. `go` opens it anew."]
        if tab.dialog: return out + ["The page has a window open that asks something. `look` says what, and `click OK` or `click Cancel` answers it."]
        url = (self.ask("Runtime.evaluate", tab.session, expression="location.href", returnByValue=True) or {}).get("result", {}).get("value", ""); s = site_of(self.set.sites, url)
        if not url and self.waits(tab.session) and tab.last: url = tab.last["address"]; s = site_of(self.set.sites, url)
        if s and was: out.append(f"You are on {s.name}{', in a new tab' if tab is not was[0] else ', on another page than before' if tab.moved != was[1] else ''}.")
        if len(self.tabs) > 1: out.append(f"This is tab {self.tabs.index(tab) + 1} of {len(self.tabs)}.")
        if tab.said: out.append("It put up a message, which `look` shows.")
        if tab.moved:
            w = self.js("wrong", tab.next)
            if w and w["numbers"]: self.number(tab, tab.target, w); out.append(f"The page marks {'this field' if len(w['numbers']) == 1 else 'these fields'} as wrong: {', '.join(map(str, w['numbers']))}.")
        return out

    def look(self, a):
        of = str(a.get("of") or "").strip("` ")
        if re.fullmatch(r"[0-9a-f]{12}", of):
            path = f"{self.place}/held/{of}"
            if not os.path.exists(path): raise No("nothing with that mark is waiting to be sent")
            return open(path, encoding="utf-8").read()
        if of == "downloads": return "\n".join(f"Download {f.split('-')[0]}: {f.split('-', 1)[1]}, {os.path.getsize(f'{self.place}/downloads/{f}')} bytes, {kind_of(f'{self.place}/downloads/{f}')}" for f in sorted(os.listdir(self.place + "/downloads"), key=lambda f: int(f.split("-")[0])) if f.split("-")[0].isdigit()) or "Nothing was downloaded."
        if not self.chrome or self.chrome.dead or not self.at or not self.at.moved: raise No("no page is open. `do` with `go ADDRESS` opens one")
        if of == "tabs":
            out = []
            for i, t in enumerate(self.tabs, 1): v = self.ask("Runtime.evaluate", t.session, expression="[document.title, location.href]", returnByValue=True); v = (v or {}).get("result", {}).get("value") or ["(it asks something)", ""]; out.append(f"tab {i}{' (this one)' if t is self.at else ''}: {clean(v[0], 150)}, {short(v[1])}")
            return "\n".join(out)
        if of: raise No("`of` is `tabs`, `downloads` or a mark of 12 letters")
        tab = self.at; said = "".join(f"The page put up a message: {m}\n" for m in tab.said); tab.said = []
        if tab.dialog: return f"{said}The page has a window open and asks: {tab.dialog['text']}\n[1 button \"OK\"] [2 button \"Cancel\"]" + (f"\nIt wants an answer in words. It has now: {clean(tab.dialog['value'])}" if tab.dialog["kind"] == "prompt" else "")
        waits = self.waits(tab.session); got = tab.last if waits else self.read(tab)
        if not got: raise No("the page can't be read now. Wait a moment, and look again")
        try: start = max(0, int(a.get("from") or 0))
        except (TypeError, ValueError): start = 0
        text = got["text"]; piece = text[start:start + PIECE]
        out = (["(This is how it was right before the last click. What that wants to send still waits.)"] if waits else []) + [f"Title: {got['title']}", f"Address: {short(got['address'])}", "(The number at the start of each [ ] is how this thing is clicked or filled in.)", "", said + (piece or "There is nothing to see here.")]
        if start + PIECE < len(text): out.append(f"\n(The page goes on. This was up to {start + PIECE} of {len(text)}.)")
        elif got["full"]: out.append("\n(The page is longer than what is read of it.)")
        if got["hidden"]: out.append(f"\n({got['hidden']} pieces of text are in the page that a person can't see. They are left out.)")
        return "\n".join(out)

    def send(self, a):
        mark = str(a.get("what") or "").strip("` ")
        if mark in self.held: return " ".join([self.release(mark), *self.situation()])
        last = self.journal.last.get(mark)
        if not os.path.exists(f"{self.place}/held/{mark}") or not re.fullmatch(r"[0-9a-f]{12}", mark): raise No("nothing with that mark is waiting to be sent")
        if last and last["state"] == "unknown": return f"This was being sent when something broke. {UNKNOWN}."
        if self.journal.before(mark): return "Nothing was sent now, because exactly this went out already, and the site answered. Look there whether it is what you want. Only if it has to be there once more, do the same steps again, and your owner is asked again."
        # They answered later than the page could wait. The yes is for these very words, so it holds for them, once.
        self.yes[mark] = time.time() + 3600
        return "Nothing was sent, because the page isn't waiting any more. Do the same steps again now, up to the click. If exactly the same comes out, it goes without another question."

    def attach(self, a):
        """The page may read the file as soon as it is in the field, so the yes comes before."""
        parts = str(a.get("path") or "").split("/")
        if not self.set.work or not self.at or not self.at.moved: raise No("no page is open" if self.set.work else "the owner hasn't said where the work area is")
        if not all(parts) or any(p in (".", "..") or p.startswith(".") for p in parts): raise No("that is no file of the work area")
        fd = os.open(self.set.work, os.O_RDONLY | os.O_DIRECTORY)
        try:
            for i, p in enumerate(parts):
                new = os.open(p, os.O_RDONLY | os.O_NOFOLLOW | (0 if i == len(parts) - 1 else os.O_DIRECTORY), dir_fd=fd); os.close(fd); fd = new
            st = os.fstat(fd)
            if not stat.S_ISREG(st.st_mode) or st.st_size > LARGEST or not st.st_size: raise No("that is no file, or it is empty or too large")
            data = open(os.dup(fd), "rb").read(LARGEST + 1)
        except OSError: raise No("there is no such file in the work area") from None
        finally: os.close(fd)
        name = plain_name(parts[-1]); digest = hashlib.sha256(data).hexdigest(); to = f"{self.place}/out/{digest[:12]}"; os.makedirs(to, 0o700, exist_ok=True)
        with open(f"{to}/{name}", "wb", opener=lambda p, f: os.open(p, f, 0o600)) as f: f.write(data)
        n, frame, _ = self.thing("attach", str(a.get("to") or ""))
        if not self.js("isfile", n, frame=frame): raise No(f"{n} isn't a field for files")
        e = self.js("element", n, frame=frame, raw=True); self.stopped.clear(); self.news, self.acting = [], True; was = (self.at, self.at.moved)
        self.ask("DOM.setFileInputFiles", self.at.worlds[frame][0], files=[f"/browser/out/{digest[:12]}/{name}"], objectId=e["objectId"]); self.files.append((name, len(data), digest)); self.settle()
        return " ".join([f"The file is in field {n} now.", *self.situation(was)])

    def bring(self, a):
        what = str(a.get("what") or "")
        if what.strip() == "picture":
            if not self.chrome or not self.at or not self.at.moved: raise No("no page is open")
            got = self.ask("Page.captureScreenshot", self.at.session, format="jpeg", quality=70)
            if not got: raise No("the page has a window open that asks something. Answer it first")
            return "A picture of the page as it is now.", got["data"], "image/jpeg"
        m = re.fullmatch(r"downloads? (\d+)", what.strip()); f = next((f for f in os.listdir(self.place + "/downloads") if m and f.split("-")[0] == m[1]), None)
        if not f: raise No("there is no such download. It is `picture`, or `download` with its number")
        path = f"{self.place}/downloads/{f}"
        if os.path.getsize(path) > 1_400_000: raise No(f"that file has {os.path.getsize(path)} bytes, and only 1400000 fit through here. The owner finds it in the folder `downloads` of the browser. If it is a paper, the library can take it as it is")
        return f"A file that was downloaded. It was called {f.split('-', 1)[1]}.", base64.b64encode(open(path, "rb").read()).decode(), "application/octet-stream"

    def use(self, name, a):
        self.used = time.monotonic(); self.went = ""
        try:
            self.set = Settings(self.place + "/settings")
            if name not in [t["name"] for t in TOOLS]: raise No("there is no such tool")
            got = getattr(self, name)(a)
            if isinstance(got, tuple): return {"content": [{"type": "text", "text": got[0]}, {"type": "resource", "resource": {"uri": "file:///it", "mimeType": got[2], "blob": got[1]}}], "isError": False}
            return mcp.text(got)
        except No as e: return mcp.text(f"{self.went} But then: {e}." if self.went else f"{e}.", name != "do")
        except Slow: return mcp.text(f"{self.went or 'Nothing was sent.'} The page doesn't answer. `go` opens it anew.", True)
        except Gone: had = self.stop(False); return mcp.text(f"The browser broke down, perhaps because of this page. {'What was waiting is dropped. ' if had else ''}{self.went or 'Nothing was sent.'} `go` starts it anew.", True)
        finally: self.used = time.monotonic()


def short(url):
    """An address without the long pieces that may be a key to somebody's account."""
    u = urllib.parse.urlsplit(str(url)); q = "&".join(f"{k}={v if len(v) <= 24 else '…'}" for k, v in urllib.parse.parse_qsl(u.query, keep_blank_values=True)); path = "/".join(p if len(p) <= 60 else p[:20] + "…" for p in u.path.split("/"))
    return clean(f"{u.scheme}://{u.hostname or ''}{f':{u.port}' if u.port else ''}{path}{'?' + q if q else ''}", 300)


def main():
    os.umask(0o077); b = Browser(sys.argv[1]); rest = b""
    try:
        while True:
            c = b.chrome; wait = [0] + ([c.back] if c and not c.dead else [])
            idle = (b.set.hold if b.held else b.set.rest) * 60 - (time.monotonic() - b.used)
            if idle <= 0:
                b.stop()
                # Nobody uses it, so nothing of it stays. The harness starts it again when somebody does.
                if not select.select([0], [], [], 0)[0]: return
                b.used = time.monotonic(); continue
            ready = select.select(wait, [], [], min(idle, 5))[0]
            if c and c.back in ready:
                try: b.turn(0)
                except (Gone, No, Slow): b.stop(False)
            if 0 not in ready: continue
            got = os.read(0, 1 << 16)
            if not got: return
            *lines, rest = (rest + got).split(b"\n")
            for line in lines:
                try: m = json.loads(line)
                except ValueError: continue
                r = mcp.answer(m, "browser", TOOLS, b.use)
                if r: mcp.say(r)
    finally: b.stop()


if __name__ == "__main__": main()
