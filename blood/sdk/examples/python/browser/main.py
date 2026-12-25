"""A real browser, for pages that are nothing without their JavaScript.

It runs in the sandbox of a part, which has no network. Whatever a page wants to load is stopped here and fetched by
`host.fetch_all` instead. So a whole browser gets out only where this part may, never into a private network, and it can
only read: what would send something is refused.

Each call opens the page anew and does its steps. Nothing is left behind: no cookies, no files, no program.
"""
import json, os, select, shutil, subprocess, time
from harness_part import part, tool, host, serve, Failed

part(about="Opens pages in a real browser, to read them", needs={"reach": ["*"]})

PROGRAMS = ("chrome-headless-shell", "chromium", "chromium-browser", "google-chrome-stable", "google-chrome", "chrome", "microsoft-edge-stable")
FLAGS = ("--headless --remote-debugging-pipe --user-data-dir=/tmp/browser --disk-cache-size=1 --disable-dev-shm-usage --disable-gpu --no-first-run --no-default-browser-check "
         # Its own sandbox can't be set up inside this one, which has no network and no files of anyone.
         "--no-sandbox --no-zygote --disable-breakpad --disable-extensions --disable-background-networking --disable-component-update --disable-sync --mute-audio --window-size=1280,1600 "
         # Everything comes through one place, which knows no origins and no cookies.
         "--disable-web-security --disable-site-isolation-trials --disable-features=IsolateOrigins,site-per-process,Translate,MediaRouter").split()
UNSEEN = ("Image", "Media", "Font", "TextTrack", "Ping", "EventSource", "WebSocket", "Prefetch", "Manifest", "CSPViolationReport")
AT_ONCE = 16          # as many as `fetch_all` takes
PIECE = 12_000        # characters of a page in one answer
HEADERS = ("accept", "accept-language", "user-agent", "x-requested-with")
REQUESTS = 400        # for one call
PATIENCE = 40         # seconds for all of it
QUIET = 0.4           # seconds without a request, and a page is taken to be done
SETTLE = 10           # but no longer than this after each step


class Browser:
    def __init__(self, program):
        here, to = os.pipe(); back, there = os.pipe()
        def ends(): os.dup2(here, 60); os.dup2(there, 61); os.dup2(60, 3); os.dup2(61, 4)
        self.p = subprocess.Popen([program, *FLAGS, "about:blank"], preexec_fn=ends, close_fds=False, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=open("/tmp/said", "wb"))
        os.close(here); os.close(there)
        self.to, self.back, self.rest, self.n, self.answers = to, back, b"", 0, {}
        self.page, self.waiting, self.asked, self.last = None, [], 0, time.monotonic()
        self.refused, self.lost, self.why, self.until = [], 0, "", time.monotonic() + PATIENCE
        target = self.ask("Target.createTarget", url="about:blank")["targetId"]
        self.frame = target
        self.page = self.ask("Target.attachToTarget", targetId=target, flatten=True)["sessionId"]
        for what in ("Page.enable", "Runtime.enable"): self.ask(what)
        self.ask("Network.setBypassServiceWorker", bypass=True)
        self.ask("Fetch.enable", patterns=[{"urlPattern": "*"}])
        with open("page.js") as f: self.ask("Page.addScriptToEvaluateOnNewDocument", source=f.read())

    def send(self, method, more):
        self.n += 1
        os.write(self.to, json.dumps({"id": self.n, "method": method, "params": more, **({"sessionId": self.page} if self.page else {})}).encode() + b"\0")
        return self.n

    def hear(self, seconds):
        """Takes in what the browser has said, for so long at most."""
        if not select.select([self.back], [], [], max(0, seconds))[0]: return
        got = os.read(self.back, 1 << 20)
        if not got:
            said = open("/tmp/said", errors="replace").read().strip().splitlines()[-1:]
            raise Failed(f"the browser ended in the middle{f': {said[0][:300]}' if said else '. It may need more memory'}")
        *whole, self.rest = (self.rest + got).split(b"\0")
        for line in map(json.loads, whole):
            if "id" in line: self.answers[line["id"]] = line
            elif line["method"] == "Fetch.requestPaused": self.waiting.append(line["params"]); self.last = time.monotonic()
            elif line["method"] == "Page.javascriptDialogOpening": self.send("Page.handleJavaScriptDialog", {"accept": False})

    def ask(self, method, **more):
        n = self.send(method, more)
        while n not in self.answers:
            if time.monotonic() > self.until: raise Failed(f"this page takes too long: more than {PATIENCE} seconds")
            self.fetch()
            self.hear(0.5)
        got = self.answers.pop(n)
        if "error" in got: raise Failed(got["error"].get("message", "the browser refuses this"))
        return got["result"]

    def run(self, script):
        got = self.ask("Runtime.evaluate", expression=script, returnByValue=True, awaitPromise=True)
        if "exceptionDetails" in got: raise Failed("the page can't be read: " + got["exceptionDetails"].get("text", ""))
        return got["result"].get("value")

    def fetch(self):
        """The only way out. It brings what the page has asked for by now, and says whether that was anything."""
        going = []
        while self.waiting and len(going) < AT_ONCE:
            asked = self.waiting.pop(0); request = asked["request"]
            url, method = request["url"].split("#")[0], request["method"]
            if asked["resourceType"] in UNSEEN or not url.startswith(("https://", "http://")): self.refuse(asked)
            elif method != "GET": self.refused.append(f"{method} {url.split('?')[0]}"); self.refuse(asked)
            elif self.asked == REQUESTS: self.lost += 1; self.refuse(asked)
            else:
                self.asked += 1
                going.append((asked, {"url": url, "bytes": True, "headers": {k: v for k, v in request["headers"].items() if k.lower() in HEADERS}}))
        if not going: return False
        for (asked, _), got in zip(going, host.fetch_all([ask for _, ask in going])):
            if "failed" in got:
                if asked["resourceType"] == "Document" and asked["frameId"] == self.frame and not self.why: self.why = got["failed"]
                self.lost += 1; self.refuse(asked); continue
            headers = [{"name": name, "value": got[key]} for name, key in (("content-type", "type"), ("location", "location")) if got.get(key)]
            self.send("Fetch.fulfillRequest", {"requestId": asked["requestId"], "responseCode": got["status"], "responseHeaders": headers, "body": got["data"]})
        self.last = time.monotonic()
        return True

    def refuse(self, asked): self.send("Fetch.failRequest", {"requestId": asked["requestId"], "errorReason": "BlockedByClient"})

    def settle(self):
        """Until the page has what it wanted."""
        end = min(self.until, time.monotonic() + SETTLE); self.last = time.monotonic()
        while time.monotonic() < end:
            if self.fetch(): self.hear(0); continue
            if time.monotonic() - self.last > QUIET and self.run("document.readyState") == "complete": return
            self.hear(0.05)

    def open(self, address):
        self.why = ""
        self.ask("Page.navigate", url=address)
        self.settle()
        if self.why: raise Failed(self.why)

    def step(self, step):
        def found(got, kind):
            if got and "missing" in got: raise Failed(f"there is no {kind} like that on the page. There are: {'; '.join(got['missing']) or 'none'}")
            return got
        text = lambda key: json.dumps(str(step[key]))
        if "click" in step:
            at = found(self.run(f"__look.click({text('click')})"), "link or button")
            if at and "x" in at:
                for kind in ("mouseMoved", "mousePressed", "mouseReleased"): self.ask("Input.dispatchMouseEvent", type=kind, button="none" if kind == "mouseMoved" else "left", clickCount=1, x=at["x"], y=at["y"])
        elif "type" in step:
            found(self.run(f"__look.into({text('into') if 'into' in step else json.dumps('')})"), "field")
            self.ask("Input.insertText", text=str(step["type"]))
        elif "choose" in step: found(self.run(f"__look.choose({text('into') if 'into' in step else json.dumps('')}, {text('choose')})"), "choice")
        elif "press" in step:
            key = str(step["press"]); more = {"key": key, "code": key, **({"text": "\r", "windowsVirtualKeyCode": 13} if key == "Enter" else {})}
            for kind in ("keyDown", "keyUp"): self.ask("Input.dispatchKeyEvent", type=kind, **more)
        elif "wait_for" in step:
            end = min(self.until, time.monotonic() + SETTLE)
            while not self.run(f"__look.has({text('wait_for')})"):
                if time.monotonic() > end: raise Failed(f"`{step['wait_for']}` didn't come up within {SETTLE} seconds")
                self.fetch(); self.hear(0.1)
        elif "scroll" in step: self.run("window.scrollTo(0, document.body.scrollHeight)")
        else: raise Failed("a step is one of click, type, choose, press, wait_for and scroll")
        self.settle()

    def close(self): self.p.kill(); self.p.wait()


