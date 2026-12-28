#!/usr/bin/env python3
"""Puts a real host to work for very many agents, and measures it from outside: scale.py [AGENTS] [--out FILE] [--quick].

The host is bin/trial: the same store, scheduler, loop and walls as `harness`, with a model that is made up and
costs nothing. There is no broker and no folder for each agent, and it may open as many files as the system allows.
Kills are of the program and not of the machine, so they say nothing about a power cut. Files that were read lately
are still in the system's memory, which isn't counted. Everything is in a new folder under $TMPDIR, which is removed. Every number is measured at the
population it is given for, and none is worked out from a smaller one.

It stops early, and says so, before the disk or the memory would run out."""
import collections, json, os, platform, random, re, resource, shutil, socket, statistics, subprocess, sys, tempfile, threading, time

args = [a for a in sys.argv[1:] if not a.startswith("--")]
MOST = int(args[0]) if args else 1_000_000
OUT = sys.argv[sys.argv.index("--out") + 1] if "--out" in sys.argv else None
if OUT in args: args.remove(OUT); MOST = int(args[0]) if args else 1_000_000
QUICK = "--quick" in sys.argv
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TRIAL = os.environ.get("TRIAL", HERE + "/bin/trial")
STAGES = [n for n in (1, 10, 100, 1_000, 10_000, 100_000, 250_000, 500_000, 1_000_000, 2_000_000, 4_000_000) if n < MOST] + [MOST]
rng = random.Random(7)
name = "clerk:{}".format
def mounted(where):
    """What the disk was told to do: with `nobarrier`, a flush doesn't empty the disk's own cache."""
    return subprocess.run(["findmnt", "-no", "FSTYPE,OPTIONS", "-T", where], capture_output=True, text=True).stdout.strip()
