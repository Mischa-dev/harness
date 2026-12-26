#!/usr/bin/env python3
"""Gives one of your agents a library, a browser or both, and takes them away again. You run this yourself, never an agent.

    setup.py research AGENT             a library: it finds, opens and keeps sources, and checks texts against them
    setup.py browser AGENT              a browser of its own. It opens only the sites that you name:
    setup.py site AGENT SITE [WORDS]    one such site, like https://shop.example. After it can stand
                                          searches    forms that only look something up go without a question
                                          lets /path  what is sent to this path goes without one, such as an app's own counters
                                          private     the site is in your own network
    setup.py site AGENT SITE off        not that one any more
    setup.py signin AGENT SITE          opens a window in which you sign in yourself. The agent never sees your password
    setup.py session AGENT FILE         or takes over cookies that another browser wrote into a file
    setup.py remove AGENT               takes away all that it put here, with the sign-ins

It writes into the home of your harness (~/.harness, or HARNESS_HOME), and shows what."""
import argparse, base64, hashlib, json, os, re, shutil, subprocess, sys, time
HERE = os.path.dirname(os.path.abspath(__file__)); HOME = os.path.realpath(os.environ.get("HARNESS_HOME") or os.path.expanduser("~/.harness")); sys.dont_write_bytecode = True; sys.path.insert(0, HERE + "/servers")
import cite, find
from gate import Gate, No, Site
MAY = {"library": {"find": "read", "open": "read", "sources": "read", "check": "read"}, "browser": {"look": "read", "do": "read", "send": "ask", "attach": "ask", "bring": "read"}}
OWN_WORDS = ("check", "do", "send", "attach")   # What these say is only ours. All else goes over the reader's table first.
STATE = HOME + "/research/before.json"


