#!/usr/bin/env python3
"""Gives one of your agents what it takes to learn, and takes it away again. You run this yourself, never an agent.

    setup.py add AGENT          it proposes ways of working from finished work, and keeps what you correct
    setup.py memory AGENT       it looks up its past in an SQLite file of its own, and no longer with what the harness has built in
    setup.py memory AGENT off   back to what is built in. What was in the file is erased
    setup.py remove AGENT       takes all of it away, with what was learned. Notes stay, because they are the agent's

It writes into the home of your harness (~/.harness, or HARNESS_HOME), and says what. Then: harness restart"""
import json, os, re, secrets, shutil, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__)); HOME = os.path.realpath(os.environ.get("HARNESS_HOME") or os.path.expanduser("~/.harness"))
HARNESS = os.environ.get("HARNESS") or shutil.which("harness") or os.path.join(os.environ.get("HARNESS_BIN", ""), "harness")

def read(path): return open(path, encoding="utf-8").read() if os.path.exists(path) else None
def put(path, text):
    """All of it or nothing, with the rights it had."""
    mode = os.stat(path).st_mode & 0o777 if os.path.exists(path) else 0o600
    with os.fdopen(os.open(path + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f: f.write(text)
    os.chmod(path + ".new", mode); os.replace(path + ".new", path)
def harness(*args, **more): return subprocess.run([HARNESS, *args], env={**os.environ, "HARNESS_HOME": HOME}, **more)
def settings(): return f"{HOME}/agents/{agent}/settings"
def has(part): return bool(re.search(rf"(?m)^part {re.escape(part)}\b", read(settings())))
def part(path):
    name = os.path.basename(path)[:-3]
    if not has(name) and harness("part", "add", path, agent).returncode: raise SystemExit(f"\nWithout the part `{name}` nothing more was done. What is there already goes with: setup.py remove {agent}")

# How the home was before, so that it can be that again.
def before(): return json.loads(read(HOME + "/learning/before.json") or "{}")
def keep(**what):
    v = {**before(), **{k: x for k, x in what.items() if k not in before()}}; os.makedirs(HOME + "/learning", mode=0o700, exist_ok=True); put(HOME + "/learning/before.json", json.dumps(v))
def wrote(path): v = before(); v["wrote"] = read(path); put(HOME + "/learning/before.json", json.dumps(v))
def drop(*names): put(HOME + "/learning/before.json", json.dumps({k: x for k, x in before().items() if k not in names}))
def ours(v): return any(x["args"][1:2] == [HERE + "/memory/shelf.py"] for x in v["servers"] if x.get("args"))
def take(name):
    if not has(name): return
    # `harness part remove` takes it from everyone.
    others = [a for a in os.listdir(HOME + "/agents") if a != agent and re.search(rf"(?m)^part {re.escape(name)}\b", read(f"{HOME}/agents/{a}/settings") or "")]
    if harness("part", *(["off", name, agent] if others else ["remove", name])).returncode: raise SystemExit(f"The part `{name}` is still there.")
    put(settings(), "".join(l for l in read(settings()).splitlines(True) if not re.match(rf"(part|set) {re.escape(name)}\b", l)))
    if others: print(f"{', '.join(others)} still {'have' if len(others) > 1 else 'has'} `{name}`. What {agent} kept with it stays in its log, out of its sight, until nobody has that part any more.")

def add(): keep(parts=os.path.isdir(HOME + "/parts")); part(HERE + "/parts/learning.js"); part(HERE + "/parts/corrections.js"); print(f"\n{agent} looks back at its work at 20:40, and asks you before it keeps anything. /learned and /notes show what there is.\nNow: harness restart")

def memory():
    server = "memory-" + agent; name = "recall-" + agent; where = f"{HOME}/learning/{agent}"; path = HOME + "/servers"; text = read(path); v = json.loads(text or '{"servers": []}')
    if any(x["name"] == server for x in v["servers"]): raise SystemExit(f"{agent} has that memory already.")
    # Changed by somebody since, it isn't to be again what it was before.
    if before().get("wrote", text) != text: drop("servers")
    keep(parts=os.path.isdir(HOME + "/parts"), **({} if ours(v) else {"servers": text})); os.makedirs(where, mode=0o700, exist_ok=True)
    v["servers"].append({"name": server, "program": sys.executable, "args": ["-B", HERE + "/memory/shelf.py", where + "/memory.sqlite"], "trusted": True, "seconds": 10}); put(path, json.dumps(v, indent=2) + "\n")
    out = harness("servers", server, capture_output=True, text=True)
    if out.returncode: memory_off(); raise SystemExit(out.stdout + out.stderr)
    v = json.loads(read(path))
    for t in next(x for x in v["servers"] if x["name"] == server)["tools"]: t["may"] = "read" if t["name"] in ("search", "count") else "act"
    put(path, json.dumps(v, indent=2) + "\n"); wrote(path); t = read(settings()); put(settings(), t + ("" if t.endswith("\n") else "\n") + f"server {server}\n"); print(f"  the server {server}, in {path}")
    made = f"{where}/{name}.js"; put(made, read(HERE + "/memory/recall.js").replace("SERVER", server).replace("RANDOM", secrets.token_hex(8))); part(made); os.remove(made)
    print(f"\n{agent} has a memory of its own in {where}/memory.sqlite. It is empty: /recall fill brings in what the agent has now.\nNow: harness restart")

def memory_off():
    server = "memory-" + agent; path = HOME + "/servers"; text = read(path); take("recall-" + agent); t = read(settings())
    if f"server {server}\n" in t: put(settings(), "".join(l for l in t.splitlines(True) if l.strip() != "server " + server))
    if text is not None and any(x["name"] == server for x in json.loads(text)["servers"]):
        v = json.loads(text); v["servers"] = [x for x in v["servers"] if x["name"] != server]; b = before()
        # As it was to the byte, if nobody else has changed it since.
        if not ours(v) and "servers" in b and b.get("wrote") == text: put(path, b["servers"]) if b["servers"] is not None else os.remove(path)
        else: put(path, json.dumps(v, indent=2) + "\n"); wrote(path)
        # The next time begins with what is there then.
        if not ours(v): drop("servers", "wrote")
    shutil.rmtree(f"{HOME}/learning/{agent}", ignore_errors=True)

def tidy(home, agent):
    """What is empty belongs to nobody, whichever pack made it. So the last one to go takes it along."""
    at = home + "/servers"
    if os.path.isfile(at) and json.load(open(at)) == {"servers": []}: os.remove(at)
    for d in (home + "/parts", f"{home}/agents/{agent}/checks", f"{home}/agents/{agent}/skills"):
        if os.path.isdir(d) and not os.path.islink(d) and not os.listdir(d): os.rmdir(d)

def remove():
    memory_off(); take("learning"); take("corrections")
    left = [d for d in os.listdir(HOME + "/learning") if d != "before.json"] if os.path.isdir(HOME + "/learning") else []
    others = any(re.search(r"(?m)^part (learning|corrections|recall-\S+)\b", read(f"{HOME}/agents/{a}/settings") or "") for a in os.listdir(HOME + "/agents"))
    if not left and not others:
        if before().get("parts") is False and os.path.isdir(HOME + "/parts") and not os.listdir(HOME + "/parts"): os.rmdir(HOME + "/parts")
        shutil.rmtree(HOME + "/learning", ignore_errors=True)
    tidy(HOME, agent)
    print(f"All of it is gone from {agent}. Its notes stay, and what was said stays in its log.\nNow: harness restart")

if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) < 2 or a[0] not in ("add", "memory", "remove") or a[2:] not in ([], ["off"]) or a[2:] and a[0] != "memory": raise SystemExit(__doc__)
    agent = a[1]
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", agent) or not os.path.exists(settings()): raise SystemExit(f"There is no agent called {agent} in {HOME}.")
    if a[0] == "memory" and a[2:]: memory_off(); print("It looks in its log again.\nNow: harness restart")
    else: {"add": add, "memory": memory, "remove": remove}[a[0]]()
