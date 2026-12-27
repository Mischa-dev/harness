#!/usr/bin/env python3
"""Sets up the office for one of your agents, and takes it away again. You run this yourself, never an agent.

    setup.py mail AGENT        your mail: it asks for the address, the two servers and the password, and tries them. For Gmail
                               or Outlook, type `harness sign in google --change` (or microsoft) first, and say `--url google`
                               (or microsoft) here. Then no password is asked for
    setup.py calendar AGENT    your calendar: it finds your calendars at an address, and you choose one. For Google's or
                               Outlook's, type `harness sign in google --change` (or microsoft) first, and give `google`
                               or `microsoft` as the address. Then no password is asked for
    setup.py remove AGENT      takes away all that it put here, with the passwords

It writes into the home of your harness (~/.harness, or HARNESS_HOME), and shows what. Passwords are asked for without
showing them, and are kept in files that only you can read. README.md says what your provider needs."""
import argparse, base64, getpass, http.client, json, os, re, shutil, socket, ssl, subprocess, sys, urllib.parse, xml.etree.ElementTree as xml, zoneinfo
HERE = os.path.dirname(os.path.abspath(__file__)); HOME = os.environ.get("HARNESS_HOME") or os.path.expanduser("~/.harness"); sys.dont_write_bytecode = True
D, C = "{DAV:}", "{urn:ietf:params:xml:ns:caldav}"
MAY = {"search": "read", "read": "read", "draft": "act", "send": "ask"}

