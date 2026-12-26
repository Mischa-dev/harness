#!/usr/bin/env python3
"""Uses a page like a person would, in a real browser, and looks whether it does what it should and still knows it afterwards.

    must page run python3 .page.py journey.json

`journey.json` lies beside this file, with the owner's other files, so the agent can read about it and not change it:

    {"start": ["python3", "server.py"], "at": "http://127.0.0.1:8000/",
     "steps": [{"type": "New task", "text": "milk"}, {"click": "Add"}, {"see": "milk"},
               {"reload": true}, {"see": "milk"}, {"restart": true}, {"see": "milk"},
               {"type": "New task", "text": ""}, {"click": "Add"}, {"see": "Say what it is"},
               {"accessible": true}, {"picture": "list"}]}

Things are found by what is written on them, by their label, or by a CSS selector that begins with `#`, `.` or `[`. A click is a
click of a mouse at that place, so what is hidden or covered can't be clicked. Pictures stay in `.evidence`, for people to look at.
It ends with 0 if all holds, 1 if something doesn't, 77 if there is no browser. Python 3.9 and nothing else.
"""
import base64, json, os, pathlib, select, shutil, signal, subprocess, sys, time, urllib.error, urllib.request

PROGRAMS = ("chrome-headless-shell", "chromium", "chromium-browser", "google-chrome-stable", "google-chrome", "chrome", "microsoft-edge-stable")
FLAGS = ("--headless --remote-debugging-pipe --user-data-dir=/tmp/browser --disable-dev-shm-usage --disable-gpu --no-first-run --no-default-browser-check --no-sandbox --no-zygote "
         "--disable-breakpad --disable-extensions --disable-background-networking --disable-component-update --disable-sync --mute-audio --window-size=1280,900").split()
SHOWN = pathlib.Path(".evidence")

class CantTell(Exception): pass
class Wrong(Exception): pass

FIND = r"""
(what => {
  const seen = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0 };
  const norm = s => (s || '').replace(/\s+/g, ' ').trim();
  const name = e => norm(e.getAttribute('aria-label') || (e.getAttribute('aria-labelledby') || '').split(' ').map(i => i && document.getElementById(i)?.textContent).filter(Boolean).join(' ')
    || (e.labels && [...e.labels].map(l => l.textContent).join(' ')) || e.getAttribute('placeholder') || e.getAttribute('title') || e.getAttribute('alt') || (/^(submit|button|reset)$/.test(e.type) && e.value) || (e.matches('input,select,textarea') ? '' : e.textContent));
  let all;
  if (/^[#.\[]/.test(what)) all = [...document.querySelectorAll(what)];
  else {
    const can = [...document.querySelectorAll('a,button,input,select,textarea,summary,label,[role],[tabindex],[onclick]')];
    all = can.filter(e => name(e) === norm(what)); if (!all.length) all = can.filter(e => name(e).toLowerCase().includes(norm(what).toLowerCase()));
    all.sort((a, b) => b.matches('a,button,input,select,textarea') - a.matches('a,button,input,select,textarea'));
  }
  const e = all.find(seen);
  if (!e) return { why: all.length ? 'it is there, and nobody can see it' : 'there is nothing like that' };
  e.scrollIntoView({ block: 'center', inline: 'center' });
  const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, top = document.elementFromPoint(x, y);
  if (e.disabled) return { why: "it can't be used now" };
  if (top && !e.contains(top) && !top.contains(e) && !(e.labels && [...e.labels].some(l => l.contains(top)))) return { why: 'something else lies over it' };
  window.__it = e; return { x, y };
})(WHAT)"""

# What a program can tell. Contrast, order and sense are for people.
ACCESS = r"""
(() => {
  const out = [], tag = e => e.outerHTML.slice(0, 90);
  const named = e => (e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || (e.labels && e.labels.length) || e.getAttribute('title') || (/^(submit|button|reset)$/.test(e.type) && e.value) || (!e.matches('input,select,textarea') && (e.textContent.trim() || e.querySelector('img[alt]:not([alt=""]),svg title'))));
  if (!document.documentElement.lang) out.push('the page doesn\'t say its language');
  if (!document.title.trim()) out.push('the page has no title');
  for (const e of document.querySelectorAll('img:not([alt])')) out.push('a picture without words: ' + tag(e));
  for (const e of document.querySelectorAll('input:not([type=hidden]),select,textarea')) if (!named(e)) out.push('a field without a label: ' + tag(e));
  for (const e of document.querySelectorAll('button,a[href],[role=button]')) if (!named(e)) out.push('something to click without a name: ' + tag(e));
  for (const e of document.querySelectorAll('[onclick]:not(button):not(a):not(input):not(label):not(summary)')) if (e.tabIndex < 0) out.push('only a mouse reaches this: ' + tag(e));
  const ids = {}; for (const e of document.querySelectorAll('[id]')) { if (ids[e.id]) out.push('two things are called #' + e.id); ids[e.id] = 1 }
  return out;
})()"""

