#!/usr/bin/env python3
"""Has what one of your agents gives away to workers looked at again at the end. You run this yourself, never an agent.

    setup.py add AGENT [PLAN]     PLAN is a plan.json of yours. .delegation.py says at its top what is in it
    setup.py remove AGENT

It works in the home of your harness (~/.harness, or HARNESS_HOME). Then: harness restart"""
import json, os, re, secrets, shutil, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__)); HOME = os.path.realpath(os.environ.get("HARNESS_HOME") or os.path.expanduser("~/.harness"))
HARNESS = os.environ.get("HARNESS") or shutil.which("harness") or os.path.join(os.environ.get("HARNESS_BIN", ""), "harness")
LINE = "must children with did run python3 .delegation.py --may "

def harness(*args): return subprocess.run([HARNESS, *args], env={**os.environ, "HARNESS_HOME": HOME}).returncode
def read(path): return open(path, encoding="utf-8").read() if os.path.exists(path) else None
def put(path, text, mode=None):
    mode = mode or (os.stat(path).st_mode & 0o777 if os.path.exists(path) else 0o600)
    with os.fdopen(os.open(path + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f: f.write(text)
    os.chmod(path + ".new", mode); os.replace(path + ".new", path)
def ours(text): return "".join(l for l in text.splitlines(True) if not l.startswith(LINE) and not re.match(r"(part|set) children\b", l))

def add(agent, plan):
    if plan: json.loads(open(plan, encoding="utf-8").read())
    if os.path.exists(to): raise SystemExit(f"{to} is there already.")
    was = {"settings": read(settings), "made": [d for d in (f"{HOME}/agents/{agent}/checks", HOME + "/parts") if not os.path.isdir(d)]}
    if harness("part", "add", HERE + "/children.js", agent): raise SystemExit("Without the part `children` nothing was done.")
    key = secrets.token_hex(24); os.makedirs(to, mode=0o700); shutil.copy(HERE + "/.delegation.py", to); put(to + "/.key", key + "\n")
    if plan: shutil.copy(plan, to + "/plan.json")
    if harness("part", "set", "children", "key", key, agent): raise SystemExit("The part didn't take its key. setup.py remove puts all back.")
    t = read(settings); may = sorted({w for l in t.splitlines() if l.startswith("run ") for w in l.split()[1:]}); need = "" if {"python3", "*"} & {*may} else "\nThe agent may not run python3 yet, and then nothing can be looked at. Add `run python3` to its settings."
    put(settings, t + ("" if t.endswith("\n") else "\n") + LINE + ",".join(may or ["python3"]) + "\n"); was["wrote"] = read(settings); put(state, json.dumps(was)); print(f"\nWhat {agent} gives away is looked at again before it counts. /children shows it.{need}\nNow: harness restart")

def tidy(home, agent):
    """What is empty belongs to nobody, whichever pack made it. So the last one to go takes it along."""
    at = home + "/servers"
    if os.path.isfile(at) and json.load(open(at)) == {"servers": []}: os.remove(at)
    for d in (home + "/parts", f"{home}/agents/{agent}/checks", f"{home}/agents/{agent}/skills"):
        if os.path.isdir(d) and not os.path.islink(d) and not os.listdir(d): os.rmdir(d)

def remove(agent):
    was = json.loads(read(state) or "{}")
    others = [a for a in os.listdir(HOME + "/agents") if a != agent and re.search(r"(?m)^part children\b", read(f"{HOME}/agents/{a}/settings") or "")]
    if re.search(r"(?m)^part children\b", read(settings)) and harness("part", *(["off", "children", agent] if others else ["remove", "children"])): raise SystemExit("The part `children` is still there.")
    now = ours(read(settings)); same = now.rstrip("\n") == ours(was.get("wrote") or "").rstrip("\n"); put(settings, was["settings"] if same else now); shutil.rmtree(to, ignore_errors=True); os.path.exists(state) and os.remove(state)
    for d in was.get("made", []):
        if os.path.isdir(d) and not os.listdir(d): os.rmdir(d)
    tidy(HOME, agent)
    print(f"All of it is gone from {agent}. `.children.json` in its work area can go too.\nNow: harness restart")

if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) not in (2, 3) or a[0] not in ("add", "remove") or a[0] == "remove" and len(a) == 3: raise SystemExit(__doc__)
    settings, to = f"{HOME}/agents/{a[1]}/settings", f"{HOME}/agents/{a[1]}/checks/children"; state = f"{HOME}/agents/{a[1]}/.children.setup.json"
    if not re.fullmatch(r"[A-Za-z0-9_-]+", a[1]) or not os.path.exists(settings): raise SystemExit(f"There is no agent called {a[1]} in {HOME}.")
    add(a[1], a[2] if len(a) == 3 else "") if a[0] == "add" else remove(a[1])