def raw(path): return open(path, "rb").read() if os.path.exists(path) else None
def read(path): return (raw(path) or b"").decode()
def put(path, text, mode=0o600):
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True); data = text if isinstance(text, bytes) else text.encode()
    if os.path.exists(path): mode = os.stat(path).st_mode & 0o777
    with os.fdopen(os.open(path + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as f: f.write(data)
    os.chmod(path + ".new", mode); os.replace(path + ".new", path)
def digest(b): return hashlib.sha256(b).hexdigest() if b is not None else None
def harness(*args, **more): return subprocess.run([a.harness, *args], env={**os.environ, "HARNESS_HOME": HOME}, **more)
def settings(agent): return f"{HOME}/agents/{agent}/settings"
def place(what, agent=None): return f"{HOME}/research/{agent or a.agent}/{what}"
def others(): return [d for d in (os.listdir(HOME + "/research") if os.path.isdir(HOME + "/research") else ()) if d != a.agent and os.path.isdir(f"{HOME}/research/{d}")]
def state(): return json.loads(read(STATE) or "{}")


class Touched:
    """Files of the harness that this changes. They are remembered as they were, so that they can be that again to the byte."""
    def __init__(self, *paths): self.paths = paths
    def __enter__(self):
        s = state(); s.setdefault("made parts", not os.path.isdir(HOME + "/parts"))
        for p in self.paths:
            now = raw(p)
            # Somebody else changed it since. What it was before that is of no use any more.
            if p not in s or s[p]["after"] != digest(now): s[p] = {"before": None if now is None else base64.b64encode(now).decode(), "after": digest(now)}
        put(STATE, json.dumps(s))
    def __exit__(self, *_):
        s = state()
        for p in self.paths: s[p]["after"] = digest(raw(p))
        put(STATE, json.dumps(s))


def all_servers(): return json.loads(read(HOME + "/servers") or '{"servers": []}')
def mine(x): return any(f"{HOME}/research/{a.agent}/" in y + "/" for y in x.get("args", []))
def server(kind, where, **more):
    """Puts it into the file of servers, has the harness look at its tools, and says what each may do."""
    v = all_servers(); taken = {x["name"] for x in v["servers"] if not mine(x)}; name = kind if kind not in taken else f"{kind}-{a.agent}"
    if name in taken: raise SystemExit(f"There is another server called {name} in {HOME}/servers. Rename or remove that one first.")
    v["servers"] = [x for x in v["servers"] if x["name"] != name] + [{"name": name, "program": sys.executable, "args": ["-B", f"{HERE}/servers/{kind}.py", where], "seconds": 240, **more}]
    put(HOME + "/servers", json.dumps(v, indent=2) + "\n"); r = harness("servers", name, capture_output=True, text=True)
    if r.returncode: raise SystemExit(r.stdout + r.stderr)
    v = all_servers()
    for x in v["servers"]:
        if x["name"] != name: continue
        if {t["name"] for t in x["tools"]} != set(MAY[kind]): raise SystemExit(f"The server {name} has other tools than it should.")
        for t in x["tools"]:
            t["may"] = MAY[kind][t["name"]]
            if t["name"] in OWN_WORDS: t["trusted"] = True
    put(HOME + "/servers", json.dumps(v, indent=2) + "\n"); print(f"  the server {name}, in {HOME}/servers"); return name
def add_line(line):
    t = read(settings(a.agent))
    if line not in t.splitlines(): put(settings(a.agent), t + ("" if t.endswith("\n") or not t else "\n") + line + "\n"); print(f"  the line `{line}`, in {settings(a.agent)}")
def part(name):
    if re.search(rf"(?m)^part {name}\b", read(settings(a.agent))): return
    if harness("part", "add", f"{HERE}/parts/{name}.js", a.agent).returncode: raise SystemExit(f"\nWithout the part `{name}` it isn't given to {a.agent}. What was made for it goes with: setup.py remove {a.agent}")


def research():
    where = place("library"); places = [p.strip() for p in (a.places or "wikipedia,crossref,arxiv,europepmc").split(",") if p.strip()]; own = [x.rstrip("/") for x in [a.searxng] if x]
    if bad := [p for p in places if p not in find.PLACES or p == "searxng"]: raise SystemExit(f"`{bad[0]}` isn't a place to look in. There are {', '.join(p for p in find.PLACES if p != 'searxng')}, and --searxng with the address of your own")
    with Touched(HOME + "/servers", settings(a.agent)):
        os.makedirs(where + "/shelves", mode=0o700, exist_ok=True); text = f"work {work()}\nlanguage {a.language}\n" + "".join(f"find {p}\n" for p in places) + "".join(f"find searxng {x}\nprivate {x}\n" for x in own); put(where + "/settings", text); print(f"  {where}, with what it keeps")
        if not os.path.exists(where + "/kept.json"): put(where + "/kept.json", "{}")
        part("cited"); name = server("library", where); add_line(f"server {name}")
        if name != "library": harness("part", "set", "cited", "server", name, a.agent, stdout=subprocess.DEVNULL)
        check = f"{HOME}/agents/{a.agent}/checks/cited"; new = not os.path.isdir(HOME + f"/agents/{a.agent}/checks"); os.makedirs(check, mode=0o700, exist_ok=True)
        if new: put(place("made-checks"), "")
        put(check + "/.cite.py", read(HERE + "/servers/cite.py"))
        if os.path.lexists(check + "/.kept.json"): os.remove(check + "/.kept.json")
        os.symlink(where + "/kept.json", check + "/.kept.json"); print(f"  {check}, a check for reports")
        if a.report: add_line(f"must cited with did run python3 -I .cite.py {a.report}")
    if not shutil.which("pdftotext"): print("\nThere is no `pdftotext` here, so PDFs can't be read. It is in the package poppler-utils.")
    print(f"\n{a.agent} has a library now. It looks in {', '.join(places + ['your SearXNG'] * bool(own))}.\nNow: harness restart")


def work():
    own = re.search(r"(?m)^files (.+)$", read(settings(a.agent))); at = own[1].strip() if own else "files"; return os.path.join(f"{HOME}/agents/{a.agent}", at)


def browser():
    import chromium
    try: program = chromium.find(a.program or "")
    except No as e: raise SystemExit(f"{e}.\nOn Debian: apt install chromium. On Fedora: dnf install chromium. Any Chromium, Chrome or Edge from the last year will do.")
    if not shutil.which("bwrap"): raise SystemExit("Bubblewrap isn't installed, and the browser doesn't run without its box. It is in the package bubblewrap.")
    where = place("browser")
    with Touched(HOME + "/servers", settings(a.agent)):
        os.makedirs(where, mode=0o700, exist_ok=True)
        if not os.path.exists(where + "/settings"): put(where + "/settings", f"# Which sites it may open. Anywhere else it can't go, whatever a page or the agent says.\nprogram {program}\nwork {work()}\n" + "".join(l + "\n" for l in a.line))
        print(f"  {where}, with all that the browser keeps"); tried(where); part("browser"); add_line(f"server {server('browser', where, idle=0)}")
    print(f"\n{a.agent} has a browser now. It opens nothing yet. Name a site: setup.py site {a.agent} https://…\nThen: harness restart")


def tried(where):
    """Starts it once, so that what is missing is said now and to you."""
    import browser as b
    x = b.Browser(where); begin = time.monotonic()
    try: x.start(); print(f"  {x.ask('Browser.getVersion')['product']} starts in {time.monotonic() - begin:.1f} seconds, and takes {x.chrome.memory()} MB while it is used")
    except No as e: raise SystemExit(f"  {e}.")
    finally: x.stop()


def lines_of_browser():
    if not os.path.exists(place("browser") + "/settings"): raise SystemExit(f"{a.agent} has no browser yet: setup.py browser {a.agent}")
    return read(place("browser") + "/settings").splitlines()

def site():
    lines = lines_of_browser(); more = a.more
    if not more: return print("\n".join(l for l in lines if l.startswith("site ")) or "There is no site yet.")
    try: s = Site(" ".join(x for x in more if x != "off"))
    except No as e: raise SystemExit(f"{e}.")
    def same(l):
        try: o = Site(l[5:]); return (o.scheme, o.host, o.port) == (s.scheme, s.host, s.port)
        except No: return False
    rest = [l for l in lines if not (l.startswith("site ") and same(l))]
    if s.scheme == "http" and not s.private: print("  That site has no https, so anyone on the way can read along and change what it says.")
    if s.host.startswith("*."): print(f"  Everything below {s.host[2:]} counts as this one. That is only right if no strangers have pages there.")
    put(place("browser") + "/settings", "\n".join(rest + ([] if "off" in more else ["site " + " ".join(more)])) + "\n"); print(f"  {'not any more: ' if 'off' in more else ''}{s.name}. It counts from the next step on.")


def cookies(text):
    """What other browsers write: a list as JSON, a `storageState` of Playwright, or the old cookies.txt."""
    try: v = json.loads(text); v = v.get("cookies", []) if isinstance(v, dict) else v
    except ValueError:
        v = []
        for l in text.splitlines():
            f = (l[10:] if l.startswith("#HttpOnly_") else l).split("\t")
            if len(f) == 7 and not (l.startswith("#") and not l.startswith("#HttpOnly_")): v.append({"domain": f[0], "path": f[2], "secure": f[3] == "TRUE", "expires": float(f[4] or 0), "name": f[5], "value": f[6], "httpOnly": l.startswith("#HttpOnly_")})
    out = []
    for c in v:
        k = {x: c[x] for x in ("name", "value", "domain", "path", "secure", "httpOnly") if x in c}; e = c.get("expires", c.get("expirationDate", 0)) or 0; same = str(c.get("sameSite", "")).capitalize()
        if e and e > 0: k["expires"] = float(e)
        if same in ("Strict", "Lax", "None"): k["sameSite"] = same
        if k.get("name") is not None and k.get("domain"): out.append(k)
    return out


def session():
    lines_of_browser(); import browser as b
    x = b.Browser(place("browser")); try_ = cookies(read(a.more[0]) if a.more else sys.stdin.read()); fit = [c for c in try_ if any(c["domain"].lstrip(".") == s.host or s.host.endswith("." + c["domain"].lstrip(".")) or s.host.startswith("*.") and ("." + c["domain"].lstrip(".")).endswith(s.host[1:]) for s in x.set.sites)]
    if not fit: raise SystemExit("No cookie in there is for a site on the list.")
    try: x.start(); x.ask("Storage.setCookies", cookies=fit)
    except No as e: raise SystemExit(f"{e}.")
    finally: x.stop()
    print(f"  {len(fit)} cookies are in the browser of {a.agent}, and {len(try_) - len(fit)} that are for no site of the list were left out. Now erase that file: whoever has it is signed in as you.")


def signin():
    """The same browser with a window, and with nobody at its wheel but you. Here every site opens, since many sign-ins lead over others."""
    import browser as b, chromium
    x = b.Browser(place("browser")) if lines_of_browser() else None; url = a.more[0] if a.more else ""; url = url if "://" in url else "https://" + url
    if not b.site_of(x.set.sites, url): raise SystemExit("Name that site first: setup.py site " + a.agent + " " + (url.split("/")[2] if url.count("/") > 1 else "https://…"))
    if not (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")): raise SystemExit("There is no screen here. Do it on a machine with one, or take over a session: setup.py session --help")
    if "headless" in os.path.basename(os.path.realpath(x.set.program)): raise SystemExit("That browser can't show a window. Name another one with `program` in " + place("browser") + "/settings")
    see, env = [], []
    for k in ("DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "XAUTHORITY"):
        if os.environ.get(k): env += ["--setenv", k, os.environ[k]]
    if os.environ.get("XAUTHORITY"): see.append(os.environ["XAUTHORITY"])
    if os.path.isdir("/tmp/.X11-unix"): see.append("/tmp/.X11-unix")
    if os.environ.get("WAYLAND_DISPLAY") and os.environ.get("XDG_RUNTIME_DIR"): see.append(os.path.join(os.environ["XDG_RUNTIME_DIR"], os.environ["WAYLAND_DISPLAY"]))
    chromium.FLAGS = [f for f in chromium.FLAGS if f not in ("--hide-scrollbars", "--mute-audio")]; x.set.see += see; more = env
    try:
        x.start(window=(url, more)); print("  A window is open. Sign in there, and then close it. This waits for you.", flush=True); n = 0
        while True:
            try: x.turn(1); n = x.remember()
            except (b.Gone, b.Slow): break
            if not x.tabs: break
    except No as e: raise SystemExit(f"{e}.")
    finally: x.stop()
    print(f"  The window is closed. What you signed in to stays with {a.agent}'s browser, and you can end it at the site itself or with setup.py remove.")


def tidy(home, agent):
    """What is empty belongs to nobody, whichever pack made it. So the last one to go takes it along."""
    at = home + "/servers"
    if os.path.isfile(at) and json.load(open(at)) == {"servers": []}: os.remove(at)
    for d in (home + "/parts", f"{home}/agents/{agent}/checks", f"{home}/agents/{agent}/skills"):
        if os.path.isdir(d) and not os.path.islink(d) and not os.listdir(d): os.rmdir(d)

def remove():
    s, where, failed = state(), f"{HOME}/research/{a.agent}", []
    if not os.path.isdir(where): raise SystemExit(f"{a.agent} has nothing of this.")
    for p in ("cited", "browser"):
        has = lambda who: bool(re.search(rf"(?m)^part {p}\b", read(settings(who))))
        if not has(a.agent): continue
        r = harness("part", *(["off", p, a.agent] if any(has(x) for x in os.listdir(HOME + "/agents") if x != a.agent) else ["remove", p]), capture_output=True, text=True)
        # The rest goes all the same. A server that stays without the part that guards it would be worse.
        if r.returncode: failed.append(f"The part {p} couldn't be taken out: {(r.stdout + r.stderr).strip()}"); continue
        print("  took out the part", p)
    at = HOME + "/servers"; ours = s.get(at, {}).get("after") == digest(raw(at)); names = [x["name"] for x in all_servers()["servers"] if mine(x)]; path = settings(a.agent); t = read(path)
    new = re.sub(rf"(?m)^(server ({'|'.join(map(re.escape, names)) or '(?!)'})|set (cited|browser) .*|part (cited|browser)\b.*|must cited with did run python3 -I \.cite\.py .*)\n", "", t); old = s.get(path, {}).get("before"); old = base64.b64decode(old) if old else None
    # Only a line's end may be of ours, if there was none before.
    put(path, old if old is not None and old.decode().rstrip("\n") == new.rstrip("\n") else new); print("  took its lines out of", path)
    v = all_servers(); left = [x for x in v["servers"] if not mine(x)]; old = s.get(at, {}).get("before"); old = base64.b64decode(old) if old else None
    # The harness writes this file anew when it looks at a server. If nobody else did since, it can be what it was.
    if not os.path.exists(at): pass
    elif old is not None and ours and [x["name"] for x in json.loads(old)["servers"]] == [x["name"] for x in left]: put(at, old)
    elif not left and set(v) <= {"servers"} and at in s and s[at]["before"] is None: os.remove(at)
    else: put(at, json.dumps({**v, "servers": left}, indent=2) + "\n")
    if at in s and ours: s[at]["after"] = digest(raw(at))
    print("  took its servers out of", at); check = f"{HOME}/agents/{a.agent}/checks"; made = os.path.exists(place("made-checks")); shutil.rmtree(check + "/cited", ignore_errors=True)
    if made and os.path.isdir(check) and not os.listdir(check): os.rmdir(check)
    shutil.rmtree(where); print("  erased", where); s.pop(path, None)
    if others(): put(STATE, json.dumps(s))
    else:
        os.remove(STATE); os.rmdir(HOME + "/research")
        if s.get("made parts") and os.path.isdir(HOME + "/parts") and not os.listdir(HOME + "/parts"): os.rmdir(HOME + "/parts")
    tidy(HOME, a.agent)
    print("\nNow: harness restart. What it already read is still in its conversation: `harness remove` erases that too. A sign-in lasts at the site until you end it there.")
    if failed: raise SystemExit("\n".join(failed))


p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument("what", choices=["research", "browser", "site", "signin", "session", "remove"]); p.add_argument("agent"); p.add_argument("more", nargs="*")
p.add_argument("--in", dest="places", help="where the library looks, with commas: wikipedia,crossref,arxiv,europepmc"); p.add_argument("--searxng", help="the address of a SearXNG of your own, for the whole web"); p.add_argument("--language", default="en", help="of the encyclopedia")
p.add_argument("--report", help="a file that has to pass the check before the agent is through with a task"); p.add_argument("--program", help="the browser, if it isn't found"); p.add_argument("--line", action="append", default=[], help="one more line for the browser's settings, such as `memory 1000`"); p.add_argument("--harness", default="harness", help="where the program is")
if __name__ == "__main__":
    a = p.parse_args()
    if not os.path.isdir(f"{HOME}/agents/{a.agent}"): raise SystemExit(f"There is no {a.agent} in {HOME}.")
    try: {"research": research, "browser": browser, "site": site, "signin": signin, "session": session, "remove": remove}[a.what]()
    except (KeyboardInterrupt, EOFError): raise SystemExit("\nStopped.")
    except No as e: raise SystemExit(f"It didn't work: {e}")