def program():
    own = host.config.get("program")
    found = own if own and os.access(own, os.X_OK) else next(filter(None, map(shutil.which, PROGRAMS)), None)
    if not found: raise Failed("there is no Chromium that a part can see. Install one below /usr, or name the folder it is in with a line `programs /opt/google/chrome` in the main settings, above the first model")
    return found


@tool("browse", "Opens a page in a real browser and gives what can be seen there: text, links, buttons and fields. Slower than `read`, so use it when that brings too little. "
      "Every call begins anew at the address, does all steps of `do` in order, and shows the page after the last. It can't log in or send forms.",
      {"address": "string", "looking_for?": "string what you want to know",
       "do?": {"type": "array", "description": "such as [{\"type\":\"cats\",\"into\":\"Search\"},{\"press\":\"Enter\"},{\"click\":\"Next page\"}]", "items": {"type": "object", "properties": {
           "click": {"type": "string", "description": "the words on a link or button"}, "type": {"type": "string"}, "choose": {"type": "string"}, "into": {"type": "string", "description": "the name of the field"},
           "press": {"type": "string", "description": "a key"}, "wait_for": {"type": "string", "description": "words that have to come up"}, "scroll": {"type": "string", "enum": ["down"]}}}},
       "from?": "integer where to go on in a long page"}, reads=True)
def browse(input):
    address = input["address"] if "://" in input["address"] else "https://" + input["address"]
    if not address.startswith(("https://", "http://")): raise Failed("`address` starts with https://")
    b = Browser(program())
    try:
        b.open(address)
        for i, step in enumerate(input.get("do") or [], 1):
            try: b.step(step)
            except Failed as e: raise Failed(f"step {i}: {e}") from None
        page = b.run("__look.read()")
        begin = max(0, input.get("from") or 0); text = page["text"][begin:begin + PIECE]
        out = [page["title"], page["address"], "", text or "[nothing can be seen here]"]
        if begin + PIECE < len(page["text"]): out.append(f"[more, from: {begin + PIECE}]")
        if b.refused: out.append(f"[It wanted to send something, and this browser only reads: {'; '.join(dict.fromkeys(b.refused[:3]))}]")
        if b.lost: out.append(f"[{b.lost} things on it couldn't be loaded]")
        return "\n".join(out)
    finally: b.close()


serve()
