#!/usr/bin/env python3
"""The regression gate: gate.py [--exact | --timed] [--budgets] [--accept WHY] [--json FILE].

It measures this tree and the fixed baseline (commit in tools/gate/budgets.json) in the same way, and fails when a
number is worse than its budget allows. Every budget is one ratio to the fixed baseline, so losses can't add up from
one commit to the next. The last accepted numbers (tools/gate/accepted.json) are compared as well, with a tighter step.

exact   Bytes of the programs, instructions run (counted by valgrind, not timed), system calls, bytes asked of the disk,
        disk growth, request bytes, wakeups at rest. They repeat to within 0.01%, so budgets can be tight, and a
        busy machine doesn't matter.
timed   Start, wall time of a turn and memory, taken in turns with the baseline. One fails only when the lower end of the
        99% interval of the ratio, from resampling the pairs, is past the budget. If only its upper end is, that is
        said as `not settled`: more pairs would have to decide.

Every exact number is compared with a second fixed point as well, the end of phase one (`since` in budgets.json). That one is a
tripwire and no budget: whatever grew since then needs its reason in tools/gate/grown.json, which says how far that reason
reaches. A reason doesn't raise a budget, and past its budget is past its budget.

Everything a configuration starts is counted: the broker, and any program that belongs to a part. Budgets are only ever
changed in budgets.json, where each one says why. `--accept` takes today's exact numbers as the next step's start and
is refused while anything is past its budget."""
import argparse, concurrent.futures, hashlib, json, os, pathlib, random, re, shutil, signal, socket, statistics, subprocess, sys, tempfile, time
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pinned

HERE = pathlib.Path(__file__).resolve().parent.parent
GATE = HERE / "tools/gate"
RULES = json.loads((GATE / "budgets.json").read_text())
FIXED = HERE / "bin/fixed/blood/bin/small"
SINCE = HERE / "bin/phase1/blood/bin/small"
NOW = HERE / "bin/small"
KEY = "sk-pretend-0123456789abcdef"
SHM = "/dev/shm" if os.path.isdir("/dev/shm") else None

def run(*command, **more): return subprocess.run([str(c) for c in command], capture_output=True, text=True, **more)

def make_fixed():
    """Builds the baseline from its own commit, with the measuring program of this tree in it."""
    top = HERE / "bin/fixed"
    if not top.exists(): subprocess.run(["git", "-C", HERE, "worktree", "add", "-q", "--detach", top, RULES["fixed"]], check=True)
    at = run("git", "-C", top, "rev-parse", "HEAD").stdout.strip()
    assert at.startswith(RULES["fixed"]), f"bin/fixed is at {at} and should be at {RULES['fixed']}"
    if (FIXED / "yard").exists() and (FIXED / "harness").exists(): return
    shutil.copytree(GATE / "yard", top / "blood/tools/gate/yard", dirs_exist_ok=True)
    # The model behind an agent couldn't be asked several things at once yet, so its stand-in can't say how.
    program = top / "blood/tools/gate/yard/yard.blood"
    program.write_text("".join(l for l in program.read_text().splitlines(True) if not l.lstrip().startswith("fn help(")))
    space = top / "blood/workspace.blood"; text = space.read_text()
    if "gate/yard" not in text: space.write_text(text.replace('"wire"] }', '"tools/gate/yard", "wire"] }'))
    if not (FIXED / "harness").exists(): subprocess.run(["make", "small", "OUT=bin/small", "PATH=" + pinned.fetched(top / "blood")], cwd=top / "blood", check=True, stdout=subprocess.DEVNULL)
    subprocess.run(["blood", "build", "harness.yard.main", "--release", "--opt", "z", "--lto", "full", "-o", FIXED / "yard"], cwd=top / "blood/tools/gate/yard", check=True, stdout=subprocess.DEVNULL, env={**os.environ, "PATH": pinned.path(top / "blood"), "BLOOD_CC": str(top / "blood/tools/small-clang")})

