#!/usr/bin/env python3
"""Sets of programs and packs for one purpose. A profile is a short file in `profiles/`, and only says which. The packs do the rest.

    profile list                          the profiles that are here
    profile show NAME                     its programs, its packs, what they ask for, what this machine lacks, and what it costs
    profile add NAME AGENT [KEY=VALUE]    gives it to an agent, one pack after the other. Each is shown first, and waits for your yes
    profile remove NAME AGENT             takes away what `add` put there, and nothing else

It works in the home of your harness (~/.harness, or HARNESS_HOME)."""
import ctypes, glob, json, os, re, shlex, shutil, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE); BIN = os.path.abspath(os.environ.get("HARNESS_BIN") or ROOT + "/bin")
HOME = os.path.realpath(os.environ.get("HARNESS_HOME") or os.path.expanduser("~/.harness"))
OF_A_STEP = ("gives", "adds", "after", "needs", "undo")


class Wrong(Exception): pass

class Profile:
    """What stands in a file, and in those that it names with `with`."""
    def __init__(self, name, folder=HERE, above=()):
        if not re.fullmatch(r"[a-z][a-z0-9-]*", name) or not os.path.isfile(f"{folder}/{name}"): raise Wrong(f"There is no profile `{name}` here. There is {', '.join(names(folder))}.")
        if name in above: raise Wrong(f"profiles/{name} has itself in it.")
        self.name, self.about, self.programs, self.takes, self.wants, self.asks, self.steps, self.laters = name, "", [], [], [], {}, [], []; step = None
        for n, l in enumerate(open(f"{folder}/{name}", encoding="utf-8").read().splitlines(), 1):
            if not l.strip() or l.startswith("#"): continue
            word, _, value = l.strip().partition(" "); value = value.strip(); bad = Wrong(f"profiles/{name}:{n}: `{l.strip()}` means nothing here.")
            if not value: raise bad
            if l[0] == " ":
                if step is None or word not in OF_A_STEP: raise bad
                if word == "needs": step["needs"].append(value.split(" ", 2))
                elif word in step: raise Wrong(f"profiles/{name}:{n}: `{word}` stands there twice.")
                else: step[word] = [x.strip() for x in value.split(",")] if word == "adds" else value
                continue
            step = None
            if word == "about": self.about = value
            elif word == "with":
                for other in value.split(): self.join(Profile(other, folder, (*above, name)))
            elif word == "program": self.programs += [p for p in value.split() if p not in self.programs]
            elif word == "take": self.takes += [t for t in value.split() if t not in self.takes]
            elif word == "wants": self.wants.append(value.split(" ", 2))
            elif word == "ask": k, _, v = value.partition(" "); self.asks[k] = v.strip()
            elif word == "later": self.laters.append(value)
            elif word in ("do", "set"): step = {word: value, "needs": []}; self.steps.append(step)
            else: raise bad
    def join(self, o):
        """The same thing twice is there once, and the first one counts."""
        for mine, theirs in ((self.programs, o.programs), (self.takes, o.takes), (self.wants, o.wants), (self.laters, o.laters)): mine += [x for x in theirs if x not in mine]
        self.asks = {**o.asks, **self.asks}; have = {what(s) for s in self.steps}; self.steps += [s for s in o.steps if what(s) not in have]

def names(folder=HERE): return sorted(f for f in os.listdir(folder) if re.fullmatch(r"[a-z][a-z0-9-]*", f) and os.path.isfile(f"{folder}/{f}"))
def what(s): return tuple(s["do"].split()[:4]) if "do" in s else ("set", s["set"].split()[0])

def there(name):
    """Whether this machine has a program, a library or a file. `a|b` is one of them, and `python3.11` a Python that is at least as new."""
    if "|" in name: return any(there(n) for n in name.split("|"))
    if m := re.fullmatch(r"python3\.(\d+)", name): return sys.version_info >= (3, int(m[1]))
    if ".so" in name:
        try: ctypes.CDLL(name); return True
        except OSError: return False
    return os.path.exists(name) if name.startswith("/") else bool(shutil.which(name))

def size(path):
    if os.path.isdir(path) and not os.path.islink(path): return sum(size(e.path) for e in os.scandir(path))
    return os.lstat(path).st_size
def shown(n): return f"{n:,} bytes"


# Looking