class Browser:
    def __init__(self):
        program = next((p for p in map(shutil.which, PROGRAMS) if p), None)
        if not program: raise CantTell("there is no browser here. Name the folder of one with `programs` in the main settings")
        here, to = os.pipe(); back, there = os.pipe()
        def ends(): os.dup2(here, 60); os.dup2(there, 61); os.dup2(60, 3); os.dup2(61, 4)
        self.p = subprocess.Popen([program, *FLAGS, "about:blank"], preexec_fn=ends, close_fds=False, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=open("/tmp/browser.txt", "wb"), env={**os.environ, "HOME": "/tmp"})
        os.close(here); os.close(there)
        self.to, self.back, self.rest, self.n, self.answers, self.page, self.errors, self.loads, self.wide = to, back, b"", 0, {}, None, [], 0, 1280
        target = self.ask("Target.createTarget", url="about:blank")["targetId"]
        self.page = self.ask("Target.attachToTarget", targetId=target, flatten=True)["sessionId"]
        for what in ("Page.enable", "Runtime.enable", "Log.enable"): self.ask(what)
    def hear(self, seconds):
        if not select.select([self.back], [], [], max(0, seconds))[0]: return
        got = os.read(self.back, 1 << 20)
        if not got: raise CantTell("the browser ended in the middle: " + open("/tmp/browser.txt", errors="replace").read()[-500:])
        *whole, self.rest = (self.rest + got).split(b"\0")
        for line in map(json.loads, whole):
            how, more = line.get("method"), line.get("params", {})
            if "id" in line: self.answers[line["id"]] = line
            elif how == "Page.loadEventFired": self.loads += 1
            elif how == "Runtime.exceptionThrown": d = more["exceptionDetails"]; self.errors.append((d.get("exception", {}).get("description") or d.get("text", "")).splitlines()[0])
            elif how == "Log.entryAdded" and more["entry"]["level"] == "error" and "favicon" not in more["entry"].get("url", ""): self.errors.append(more["entry"]["text"] + " " + more["entry"].get("url", ""))
            elif how == "Page.javascriptDialogOpening": self.errors.append("a box came up: " + more["message"]); self.send("Page.handleJavaScriptDialog", {"accept": True})
    def send(self, method, more):
        self.n += 1; os.write(self.to, json.dumps({"id": self.n, "method": method, "params": more, **({"sessionId": self.page} if self.page else {})}).encode() + b"\0"); return self.n
    def ask(self, method, **more):
        n, until = self.send(method, more), time.monotonic() + 20
        while n not in self.answers:
            if time.monotonic() > until: raise Wrong("the page doesn't answer any more")
            self.hear(0.2)
        got = self.answers.pop(n)
        if "error" in got: raise Wrong(got["error"].get("message", "the browser refuses this"))
        return got["result"]
    def run(self, script):
        got = self.ask("Runtime.evaluate", expression=script, returnByValue=True, awaitPromise=True)
        if "exceptionDetails" in got: d = got["exceptionDetails"]; raise Wrong((d.get("exception", {}).get("description") or d.get("text", "")).splitlines()[0])
        return got["result"].get("value")
    def go(self, act):
        was, until = self.loads, time.monotonic() + 20; act()
        while self.loads == was:
            if time.monotonic() > until: raise Wrong("the page doesn't finish loading")
            self.hear(0.1)

def soon(test, seconds=5):
    """Pages take a moment. What isn't so after that isn't so."""
    until = time.monotonic() + seconds
    while True:
        got = test()
        if got or time.monotonic() > until: return got
        time.sleep(0.05)

class Server:
    def __init__(self, command, at): self.command, self.at, self.p = command, at, None
    def up(self):
        if not self.command: return
        self.said = open("/tmp/server.txt", "ab")
        try: self.p = subprocess.Popen(self.command, stdin=subprocess.DEVNULL, stdout=self.said, stderr=self.said, start_new_session=True)
        except OSError as e: raise CantTell(f"{self.command[0]} can't be started: {e.strerror}")
        def there():
            if self.p.poll() is not None: raise Wrong(f"the server ended with {self.p.returncode}: " + open("/tmp/server.txt", errors="replace").read()[-600:])
            try: urllib.request.urlopen(self.at, timeout=1); return True
            except urllib.error.HTTPError: return True
            except OSError: return False
        if not soon(there, 20): raise Wrong(f"nothing answers at {self.at}")
    def down(self):
        if self.p and self.p.poll() is None:
            os.killpg(self.p.pid, signal.SIGTERM)
            try: self.p.wait(5)
            except subprocess.TimeoutExpired: os.killpg(self.p.pid, signal.SIGKILL); self.p.wait()