def make_since():
    """Builds the end of phase one from its own commit, just as it was."""
    top = HERE / "bin/phase1"
    if not top.exists(): subprocess.run(["git", "-C", HERE, "worktree", "add", "-q", "--detach", top, RULES["since"]["commit"]], check=True)
    at = run("git", "-C", top, "rev-parse", "HEAD").stdout.strip()
    assert at.startswith(RULES["since"]["commit"]), f"bin/phase1 is at {at} and should be at {RULES['since']['commit']}"
    if not (SINCE / "yard").exists() or not (SINCE / "harness").exists(): subprocess.run(["make", "small-now", "PATH=" + pinned.fetched(top / "blood")], cwd=top / "blood", check=True, stdout=subprocess.DEVNULL)

def kept(top, commit, measure):
    """What doesn't change is counted once for each way of counting: this file, the parts it uses, and the tools it counts with."""
    how = hashlib.sha256(b"".join(p.read_bytes() for p in [pathlib.Path(__file__), *sorted((GATE / "parts").glob("*.js")), *sorted((HERE / "packs/assistant/parts").glob("*.js"))]) + run("valgrind", "--version").stdout.encode() + os.uname().release.encode()).hexdigest()[:16]
    path = HERE / f"bin/{top}/counted-{commit}-{how}.json"
    if not path.exists(): path.write_text(json.dumps(measure()))
    return json.loads(path.read_text())

def grown(name, was, now, reasons):
    """Whether it is more than at the end of phase one, by more than its noise, and nobody has said why."""
    rule = RULES["since"]; noisy = next((v for k, v in rule["noisy"].items() if re.fullmatch(k, name)), None)
    if now <= was * (noisy["ratio"] if noisy else rule["counted"]) + (noisy or {}).get("plus", 0): return ""
    said = reasons.get(name)
    if said is None: return "GREW, AND NOBODY SAID WHY"
    return "" if now <= was * said["up_to"] else f"GREW PAST ITS REASON ({said['up_to']})"

# Exact

def instructions(*command, cwd=None, env=None):
    """How many instructions a program and everything it starts ran."""
    with tempfile.TemporaryDirectory() as d:
        done = run("valgrind", "--tool=callgrind", "--trace-children=yes", f"--callgrind-out-file={d}/%p", *command, cwd=cwd, env=env)
        assert done.returncode == 0, done.stderr[-2000:]
        return sum(int(re.search(r"^(?:summary|totals): (\d+)", p.read_text(), re.M)[1]) for p in pathlib.Path(d).iterdir())

def yard(bin, what, few, many, before=()):
    """What one more piece of work costs: instructions, system calls and bytes written."""
    out = []
    for n in (few, many):
        costs = []
        for count in (True, False):
            with tempfile.TemporaryDirectory(dir=SHM) as d:
                for w, k in before: run(bin / "yard", d, w, k, check=True)
                old = sum(f.stat().st_size for f in pathlib.Path(d).rglob("*") if f.is_file())
                if count: costs.append(instructions(bin / "yard", d, what, n))
                else:
                    io = dict(l.split(": ") for l in run(bin / "yard", d, what, n, check=True).stdout.split("\n") if ": " in l)
                    costs += [int(io["wchar"]), int(io["syscr"]) + int(io["syscw"])]
                    costs.append(sum(f.stat().st_size for f in pathlib.Path(d).rglob("*") if f.is_file()) - old)
        out.append(costs)
    return [(b - a) / (many - few) for a, b in zip(*out)]

