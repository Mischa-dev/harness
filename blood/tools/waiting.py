#!/usr/bin/env python3
"""How many agents of the real program can wait for a model at once, and what that takes: waiting.py [--tls] [AGENTS ...].

Everything is as it is in use: `harness` and its `broker`, with a folder for each agent and TCP to the provider,
with TLS if you say so. Only the provider is pretend. It answers nobody until they are called off. Each step
says what both programs hold, and what the kernel holds for their sockets. Prints one JSON object."""
import importlib.util, json, os, pathlib, shutil, subprocess, sys, tempfile, time
HERE = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE / "full"))
from pretend import BIN, Client, KEY
TLS = "--tls" in sys.argv; COUNTS = [int(a) for a in sys.argv[1:] if a != "--tls"] or [100, 1000, 5000]

def held(pid):
    d = {k: int(v.split()[0]) for k, _, v in (l.partition(":") for l in open(f"/proc/{pid}/status")) if k in ("RssAnon", "Threads")}
    return {"own_kb": d["RssAnon"], "threads": d["Threads"], "open_files": len(os.listdir(f"/proc/{pid}/fd"))}
def kernel():
    m = dict(l.split(":") for l in open("/proc/meminfo")); return int(m["Slab"].split()[0])
def cpu(pid): f = open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split(); return (int(f[11]) + int(f[12])) * 1000 // os.sysconf("SC_CLK_TCK")

out = []
for count in COUNTS:
    base = tempfile.mkdtemp(prefix="waiting-"); home = base + "/home"; host = model = None
    env = {**os.environ, "HARNESS_HOME": home}; extra = []
    if TLS:
        spec = importlib.util.spec_from_file_location("broker_e2e", HERE / "broker/e2e.py"); e2e = importlib.util.module_from_spec(spec); spec.loader.exec_module(e2e)
        e2e.make_certificates(); extra = [e2e.path("good.pem"), e2e.path("good.key")]
    try:
        model = subprocess.Popen([sys.executable, HERE / "tools/slowmodel.py", base + "/model", "3600000", "tcp", *extra], stdout=subprocess.PIPE, text=True)
        port = model.stdout.readline().split()[1]
        subprocess.run([BIN + "/harness", "init", f"http{'s' if TLS else ''}://localhost:{port}", "pretend"], env=env, input=KEY, text=True, stdout=subprocess.DEVNULL, check=True)
        if TLS:
            f = pathlib.Path(home + "/broker.settings"); f.write_text(f"ca_file {e2e.path('ca.pem')}\n" + f.read_text())
        for i in range(1, count): shutil.copytree(home + "/agents/ada", f"{home}/agents/a{i}")
        names = ["ada"] + [f"a{i}" for i in range(1, count)]
        # The limit most systems start a program with.
        host = subprocess.Popen(["prlimit", "--nofile=1024:", BIN + "/harness", "start"], env=env); end = time.time() + 60
        while True:
            try: c = Client(home + "/harness.sock"); break
            except OSError: time.sleep(0.01); assert time.time() < end
        time.sleep(3); broker = int(subprocess.run(["pgrep", "-f", "broker child " + home], capture_output=True, text=True).stdout)
        before, slab = {"harness": held(host.pid), "broker": held(broker)}, kernel()
        waiting = lambda: int((open(base + "/model.n").read() or "0").split()[0])
        t = time.perf_counter()
        for n in names: c.send(to=n, say="hello")
        end = time.time() + 180
        while waiting() < count and time.time() < end: time.sleep(0.05)
        took = time.perf_counter() - t; time.sleep(3); spent = cpu(host.pid) + cpu(broker); time.sleep(3)
        now = {"harness": held(host.pid), "broker": held(broker)}
        r = {"agents": count, "tls": TLS, "waiting": waiting(), "ms_until_all_wait": round(took * 1000), "cpu_ms_in_3s": cpu(host.pid) + cpu(broker) - spent, **now,
             "kb_each": {k: round((now[k]["own_kb"] - before[k]["own_kb"]) / count, 2) for k in now}, "kernel_kb_each_with_the_pretend_provider": round((kernel() - slab) / count, 1)}
        t = time.perf_counter()
        for n in names: c.send(to=n, stop=True)
        end = time.time() + 120
        while waiting() > 0 and time.time() < end: time.sleep(0.05)
        r["ms_to_call_all_off"] = round((time.perf_counter() - t) * 1000); r["still_waiting"] = waiting()
        out.append(r); print(r, file=sys.stderr, flush=True)
    finally:
        if host: host.terminate(); host.wait()
        if model: model.kill(); model.wait()
        shutil.rmtree(base, ignore_errors=True)
        if TLS: shutil.rmtree(e2e.HERE, ignore_errors=True)
print(json.dumps(out, indent=1))
sys.exit(any(r["waiting"] != r["agents"] or r["still_waiting"] for r in out))
