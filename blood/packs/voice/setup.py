#!/usr/bin/env python3
"""Sets up hearing, speaking and pictures for one of your agents, and takes them away again. You run this yourself, never an agent.

    setup.py program AGENT NAME hear -- PROGRAM ...      a program on this machine that writes down speech
    setup.py program AGENT NAME speak -- PROGRAM ...     one that speaks
    setup.py service AGENT NAME --url https://api.openai.com/v1 --hear gpt-transcribe=PRICE --languages --draw gpt-image-2.6-flare=PRICE
                                                         a service that speaks as OpenAI does, each model with its price: for a
                                                         minute, for a character, for a picture. It asks for the key
    setup.py skill AGENT                                 cutting, converting and resizing with the ffmpeg of this machine
    setup.py drop AGENT NAME                             takes one of these away
    setup.py remove AGENT                                takes away all that it put here, with the keys

In a program's words, {wav} is the recording, {language} is what you set or `auto`, and {out} is where a voice goes. The text to
speak stands on its input. It writes into the home of your harness (~/.harness, or HARNESS_HOME), and says what."""
import argparse, getpass, json, os, re, shutil, subprocess, sys, tempfile, urllib.parse
HERE = os.path.dirname(os.path.abspath(__file__)); HOME = os.environ.get("HARNESS_HOME") or os.path.expanduser("~/.harness"); sys.dont_write_bytecode = True
PART, SKILL = f"{HOME}/parts/media", "media"; NOTES = f"{HOME}/parts/media.setup"