class Life:
    """A whole installation in use, with a model that answers at once."""
    def __init__(self, bin, wrap=(), flags=None, fake=None, script=None):
        self.top = tempfile.mkdtemp(prefix="gate-", dir=SHM); self.path = self.top + "/home"; self.bin = bin
        self.env = {**os.environ, "HARNESS_HOME": self.path}; self.log = self.top + "/asked"
        if script: pathlib.Path(self.top + "/script").write_text("".join(json.dumps(x) + "\n" for x in script))
        self.fake = subprocess.Popen([(fake or bin) / "fake", "0", "--log", self.log, *(["--script", self.top + "/script"] if script else [])], stdout=subprocess.PIPE, text=True)
        port = self.fake.stdout.readline().strip().rsplit(":", 1)[1]
        try: subprocess.run([bin / "harness", "init", f"http://127.0.0.1:{port}", "pretend"], env=self.env, input=KEY, text=True, stdout=subprocess.DEVNULL, check=True)
        except subprocess.CalledProcessError: self.fake.kill(); raise
        if flags: flags(self.path)
        self.start(wrap)
    def start(self, wrap=()):
        # Settings that were written less than 100 ms ago are left alone until then, as somebody may still be at them. A home that is made for the
        # clock would only show that. Both sides wait here.
        if not wrap: time.sleep(max(0, 0.15 - (time.time() - max(p.stat().st_mtime for p in pathlib.Path(self.path).rglob("*") if p.is_file()))))
        self.began = time.perf_counter()
        self.host = subprocess.Popen([*wrap, self.bin / "harness", "start"], env=self.env, stderr=subprocess.DEVNULL)
        end = time.time() + 60
        while True:
            self.s = socket.socket(socket.AF_UNIX)
            try: self.s.connect(self.path + "/harness.sock"); break
            except OSError:
                self.s.close()
                if time.time() > end or self.host.poll() is not None: raise RuntimeError("the harness doesn't start")
                time.sleep(0.0001)
        self.started = time.perf_counter() - self.began
        self.s.settimeout(60); self.f = self.s.makefile("rb")
    def add(self, parts):
        """Gives the agent parts, by name and source. They are there at its next wake."""
        if not parts: return
        self.settle(); os.makedirs(self.path + "/parts", exist_ok=True)
        for name, source in parts: pathlib.Path(f"{self.path}/parts/{name}.js").write_text(source)
        with open(self.path + "/agents/ada/settings", "a") as f: f.write("".join(f"\npart {name} any" for name, _ in parts) + "\n")
    def send(self, until, **line):
        self.s.sendall(json.dumps(line).encode() + b"\n")
        while until not in json.loads(self.f.readline()): pass
    def ask(self, text): self.send("said", to="ada", say=text)
    def settle(self):
        """Waits until nothing runs any more."""
        # On a busy machine one that waits for a processor uses no time either, so what it is in counts too.
        spent = lambda: [(open(f"/proc/{p}/task/{t}/schedstat").read().split()[0], open(f"/proc/{p}/task/{t}/stat").read().rsplit(")", 1)[1].split()[0]) for p in self.pids() for t in os.listdir(f"/proc/{p}/task")]
        old, still = None, 0
        while still < 3:
            time.sleep(0.004); new = spent(); still = still + 1 if new == old and all(state not in "RD" for _, state in new) else 0; old = new
    def pids(self):
        """The host and everything below it."""
        out, new = [], [self.host.pid]
        while new:
            p = new.pop(); out.append(p)
            for t in os.listdir(f"/proc/{p}/task"): new += map(int, open(f"/proc/{p}/task/{t}/children").read().split())
        return out
    def end(self, counted=False):
        self.s.close()
        if counted:
            # The host kills its children when it ends, and valgrind would lose their counts half written.
            below = self.pids()[1:]; self.host.send_signal(signal.SIGSTOP)
            for p in below: os.kill(p, signal.SIGTERM)
            for p in below:
                while open(f"/proc/{p}/stat").read().rsplit(")", 1)[1].split()[0] != "Z": time.sleep(0.01)
            self.host.send_signal(signal.SIGCONT)
        self.host.send_signal(signal.SIGTERM); self.host.wait(60); self.fake.terminate(); self.fake.wait()
        asked = open(self.log).read() if os.path.exists(self.log) else ""
        shutil.rmtree(self.top); return asked

def whole(bin, few=20, many=120):
    """The complete program: instructions to start and stop, and for each turn, over every process."""
    def once(n):
        d = tempfile.mkdtemp(); l = Life(bin, ("valgrind", "--tool=callgrind", "--trace-children=yes", f"--callgrind-out-file={d}/%p"))
        # The next message comes once the agent rests, as it does with people. Otherwise it is chance which of them share a wake.
        for i in range(n): l.ask(f"Please note that the painter moved to day {i}."); l.settle()
        l.end(counted=True); t = sum(int(re.search(r"^(?:summary|totals): (\d+)", p.read_text(), re.M)[1]) for p in pathlib.Path(d).iterdir()); shutil.rmtree(d); return t
    totals = [once(n) for n in (0, few, many)]
    return {"harness_start_instructions": totals[0], "harness_turn_instructions": (totals[2] - totals[1]) / (many - few)}

