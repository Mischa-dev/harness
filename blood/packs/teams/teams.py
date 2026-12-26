#!/usr/bin/env python3
"""Crews of your agents, and the board where their jobs stand. You run this yourself, never an agent.

    teams.py setup AGENT             begin. The board speaks to you through this agent
    teams.py run [--at-once 4]       carry jobs to the agents, until it is stopped
    teams.py check FILE...           say what is wrong with a crew, or how it goes
    teams.py take FILE...            put crews into the home, so that they can be started

    teams.py start CREW NAME=VALUE.. begin a run of a crew
    teams.py add AGENT WORDS         a single job. --must "NAME run PROGRAM", --after JOB, --changes PATH, --yes, --tries N, --within 2h
    teams.py list [--all]            what is on the board
    teams.py show JOB                everything about a job, with its past
    teams.py yes JOB [CODE]          see what would begin, and with its code let it begin
    teams.py no JOB                  it doesn't begin
    teams.py back JOB WORDS          answer a job that needs a person. It goes on
    teams.py finish JOB WORDS        you did it yourself, and this came of it
    teams.py again JOB               one more try
    teams.py drop JOB                stop it, or leave it
    teams.py more RUN DOLLARS        let a run spend more than its `limit`

    teams.py clock CREW on|off       start it by its `every`. The harness keeps the time
    teams.py event NAME [--id ID]    something happened. Its JSON comes in, and crews with `on NAME` start
    teams.py hook PORT               take signed webhooks as events, on this machine only
    teams.py workspace               take tasks from Agent Workspace

    teams.py clear [DAYS]            forget runs that ended so long ago (30), with the lives of their jobs
    teams.py remove [--with-work]    all of it goes. Files that jobs made in folders of their own stay without --with-work

It works in the home of your harness (~/.harness, or HARNESS_HOME). README.md says how a crew is written."""
import argparse, fcntl, json, os, re, secrets, shutil, signal, subprocess, sys, threading, time
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
from crew import Crew, Wrong, fill, span
from board import Board
import runner
HOME = os.path.realpath(os.environ.get("HARNESS_HOME") or os.path.expanduser("~/.harness")); AT = HOME + "/teams"
HARNESS = os.environ.get("HARNESS") or shutil.which("harness") or os.path.join(os.environ.get("HARNESS_BIN", ""), "harness")
# What may go to the board without a yes each time: these very words, and nothing else.
OURS = 'allow say {"to":"board:'
LOOK = OURS + 'look","text":"list"}'
def by_clock(crew): return f'{OURS}start","text":"start {crew}"}}'