out = {"commit": subprocess.run(["git", "-C", HERE, "describe", "--always", "--dirty"], capture_output=True, text=True).stdout.strip(), "host": {"program": os.path.relpath(TRIAL, HERE), "bytes": os.path.getsize(TRIAL)}, "disk": mounted(tempfile.gettempdir()), "machine": {"cpu": next((l.split(":")[1].strip() for l in open("/proc/cpuinfo") if l.startswith("model name")), platform.machine()), "cores": os.cpu_count(),
       "kernel": platform.release(), "memory_mb": os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") >> 20}, "agents": MOST, "growth": [], "layers": [], "work": {}, "thinking": [], "waiting": []}

def say(text): print(text, flush=True)
def pct(xs):
    """Percentiles by the nearest rank, in ms. No percentile is given that the sample is too small for."""
    xs = sorted(xs); n = len(xs)
    if not n: return {"n": 0}
    d = {"n": n, "p50": xs[n // 2]}
    if n >= 20: d["p95"] = xs[min(n - 1, int(n * .95))]
    if n >= 100: d["p99"] = xs[min(n - 1, int(n * .99))]
    if n >= 1000: d["p999"] = xs[min(n - 1, int(n * .999))]
    d["max"] = xs[-1]
    return {k: round(v, 3) if k != "n" else v for k, v in d.items()}

class Host:
    """The program under test, and one connection that hears about every agent."""
    told = {}  # The key of the last answer of whoever was asked, also from before a restart.
    def __init__(self, root, at_once=16, on=None, model=None):
        self.root, self.path = root, root + "/s"
        start = time.perf_counter()
        self.p = subprocess.Popen([TRIAL, root, self.path, str(at_once), *([model] if model else [])])
        self.s = socket.socket(socket.AF_UNIX); end = time.time() + 120
        while True:
            try: self.s.connect(self.path); break
            except (FileNotFoundError, ConnectionRefusedError, BlockingIOError):
                if self.p.poll() is not None or time.time() > end: raise RuntimeError("the host didn't start")
                time.sleep(0.0002)
        self.ready_ms = (time.perf_counter() - start) * 1000
        self.on = on or (lambda who, what, line, at: None)
        self.answers = collections.deque(); self.more = threading.Condition(); self.lines = 0; self.cut = False
        self.t = threading.Thread(target=self.listen, daemon=True); self.t.start()
        self.do(watch="clerk:")
    def listen(self):
        rest = b""
        while True:
            try: got = self.s.recv(1 << 20)
            except OSError: got = b""
            if not got: self.cut = True; self.more.acquire(); self.more.notify_all(); self.more.release(); return
            at = time.perf_counter(); rest += got; lines = rest.split(b"\n"); rest = lines.pop(); self.lines += len(lines)
            for l in lines:
                # {"from":"clerk:5","said":"..."}
                who = l[9:l.index(b'"', 9)]
                if not who:
                    with self.more: self.answers.append(json.loads(l)); self.more.notify_all()
                    continue
                k = 12 + len(who); self.on(who, l[k - 0:l.index(b'"', k)], l, at)
    def send(self, **k): self.s.sendall(json.dumps(k, separators=(",", ":")).encode() + b"\n")
    def do(self, **k):
        """Something that has an answer of its own."""
        self.send(**k)
        with self.more:
            assert self.more.wait_for(lambda: self.answers or self.cut, 120) and self.answers, "the host hung up"
            return self.answers.popleft()
    def ask(self, who, text):
        """Says something to one agent, and how many ms its words took to come back."""
        got, box = threading.Event(), {}
        want = who.encode()
        def on(w, what, line, at):
            if w != want or what != b"said": return
            # Whoever was killed right after an answer tells it again, with the same key. That is no answer to this.
            key = json.loads(line).get("key")
            if key and Host.told.get(who) == key: return
            Host.told[who] = key; box["at"], box["line"] = at, line; got.set()
        self.on = on; start = time.perf_counter(); self.send(to=who, say=text)
        assert got.wait(60), f"{who} didn't answer"
        return (box["at"] - start) * 1000, json.loads(box["line"])["said"]
    def post(self, count, batches, wait=300):
        """Sends messages to many, batch by batch as they are answered. Answers how long all of it took and each agent's answers."""
        said, lock = collections.Counter(), threading.Condition()
        def on(w, what, line, at):
            if what == b"said":
                said[w] += 1
                if not on.n % 64 or on.n >= count - 1:
                    with lock: lock.notify_all()
                on.n += 1
        on.n = 0; self.on = on; start = time.perf_counter(); sent = 0
        for names, text in batches:
            with lock: assert lock.wait_for(lambda: sent - on.n < 20_000 or self.cut, wait) and not self.cut, "too slow"
            assert self.do(to=names, say=text)["sent"] == len(names); sent += len(names)
        with lock: lock.wait_for(lambda: on.n >= count or self.cut, wait)
        return time.perf_counter() - start, said
    def quiet(self):
        """Waits until nothing moves any more."""
        before = -1
        while before != (now := (self.lines, self.cpu())): before = now; time.sleep(1.2)
    def cpu(self):
        f = open(f"/proc/{self.p.pid}/stat").read().rsplit(")", 1)[1].split(); return (int(f[11]) + int(f[12])) * 1000 // os.sysconf("SC_CLK_TCK")
    def memory(self):
        kb = dict.fromkeys(("Rss", "Pss", "Anonymous", "Private_Dirty"), 0)
        for l in open(f"/proc/{self.p.pid}/smaps_rollup"):
            k, _, v = l.partition(":")
            if k in kb: kb[k] = int(v.split()[0])
        s = dict(l.split(":", 1) for l in open(f"/proc/{self.p.pid}/status") if ":" in l)
        return {"rss_kb": kb["Rss"], "pss_kb": kb["Pss"], "anon_kb": kb["Anonymous"], "peak_kb": int(s["VmHWM"].split()[0]), "threads": int(s["Threads"]), "fds": len(os.listdir(f"/proc/{self.p.pid}/fd"))}
    def end(self, kill=False):
        if kill: self.p.kill()
        else: self.send(quit=True)
        code = self.p.wait(120); self.s.close(); return code

def answered_in_log(root, who, words):
    """How often its log says that it answered these words."""
    told = subprocess.run([HERE + "/bin/exam", "replay", root + "/store", who], capture_output=True, text=True, timeout=120).stdout
    return len(re.findall(r"agent \(\d+\): [^\n]*" + re.escape(words), told))

def disk(root):
    n = apparent = blocks = 0
    for d, _, fs in os.walk(root):
        for f in fs:
            try: s = os.stat(os.path.join(d, f))
            except OSError: continue
            n += 1; apparent += s.st_size; blocks += s.st_blocks * 512
    return {"files": n, "bytes": apparent, "allocated": blocks}

def rested(h):
    h.quiet(); before = h.cpu(); time.sleep(2 if QUICK else 5)
    return {**h.memory(), "idle_cpu_ms": h.cpu() - before, "idle_s": 2 if QUICK else 5, "disk": disk(h.root)}

def wakes(h, count, known, n):
    """One after the other, each to an agent picked at random. The first few warm the program up and don't count."""
    for i in range(5): h.ask(name(rng.randrange(count)), "hi")
    return pct([h.ask(name(known[rng.randrange(len(known))] if known else rng.randrange(count)), "hello")[0] for _ in range(n)])

def room_for(bytes_, what):
    free = shutil.disk_usage(tempfile.gettempdir()).free
    if bytes_ * 1.5 > free: say(f"  stopping before {what}: it could need {bytes_ >> 20} MB of disk and {free >> 20} MB are free"); out["stopped"] = what; return False
    return True

root = tempfile.mkdtemp(prefix="scale-"); os.makedirs(root + "/agents/clerk")
h = None
try:
    say(f"A growing population of empty identities, up to {MOST:,}")
    h = Host(root); base = rested(h); out["empty_host"] = base; have = 0
    for n in STAGES:
        if not room_for(200 * n, f"{n:,} agents"): break
        start = time.perf_counter(); new = 0
        for i in range(have, n, 1000): new += h.do(new=[name(j) for j in range(i, min(n, i + 1000))])["new"]
        took = time.perf_counter() - start; assert new == n - have, (new, n - have)
        r = {"agents": n, "added": new, "register_us_each": round(took / new * 1e6, 2), **rested(h)}
        r["wake_ms"] = wakes(h, n, None, 100 if QUICK else 300)
        # A clean end, and then one with no warning.
        assert h.end() == 0; h = Host(root); r["start_ms"] = round(h.ready_ms, 2); r["first_reply_ms"] = round(h.ask(name(rng.randrange(n)), "hi")[0], 2)
        h.end(kill=True); h = Host(root); r["start_after_kill_ms"] = round(h.ready_ms, 2)
        assert "You said" in h.ask(name(n - 1), "hi")[1]
        h.quiet(); r["restarted"] = h.memory()
        r["bytes_each"] = {"anon": round((r["anon_kb"] - base["anon_kb"]) * 1024 / n, 1), "restarted_anon": round((r["restarted"]["anon_kb"] - base["anon_kb"]) * 1024 / n, 1), "disk": round((r["disk"]["bytes"] - base["disk"]["bytes"]) / n, 1)}
        out["growth"].append(r); have = n
        say(f"  {n:>9,}: {r['register_us_each']:>7} us each to add, {r['anon_kb'] / 1024:6.1f} MB own memory ({r['pss_kb'] / 1024:.1f} with shared), {r['bytes_each']['disk']:.0f} bytes of disk each, idle CPU {r['idle_cpu_ms']} ms in {r['idle_s']} s, "
            f"wake p50 {r['wake_ms']['p50']} p99 {r['wake_ms'].get('p99')} ms, start {r['start_ms']} ms, after a kill {r['start_after_kill_ms']} ms")
    N = have

    def layer(what, texts, sure=True):
        """Everyone does something, and afterwards the whole population is at rest with it."""
        global h
        count = N * len(texts)
        cpu = h.cpu(); took = 0; seen = None
        for text in texts:
            t, said = h.post(N, (([name(j) for j in range(i, min(N, i + 500))], text) for i in range(0, N, 500)))
            took += t; assert len(said) == N, (what, len(said)); seen = said
        r = {"layer": what, "agents": N, "turns": count, "turns_per_s": round(count / took), "cpu_us_per_turn": round((h.cpu() - cpu) * 1000 / count, 1), "answered": len(seen), **rested(h)}
        r["wake_ms"] = wakes(h, N, None, 100 if QUICK else 300)
        h.end(kill=True); h = Host(root); r["start_after_kill_ms"] = round(h.ready_ms, 2); h.quiet(); r["restarted"] = h.memory()
        r["bytes_each"] = {"anon": round((r["anon_kb"] - base["anon_kb"]) * 1024 / N, 1), "restarted_anon": round((r["restarted"]["anon_kb"] - base["anon_kb"]) * 1024 / N, 1), "disk": round(r["disk"]["bytes"] / N, 1)}
        out["layers"].append(r)
        say(f"  {what}: {r['turns_per_s']:,} turns/s, {r['cpu_us_per_turn']} us of CPU a turn, {r['anon_kb'] / 1024:.1f} MB own memory, {r['bytes_each']['disk']:.0f} bytes of disk each, wake p50 {r['wake_ms']['p50']} ms, start after a kill {r['start_after_kill_ms']} ms")

    say(f"The same {N:,} agents with more and more to them")
    if room_for(1500 * N, "a first turn for everyone"):
        layer("one turn done", ["hello"])
        if room_for(1500 * N, "state for everyone"): layer("state: a note about each", ["!note home warehouse seven"])
        if room_for(6000 * N, "histories for everyone"): layer("history: preferences, a schedule and talk", ["!note tea green, never black; !note tone short answers; !remind 400000 ask how the year went", "The delivery comes on Tuesdays, except in August.", "Thanks!"])
    # Each of these is only right if exactly this agent's life came back.
    sample = [rng.randrange(N) for _ in range(200)]
    for i in sample: h.ask(name(i), f"!note own number {i}")
    h.end(kill=True); h = Host(root)
    good = sum(h.ask(name(i), "!what own")[1].endswith(f"number {i}") for i in sample[::-1]); assert good == len(sample), good
    out["work"]["found_their_own_past_after_a_kill"] = good; say(f"  {good} of {len(sample)} picked at random knew what only they had been told, after a kill")

    W = out["work"]; say("At work")
    W["reply_same_agent_ms"] = pct([h.ask(name(3), "again")[0] for _ in range(200 if QUICK else 1000)]); say(f"  one conversation, warm: {W['reply_same_agent_ms']}")
    W["reply_random_agent_ms"] = pct([h.ask(name(rng.randrange(N)), "hello")[0] for _ in range(200 if QUICK else 1000)]); say(f"  a random agent each time, from rest: {W['reply_random_agent_ms']}")
    # Some with a long past.
    old = [N // 2 + i for i in range(min(8, N - N // 2))]; turns = 50 if QUICK else 300
    for i in range(turns): h.post(len(old), [([name(j) for j in old], f"Remark {i}: the {i}th box is in row {i % 17}.")])
    h.end(kill=True); h = Host(root)
    W["wake_long_history_ms"] = {"turns": turns, **pct([h.ask(name(j), "hello")[0] for j in old for _ in range(1)])}; say(f"  agents with {turns} turns behind them: {W['wake_long_history_ms']}")
    for size in [s for s in (100, 1_000, 10_000, 50_000) if s <= N]:
        who = [name(i) for i in rng.sample(range(N), size)]; first = {}
        took, said = h.post(size, ((who[i:i + 1000], "all hands") for i in range(0, size, 1000))); assert len(said) == size and max(said.values()) == 1
        W.setdefault("burst", []).append({"agents": size, "ms": round(took * 1000, 1), "per_s": round(size / took)}); say(f"  {size:,} woken at once: all answered in {took * 1000:.0f} ms, {size / took:,.0f} a second")
    # Work arrives when it wants to, however far behind the host is, and waiting counts from when it should have been sent.
    for rate in ((500,) if QUICK else (500, 2_000, 4_000)):
        span = 3 if QUICK else 10; due, done, lock = {}, [], threading.Lock(); asked = set()
        def on(w, what, line, at):
            if what == b"said":
                with lock:
                    if w in due: done.append((at - due.pop(w)) * 1000)
        h.on = on; start = time.perf_counter(); t = 0; sent = 0
        while t < span:
            t += rng.expovariate(rate); i = rng.randrange(N)
            if i in asked: continue
            asked.add(i)
            while (now := time.perf_counter() - start) < t: time.sleep(min(t - now, 0.001))
            with lock: due[name(i).encode()] = start + t
            h.send(to=name(i), say="ping"); sent += 1
        end = time.time() + 30
        while due and time.time() < end: time.sleep(0.01)
        W.setdefault("sustained", []).append({"per_s": rate, "seconds": span, "sent": sent, "unanswered": len(due), "ms": pct(done)}); say(f"  {rate} arrivals a second for {span} s: {pct(done)}, {len(due)} unanswered")
    # One that never stops talking, and what the others notice of it.
    stop = threading.Event(); hot = Host.__new__(Host); hs = socket.socket(socket.AF_UNIX); hs.connect(root + "/s"); sent = [0]
    def flood():
        while not stop.is_set():
            hs.sendall(b'{"to":"clerk:0","say":"more"}\n'); sent[0] += 1; time.sleep(0.0005)
    def drain():
        try:
            while hs.recv(1 << 20): pass
        except OSError: pass
    threading.Thread(target=drain, daemon=True).start(); f = threading.Thread(target=flood); f.start()
    W["beside_a_flood_ms"] = pct([h.ask(name(rng.randrange(1, N) if N > 1 else 0), "hello")[0] for _ in range(100 if QUICK else 300)]); stop.set(); f.join(); hs.close(); h.quiet()
    W["beside_a_flood_ms"]["flood"] = sent[0]; say(f"  a random agent while one other gets {sent[0]} messages: {W['beside_a_flood_ms']}")
    if N >= 100:
        # Letters between agents: each pair costs three turns, the last of them for the answer.
        k = min(5_000, N // 2); got, lock = set(), threading.Condition()
        def on(w, what, line, at):
            if what == b"said" and b"psst" in line:
                with lock: got.add(w); lock.notify_all()
        h.on = on; start = time.perf_counter(); 
        for i in range(k):
            h.send(to=name(i), say=f"!tell {name(N - 1 - i)} psst")
            if i % 500 == 499: h.do(watch="clerk:")
        with lock: assert lock.wait_for(lambda: len(got) == k, 120), (len(got), k)
        W["letters"] = {"pairs": k, "ms": round((time.perf_counter() - start) * 1000, 1)}; say(f"  {k:,} agents write to {k:,} others and get their answers: {W['letters']['ms']} ms")
        # Made and unmade.
        k = 200 if QUICK else 2_000; start = time.perf_counter()
        gone = threading.Semaphore(0); h.on = lambda w, what, line, at: gone.release() if what in (b"removed", b"trouble") else None
        h.do(new=[name(f"t{i}") for i in range(k)]); made = time.perf_counter()
        # The host lets 256 questions wait and refuses the next, so 200 are under way at once.
        for i in range(k):
            if i >= 200: assert gone.acquire(timeout=30)
            h.send(remove=name(f"t{i}"))
        for i in range(min(k, 200)): assert gone.acquire(timeout=30)
        W["churn"] = {"agents": k, "make_us_each": round((made - start) / k * 1e6, 1), "erase_us_each": round((time.perf_counter() - made) / k * 1e6, 1)}; say(f"  churn: {W['churn']}")
        # Reminders for the same minute.
        k = min(200 if QUICK else 10_000, N); who = [name(i) for i in rng.sample(range(N), k)]; when, late, lock = {}, [], threading.Condition()
        def on(w, what, line, at):
            if what == b"calling" and b"remind" in line: when[w] = at + 60
            elif what == b"words" and b"stand up" in line and w in when:
                with lock: late.append((at - when.pop(w)) * 1000); lock.notify_all()
        h.on = on
        for i in range(0, k, 1000): h.do(to=who[i:i + 1000], say="!remind 1 stand up")
        with lock: assert lock.wait_for(lambda: len(late) == k, 150), (len(late), k)
        W["reminders"] = {"agents": k, "late_ms": pct(late)}; say(f"  {k:,} reminders for the same minute: late by {W['reminders']['late_ms']}")
        # Killed in the middle of a burst. Nobody may be forgotten.
        k = min(5_000, N); who = [name(i) for i in rng.sample(range(N), k)]; said = collections.Counter(); count = lambda w, what, line, at: said.update([w]) if what == b"said" and b"survive" in line else None
        h.on = count
        for i in range(0, k, 1000): h.do(to=who[i:i + 1000], say="survive this")
        while len(said) < k // 3: time.sleep(0.0005)
        before = len(said); h.end(kill=True); h.t.join(5); before = len(said); start = time.perf_counter(); h = Host(root, on=count); end = time.time() + 60
        seen, moved = -1, time.time()
        while len(said) < k and time.time() < end and time.time() - moved < 5:
            if len(said) != seen: seen, moved = len(said), time.time()
            time.sleep(0.002)
        # What it said before anyone listened is in its log all the same, and only there.
        unheard = [w for w in who if w not in said and w.encode() not in said]; h.quiet()
        for w in unheard: said[w] += answered_in_log(root, w, "survive this")
        W["killed_in_a_burst"] = {"agents": k, "answered_before": before, "answered": len(said), "unheard_but_in_the_log": len(unheard), "answered_twice": sum(v > 1 for v in said.values()), "recovered_ms": round((time.perf_counter() - start) * 1000)}
        assert sum(v > 0 for v in said.values()) == k, len(said); say(f"  killed in the middle of {k:,} answers: {W['killed_in_a_burst']}")
        # Work for very many, and the host dies as soon as it has said that it has it.
        k = min(2_000 if QUICK else 100_000, N); who = [name(i) for i in rng.sample(range(N), k)]; said = collections.Counter()
        count = lambda w, what, line, at: said.update([w]) if what == b"said" and b"left over" in line else None
        h.on = count; start = time.perf_counter()
        for i in range(0, k, 10_000): h.do(to=who[i:i + 10_000], say="left over")
        handed = time.perf_counter() - start; h.end(kill=True); h.t.join(30); before = len(said); start = time.perf_counter(); h = Host(root, on=count); m = h.memory(); seen, moved = -1, time.time()
        while len(said) < k and time.time() - moved < 5:
            if len(said) != seen: seen, moved = len(said), time.time()
            time.sleep(0.002)
        took = time.perf_counter() - start; unheard = [w for w in who if w not in said and w.encode() not in said]; h.quiet()
        for w in unheard: said[w] += answered_in_log(root, w, "left over")
        W["outstanding"] = {"agents": k, "ms_to_hand_over": round(handed * 1000), "answered_before": before, "ready_ms": round(h.ready_ms, 2), "anon_kb_when_ready": m["anon_kb"], "all_answered_ms": round(took * 1000),
                            "answered": sum(v > 0 for v in said.values()), "unheard_but_in_the_log": len(unheard), "answered_twice": sum(v > 1 for v in said.values())}
        say(f"  {k:,} with work left when it was killed: {W['outstanding']}"); assert W["outstanding"]["answered"] == k
    h.quiet(); W["after_everything"] = {**h.memory(), "disk": disk(root)}
    h.end(); h = None

    say("Thinking at the same time, each with a thread of its own")
    for k in [k for k in (16, 250) if 2 * k <= N]:
        h = Host(root, at_once=k); before = h.memory(); moved, lock = set(), threading.Condition()
        start = time.perf_counter(); h.do(to=[name(i) for i in range(k)], say="!think 600000"); last = (0, start)
        # They are all at it once no more threads come.
        while time.perf_counter() - last[1] < 1:
            m = h.memory(); time.sleep(0.02)
            if m["threads"] > last[0]: last = (m["threads"], time.perf_counter())
        c = h.cpu(); time.sleep(2); m = h.memory()
        r = {"agents": k, "ms_to_wake_all": round((last[1] - start) * 1000), **m, "cpu_ms_in_2s": h.cpu() - c, "kb_each": round((m["anon_kb"] - before["anon_kb"]) / k, 1)}
        # They have every thread there is, so nobody else gets an answer until they are stopped.
        def on(w, what, line, at):
            if what == b"said":
                with lock: moved.add(w); lock.notify_all()
        h.on = on; h.do(to=[name(k + i) for i in range(k)], say="hello")
        with lock: assert not lock.wait_for(lambda: moved, 0.5), "there was a thread to spare"
        start = time.perf_counter()
        for i in range(k): h.send(to=name(i), stop=True)
        with lock: assert lock.wait_for(lambda: len(moved) >= k, 60), f"only {len(moved)} got a thread"
        r["ms_to_stop_all"] = round((time.perf_counter() - start) * 1000)
        out["thinking"].append(r); say(f"  {k:>6,}: {r['kb_each']} KB each, {r['threads']} threads, stopped and {k:,} others answered with their threads in {r['ms_to_stop_all']} ms"); h.end(kill=True); h = None

    say("Waiting for the answer of a model, each with a connection of its own")
    for k in [k for k in ((100, 1_000) if QUICK else (100, 1_000, 5_000, 15_000)) if k <= N]:
        pipe = root + "/model"; model = subprocess.Popen([sys.executable, HERE + "/tools/slowmodel.py", pipe, "600000"], stdout=subprocess.PIPE); model.stdout.readline()
        waiting = lambda: int((open(pipe + ".n").read() or "0 0").split()[0]) if os.path.exists(pipe + ".n") else 0
        try:
            h = Host(root, model=pipe); before = h.memory(); start = time.perf_counter()
            who = [name(i) for i in range(k)]; moved, lock = set(), threading.Condition()
            for i in range(0, k, 1000): h.do(to=who[i:i + 1000], say="hello")
            end = time.time() + 120
            while waiting() < k and time.time() < end: time.sleep(0.05)
            took = time.perf_counter() - start; h.quiet(); c = h.cpu(); time.sleep(2); m = h.memory(); fds = len(os.listdir(f"/proc/{h.p.pid}/fd"))
            r = {"agents": k, "waiting": waiting(), "ms_until_all_wait": round(took * 1000), **m, "fds": fds, "cpu_ms_in_2s": h.cpu() - c, "kb_each": round((m["anon_kb"] - before["anon_kb"]) / k, 2)}
            # The owner calls all of it off.
            start = time.perf_counter()
            for w in who: h.send(to=w, stop=True)
            end = time.time() + 60
            while waiting() > 0 and time.time() < end: time.sleep(0.02)
            r["ms_to_call_all_off"] = round((time.perf_counter() - start) * 1000); r["still_waiting"] = waiting()
            assert r["waiting"] == k and r["still_waiting"] == 0, r
            out["waiting"].append(r); say(f"  {k:>6,}: {r['kb_each']} KB each, {r['threads']} threads, {fds} open files, {r['cpu_ms_in_2s']} ms of CPU in 2 s, all called off within {r['ms_to_call_all_off']} ms")
            h.end(kill=True); h = None
        finally: model.kill(); model.wait()
finally:
    if h and h.p.poll() is None: h.p.kill(); h.p.wait()
    shutil.rmtree(root)
if OUT: json.dump(out, open(OUT, "w"), indent=1)