def with_parts(bin, few=5, many=45, times=7):
    """What parts of someone's own add to a turn of the whole program. The baseline has none, so these have a fixed limit.
    Which of its tasks runs first is chance, and changes a run by up to 5%, so this is the median of several."""
    text = lambda name: (GATE / f"parts/{name}.js").read_text()
    sets = {"plain": [], "one_part": [("a", text("tool"))], "own_loop": [("a", text("loop"))], "five_parts": [(f"p{i}", text("every").replace("@", str(i))) for i in range(5)],
            # The flagship as it comes: `packs/assistant` with all of its parts.
            "assistant": [(p.stem, p.read_text()) for p in sorted((HERE / "packs/assistant/parts").glob("*.js"))]}
    def once(parts, n):
        d = tempfile.mkdtemp(); l = Life(bin, ("valgrind", "--tool=callgrind", "--trace-children=yes", f"--callgrind-out-file={d}/%p")); l.add(parts)
        for i in range(n): l.ask(f"Please note that the painter moved to day {i}."); l.settle()
        l.end(counted=True); t = sum(int(re.search(r"^(?:summary|totals): (\d+)", p.read_text(), re.M)[1]) for p in pathlib.Path(d).iterdir()); shutil.rmtree(d); return t
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        runs = {name: [[pool.submit(once, parts, n) for _ in range(times)] for n in (few, many)] for name, parts in sets.items()}
        middle = lambda all: statistics.median(r.result() for r in all)
        turn = {name: (middle(b) - middle(a)) / (many - few) for name, (a, b) in runs.items()}
    return {f"{name}_adds_instructions": turn[name] - turn["plain"] for name in sets if name != "plain"} | {f"{name}_{k}": v for name in ("five_parts", "assistant") for k, v in at_rest(bin, sets[name]).items() if k.startswith("rest_")}

def words(seed):
    """Sentences of 8 to 40 made-up words, some of them common and most of them rare, as words are."""
    r = random.Random(seed); parts = "ka lo mi ren tas vu bel dor fin gra hol jet lun mor nis pra qui ros sel tur wex yan zor".split(); fixed = random.Random(1)
    all = ["".join(fixed.choice(parts) for _ in range(fixed.randint(2, 4))) for _ in range(8000)]; often = [1 / (i + 1) for i in range(len(all))]
    return lambda: " ".join(r.choices(all, often, k=r.randint(8, 40))) + "."