def show(p):
    print(f"{p.name}: {p.about}\n\nPrograms"); total = 0
    for n in p.programs:
        if os.path.exists(f"{BIN}/{n}"): total += size(f"{BIN}/{n}"); print(f"  {n:<16}{shown(size(f'{BIN}/{n}')):>18}")
        else: print(f"  {n:<16}{'not here':>18}")
    texts = sum(size(f) for t in p.takes for f in glob.glob(f"{ROOT}/{t}")); print(f"  {'together':<16}{shown(total):>18}" + (f", and {shown(texts)} of packs and pages" if texts else ""))
    if p.steps: print("\nWhat `profile add` does, each with a yes of yours")
    for s in p.steps:
        print(f"  {s.get('do') or 'the setting `' + s['set'] + '`'}\n      gives   {s['gives']}")
        if s.get("adds"): print(f"      adds    {', '.join(s['adds'])}")
        for n, package, *more in s["needs"]:
            if not there(n): print(f"      LACKS   {n}, which is {' '.join([package, *more]) if more else 'the package `' + package + '`'}")
    if p.laters: print("\nLater, by yourself, as these need an account or a choice of yours")
    for l in p.laters: print("  " + l)
    lacks = [w for w in p.wants if not there(w[0])]; print("\nOn this machine everything is there that it can use." if not lacks else "\nThis machine doesn't have")
    for n, package, why in lacks: print(f"  {n}, for {why}: the package `{package}`")
    try: c = json.load(open(HERE + "/costs.json"))
    except OSError: c = {}
    if p.name in c.get("profiles", {}): v = c["profiles"][p.name]; print(f"\nWhat it costs, measured by profiles/measure.py on {c['on']} with a pretend model\n  at rest   {v['rest']}\n  a turn    {v['turn']}")


# Adding and taking away

def memo(agent): return f"{HOME}/profile/{agent}.json"
def done(agent):
    try: return json.load(open(memo(agent)))
    except OSError: return {}