def read(path): return open(path, encoding="utf-8").read() if os.path.exists(path) else None
def put(path, text):
    """All of it or nothing, with the rights it had."""
    mode = os.stat(path).st_mode & 0o777 if os.path.exists(path) else 0o600
    with os.fdopen(os.open(path + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f: f.write(text); f.flush(); os.fsync(f.fileno())
    os.chmod(path + ".new", mode); os.replace(path + ".new", path)
def harness(*args, **more): return subprocess.run([HARNESS, *args], env={**os.environ, "HARNESS_HOME": HOME}, **more)
def known(): return json.loads(read(AT + "/setup.json") or "{}")
def board():
    if not os.path.exists(AT + "/setup.json"): raise Wrong(f"there are no teams in {HOME} yet. teams.py setup AGENT begins")
    return Board(AT + "/board")
def link(): return runner.Harness(HOME)
def poked(text=""): runner.poke(HOME); print(text) if text else None

# There and gone.

def setup(agent):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", agent) or not os.path.exists(f"{HOME}/agents/{agent}/settings"): raise Wrong(f"there is no agent called {agent} in {HOME}")
    if known(): raise Wrong(f"the board is there already, and speaks through {known()['agent']}. teams.py remove takes it away")
    settings = f"{HOME}/agents/{agent}/settings"
    made = [d for d in ("parts", "channels", "channels/board", f"agents/{agent}/out") if not os.path.isdir(f"{HOME}/{d}")]
    if "channels/board" not in made: raise Wrong("there is a channel called `board` already")
    os.makedirs(AT + "/crews", mode=0o700)
    put(AT + "/setup.json", json.dumps({"agent": agent, "made": made, "settings": read(settings), "id": secrets.token_hex(6)}))
    if harness("part", "add", HERE + "/parts/board.js", agent).returncode: shutil.rmtree(AT); raise Wrong("without the part `board` nothing was done")
    os.makedirs(HOME + "/channels/board", mode=0o700); put(HOME + "/channels/board/settings", f"to {agent}\n")
    t = read(settings); put(settings, t + ("" if t.endswith("\n") else "\n") + LOOK + "\n"); put(AT + "/setup.json", json.dumps({**known(), "wrote": read(settings)}))
    Board(AT + "/board").close()
    print(f"\nThe board is in {AT}, and speaks to you through {agent}. /board there shows it.\nNow: harness restart, and teams.py run, which has to keep running")

def running():
    try: f = open(AT + "/lock", "a")
    except OSError: return False
    try: fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB); return False
    except OSError: return True
    finally: f.close()

def awake():
    h = link()
    try: h.ask(show="agents")
    except OSError: raise Wrong("the harness has to run for this, because the lives of the jobs are in its log. harness start") from None
    return h

def erase(lives, work):
    """Lives of jobs, and what the harness keeps to take back what they changed."""
    h, left = link(), []
    for life in lives:
        kind, own = life.split(":"); h.erase(life); back = f"{HOME}/agents/{kind}/back"
        for d in os.listdir(back) if os.path.isdir(back) else ():
            if d.endswith("-" + life): shutil.rmtree(f"{back}/{d}")
        if os.path.isdir(back) and not os.listdir(back): os.rmdir(back)
        files = f"{HOME}/agents/{kind}/files/{own}"
        if os.path.isdir(files) and (work or not os.listdir(files)): shutil.rmtree(files)
        elif os.path.isdir(files): left.append(files)
    return left

def remove(work=False):
    v = known()
    if not v: raise Wrong(f"there are no teams in {HOME}")
    if running(): raise Wrong("teams.py run is still running. Stop it first, or a job could begin meanwhile")
    b = board(); lives = [r["name"] for r in b.db.execute("select name from lives")]; agent, settings = v["agent"], f"{HOME}/agents/{v['agent']}/settings"
    clocks = v.get("clocks", [])
    if lives or clocks:
        h = awake()
        for l in b.lives(): h.stop(l["name"])
        for c in clocks:
            try: h.ask(change="forget", of=agent, key="crew " + c)
            except runner.Trouble: pass
    left = erase(lives, work); b.close()
    t = read(settings)
    if re.search(r"(?m)^part board\b", t or "") and harness("part", "remove", "board").returncode: raise Wrong("the part `board` is still there")
    t = read(settings)
    # As it was to the byte, if nobody has changed it since.
    if t is not None: put(settings, v["settings"] if ours(t).rstrip("\n") == ours(v.get("wrote", "")).rstrip("\n") else ours(t))
    shutil.rmtree(HOME + "/channels/board", ignore_errors=True); shutil.rmtree(AT)
    for a in {agent, *(l.split(":")[0] for l in lives)}:
        out = f"{HOME}/agents/{a}/out"
        for f in os.listdir(out) if os.path.isdir(out) else ():
            try: mine = str(json.load(open(f"{out}/{f}")).get("for", "")).startswith("board:")
            except (OSError, ValueError): mine = False
            # The harness made this folder for the first letter to the board. Without another channel nobody else ever empties it.
            if mine or f"agents/{a}/out" in v["made"] and "channels" in v["made"]: os.remove(f"{out}/{f}")
        if os.path.isdir(out) and not os.listdir(out): os.rmdir(out)
    for d in ("parts", "channels"):
        # What is empty belongs to nobody, whichever pack made it.
        if (d == "parts" or d in v["made"]) and os.path.isdir(f"{HOME}/{d}") and not os.listdir(f"{HOME}/{d}"): os.rmdir(f"{HOME}/{d}")
    print("All of it is gone." + (" What jobs made in folders of their own is still there:\n  " + "\n  ".join(left) if left else "") + "\nNow: harness restart")

def ours(text): return "".join(l for l in text.splitlines(True) if not re.match(r"part board\b", l) and not l.startswith(OURS))

# Looking and deciding.

def show(b, n):
    j = b.job(n)
    if not j: raise Wrong(f"there is no job {n}")
    m, run = j["made"], b.run(j["run"]); print(f"Job {n} ({j['name']})" + (f" of the crew {run['crew']}, run {j['run']}" if run["crew"] else "") + f": {b.standing(j)}" + (f", because {j['why']}" if j["why"] else ""))
    print(f"\n{m['person'] or m['by']} is asked:\n{m['say']}\n")
    for what, v in (("must hold", m["must"]), ("changes", ["anything in its folder"] if m["changes"] is None else m["changes"] or ["nothing"]), ("waits for", [f"{d['id']} {d['name']} ({d['state']})" for d in b.needs(n)]), ("life", [j["life"]] if j["life"] else [])):
        if v: print(f"{what}: {'; '.join(v)}")
    print(f"tries: {j['try']} of {m['tries']}, for {m['within'] // 60} minutes each. Cost so far: ${j['cost']:.4f}")
    if j["result"]: print(f"\nWhat came of it ({ {'verified': 'the harness saw its checks hold', 'person': 'a person says so', '': 'nobody checked it'}.get(j['verdict'], j['verdict']) }):\n{j['result']}")
    if j["paper"].get("found"): print(f"\nWhat the harness found: {j['paper']['found']}")
    print("\nIts past:"); [print(f"  {time.strftime('%Y-%m-%d %H:%M', time.localtime(p['at']))}  {p['what']}") for p in b.past(n)]
    if j["state"] == "person" and j["life"]: print("\n" + b.paper(j))

def flow(c):
    """How a crew goes, for someone who reads it before it runs."""
    print(f"{c.name}: {c.about or 'nobody wrote what it is about'}" + "".join(f"\n  takes {k}, {v[0]}" + (f", {v[1]} if you say nothing" if v[1] else "") for k, v in c.takes.items()))
    for j in c.jobs:
        print(f"  {j['name']}: {j['person'] or j['by']}" + (f", after {', '.join(j['after'])}" if j["after"] else "") + (", waits for your yes" if j["yes"] else "") + (f", {len(j['must'])} checks{' and those of all before' if j['all'] else ''}" if j["must"] or j["all"] else "" if j["person"] else ", nothing is checked"))

def event(name, data, id_, only=None):
    """Starts every crew that waits for this event. The same id starts each a single time."""
    b, out = board(), []
    for c in runner.crews(HOME, lambda e: b.notice(f"The event {name} ({id_[:80]}) came, and a crew can't be read: {e}.")):
        if not c.on or c.on["event"] != name or only and c.name not in only: continue
        if any((x if isinstance(x := at(data, k), str) else json.dumps(x)) != v for k, v in c.on["if"].items()): continue
        given = {k: at(data, p) for k, p in c.on["gives"].items()}
        try: runner.fitting(HOME, c); out.append((c.name, *b.start(c, {k: v if isinstance(v, str) else json.dumps(v) for k, v in given.items() if v is not None}, source=f"the event {name}", once=f"event {name} {id_} {c.name}", outside=True)))
        except Wrong as e: b.notice(f"The event {name} ({id_[:80]}) didn't start {c.name}, because {e}."); out.append((c.name, 0, False))
    b.close(); runner.poke(HOME); return out

def at(data, path):
    for k in path.split("."):
        data = data.get(k) if isinstance(data, dict) else data[int(k)] if isinstance(data, list) and k.isdigit() and int(k) < len(data) else None
    return data

def clock(name, on):
    v = known(); board().close(); c = runner.crew_of(HOME, name); h = link(); settings = f"{HOME}/agents/{v['agent']}/settings"; t = read(settings); line = by_clock(name) + "\n"
    if on:
        if not c.every: raise Wrong(f"{name} has no `every`")
        # Without this line it would need your yes each morning.
        runner.fitting(HOME, c)
        if line not in t: put(settings, t + ("" if t.endswith("\n") else "\n") + line)
        print(h.ask(change="plan", of=v["agent"], key="crew " + name, text="start " + name, repeat=c.every, tell="board:start")["told"])
    else: h.ask(change="forget", of=v["agent"], key="crew " + name); put(settings, t.replace(line, "")); print(f"{name} doesn't start by itself any more.")
    put(AT + "/setup.json", json.dumps({**v, "clocks": sorted({*v.get("clocks", []), name} if on else {*v.get("clocks", [])} - {name})})); h.wake(v["agent"])

def carry(at_once, asks):
    v = known(); board().close(); lock = open(AT + "/lock", "a")
    try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError: raise Wrong("teams.py run is running already") from None
    r = runner.Runner(HOME, at_once, v["agent"], asks); from harness_channel import Channel
    here = Channel("board", HOME); here.speaks(lambda m: (r.heard(m.to, m.text.split(": ", 1)[1] if m.agent != v["agent"] and ": " in m.text else m.text, m.id), runner.poke(HOME)))
    threading.Thread(target=here.run, daemon=True).start(); done = threading.Event()
    for s in (signal.SIGTERM, signal.SIGINT): signal.signal(s, lambda *_: (done.set(), runner.poke(HOME)))
    print("The board is carried. Stop it with Ctrl-C.", flush=True); r.run(done.is_set)

def main(argv):
    p = argparse.ArgumentParser(add_help=False); p.add_argument("what", nargs="?"); p.add_argument("rest", nargs="*")
    for f in ("--must", "--after", "--changes"): p.add_argument(f, action="append", default=[])
    for f in ("--yes", "--all", "--with-work", "--terminal-only", "--help", "-h"): p.add_argument(f, action="store_true")
    p.add_argument("--tries", type=int, default=2); p.add_argument("--within", default="2h"); p.add_argument("--id"); p.add_argument("--at-once", type=int, default=4)
    a = p.parse_intermixed_args(argv); what, rest = a.what, a.rest
    def job(i=0):
        try: return int(rest[i])
        except (IndexError, ValueError): raise Wrong("which job? Give its number, as in teams.py list") from None
    def words(i=1):
        if not (t := " ".join(rest[i:]).strip()): raise Wrong("some words are missing. teams.py alone shows how it goes")
        return t
    if not what or a.help or a.h: print(__doc__)
    elif what == "setup" and len(rest) == 1: setup(rest[0])
    elif what == "remove": remove(a.with_work)
    elif what == "check" and rest: [flow(Crew(os.path.basename(f).removesuffix(".crew"), read(f) or "")) for f in rest]
    elif what == "take" and rest:
        board().close()
        for f in rest: c = Crew(os.path.basename(f).removesuffix(".crew"), read(f) or ""); put(f"{AT}/crews/{c.name}.crew", c.text); flow(c)
    elif what == "start" and rest:
        b = board(); c = runner.crew_of(HOME, rest[0]); runner.fitting(HOME, c)
        if bad := [w for w in rest[1:] if "=" not in w]: raise Wrong(f"`{bad[0]}` isn't NAME=VALUE")
        run, new = b.start(c, dict(w.split("=", 1) for w in rest[1:]), once=a.id and f"you {a.id}"); poked(f"Run {run} of {c.name} " + ("is on the board." if new else "was there already."))
    elif what == "add" and len(rest) > 1:
        # The words go through the same reading as those of a crew.
        c = Crew("single", "job job\n" + "".join(f"  {l}\n" for l in [f"by {rest[0]}", *(f"must {m}" for m in a.must), *(f"changes {x}" for x in a.changes), *(["yes"] if a.yes else []), f"tries {a.tries}", f"within {a.within}", "say x"])); made = {**c.jobs[0], "say": words()}
        c.jobs = [made]; runner.fitting(HOME, c); b = board(); n = b.add(made, [int(x) for x in a.after]); poked(f"Job {n} is on the board.")
    elif what == "list": print(runner.listing(board(), a.all))
    elif what == "show": show(board(), job())
    elif what == "yes":
        b, n = board(), job(); j = b.job(n)
        if len(rest) > 1: b.allow(n, rest[1], "by you, in a terminal"); poked(f"Job {n} begins.")
        elif not j or not b.standing(j).startswith("needs your yes"): raise Wrong(f"job {n} {'is ' + b.standing(j) if j else 'is nowhere'}")
        else: r = runner.Runner.__new__(runner.Runner); r.board = b; print(f"{r.question(j)}\n\nLet it begin: teams.py yes {n} {b.code(j)}\nOr not: teams.py no {n}")
    elif what in ("no", "drop"): board().drop(job()); poked(f"Job {job()} is dropped.")
    elif what == "back": board().back(job(), words()); poked(f"Job {job()} goes on.")
    elif what == "finish": board().finish(job(), words()); poked(f"Job {job()} is done, says you.")
    elif what == "again": board().again(job()); poked(f"Job {job()} is on the board again.")
    elif what == "more" and len(rest) == 2:
        try: dollars = float(rest[1]); assert 0 < dollars < 10_000
        except (ValueError, AssertionError): raise Wrong("give an amount in dollars, such as 2.50") from None
        board().more(job(), dollars); poked("It goes on.")
    elif what == "clock" and len(rest) == 2 and rest[1] in ("on", "off"): clock(rest[0], rest[1] == "on")
    elif what == "event" and len(rest) == 1:
        text = sys.stdin.read(); data = json.loads(text or "{}"); import hashlib
        for c, run, new in event(rest[0], data, a.id or hashlib.sha256(text.encode()).hexdigest()) or [("", 0, False)]: print(f"{c}: " + (f"run {run}" + ("" if new else ", which was there already") if run else "it didn't start. The board says why") if c else f"No crew waits for {rest[0]}.")
    elif what == "clear":
        b = board(); awake(); left = b.clear(float(rest[0]) if rest else 30, lambda lives: erase(lives, a.with_work)); print("Cleared." + (" Still there, because jobs made it:\n  " + "\n  ".join(left) if left else ""))
    elif what == "run": carry(a.at_once, not a.terminal_only)
    elif what == "hook" and rest: board().close(); import hook; hook.serve(HOME, int(rest[0]), event)
    elif what == "workspace": board().close(); import workspace; workspace.serve(HOME)
    else: raise Wrong("that isn't something it can do. teams.py alone shows how it goes")

if __name__ == "__main__":
    try: main(sys.argv[1:])
    except (Wrong, runner.Trouble) as e: raise SystemExit(str(e)[0].upper() + str(e)[1:] + ".")
    except (ValueError, OSError) as e: raise SystemExit(f"{type(e).__name__}: {e}")
