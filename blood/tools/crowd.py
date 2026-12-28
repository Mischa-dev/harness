#!/usr/bin/env python3
"""Many different agents in the installed program: crowd.py [AGENTS ...] [--out FILE] [--bin FOLDER].

tools/scale.py puts a million of the same agent into the test host, which has no broker and no folders. Here it is `harness` and
its broker, with a folder, settings, a character and a history for each agent, and they aren't the same:

    half       were only made, and nobody talked to them yet
    30 in 100  had five messages and noted one thing
    10 in 100  had 150 messages and noted ten
    10 in 100  had 20 messages, and have eight skills, a part and a program they may run

Every fifth of all has something due at the same minute. The population is made, stopped, started cold and left alone. Then 500
of them hear something at the same moment, all that is due falls due at once, and one agent is flooded while others wait for
their answers. Times are given for each kind apart, so nobody's wait hides in an average. The model answers at once and costs
nothing. The host sees messages come over one connection for each hundred agents. What goes to the model
is counted by the pretend model, from the bodies that it was sent. Every number is measured at its population."""
import argparse, json, os, pathlib, random, shutil, signal, statistics, subprocess, sys, tempfile, time
HERE = pathlib.Path(__file__).resolve().parent.parent; sys.path[:0] = [str(HERE / "full")]
KINDS = {"new": (50, 0, 0), "talked": (30, 5, 1), "long": (10, 150, 10), "skilled": (10, 20, 1)}
PART = 'part({ about: "Says which tide it is" })\ntool("tide", "Which tide it is", {}, () => "low", { reads: true })\n'
WORDS = "harbour boat gutter painter window barn kettle ladder bicycle orchard letter candle river stove blanket lantern".split()