def put(path, text, secret=False):
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    fd = os.open(path + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f: f.write(text)
    if not secret and os.path.exists(path): os.chmod(path + ".new", os.stat(path).st_mode & 0o777)
    os.replace(path + ".new", path); print("  wrote", path)

def read(path, other=""): return open(path, encoding="utf-8").read() if os.path.exists(path) else other
def ask(given, words, other=""): return given or input(f"{words}{f' [{other}]' if other else ''}: ").strip() or other
def password(): return getpass.getpass("Password for this program (it isn't shown): ") if sys.stdin.isatty() else b"".join(iter(lambda: os.read(0, 1).strip(b"\n"), b"")).decode()   # Not a byte more, since a question may follow.
def harness(*args, **more): return subprocess.run([a.harness, *args], env={**os.environ, "HARNESS_HOME": HOME}, **more)
def settings(agent): return f"{HOME}/agents/{agent}/settings"
def zone(agent): return next((l.split(None, 1)[1].strip() for l in read(settings(agent)).splitlines() if l.startswith("zone ")), "")
def clock():
    z = a.zone or zone(a.agent) or ask(None, "Your time zone, such as Europe/Paris")
    try: zoneinfo.ZoneInfo(z)
    except Exception: raise SystemExit(f"`{z}` isn't a time zone. It is written like Europe/Paris or America/New_York.")
    return z
def lines(path, *new):
    text = read(path); more = [l for l in new if l not in text.splitlines()]
    if more: put(path, text.rstrip("\n") + "\n" + "\n".join(more) + "\n")

def mail():
    if a.url in MAILS: return behind(a.url)
    if a.url: raise SystemExit("Only `--url google` and `--url microsoft` are known for mail. Leave it out for a mailbox with a password.")
    sys.path.insert(0, HERE + "/servers"); import mail as server
    user = ask(a.user, "Your address"); at = user.split("@")[-1]; me = ask(a.name, "Your name, as others see it", "-")
    imap, smtp = ask(a.imap, "The server for reading (IMAP)", f"imap.{at}"), ask(a.smtp, "The server for sending (SMTP), with :587 if it isn't port 465", f"smtp.{at}"); z = clock()
    place = f"{HOME}/office/{a.agent}"; text = f"user {user}\n" + (f"name {me}\n" if me != "-" else "") + f"password_file password\nimap {imap}\nsmtp {smtp}\n" + (f"zone {z}\n" if z else "") + "".join(l + "\n" for l in a.line)
    put(place + "/password", password() + "\n", True); put(place + "/mail", text, True)
    s = server.Settings(place + "/mail"); w = server.Writer(s); box = w.box; box.open(); drafts, sent = box.drafts(), box.sent(); box.close()
    print(f"  the mailbox opens. Drafts go into {drafts or 'NOTHING: add `drafts NAME` to that file'}, and what was sent into {sent or 'NOTHING: add `sent NAME` to that file'}"); servers()

# Those whose mail takes a sign-in: what their route is called after the name of that, and where they say whose mailbox it is.
MAILS = {"google": ("-mail", "/gmail/v1/users/me/profile"), "microsoft": ("", "/v1.0/me?$select=mail,userPrincipalName")}

def behind(kind):
    key = (a.sign_in or kind) + MAILS[kind][0]; signed(kind, key); z = clock(); place = f"{HOME}/office/{a.agent}"
    who = look(kind, key, MAILS[kind][1], "mail"); user = str(who.get("emailAddress") or who.get("mail") or who.get("userPrincipalName") or ""); me = ask(a.name, "Your name, as others see it", "-")
    if "@" not in user: raise SystemExit(f"{kind} didn't say whose mailbox that is.")
    put(place + "/mail", f"kind {kind}\nuser {user}\n" + (f"name {me}\n" if me != "-" else "") + f"route {key}\nbroker {HOME}/broker.sock\nzone {z}\n" + "".join(l + "\n" for l in a.line), True)
    if os.path.exists(place + "/password"): os.remove(place + "/password"); print("  erased", place + "/password")
    print(f"  the mailbox of {user} opens"); servers()

def servers():
    """Tells the harness of both servers for the mail, and gives them to the agent."""
    place = f"{HOME}/office/{a.agent}"
    all_ = json.loads(read(HOME + "/servers", '{"servers": []}')); names = {"mail": "read", "post": "write"}
    for x in all_["servers"]:
        if x["name"] in names and place + "/mail" not in x.get("args", []): raise SystemExit(f"There is another server called {x['name']} in {HOME}/servers. Rename or remove that one first.")
    all_["servers"] = [x for x in all_["servers"] if x["name"] not in names] + [{"name": n, "program": sys.executable, "args": ["-B", HERE + "/servers/mail.py", place + "/mail", kind], **({"trusted": True, "seconds": 180} if n == "post" else {})} for n, kind in names.items()]
    put(HOME + "/servers", json.dumps(all_, indent=2) + "\n")
    for n in names:
        r = harness("servers", n, capture_output=True, text=True)
        if r.returncode: raise SystemExit(r.stdout + r.stderr)
    all_ = json.loads(read(HOME + "/servers"))
    for x in all_["servers"]:
        for t in x["tools"] if x["name"] in names else (): t["may"] = MAY[t["name"]]
    put(HOME + "/servers", json.dumps(all_, indent=2) + "\n")
    if harness("part", "add", HERE + "/parts/mailroom.js", a.agent).returncode: raise SystemExit("Without that part a question doesn't say in words what would be sent. So nothing was given to the agent.")
    lines(settings(a.agent), "server mail", "server post"); print(f"\n{a.agent} can read your mail, and send some when you say yes. Now: harness restart")

def dav(method, url, user, word, body, depth="0"):
    """Follows where it is sent, to https alone, or on this machine."""
    for _ in range(6):
        u = urllib.parse.urlsplit(url)
        if u.scheme != "https" and u.hostname not in ("127.0.0.1", "localhost"): raise SystemExit(f"{url} isn't https, so the password doesn't go there.")
        c = http.client.HTTPSConnection(u.hostname, u.port, timeout=30, context=ssl.create_default_context(cafile=a.ca_file)) if u.scheme == "https" else http.client.HTTPConnection(u.hostname, u.port, timeout=30)
        try: c.request(method, u.path or "/", body, {"Depth": depth, "Content-Type": "application/xml; charset=utf-8", "Authorization": "Basic " + base64.b64encode(f"{user}:{word}".encode()).decode()}); r = c.getresponse(); text = r.read()
        except OSError as e: raise SystemExit(f"{u.hostname} can't be reached: {e}")
        if r.status in (301, 302, 307, 308):
            new = urllib.parse.urljoin(url, r.getheader("location"))
            # Only a neighbour gets the password as well.
            if urllib.parse.urlsplit(new).hostname.split(".")[-2:] != u.hostname.split(".")[-2:]: raise SystemExit(f"{u.hostname} sends us on to {new}. If that is right, give that address yourself.")
            url = new; continue
        if r.status in (401, 403): raise SystemExit(f"{u.hostname} doesn't take the password. README.md says which providers want one made for this program, and which take none at all.")
        return url, r.status, xml.fromstring(text) if r.status == 207 else None
    raise SystemExit("That address leads round in a circle.")

def calendar():
    other = next((x for x in (os.listdir(HOME + "/office") if os.path.isdir(HOME + "/office") else ()) if x != a.agent and os.path.isdir(f"{HOME}/office/{x}/diary")), None)
    if other: raise SystemExit(f"{other} has a calendar here already, and there can be one for each harness. Take that away first: setup.py remove {other}")
    url = ask(a.url, "The address of your calendar server (CalDAV), or google, or microsoft")
    if url in CLOUDS: return cloud(url)
    user = ask(a.user, "Your user name there, mostly your address"); z = clock(); word = password()
    if "://" not in url: url = "https://" + url
    head = '<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><D:prop>'; look = lambda at, what, depth="0": dav("PROPFIND", at, user, word, head + what + "</D:prop></D:propfind>", depth)
    want = "<D:resourcetype/><D:displayname/><C:supported-calendar-component-set/><D:current-user-principal/><C:calendar-home-set/>"
    def href(top, name): x = top.find(f".//{name}/{D}href") if top is not None else None; return None if x is None else x.text.strip()
    at, status, top = look(url, want); found = []
    if (top is None or href(top, D + "current-user-principal") is None) and not (top is not None and top.find(f".//{C}calendar") is not None): at, status, top = look(urllib.parse.urljoin(at, "/.well-known/caldav"), want)   # RFC 6764
    if top is not None and (p := href(top, D + "current-user-principal")) and top.find(f".//{D}resourcetype/{C}calendar") is None:
        at, _, top = look(urllib.parse.urljoin(at, p), "<C:calendar-home-set/>"); at = urllib.parse.urljoin(at, href(top, C + "calendar-home-set") or "")
    at, status, top = look(at, want, "1")
    for r in top.iter(D + "response") if top is not None else ():
        kinds = [x.get("name") for x in r.iter(C + "comp")]
        if r.find(f".//{D}resourcetype/{C}calendar") is not None and (not kinds or "VEVENT" in kinds): found.append((urllib.parse.urljoin(at, r.findtext(D + "href").strip()), r.findtext(f".//{D}displayname") or ""))
    if not found: raise SystemExit("There is no calendar at that address.")
    for i, (u, n) in enumerate(found): print(f"  {i + 1}  {n or 'no name'}   {u}")
    try: url = dict(enumerate(found, 1))[int(ask(a.calendar, "Which one", "1")) if len(found) > 1 else 1][0]
    except (ValueError, LookupError): raise SystemExit("That isn't one of them.")
    u = urllib.parse.urlsplit(url)
    if re.search(r"%(?!40)", u.path): raise SystemExit("That calendar has an address with escapes in it, which the broker doesn't let through. Make one with a plain name.")
    put(f"{HOME}/keys/diary", base64.b64encode(f"{user}:{word}".encode()).decode() + "\n", True); text = without_route(read(HOME + "/broker.settings"))
    put(HOME + "/broker.settings", text.rstrip("\n") + f"\n\nroute diary\nupstream {u.scheme}://{u.netloc}\nkey_header Authorization: Basic\nkey_file keys/diary\n")
    give({"url": url.replace("%40", "@"), "me": user if "@" in user else a.me or ""}, z)

def give(what, z):
    """Puts the part there with what it has to know, and gives it to the agent."""
    place = f"{HOME}/office/{a.agent}"
    shutil.rmtree(place + "/diary", ignore_errors=True); shutil.copytree(HERE + "/diary", place + "/diary", ignore=shutil.ignore_patterns("__pycache__", "place.json"))
    kits = [f"{x}/sdk/python/harness_part.py" for x in (HERE, HERE + "/../..", os.path.dirname(os.path.realpath(shutil.which(a.harness) or a.harness)))]; kit = next((k for k in kits if os.path.exists(k)), None)
    if not kit: raise SystemExit("harness_part.py isn't beside your harness. It is in the folder sdk/python of what you installed.")
    shutil.copy(kit, place + "/diary")
    put(place + "/diary/place.json", json.dumps({**what, "zone": z}) + "\n")
    if harness("part", "add", place + "/diary", a.agent).returncode:
        # Without a yes no key stays here either.
        withdraw(); shutil.rmtree(place + "/diary"); raise SystemExit("The calendar wasn't given to the agent." + ("" if "kind" in what else " The password for it is erased again."))
    print("\nNow: harness restart")

# Those that take a sign-in and no password: where their calendars are listed, and where they say who you are.
CLOUDS = {"google": ("/calendar/v3/users/me/calendarList?maxResults=250", None), "microsoft": ("/v1.0/me/calendars?$top=100", "/v1.0/me?$select=mail,userPrincipalName")}

def through(key, path):
    """Asks by way of the broker, which has the key. So this program never sees it either."""
    c = http.client.HTTPConnection("localhost", timeout=60); c.sock = socket.socket(socket.AF_UNIX); c.sock.settimeout(60)
    try: c.sock.connect(HOME + "/broker.sock"); c.request("GET", f"/{key}{path}", headers={"x-harness-for": "*"}); r = c.getresponse(); return r.status, json.loads(r.read() or b"{}")
    except (OSError, http.client.HTTPException): raise SystemExit("Your harness has to run for this, since only its broker has the key. Type `harness up`, or `harness restart` if you signed in just now, and then this again.")
    except ValueError: return 0, {}
    finally: c.close()

def again(kind): return f"harness sign in {kind} --change" + (f" --as {a.sign_in}" if a.sign_in and a.sign_in != kind else "")

def signed(kind, key):
    """Where the sign-in leads, if there is one."""
    route = re.search(rf"(?ms)^route {re.escape(key)}\nupstream (\S+)$.*?^key_file keys/signin/", read(HOME + "/broker.settings"))
    if not route: raise SystemExit(f"You aren't signed in there yet, and a password doesn't help. Type this first, and then this again:\n\n  {again(kind)}\n  harness restart")
    return route[1]

def look(kind, key, path, what="calendar"):
    status, got = through(key, path)
    if status == 200: return got
    if status in (401, 404): raise SystemExit(f"The sign-in is over, or your harness doesn't know it yet. Type `harness restart` and try again, and if that doesn't help:\n\n  {again(kind)}\n  harness restart")
    raise SystemExit(f"{kind} didn't let us look at your {what} (status {status}). " + (f"Is the {'Google Calendar' if what == 'calendar' else 'Gmail'} API switched on in your project, and did you leave the tick at the {what} when you signed in? docs/signin.md has the steps." if kind == "google" and status == 403 else "Try again later."))

def cloud(kind):
    key = a.sign_in or kind; url = signed(kind, key); z = clock(); lists, who = CLOUDS[kind]
    all_ = look(kind, key, lists); found = [(str(x["id"]), str(x.get("summary") or x.get("name") or "no name"), bool(x.get("primary") or x.get("isDefaultCalendar")), x.get("accessRole", "writer") in ("owner", "writer") and x.get("canEdit", True)) for x in all_.get("items") or all_.get("value") or ()]
    # Holidays and birthdays have addresses that the broker doesn't let through, and nothing to change.
    found = sorted((x for x in found if re.fullmatch(r"[A-Za-z0-9_@.=+-]+", x[0])), key=lambda x: not x[2])
    if not found: raise SystemExit("There is no calendar of yours there.")
    for i, (id, name, _, change) in enumerate(found): print(f"  {i + 1}  {''.join(c if c.isprintable() else ' ' for c in name)}{'' if change else '   (only to look at)'}")
    try: id = dict(enumerate(found, 1))[int(ask(a.calendar, "Which one", "1"))][0] if len(found) > 1 else found[0][0]
    except (ValueError, LookupError): raise SystemExit("That isn't one of them.")
    me = a.me or (next((x[0] for x in found if x[2]), "") if who is None else (lambda w: w.get("mail") or w.get("userPrincipalName") or "")(look(kind, key, who)))
    if "@" not in me: me = ask(None, "Your own address there")
    withdraw(); give({"kind": kind, "url": url, "key": key, "calendar": id, "me": me}, z)

def withdraw():
    """Takes away the password of a calendar over CalDAV, if there is one. A sign-in stays: other parts may use it, and `harness sign out` ends it."""
    text = read(HOME + "/broker.settings")
    if without_route(text) != text: put(HOME + "/broker.settings", without_route(text))
    if os.path.exists(f"{HOME}/keys/diary"): os.remove(f"{HOME}/keys/diary"); print("  erased", f"{HOME}/keys/diary")

def without_route(text): return re.sub(r"(?ms)\n?^route diary$.*?(?=^route |\Z)", "", text)

def tidy(home, agent):
    """What is empty belongs to nobody, whichever pack made it. So the last one to go takes it along."""
    at = home + "/servers"
    if os.path.isfile(at) and json.load(open(at)) == {"servers": []}: os.remove(at)
    for d in (home + "/parts", f"{home}/agents/{agent}/checks", f"{home}/agents/{agent}/skills"):
        if os.path.isdir(d) and not os.path.islink(d) and not os.listdir(d): os.rmdir(d)

def remove():
    # What can do something goes first and what guards it last, so that nothing is ever left without its guard.
    calendar = os.path.isdir(f"{HOME}/office/{a.agent}/diary")
    for path, how in ((settings(a.agent), lambda t: re.sub(r"(?m)^server (mail|post)\n", "", t)), *([(HOME + "/broker.settings", without_route)] if calendar else [])):
        t = read(path)
        if how(t) != t: put(path, how(t))
    all_ = json.loads(read(HOME + "/servers", '{"servers": []}')); left = [x for x in all_["servers"] if not any(f"{HOME}/office/{a.agent}/" in y for y in x.get("args", []))]
    if not left and set(all_) == {"servers"} and os.path.exists(HOME + "/servers"): os.remove(HOME + "/servers"); print("  erased", HOME + "/servers")
    elif left != all_["servers"]: put(HOME + "/servers", json.dumps({**all_, "servers": left}, indent=2) + "\n")
    for path in (*([f"{HOME}/keys/diary"] if calendar else []), f"{HOME}/office/{a.agent}"):
        if os.path.isdir(path): shutil.rmtree(path); print("  erased", path)
        elif os.path.exists(path): os.remove(path); print("  erased", path)
    if os.path.isdir(HOME + "/office") and not os.listdir(HOME + "/office"): os.rmdir(HOME + "/office")
    left = []
    for part in ("mailroom", "diary"):
        has = lambda who: re.search(rf"(?m)^part {part}\b", read(settings(who))); others = any(has(x) for x in os.listdir(HOME + "/agents") if x != a.agent)
        if not has(a.agent) and (others or not os.path.exists(f"{HOME}/parts/{part}.agreed")): continue
        # Someone else may have it as well.
        r = harness("part", *(["off", part, a.agent] if others else ["remove", part]), capture_output=True, text=True)
        if r.returncode: left.append(f"The part {part} couldn't be taken out: {(r.stdout + r.stderr).strip()}")
        else: print("  took out the part", part)
    tidy(HOME, a.agent)
    print("\nNow: harness restart. What it already read is still in its conversation: `harness remove` erases that too. Then withdraw the password at your provider, or type `harness sign out google` (or microsoft) if you signed in and nothing else uses that.")
    if left: raise SystemExit("\n".join(left))

p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument("what", choices=["mail", "calendar", "remove"]); p.add_argument("agent")
for o in ("user", "name", "imap", "smtp", "zone", "url", "calendar", "me", "ca-file", "sign-in"): p.add_argument("--" + o)
p.add_argument("--line", action="append", default=[], help="one more line for the settings of the mail, such as `copy yes`"); p.add_argument("--harness", default="harness", help="where the program is")
if __name__ == "__main__":
    a = p.parse_args()
    if not os.path.isdir(f"{HOME}/agents/{a.agent}"): raise SystemExit(f"There is no {a.agent} in {HOME}.")
    try: {"mail": mail, "calendar": calendar, "remove": remove}[a.what]()
    except (KeyboardInterrupt, EOFError): raise SystemExit("\nStopped.")
    except Exception as e:
        if type(e).__name__ == "No": raise SystemExit(f"It didn't work: {e}")
        raise