def keep(agent, d):
    if not any(d.values()):
        if os.path.exists(memo(agent)): os.remove(memo(agent))
        try: os.rmdir(HOME + "/profile")
        except OSError: pass
        return
    os.makedirs(HOME + "/profile", mode=0o700, exist_ok=True)
    with open(os.open(memo(agent) + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f: json.dump(d, f)
    os.replace(memo(agent) + ".new", memo(agent))

def agent_settings(agent):
    path = f"{HOME}/agents/{agent}/settings"
    if not re.fullmatch(r"[A-Za-z0-9][\w-]*", agent) or not os.path.isfile(path): raise Wrong(f"There is no agent called {agent} in {HOME}. `harness init` makes a home with one, and `harness new {agent}` another.")
    return path
def has(agent, line): return any(l.split()[:len(line.split())] == line.split() for l in open(agent_settings(agent), encoding="utf-8"))
def said(question):
    """One line, and not a byte more: what comes after it may be the answer to a question of a pack."""
    print(question, end="", flush=True); l = b""
    while not l.endswith(b"\n") and (b := os.read(0, 1)): l += b
    if not l.endswith(b"\n") or not sys.stdin.isatty(): print()
    return l.decode("utf-8", "replace").strip()

def run(command, agent, given=None):
    """One command of a pack, by itself. No shell has a say in what was given."""
    words = [re.sub(r"\{(\w+)\}", lambda m: {"agent": agent, **(given or {})}[m[1]], w) for w in shlex.split(command)]
    script = f"{ROOT}/{words[0]}"
    if not os.path.isfile(script): print(f"  {words[0]} isn't here"); return False
    env = {**os.environ, "HARNESS_HOME": HOME, "PATH": BIN + ":" + os.environ.get("PATH", "/usr/bin:/bin"), "PYTHONDONTWRITEBYTECODE": "1"}
    if os.path.exists(BIN + "/harness"): env["HARNESS"] = BIN + "/harness"
    sys.stdout.flush(); return subprocess.run([sys.executable, script, *words[1:]], env=env).returncode == 0

def set_line(agent, line, back=False):
    """Settings go through what the packs use, which can give a file back to the byte."""
    sys.path.insert(0, ROOT + "/packs/execution"); sys.dont_write_bytecode = True; from install import Pack
    p = Pack("profile-settings", agent, home=HOME)
    if not back: p.lines(line)
    elif agent in p.state()["agents"]: p.remove()

def add(p, agent, given):
    agent_settings(agent)
    if not p.steps: print(f"{p.name} is only programs. There is nothing to give to {agent}."); return 0
    if odd := [k for k in given if k not in p.asks]: raise Wrong(f"{p.name} doesn't ask for {', '.join(odd)}. It asks for {', '.join(p.asks) or 'nothing'}.")
    d = done(agent); mine = d.setdefault(p.name, []); left, failed, new = [], [], 0
    for n, s in enumerate(p.steps, 1):
        name = s.get("do") or f"set {s['set']}"; print(f"\n{n} of {len(p.steps)}  {name}\n   gives  {s['gives']}" + (f"\n   adds   {', '.join(s['adds'])}" if s.get("adds") else ""))
        undo = s.get("undo") or ("set" if "set" in s else "")
        def leave(why): left.append((name, why)); print(f"   Left out: {why}.")
        lacks = [(n_, " ".join(m)) for n_, *m in s["needs"] if not there(n_)]
        if lacks: leave("this machine has no " + " and no ".join(f"{n_.replace('|', ' or ')} ({m})" for n_, m in lacks)); continue
        if s.get("after") and not has(agent, s["after"]): leave(f"it builds on `{s['after']}`, which {agent} hasn't got"); continue
        # The first line that it adds is the sign of it.
        if s.get("adds") and has(agent, s["adds"][0]): print(f"   {agent} has that already, and it stays as it is."); continue
        if "set" in s and has(agent, s["set"].split()[0]): print(f"   {agent} has a line `{s['set'].split()[0]}` already, and it stays as it is."); continue
        for k in re.findall(r"\{(\w+)\}", name):
            if k != "agent" and not given.get(k): given[k] = said(f"   {p.asks[k][0].upper() + p.asks[k][1:]}: ")
        lacks = [k for k in re.findall(r"\{(\w+)\}", name) if k != "agent" and not given.get(k)]
        if lacks: leave(f"nobody said {' and '.join(lacks)}. Next time: {lacks[0]}=…"); continue
        if said("   Do it? Type yes: ").lower() not in ("yes", "y"): leave("you didn't say yes"); continue
        # Written down first: whatever stops halfway can still be taken away.
        if undo and undo not in mine: mine.append(undo); keep(agent, d)
        if "set" in s: set_line(agent, s["set"]); new += 1
        elif run(s["do"], agent, {k: os.path.expanduser(v) for k, v in given.items()}): new += 1
        else: failed.append(name); print("   That didn't work, and the rest goes on.")
    print(f"\n{new} of {len(p.steps)} are done now." + (" Left out:" if left else ""))
    for name, why in left: print(f"  {name}\n      {why}")
    for name in failed: print(f"  DIDN'T WORK: {name}")
    if new: print("\nNow: harness restart")
    for l in p.laters: print("Later: " + l.replace("{agent}", agent)) if new else None
    return 1 if failed else 0

def remove(p, agent):
    agent_settings(agent); d = done(agent)
    if p.name not in d: raise Wrong(f"`profile add` never gave {p.name} to {agent}, so there is nothing to take away.")
    held = {u for name, all_ in d.items() if name != p.name for u in all_}; bad = 0
    for u in reversed(list(d[p.name])):
        if u in held: print(f"  {u}: stays, since another profile of {agent} has it too")
        elif u == "set": set_line(agent, "", back=True)
        else:
            print("  " + u.replace("{agent}", agent))
            if not run(u, agent): bad += 1; continue
        d[p.name].remove(u); keep(agent, d)
    if not bad: d.pop(p.name); keep(agent, d); print(f"\n{p.name} is gone from {agent}. What {agent} knows stays.\nNow: harness restart")
    else: print("\nSome of it is still there, and says why above. Then again: profile remove " + f"{p.name} {agent}")
    return 1 if bad else 0

def main(args):
    if args == ["list"]:
        for n in names(): print(f"{n:<11} {Profile(n).about}")
    elif len(args) == 2 and args[0] == "show": show(Profile(args[1]))
    elif len(args) >= 3 and args[0] == "add" and all("=" in x for x in args[3:]): return add(Profile(args[1]), args[2], dict(x.split("=", 1) for x in args[3:]))
    elif len(args) == 3 and args[0] == "remove": return remove(Profile(args[1]), args[2])
    else: print(__doc__); return 0 if not args or args[0] in ("help", "--help", "-h") else 2
    return 0

if __name__ == "__main__":
    try: sys.exit(main(sys.argv[1:]))
    except Wrong as e: sys.exit(str(e))
    except (KeyboardInterrupt, BrokenPipeError): sys.exit("\nStopped. What was done so far: profile remove takes it away.")