def read(path, other=""): return open(path, encoding="utf-8").read() if os.path.exists(path) else other
def put(path, text, secret=False):
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True); fd = os.open(path + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f: f.write(text)
    if not secret and os.path.exists(path): os.chmod(path + ".new", os.stat(path).st_mode & 0o777)
    os.replace(path + ".new", path); print("  wrote", path)
def harness(*args, **more): return subprocess.run([a.harness, *args], env={**os.environ, "HARNESS_HOME": HOME}, **more)
def notes(): return json.loads(read(NOTES, "{}"))
def note(n): put(NOTES, json.dumps(n, indent=1) + "\n") if n else os.path.exists(NOTES) and os.remove(NOTES)
def others(): return [x for x in sorted(os.listdir(HOME + "/agents")) if x != a.agent and re.search(r"(?m)^part media\b", read(f"{HOME}/agents/{x}/settings"))]

def add(path, text):
    """Puts lines at the end of a file, and gives exactly what it added, so that exactly that can go again."""
    old = read(path); new = ("" if old.endswith("\n") or not old else "\n") + text; put(path, old + new); return new
def cut(path, text):
    old = read(path)
    if not text or text not in old: return
    before, after = old.split(text, 1)
    # The line before ours may have had no end. If somebody wrote more since, theirs would stand behind it on the same line.
    put(path, before + ("\n" if text.startswith("\n") and after else "") + after)

def services(): return json.loads(read(PART + "/services.json", "{}"))

def give(all_):
    """Hands the part with these services to the agent. The harness shows what it may do and asks."""
    kits = [f"{x}/sdk/python/harness_part.py" for x in (HERE + "/../..", os.path.dirname(os.path.realpath(shutil.which(a.harness) or a.harness)))]; kit = next((k for k in kits if os.path.exists(k)), None)
    if not kit: raise SystemExit("harness_part.py isn't beside your harness. It is in the folder sdk/python of what you installed.")
    with tempfile.TemporaryDirectory() as t:
        new = t + "/media"; shutil.copytree(HERE + "/media", new, ignore=shutil.ignore_patterns("__pycache__")); shutil.copy(kit, new)
        # What the owner added themselves stays.
        for f in os.listdir(PART + "/services") if os.path.isdir(PART + "/services") else ():
            if not os.path.exists(f"{new}/services/{f}"): shutil.copy(f"{PART}/services/{f}", f"{new}/services/{f}")
        for f in a.file: shutil.copy(f, new + "/services/")
        with open(new + "/services.json", "w") as f: json.dump(all_, f, indent=1); f.write("\n")
        if harness("part", "add", new, a.agent).returncode: return False
        return all(harness("part", "update", "media", new).returncode == 0 for _ in others()[:1])

def name():
    if not re.fullmatch(r"[a-z][a-z0-9-]{0,20}", a.name or ""): raise SystemExit("It needs a name with small letters, digits and -, such as whisper.")
    return a.name

def program():
    n = name(); kind = a.kind; run = a.run[1:] if a.run[:1] == ["--"] else a.run
    if kind not in ("hear", "speak") or not run: raise SystemExit("It looks like: setup.py program AGENT NAME hear -- PROGRAM ARGUMENTS")
    if kind == "hear" and "{wav}" not in run: raise SystemExit("The program has to be told where the recording is: put {wav} where its name goes.")
    all_ = services(); old = all_.get(n, {})
    if "url" in old: raise SystemExit(f"{n} is a service elsewhere already. Take another name, or drop that one first.")
    all_[n] = {**old, "kind": "command", kind: {"run": run}}; tell(give(all_), n)

def tell(done, n):
    if not done: raise SystemExit("It wasn't given to the agent, and nothing changed.")
    print(f"\nWhere there are several, this chooses one: harness part set media hear {n}\nNow: harness restart. Then send `/media` to see what is there.")

def service():
    n = name(); u = urllib.parse.urlsplit(a.url or ""); local = u.hostname in ("127.0.0.1", "localhost", "::1")
    if u.scheme not in ("https", "http") or not u.hostname or u.scheme == "http" and not local: raise SystemExit("--url is an address with https, such as https://api.openai.com/v1, or one on this machine.")
    all_ = services(); s = {"kind": a.like, "url": a.url.rstrip("/"), "key": f"voice-{n}"}
    for kind in ("hear", "speak", "draw"):
        given = getattr(a, kind)
        if not given: continue
        model, _, price = given.rpartition("=")
        try: price = float(price)
        except ValueError: price = -1
        if not model or not 0 <= price < 1000: raise SystemExit(f"--{kind} is a model and what it costs, such as my-model=0.006. For one that costs nothing, write 0.")
        s[kind] = {"model": model, "price": price, **({"languages": True} if kind == "hear" and a.languages else {}), **({"voice": a.voice} if kind == "speak" and a.voice else {}), **({"size": a.size} if kind == "draw" and a.size else {})}
    if len(s) == 3: raise SystemExit("Say what it is for: --hear, --speak, --draw.")
    had = n in notes().get("routes", {})
    if n in all_ and not had: raise SystemExit(f"There is another {n} already. Take another name, or drop that one first.")
    if re.search(rf"(?m)^route voice-{n}$", read(HOME + "/broker.settings")) and not had: raise SystemExit(f"broker.settings has a route voice-{n} already, and it isn't mine.")
    key = getpass.getpass("The key (it isn't shown, and may be empty for a service of your own): ") if sys.stdin.isatty() else b"".join(iter(lambda: os.read(0, 1).strip(b"\n"), b"")).decode()
    if had: forget(n)
    put(f"{HOME}/keys/voice-{n}", (key.strip() or "none") + "\n", True)
    block = add(HOME + "/broker.settings", f"\nroute voice-{n}\nupstream {u.scheme}://{u.netloc}\nkey_header Authorization: Bearer\nkey_file keys/voice-{n}\n")
    x = notes(); x.setdefault("routes", {})[n] = block; note(x); all_[n] = s
    if not give(all_): forget(n); raise SystemExit("It wasn't given to the agent. The key is erased again.")
    tell(True, n)

def forget(n):
    x = notes(); cut(HOME + "/broker.settings", x.get("routes", {}).pop(n, ""))
    if os.path.exists(f"{HOME}/keys/voice-{n}"): os.remove(f"{HOME}/keys/voice-{n}"); print("  erased", f"{HOME}/keys/voice-{n}")
    if not x.get("routes"): x.pop("routes", None)
    note(x)

def drop():
    all_ = services(); n = name()
    if n not in all_: raise SystemExit(f"There is no {n}. There is {', '.join(all_) or 'nothing'}.")
    all_.pop(n)
    if not all_ and others(): raise SystemExit("It is the last one, and others have the part too. Use: setup.py remove AGENT")
    if not all_: return remove()
    if not give(all_): raise SystemExit("Nothing changed.")
    forget(n); print(f"\n{n} is gone. Now: harness restart")

def skill():
    if not shutil.which("ffmpeg"): raise SystemExit("There is no ffmpeg on this machine, and this does nothing without it.")
    to = f"{HOME}/agents/{a.agent}/skills/{SKILL}"; x = notes(); mine = x.get("skills", {})
    if os.path.exists(to) and a.agent not in mine: raise SystemExit(f"{to} is there already, and it isn't mine.")
    made = [] if os.path.isdir(os.path.dirname(to)) else [os.path.dirname(to)]
    shutil.rmtree(to, ignore_errors=True); shutil.copytree(HERE + "/skills/media", to, ignore=shutil.ignore_patterns("__pycache__")); print("  wrote", to)
    if a.agent not in mine: x.setdefault("skills", {})[a.agent] = {"line": add(f"{HOME}/agents/{a.agent}/settings", f"run /skills/{SKILL}/media\n"), "made": made}; note(x)
    print("\nNow: harness restart")

def tidy(home, agent):
    """What is empty belongs to nobody, whichever pack made it. So the last one to go takes it along."""
    at = home + "/servers"
    if os.path.isfile(at) and json.load(open(at)) == {"servers": []}: os.remove(at)
    for d in (home + "/parts", f"{home}/agents/{agent}/checks", f"{home}/agents/{agent}/skills"):
        if os.path.isdir(d) and not os.path.islink(d) and not os.listdir(d): os.rmdir(d)

def remove():
    left = others(); x = notes()
    if os.path.isdir(PART) or re.search(r"(?m)^part media\b", read(f"{HOME}/agents/{a.agent}/settings")):
        if left:
            # Someone else has it as well. So only this agent loses it.
            p = f"{HOME}/agents/{a.agent}/settings"; put(p, re.sub(r"(?m)^(part|set) media\b.*\n", "", read(p)))
        else:
            r = harness("part", "remove", "media", capture_output=True, text=True)
            if r.returncode: raise SystemExit(f"The part couldn't be taken out, and nothing else was touched: {(r.stdout + r.stderr).strip()}")
        print("  took out the part media")
    if not left:
        for n in list(x.get("routes", {})): forget(n)
        x = notes()
        for f in (PART + ".log", PART + ".agreed"):
            if os.path.exists(f): os.remove(f)
    mine = x.get("skills", {}).pop(a.agent, None)
    if mine:
        shutil.rmtree(f"{HOME}/agents/{a.agent}/skills/{SKILL}", ignore_errors=True); cut(f"{HOME}/agents/{a.agent}/settings", mine["line"]); print("  took out the skill")
        for d in mine["made"]:
            if os.path.isdir(d) and not os.listdir(d): os.rmdir(d)
        if not x["skills"]: x.pop("skills")
        note(x)
    tidy(HOME, a.agent)
    print("\nNow: harness restart. What was heard is in the agent's conversation, and `harness remove` erases that too. Then withdraw the key where you got it.")

p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument("what", choices=["program", "service", "skill", "drop", "remove"]); p.add_argument("agent"); p.add_argument("name", nargs="?"); p.add_argument("kind", nargs="?")
for o, h in (("url", "where the service is"), ("hear", "MODEL=PRICE of a minute"), ("speak", "MODEL=PRICE of a character"), ("draw", "MODEL=PRICE of a picture"), ("voice", "which voice speaks"), ("size", "of a picture, such as 1024x1024")): p.add_argument("--" + o, help=h)
p.add_argument("--languages", action="store_true", help="the model that hears takes a list of languages, as gpt-transcribe does"); p.add_argument("--like", default="openai", help="which file in services/ knows how to talk to it"); p.add_argument("--file", action="append", default=[], help="a file of your own for services/")
p.add_argument("--harness", default="harness", help="where the program is")
if __name__ == "__main__":
    # What is after -- is the other program's.
    at = sys.argv.index("--") if "--" in sys.argv else len(sys.argv); a = p.parse_args(sys.argv[1:at]); a.run = sys.argv[at + 1:]
    if not os.path.isdir(f"{HOME}/agents/{a.agent}"): raise SystemExit(f"There is no {a.agent} in {HOME}.")
    try: {"program": program, "service": service, "skill": skill, "drop": drop, "remove": remove}[a.what]()
    except (KeyboardInterrupt, EOFError): raise SystemExit("\nStopped.")