def pct(xs):
    xs = sorted(xs); n = len(xs); return {"n": n} | ({"p50": xs[n // 2], "p95": xs[min(n - 1, int(n * .95))], "p99": xs[min(n - 1, int(n * .99))], "max": xs[-1]} if n else {})
def rounded(d): return {k: round(v, 2) if isinstance(v, float) else v for k, v in d.items()}
def about(pid, name): return open(f"/proc/{pid}/{name}").read()
def below(pid):
    out, new = [], [pid]
    while new:
        p = new.pop(); out.append(p)
        for t in os.listdir(f"/proc/{p}/task"): new += map(int, about(p, f"task/{t}/children").split())
    return out
def own_kb(pids): return sum(int(next(l.split()[1] for l in about(p, "smaps_rollup").splitlines() if l.startswith("Anonymous:"))) for p in pids)
def wakes(pids): return sum(int(l.split()[1]) for p in pids for t in os.listdir(f"/proc/{p}/task") for l in about(p, f"task/{t}/status").splitlines() if l.startswith("voluntary_ctxt"))
def used(pids): return sum(sum(map(int, about(p, "stat").rsplit(")", 1)[1].split()[11:13])) for p in pids) / os.sysconf("SC_CLK_TCK")
def on_disk(path): return sum(os.lstat(os.path.join(d, f)).st_blocks * 512 for d, _, fs in os.walk(path) for f in fs)

class Town:
    def __init__(self, bin, count):
        self.bin, self.count, self.rng = pathlib.Path(bin), count, random.Random(11); self.top = tempfile.mkdtemp(prefix="crowd-"); self.path = self.top + "/home"; self.env = {**os.environ, "HARNESS_HOME": self.path}
        self.fake = subprocess.Popen([self.bin / "fake", "0", "--log", self.top + "/asked"], stdout=subprocess.PIPE, text=True); port = self.fake.stdout.readline().strip().rsplit(":", 1)[1]
        subprocess.run([self.bin / "harness", "init", f"http://127.0.0.1:{port}", "pretend"], env=self.env, input="sk-pretend", text=True, stdout=subprocess.DEVNULL, check=True); self.host = None; self.people()
    def people(self):
        """Folders for all of them. `ada` stays as she is, and only shows what a new one looks like."""
        os.makedirs(self.path + "/parts", exist_ok=True); open(self.path + "/parts/tide.js", "w").write(PART); self.kind = {}
        # A line hears only the agent that it wrote to last, and those that it watches. So each line has agents of its own, by their names.
        self.lots = 1 + max(0, min(self.count, 5_000) // 100)
        kinds = [k for k, (share, _, _) in KINDS.items() for _ in range(share)]; self.rng.shuffle(kinds)
        for i in range(self.count):
            n, k = f"g{i % self.lots}-{i}", kinds[i % 100]; to = f"{self.path}/agents/{n}"; shutil.copytree(self.path + "/agents/ada", to); self.kind[n] = k; more = "gather 0\n"
            if k == "skilled":
                more += "run ls\npart tide any\n"
                for s in range(8): os.makedirs(f"{to}/skills/way{s}"); open(f"{to}/skills/way{s}/SKILL.md", "w").write(f"---\ndescription: what to do about a {WORDS[s]}\n---\n" + "Look at it twice before you begin. " * 40)
            with open(to + "/settings", "a") as f: f.write(more)
        self.names = list(self.kind)
    def start(self):
        from pretend import Client
        self.Client = Client; t = time.perf_counter(); self.host = subprocess.Popen([self.bin / "harness", "start"], env=self.env, stderr=open(self.top + "/log", "a"))
        while True:
            try: self.lines = [Client(self.path + "/harness.sock")]; break
            except OSError:
                if self.host.poll() is not None: raise RuntimeError(open(self.top + "/log").read()[-2000:])
                time.sleep(0.0005)
        took = (time.perf_counter() - t) * 1e3; self.lines += [Client(self.path + "/harness.sock") for _ in range(self.lots - 1)]
        for i, c in enumerate(self.lines): c.s.settimeout(300); c.send(watch=f"g{i}-")
        return took
    def stop(self):
        for c in self.lines: c.close()
        self.host.send_signal(signal.SIGTERM); self.host.wait(300); self.host = None
    def all_hear(self, who):
        """One message to each at the same moment. Answers how long each waited, by kind, and how long all of it took."""
        began, waits, by = {}, {k: [] for k in KINDS}, {}
        for n in who: by.setdefault(int(n[1:].split("-")[0]), []).append(n)
        start = time.perf_counter()
        for i, ns in by.items():
            for n in ns: began[n] = time.perf_counter(); self.lines[i].send(to=n, say=f"The {self.rng.choice(WORDS)} by the {self.rng.choice(WORDS)} is number {self.rng.randrange(10_000)}.")
        # Whoever is read later was answered earlier, so each line is read by a thread of its own.
        import threading
        def read(i, ns):
            left = set(ns)
            while left:
                m = self.lines[i].until("said"); now = time.perf_counter()
                if m["from"] in left: left.discard(m["from"]); waits[self.kind[m["from"]]].append((now - began[m["from"]]) * 1e3)
        readers = [threading.Thread(target=read, args=x) for x in by.items()]; [t.start() for t in readers]; [t.join() for t in readers]
        return waits, time.perf_counter() - start
    def grow(self):
        """Their histories, in rounds. Whoever talks more is in more of them."""
        most = max(m for _, m, _ in KINDS.values())
        for r in range(most):
            who = [n for n in self.names if KINDS[self.kind[n]][1] > r]
            for i in range(0, len(who), 1_000): self.all_hear(who[i:i + 1_000])
        c = self.lines[0]
        for n in self.names:
            for j in range(KINDS[self.kind[n]][2]): c.send(change="note", of=n, key=f"k{j}", text=f"The {self.rng.choice(WORDS)} is worth {j * 7} euros"); c.until("changed")
    def asked(self): return sum(1 for _ in open(self.top + "/asked")) if os.path.exists(self.top + "/asked") else 0
    def sent(self): return sum(int(l.rsplit(" ", 1)[1]) for l in open(self.top + "/asked"))
    def close(self):
        if self.host: self.host.kill(); self.host.wait()
        self.fake.kill(); self.fake.wait(); shutil.rmtree(self.top, ignore_errors=True)

def lived(bin, count):
    t = Town(bin, count); out = {"agents": count, "kinds": {k: sum(v == k for v in t.kind.values()) for k in KINDS}}
    try:
        began = time.perf_counter(); t.start(); t.grow(); out["made_s"] = time.perf_counter() - began
        # A minute that surely lies ahead, for all of them the same.
        t.stop(); out["disk_bytes_each"] = on_disk(t.path) / count; out["store_bytes_each"] = on_disk(t.path + "/store") / count
        out["start_ms"] = t.start(); time.sleep(3); pids = below(t.host.pid); out["programs"] = len(pids); out["rest_own_kb"] = own_kb(pids)
        a, u = wakes(pids), used(pids); time.sleep(10); out["wakes_in_10s"], out["processor_ms_in_10s"] = wakes(pids) - a, (used(pids) - u) * 1e3
        who = t.rng.sample(t.names, min(500, count)); b, u, w = t.sent(), used(pids), t.asked(); waits, took = t.all_hear(who); out["burst"] = {"messages": len(who), "bytes_to_the_model_each": (t.sent() - b) / len(who), "requests": t.asked() - w, "processor_ms_each": (used(pids) - u) * 1e3 / len(who), "s": took, "answers_a_second": len(who) / took, "ms": {k: rounded(pct(v)) for k, v in waits.items()}}
        out["again"] = {"s": (x := t.all_hear(who))[1], "ms": {k: rounded(pct(v)) for k, v in x[0].items()}}
        # One gets 300 messages, and fifty others one each.
        loud, others = who[0], who[1:51]; c = t.Client(t.path + "/harness.sock"); before = time.perf_counter()
        for i in range(300): c.send(to=loud, say=f"Number {i}. " + "Look at this. " * 20)
        waits, _ = t.all_hear(others); out["beside_a_flood_ms"] = rounded(pct([x for v in waits.values() for x in v])); c.close()
        # Everything due in one minute. The pretend model only says something and does nothing, so each is reminded once and asks again.
        due = t.names[::5]; now = time.time(); at = (int(now + len(due) / 2_000 + 20) // 60 + 1) * 60; words = time.strftime("%Y-%m-%d %H:%M", time.gmtime(at))
        for n in due: t.lines[0].send(change="plan", of=n, key="tide", text="Look at the tide", at=words); t.lines[0].until("changed")
        time.sleep(max(0, at - time.time() - 1)); n = t.asked(); seen = []; pids = below(t.host.pid); u = used(pids)
        while (k := t.asked() - n) < 2 * len(due) and time.time() < at + 600: seen.append((time.time() - at, k)); time.sleep(0.02)
        took = time.time() - at; out["due_at_once"] = {"agents": len(due), "asked": t.asked() - n, "first_s": next((s for s, k in seen if k), took), "half_s": next((s for s, k in seen if k >= len(due)), took), "all_s": took, "a_second": len(due) / took, "processor_s": used(pids) - u}
        time.sleep(3); out["after_own_kb"] = own_kb(below(t.host.pid)); out["errors"] = open(t.top + "/log").read()[-500:]
        return rounded(out)
    finally: t.close()

def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument("counts", nargs="*", type=int, default=[100, 1_000, 10_000]); p.add_argument("--out"); p.add_argument("--bin", default=str(HERE / "bin/small")); o = p.parse_args(); rows = []
    where = subprocess.run(["git", "-C", str(HERE), "describe", "--always", "--dirty"], capture_output=True, text=True).stdout.strip()
    for n in o.counts:
        load = os.getloadavg()[0]; rows.append(lived(o.bin, n) | {"load_before": load}); print(json.dumps(rows[-1], indent=1), flush=True)
        if o.out: pathlib.Path(o.out).write_text(json.dumps({"commit": where, "on": time.strftime("%Y-%m-%d"), "cores": os.cpu_count(), "rows": rows}, indent=1) + "\n")
if __name__ == "__main__": main()
