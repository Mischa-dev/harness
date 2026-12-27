#!/usr/bin/env python3
"""Measures bin/harness with many agents and bin/fake as the model: measure.py [AGENTS]. Prints one
JSON object. Memory is for the harness alone; the broker's is given apart."""
import json, os, shutil, statistics, subprocess, sys, tempfile, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pretend import BIN, Client, KEY

COUNT = int(sys.argv[1]) if len(sys.argv) > 1 else 1000
base = tempfile.mkdtemp(prefix="measure-"); path = base + "/home"
env = {**os.environ, "HARNESS_HOME": path}

def memory(pid):
    keep = ("RssAnon", "RssFile", "VmHWM", "Threads")
    return {k: int(v.split()[0]) for k, _, v in (l.partition(":") for l in open(f"/proc/{pid}/status")) if k in keep}
def pss(pid): return next(int(l.split()[1]) for l in open(f"/proc/{pid}/smaps_rollup") if l.startswith("Pss:"))
def cpu(pid):
    f = open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split(); return (int(f[11]) + int(f[12])) * 1000 // os.sysconf("SC_CLK_TCK")
def pct(xs): xs = sorted(xs); return {p: round(xs[min(len(xs) - 1, int(len(xs) * q))] * 1000, 2) for p, q in (("p50", .5), ("p95", .95), ("p99", .99))}

# When two versions are compared, both get the same pretend model.
fake = subprocess.Popen([os.environ.get("FAKE") or BIN + "/fake", "0"], stdout=subprocess.PIPE, text=True)
port = fake.stdout.readline().strip().rsplit(":", 1)[1]
subprocess.run([BIN + "/harness", "init", f"http://127.0.0.1:{port}", "pretend"], env=env, input=KEY, text=True, stdout=subprocess.DEVNULL, check=True)
for i in range(1, COUNT): shutil.copytree(path + "/agents/ada", f"{path}/agents/a{i}")
names = ["ada"] + [f"a{i}" for i in range(1, COUNT)]
out, host = {"agents": COUNT}, None
try:
    # From nothing to an answer, with both programs starting. Settings that were written less than 100 ms ago are left alone until then, as
    # somebody may still be at them, and a home that was made a moment ago would only show that. gate.py waits in the same way.
    time.sleep(max(0, 0.15 - (time.time() - max(os.stat(os.path.join(d, f)).st_mtime for d, _, fs in os.walk(path) for f in fs))))
    t = time.perf_counter(); host = subprocess.Popen([BIN + "/harness", "start"], env=env)
    while True:
        try: c = Client(path + "/harness.sock"); break
        except OSError: time.sleep(0.0002)
    out["start_ms"] = round((time.perf_counter() - t) * 1000, 1)
    c.ask("hello"); out["start_to_answer_ms"] = round((time.perf_counter() - t) * 1000, 1)
    time.sleep(8); out["idle_kb"] = {**memory(host.pid), "Pss": pss(host.pid)}
    broker = int(subprocess.run(["pgrep", "-f", "broker child " + path], capture_output=True, text=True).stdout)
    out["broker_idle_kb"] = {**memory(broker), "Pss": pss(broker)}
    before = cpu(host.pid) + cpu(broker); time.sleep(10); out["idle_cpu_ms_in_10s"] = cpu(host.pid) + cpu(broker) - before
    took = []
    for i in range(500): t = time.perf_counter(); c.ask(f"hello {i}"); took.append(time.perf_counter() - t)
    out["reply_ms"] = pct(took)
    many = [(n, Client(path + "/harness.sock")) for n in names[:500]]
    t = time.perf_counter()
    for n, k in many: k.send(to=n, say="hello")
    for n, k in many: k.until("said")
    out[f"burst_of_{len(many)}_ms"] = round((time.perf_counter() - t) * 1000, 1)
    out["after_burst_kb"] = memory(host.pid)
    # Everyone's history is in one folder. Before that, each agent had logs of its own.
    if COUNT == 1:
        size = sum(os.path.getsize(os.path.join(d, f)) for top in ("/store", "/agents/ada") for d, _, fs in os.walk(path + top) for f in fs if f.endswith(".log"))
        out["log_bytes_per_turn_after_501"] = size // 501
    time.sleep(2); out["settled_after_burst_kb"] = {**memory(host.pid), "Pss": pss(host.pid)}
    # A long life: what one agent costs after thousands of turns, and whether that ever stops growing.
    out["long_life"] = []
    for part in range(0 if "SHORT" in os.environ else 4):
        before = cpu(host.pid)
        for i in range(2000): c.ask("hello again")
        spent = cpu(host.pid) - before; time.sleep(2)
        out["long_life"].append({"turns": 501 + (part + 1) * 2000, "Pss": pss(host.pid), "cpu_us_per_turn": spent * 1000 // 2000})
finally:
    if host: host.terminate()
    fake.terminate(); shutil.rmtree(base)
print(json.dumps(out, indent=1))