def hard(bin):
    """What people do and short tests don't: paste a book, talk for a year, keep hundreds of notes, get long answers piece
    by piece. The baseline was bad at some of these, and nobody saw it, so they have fixed limits and not a ratio."""
    counted = lambda d: ("valgrind", "--tool=callgrind", "--trace-children=yes", f"--callgrind-out-file={d}/%p")
    def count(before, work, script=None):
        """Instructions of `work`, all processes and their start. What was there `before` is made without counting."""
        d = tempfile.mkdtemp(); l = Life(bin, script=script)
        before(l); l.settle(); l.s.close(); l.host.send_signal(signal.SIGTERM); l.host.wait(60); l.start(counted(d))
        l.s.settimeout(600); l.ask("Good morning."); l.settle(); work(l); l.settle(); l.end(counted=True)
        t = sum(int(re.search(r"^(?:summary|totals): (\d+)", p.read_text(), re.M)[1]) for p in pathlib.Path(d).iterdir()); shutil.rmtree(d); return t
    nothing = lambda l: None
    def pasted(kb):
        def work(l):
            say = words(kb); text = say()
            while len(text) < kb * 1000: text += " " + say()
            l.ask(text[:kb * 1000]); l.settle()
            for i in range(3): l.ask(f"And what about day {i}?"); l.settle()
        return count(nothing, work)
    def turns(n, before, seed=5):
        def work(l):
            say = words(seed)
            for _ in range(n): l.ask(say()); l.settle()
        return count(before, work)
    def talk(n):
        def before(l):
            say = words(3)
            for _ in range(n): l.ask(say())
        return before
    def notes(n):
        def before(l):
            say = words(4)
            for i in range(n): l.send("changed", change="note", of="ada", key=f"n{i}", text=say())
        return before
    def stream(n): return count(nothing, lambda l: l.ask("Tell me."), [{"text": "abc " * n, "piece": 4, "gap_ms": 5}])
    def kept():
        l = Life(bin, script=[{"text": "I will look at it today."}]); say = words(6); said = 0
        for _ in range(400): m = say(); said += len(m) + 24; l.ask(m)
        l.settle(); size = sum(f.stat().st_size for f in pathlib.Path(l.path + "/store").rglob("*") if f.is_file()); l.end(); return size / said
    def old_rest():
        """Memory of all programs once an agent with 3,000 long answers behind it was started again, talked and rests. The middle of three."""
        def once():
            say = words(7); l = Life(bin, script=[{"text": " ".join(say() for _ in range(8))} for _ in range(200)]); talk(3000)(l); l.settle(); l.s.close(); l.host.send_signal(signal.SIGTERM); l.host.wait(60)
            l.start(); talk(60)(l); time.sleep(3); kb = sum(int(re.search(r"^Anonymous:\s+(\d+)", about(p, "smaps_rollup"), re.M)[1]) for p in l.pids()); l.end(); return kb
        return sorted(once() for _ in range(3))[1]
    with concurrent.futures.ThreadPoolExecutor(os.cpu_count()) as pool:
        go = {"p1": (pasted, 100), "p2": (pasted, 900), "o1": (turns, 4, talk(3000)), "o2": (turns, 24, talk(3000)), "n0": (turns, 14, nothing), "n1": (turns, 14, notes(400)),
              "m0": (turns, 4, nothing), "m1": (turns, 4, notes(400)), "s1": (stream, 100), "s2": (stream, 1100), "kept": (kept,), "rest": (old_rest,)}
        r = {k: pool.submit(*v) for k, v in go.items()}; r = {k: v.result() for k, v in r.items()}
    return {"pasted_kb_instructions": (r["p2"] - r["p1"]) / 800, "old_turn_instructions": (r["o2"] - r["o1"]) / 20,
            "note_adds_instructions": ((r["n1"] - r["m1"]) - (r["n0"] - r["m0"])) / 10 / 400, "streamed_piece_instructions": (r["s2"] - r["s1"]) / 2 / 1000,  # The first message gets such an answer, too.
           
            "kept_bytes_for_a_byte_said": r["kept"], "old_rest_own_kb": r["rest"]}

def about(pid, what):
    """The broker hides its memory from everyone but root, because the keys are in it."""
    path = f"/proc/{pid}/{what}"
    try: return open(path).read()
    except PermissionError: return subprocess.run(["sudo", "-n", "cat", path], capture_output=True, text=True, check=True).stdout

def at_rest(bin, parts=()):
    """The middle of three. By chance the same program keeps 1,040 or 1,290 KB."""
    runs = [rest_once(bin, parts) for _ in range(3)]
    return {k: sorted(r[k] for r in runs)[1] for k in runs[0]}

def rest_once(bin, parts):
    """Memory after some turns, and what happens in five seconds when nothing does."""
    l = Life(bin); l.add(parts)
    for i in range(50): l.ask(f"hello {i}")
    time.sleep(3)
    read = lambda name, key: sum(int(re.search(rf"^{key}:\s+(\d+)", about(p, name), re.M)[1]) for p in l.pids())
    wakes = lambda: sum(int(re.search(r"^voluntary_ctxt_switches:\s+(\d+)", about(p, f"task/{t}/status"), re.M)[1]) for p in l.pids() for t in os.listdir(f"/proc/{p}/task"))
    cpu = lambda: sum(sum(map(int, open(f"/proc/{p}/stat").read().rsplit(")", 1)[1].split()[11:13])) for p in l.pids())
    out = {"rest_own_kb": read("smaps_rollup", "Anonymous"), "rest_pss_kb": read("smaps_rollup", "Pss"), "peak_rss_kb": read("status", "VmHWM"), "programs": len(l.pids())}
    a, b = wakes(), cpu(); time.sleep(5); out |= {"rest_wakeups_in_5s": wakes() - a, "rest_cpu_ticks_in_5s": cpu() - b}
    l.end(); return out

