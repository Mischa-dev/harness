#!/usr/bin/env python3
"""Drives bin/trial over its socket and measures it: trial.py [AGENTS]. Prints one JSON object."""
import json, os, shutil, socket, statistics, subprocess, sys, tempfile, time

COUNT = int(sys.argv[1]) if len(sys.argv) > 1 else 1000
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def status(pid):
    want = {"RssAnon": 0, "RssFile": 0, "VmHWM": 0, "Threads": 0}
    for line in open(f"/proc/{pid}/status"):
        k, _, v = line.partition(":")
        if k in want: want[k] = int(v.split()[0])
    return want

def cpu_ms(pid):
    f = open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split()
    return (int(f[11]) + int(f[12])) * 1000 / os.sysconf("SC_CLK_TCK")

class Client:
    def __init__(self, path):
        self.s = socket.socket(socket.AF_UNIX); self.s.settimeout(20)
        end = time.time() + 20
        while True:
            try: self.s.connect(path); break
            except (FileNotFoundError, ConnectionRefusedError, BlockingIOError):
                if time.time() > end: raise
                time.sleep(0.0005)
        self.f = self.s.makefile("rb")
    def send(self, **k): self.s.sendall(json.dumps(k).encode() + b"\n")
    def until(self, key, within=None):
        while True:
            line = json.loads(self.f.readline())
            assert "trouble" not in line, line
            if key in line and (within is None or within in str(line[key])): return line

def pct(xs, p): xs = sorted(xs); return round(xs[min(len(xs) - 1, int(len(xs) * p))], 3)

root = tempfile.mkdtemp(prefix="trial-"); sock = root + "/s"
for i in range(COUNT): os.makedirs(f"{root}/agents/a{i}")
start = time.perf_counter()
p = subprocess.Popen([HERE + "/bin/trial", root, sock])
out = {"agents": COUNT}
try:
    c = Client(sock); c.send(agents=True)
    assert len(c.until("agents")["agents"]) == COUNT
    out["start_ms"] = round((time.perf_counter() - start) * 1000, 1)
    time.sleep(12); before = cpu_ms(p.pid); time.sleep(5)
    out["idle_cpu_ms_in_5s"] = cpu_ms(p.pid) - before
    out["idle_kb"] = status(p.pid)
    # One conversation.
    times = []
    for i in range(500):
        t = time.perf_counter(); c.send(to="a0", say=f"hello {i}"); c.until("words", f"hello {i}")
        times.append((time.perf_counter() - t) * 1000)
    out["reply_ms"] = {"p50": pct(times, .5), "p95": pct(times, .95), "p99": pct(times, .99)}
    # Everyone at once.
    clients = []
    n = min(COUNT, 500)
    t = time.perf_counter()
    for i in range(n):
        x = Client(sock); x.send(to=f"a{i}", say="burst"); clients.append(x)
    for x in clients: x.until("words", "burst")
    out["burst"] = {"agents": n, "ms": round((time.perf_counter() - t) * 1000, 1)}
    # Something urgent cuts a slow call short, and both messages are answered.
    c.send(to="a1", say="slow please"); time.sleep(0.2)
    t = time.perf_counter(); c.send(to="a1", say="quick"); c.until("words", "quick")
    out["interrupted_ms"] = round((time.perf_counter() - t) * 1000, 1)
    time.sleep(12); out["after_kb"] = status(p.pid)
    c.send(quit=True); p.wait(20); out["exit"] = p.returncode
finally:
    if p.poll() is None: p.kill()
    shutil.rmtree(root)
print(json.dumps(out))