def step(b, server, s, n):
    text = lambda: b.run("document.body ? document.body.innerText : ''") or ""
    def find(what):
        got = soon(lambda: (lambda g: g if "x" in g else None)(b.run(FIND.replace("WHAT", json.dumps(what))))) or b.run(FIND.replace("WHAT", json.dumps(what)))
        if "x" not in got: raise Wrong(f"“{what}”: {got['why']}")
        return got
    def click(what):
        at = find(what)
        for kind in ("mouseMoved", "mousePressed", "mouseReleased"): b.ask("Input.dispatchMouseEvent", type=kind, x=at["x"], y=at["y"], button="none" if kind == "mouseMoved" else "left", clickCount=1)
        b.hear(0.1)
    if "click" in s: click(s["click"])
    elif "type" in s:
        find(s["type"]); b.run("(() => { const e = window.__it; e.focus(); if ('value' in e) { e.select ? e.select() : 0 } })()")
        b.ask("Input.dispatchKeyEvent", type="keyDown", key="Backspace", code="Backspace", windowsVirtualKeyCode=8); b.ask("Input.dispatchKeyEvent", type="keyUp", key="Backspace", code="Backspace", windowsVirtualKeyCode=8)
        if s.get("text"): b.ask("Input.insertText", text=s["text"])
    elif "press" in s:
        code = {"Enter": 13, "Tab": 9, "Escape": 27, " ": 32}.get(s["press"], 0)
        b.ask("Input.dispatchKeyEvent", type="keyDown", key=s["press"], windowsVirtualKeyCode=code, **({"text": "\r"} if code == 13 else {})); b.ask("Input.dispatchKeyEvent", type="keyUp", key=s["press"], windowsVirtualKeyCode=code)
    elif "see" in s:
        if not soon(lambda: s["see"] in text()): raise Wrong(f"“{s['see']}” isn't to be seen. What is: {' '.join(text().split())[:300]}")
    elif "gone" in s:
        if not soon(lambda: s["gone"] not in text()): raise Wrong(f"“{s['gone']}” is still there")
    elif "state" in s:
        if "is" not in s: raise CantTell("a step with `state` needs `is`")
        got = [None]
        def right(): got[0] = b.run(s["state"]); return got[0] == s["is"]
        if not soon(right): raise Wrong(f"{s['state']} is {json.dumps(got[0])} and not {json.dumps(s['is'])}")
    elif "get" in s:
        def body():
            try: return urllib.request.urlopen(urllib.request.Request(server.at.rstrip("/") + s["get"]), timeout=5).read().decode(errors="replace")
            except OSError as e: return f"({e})"
        if not soon(lambda: s.get("has", "") in body()): raise Wrong(f"{s['get']} doesn't have “{s.get('has')}”: {body()[:300]}")
    elif "open" in s: b.go(lambda: b.ask("Page.navigate", url=server.at.rstrip("/") + s["open"]))
    elif "reload" in s: b.go(lambda: b.ask("Page.reload", ignoreCache=True))
    elif "restart" in s: server.down(); server.up(); b.go(lambda: b.ask("Page.navigate", url=server.at))
    elif "accessible" in s:
        found = b.run(ACCESS)
        if found: raise Wrong("; ".join(found[:12]))
    elif "size" in s: b.wide = s["size"][0]; b.ask("Emulation.setDeviceMetricsOverride", width=s["size"][0], height=s["size"][1], deviceScaleFactor=1, mobile=s["size"][0] < 600)
    elif "fits" in s:
        if b.run(f"document.documentElement.scrollWidth > {b.wide} + 1"): raise Wrong(f"the page is wider than the window, which has {b.wide}. On a phone it also needs a viewport")
    elif "picture" in s:
        SHOWN.mkdir(exist_ok=True)
        (SHOWN / f"{n:02}-{''.join(c for c in str(s['picture']) if c.isalnum() or c in '-_')}.png").write_bytes(base64.b64decode(b.ask("Page.captureScreenshot", format="png")["data"]))
    else: raise CantTell(f"there is no such step: {json.dumps(s)}")

def main():
    if len(sys.argv) != 2: print(__doc__); return 77
    plan = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")); steps = plan["steps"]
    if not any(k in s for s in steps for k in ("see", "gone", "state", "get", "accessible", "fits")): raise CantTell("no step looks at anything")
    server = Server(plan.get("start"), plan["at"]); b, done = None, 0
    try:
        server.up(); b = Browser(); b.go(lambda: b.ask("Page.navigate", url=plan["at"]))
        for n, s in enumerate(steps, 1):
            try: step(b, server, s, n)
            except Wrong as e:
                try: step(b, server, {"picture": "wrong"}, n)
                except Wrong: pass
                print(f"Doesn't hold: step {n}, {json.dumps(s, ensure_ascii=False)}: {e}"); return 1
            done += 1
        b.hear(0.2)
        if b.errors and not plan.get("errors_are_fine"): print("Doesn't hold: the page complains: " + "; ".join(b.errors[:8])); return 1
    except Wrong as e: print(f"Doesn't hold: {e}"); return 1
    finally:
        if b: b.p.kill()
        server.down()
    print(f"Holds: all {done} steps. How it looks is for a person to say."); return 0

if __name__ == "__main__":
    try: sys.exit(main())
    except CantTell as e: print(f"Can't be told: {e}"); sys.exit(77)