def first_request(bin):
    """Bytes of the first request of a new agent, and of the 40th."""
    l = Life(bin)
    for i in range(40): l.ask(f"hello {i}")
    # What `init` asks to see whether the model is there has no words in it.
    sizes = [n for n in (int(x.split()[1]) for x in l.end().splitlines() if x.strip()) if n]
    return {"first_request_bytes": sizes[0], "request_40_bytes": sizes[-1]}

def profile_bytes(bin):
    """The programs of each profile together, as its archive counts them (`programs` in profiles/costs.json). There is a budget for each
    profile and none for the sum of all programs, which says little about anybody's installation. `complete` has everything, so a budget
    for it would be that sum again. A profile whose programs aren't all built here isn't counted."""
    if str(HERE / "profiles") not in sys.path: sys.path.insert(0, str(HERE / "profiles"))
    from profiles import Profile, names
    size = lambda p: sum(f.stat().st_size for f in p.rglob("*") if f.is_file()) if p.is_dir() else p.stat().st_size
    out = {}
    for n in names(str(HERE / "profiles")):
        programs = Profile(n, str(HERE / "profiles")).programs
        if n != "complete" and all((bin / p).exists() for p in programs): out[f"profile_{n}_bytes"] = sum(size(bin / p) for p in programs)
    return out

def exact(bin):
    jobs = {
        "turn": lambda: dict(zip(("turn_instructions", "turn_written_bytes", "turn_calls", "turn_kept_bytes"), yard(bin, "turns", 100, 300))),
        "late": lambda: dict(zip(("late_turn_instructions", "late_turn_written_bytes", "late_turn_calls", "late_turn_kept_bytes"), yard(bin, "turns", 20, 120, [("turns", 1000)]))),
        "new": lambda: dict(zip(("new_agent_instructions", "new_agent_written_bytes", "new_agent_calls", "new_agent_kept_bytes"), yard(bin, "new", 500, 1500))),
        "open": lambda: {"open_agent_instructions": yard(bin, "open", 20, 120, [("turns", 1000)])[0]},
        "find": lambda: {"find_instructions": yard(bin, "find", 10, 60, [("life", 10000)])[0]},
        "tiny": lambda: {"tiny_start_instructions": tiny(bin)},
        "requests": lambda: first_request(bin),
        "bytes": lambda: {f"{n}_bytes": (bin / f).stat().st_size for n, f in (("tiny", "tiny"), ("harness", "harness"), ("broker", "broker"), ("library", "libharness.so"))},
    }
    if (bin / "chat").exists():
        # Each is a program of its own that runs only while someone uses it. The baseline has none of them.
        apart = [n for n in ("chat", "web", "harness-part", "harness-keep", "harness-shelf", "harness-beside", "harness-prove", "harness-agent", "harness-sign", "harness-reach", "telegram", "webhook") if (bin / n).exists()]
        jobs["apart"] = lambda: {f"{n.replace('-', '_')}_bytes": (bin / n).stat().st_size for n in apart}
        jobs["profiles"] = lambda: profile_bytes(bin)
    if (bin / "harness-desk").exists(): jobs["desk"] = lambda: {"harness_desk_bytes": (bin / "harness-desk").stat().st_size}      # nobody has to install it
    return jobs

def tiny(bin):
    with tempfile.TemporaryDirectory() as d:
        subprocess.run(["valgrind", "--tool=callgrind", f"--callgrind-out-file={d}/o", bin / "tiny"], stdin=subprocess.DEVNULL, capture_output=True)
        return int(re.search(r"^(?:summary|totals): (\d+)", open(f"{d}/o").read(), re.M)[1])

# Timed

def turn_time(bin):
    with tempfile.TemporaryDirectory(dir=SHM) as d:
        run(bin / "yard", d, "turns", 100, check=True); t = time.perf_counter(); run(bin / "yard", d, "turns", 400, check=True); return (time.perf_counter() - t) / 400

# Both sides are timed with the same pretend model, the baseline's. Today's can do more and is slower, and that was once
# taken for the harness.
def start_time(bin):
    l = Life(bin, fake=FIXED); a = l.started; l.ask("hello"); b = time.perf_counter() - l.began; l.end(); return a, b

def reply_time(bin):
    l = Life(bin, fake=FIXED); took = []
    for i in range(150): t = time.perf_counter(); l.ask(f"hello {i}"); took.append(time.perf_counter() - t)
    l.end(); took.sort(); return took[len(took) // 2], took[int(len(took) * .95)]

def pairs(rounds, one):
    """Takes turns, and the order changes each round."""
    a, b = [], []
    for i in range(rounds):
        for which in ((FIXED, a), (NOW, b))[:: 1 if i % 2 == 0 else -1]: which[1].append(one(which[0]))
    return a, b

def interval(a, b, rng, times=4000):
    """The ratio of the medians, and its 99% interval from resampling whole rounds."""
    n, out = len(a), []
    for _ in range(times):
        pick = [rng.randrange(n) for _ in range(n)]
        out.append(statistics.median(b[i] for i in pick) / statistics.median(a[i] for i in pick))
    out.sort(); return statistics.median(b) / statistics.median(a), out[int(times * .005)], out[int(times * .995)]

def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--exact", action="store_true"); p.add_argument("--timed", action="store_true"); p.add_argument("--accept", metavar="WHY"); p.add_argument("--json")
    p.add_argument("--budgets", action="store_true", help="only the budgets, and not the last accepted numbers, which belong to the machine that took them")
    p.add_argument("--no-since", action="store_true", help="without the comparison with the end of phase one, which has to be built once and takes ten minutes")
    o = p.parse_args(); both = not (o.exact or o.timed); make_fixed()
    if not o.no_since and (o.exact or both): make_since()
    # Always built here: numbers of an older build look just as good.
    subprocess.run(["make", "-j4", "small-now"], cwd=HERE, check=True, stdout=subprocess.DEVNULL)
    accepted = json.loads((GATE / "accepted.json").read_text())["numbers"] if (GATE / "accepted.json").exists() and not o.budgets else {}
    rows, bad, unknown = [], [], []
    if o.exact or both:
        found = {"fixed": {}, "now": {}}; reasons = json.loads((GATE / "grown.json").read_text()) if (GATE / "grown.json").exists() else {}
        def alone(bin):
            out = {}
            with concurrent.futures.ThreadPoolExecutor(os.cpu_count()) as pool:
                for j in [pool.submit(job) for job in exact(bin).values()]: out |= j.result()
            return out | whole(bin) | at_rest(bin) | with_parts(bin) | hard(bin)
        since = {} if o.no_since else kept("phase1", RULES["since"]["commit"], lambda: alone(SINCE))
        # Counting isn't timing, so these may run side by side. The whole program and its
        # rest are looked at alone: how often an agent rests between two messages depends on how busy the machine is.
        with concurrent.futures.ThreadPoolExecutor(os.cpu_count()) as pool:
            jobs = [(who, pool.submit(job)) for who, bin in (("fixed", FIXED), ("now", NOW)) for job in exact(bin).values()]
            for who, j in jobs: found[who] |= j.result()
            for who, bin in (("fixed", FIXED), ("now", NOW)): found[who] |= whole(bin) | at_rest(bin)
            found["now"] |= with_parts(NOW) | hard(NOW)
        for name, now in found["now"].items():
            was, rule = found["fixed"].get(name), RULES["exact"].get(name)
            if rule is None: unknown.append(name); continue
            allowed = rule["most"] if "most" in rule else was * rule["ratio"] + rule.get("plus", 0); step = accepted.get(name)
            verdict = "ok" if now <= allowed else "PAST ITS BUDGET"
            if verdict == "ok" and step is not None and now > step * RULES["step"] + rule.get("plus", 0): verdict = "WORSE THAN LAST TIME"
            why = grown(name, since[name], now, reasons) if name in since else ""
            if verdict == "ok" and why: verdict = why
            if verdict != "ok": bad.append(name)
            rows.append({"name": name, "fixed": was, "since": since.get(name), "last": step, "now": now, "ratio": now / was if was else None, "allowed": allowed, "verdict": verdict})
        print(f"{'exact':28}{'fixed':>14}{'phase one':>14}{'accepted':>14}{'now':>14}{'ratio':>9}{'allowed':>14}")
        for r in rows: print(f"{r['name']:28}{(format(r['fixed'], ',.0f') if r['fixed'] is not None else '-'):>14}{(format(r['since'], ',.0f') if r['since'] is not None else '-'):>14}{(format(r['last'], ',.0f') if r['last'] is not None else '-'):>14}{r['now']:>14,.0f}{(format(r['ratio'], '.4f') if r['ratio'] else '-'):>9}{r['allowed']:>14,.0f}  {'' if r['verdict'] == 'ok' else r['verdict']}")
    timed = []
    if o.timed or both:
        rng = random.Random(1); wide = {}
        a, b = pairs(150, turn_time); wide["turn_seconds"] = (a, b)
        a, b = pairs(60, start_time); wide["start_seconds"] = ([x[0] for x in a], [x[0] for x in b]); wide["first_answer_seconds"] = ([x[1] for x in a], [x[1] for x in b])
        a, b = pairs(150, reply_time); wide["reply_p50_seconds"] = ([x[0] for x in a], [x[0] for x in b]); wide["reply_p95_seconds"] = ([x[1] for x in a], [x[1] for x in b])
        print(f"\n{'timed':28}{'fixed ms':>14}{'now ms':>14}{'ratio':>9}  99% interval     allowed")
        for name, (a, b) in wide.items():
            mid, low, high = interval(a, b, rng); rule = RULES["timed"][name]; good = low <= rule["ratio"]
            # An interval on both sides of the budget says neither yes nor no, and is never called fine.
            unsettled = good and high > rule["ratio"]
            if not good: bad.append(name)
            timed.append({"name": name, "fixed_ms": statistics.median(a) * 1e3, "now_ms": statistics.median(b) * 1e3, "ratio": mid, "low": low, "high": high, "allowed": rule["ratio"], "verdict": "PAST ITS BUDGET" if not good else "not settled" if unsettled else "ok"})
            print(f"{name:28}{statistics.median(a) * 1e3:>14.3f}{statistics.median(b) * 1e3:>14.3f}{mid:>9.3f}  {low:.3f} to {high:.3f}  {rule['ratio']:.2f}  {'' if good else 'PAST ITS BUDGET'}")
    if unknown: print("\nThese have no budget yet: " + ", ".join(unknown)); bad += unknown
    if o.json: pathlib.Path(o.json).write_text(json.dumps({"fixed": RULES["fixed"], "commit": run("git", "-C", HERE, "rev-parse", "--short", "HEAD").stdout.strip(), "exact": rows, "without_budget": {n: found["now"][n] for n in unknown}, "timed": timed}, indent=1) + "\n")
    if o.accept:
        # A step up from last time is what --accept is for. A budget isn't: that takes an edit of budgets.json.
        past = [r["name"] for r in rows if r["verdict"] == "PAST ITS BUDGET"] + unknown
        if past: sys.exit("not accepted: " + ", ".join(past))
        bad = [b for b in bad if b not in {r["name"] for r in rows}]
        (GATE / "accepted.json").write_text(json.dumps({"why": o.accept, "when": time.strftime("%Y-%m-%d"), "numbers": {r["name"]: r["now"] for r in rows}}, indent=1) + "\n"); print("\naccepted")
    print("\n" + (f"{len(bad)} past the gate: {', '.join(bad)}" if bad else "nothing is past its budget" + (f", and this wasn't settled: {', '.join(open_)}" if (open_ := [t["name"] for t in timed if t["verdict"] == "not settled"]) else ""))); sys.exit(bool(bad))

if __name__ == "__main__": main()
