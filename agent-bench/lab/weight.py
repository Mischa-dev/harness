"""What each harness weighs: room on disk, memory, and the time it takes for itself. With a pretend model that answers at once, so
it is free, and everything that is left is the harness.

    python3 lab/weight.py --places places.json --times 5 --write      writes lab/weight.md and lab/found/weight.json"""
import argparse, json, os, pathlib, statistics, sys, threading, time
HERE = pathlib.Path(__file__).resolve().parent; sys.path[:0] = [str(HERE.parent)]
from agentbench import campaign, live, tasks
from agentbench.adapters import ADAPTERS
from agentbench.adapters.base import Wish
WAITS = {"harness": 0.4}      # our adapter listens that long for more after the last answer, which isn't the harness's doing
OURS = ("/bench/inside.py", "/bench/desk.py", "bwrap", "unshare")      # what belongs to the benchmark and not to the harness
NODE = "node"


def size(p):
    """Bytes of what lies there, each file once."""
    seen = {}
    for q in ([pathlib.Path(p)] if pathlib.Path(p).is_file() else pathlib.Path(p).rglob("*")):
        if q.is_file() and not q.is_symlink(): s = q.stat(); seen[s.st_dev, s.st_ino] = s.st_size
    return sum(seen.values())


def under(top):
    """All processes below this one."""
    kids = {}
    for d in os.listdir("/proc"):
        if d.isdigit():
            try: kids.setdefault(int(pathlib.Path("/proc", d, "stat").read_text().rpartition(")")[2].split()[1]), []).append(int(d))
            except OSError: pass
    out, todo = [], [top]
    while todo: k = kids.get(todo.pop(), []); out += k; todo += k
    return out


class Watch:
    """The most memory that its processes had together. What two of them share is counted once."""
    def __init__(self): self.most, self.over = 0, False; self.t = threading.Thread(target=self.look, daemon=True)
    def __enter__(self): self.t.start(); return self
    def __exit__(self, *_): self.over = True; self.t.join()
    def look(self):
        while not self.over:
            now = 0
            for p in under(os.getpid()):
                try:
                    c = pathlib.Path("/proc", str(p), "cmdline").read_bytes().decode(errors="replace").split("\0")[:3]
                    if any(c) and not set(c) & set(OURS): now += int(next(l for l in pathlib.Path("/proc", str(p), "smaps_rollup").read_text().splitlines() if l.startswith("Pss:")).split()[1])
                except (OSError, StopIteration): pass
            self.most = max(self.most, now); time.sleep(0.02)


def one(name, setup, places, format, model):
    spec = campaign.spec({"model": {"name": model, "effort": "low", "price": {"in": 1, "cached": .1, "written": 1.25, "out": .5}, "format": format}, "rules": campaign.RULES(), "track": "native"}); spec["limits"]["dollars"] = 1e9
    with Watch() as w: r = live.live({**setup, "track": "native"}, tasks.make("promises", 1), spec, places.get(setup["adapter"], {}), "right")
    if r["void"] or not r["success"]: return {"failed": str(r["void"] or r["troubles"])[:300]}
    said = [t for t, e in r["events"] if e == "message"]; answered = [t for t, e in r["events"] if e == "answer"]; calls = r["calls"]; model_ms = sum(c["ms"] or 0 for c in calls)
    return {"memory": w.most * 1024, "first": min(c["at"] for c in calls if c["at"] >= said[0]) - said[0], "own": (sum(b - a for a, b in zip(said, answered)) - model_ms / 1000) / len(said) - WAITS.get(setup["adapter"], 0), "requests": len(calls), "asked": calls[0]["bytes"], "messages": len(said), "stays": ADAPTERS[setup["adapter"]].stays}


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument("--places", required=True); p.add_argument("--times", type=int, default=5); p.add_argument("--format"); p.add_argument("--model", default="pretend"); p.add_argument("--only"); p.add_argument("--write", action="store_true"); o = p.parse_args()
    places = json.loads(pathlib.Path(o.places).read_text()); setups = {k: v for k, v in campaign.SETUPS()["setups"].items() if k in (o.only.split(",") if o.only else ("minimal", "harness", "pi", "claude-code", "codex", "opencode", "hermes", "openclaw"))}; out = {}
    for name, s in setups.items():
        cls = ADAPTERS[s["adapter"]]; w = Wish(places.get(s["adapter"], {}), s.get("options", {}), "native", "pretend", cls.formats[0], "low", 200000, 8192, {}, True, pathlib.Path("/tmp"), pathlib.Path("/tmp"), "", None)
        mounts = [m if isinstance(m, tuple) else (m, m) for m in cls(w).mounts()]; node = sum(size(a) for a, _ in mounts if pathlib.Path(a).name.startswith(NODE) and "modules" not in str(a)); runs = [one(name, s, places, o.format, o.model) for _ in range(o.times)]; good = [r for r in runs if "failed" not in r]
        out[name] = {"disk": sum(size(a) for a, _ in mounts), "of it node": node, "version": campaign.version(s["adapter"], places)[0], "times": len(good), **({k: statistics.median(r[k] for r in good) for k in good[0]} if good else {"failed": runs[0]["failed"]})}; print(name, json.dumps(out[name]), flush=True)
    if not o.write: return
    (HERE / "found" / "weight.json").write_text(json.dumps({"machine": {"cores": os.cpu_count(), "load": round(os.getloadavg()[0], 1), "day": time.strftime("%Y-%m-%d", time.gmtime())}, "setups": out}, indent=1) + "\n"); (HERE / "weight.md").write_text(page(out, o.times))


def page(out, times):
    mb = lambda n: f"{n / 1e6:.1f} MB" if n < 1e8 else f"{n / 1e6:.0f} MB"; ms = lambda s: f"{1000 * s:.0f} ms"; rows = []
    for n, r in out.items(): rows.append(f"| {n} | {(r['version'] or 'unknown').split(' Install')[0]} | {mb(r['disk'])} | " + (f"{mb(r['memory'])} | {ms(r['first'])} | {ms(r['own'])} | {r['asked'] / 1000:.1f} KB | {'yes' if r['stays'] else 'no'} |" if "memory" in r else "didn't run | | | | |"))
    return f"""# What each harness weighs

With a pretend model that answers at once. So whatever is left is the harness, and not a cent was paid. The task is a week of promises with a desk, {int(next(iter(out.values())).get('messages', 0))} messages. Medians of {times} runs, one after the other on one machine.

| | Version | On disk | Memory at most | Until it asks the model | Its own time for each message | First request | Goes on running |
| --- | --- | --- | --- | --- | --- | --- |
{chr(10).join(rows)}

- **On disk** is what the sandbox gets to see of it: its programs, and Node or Python where it needs one. The control is a page of Python, and the Python isn't counted for it.
- **Memory** is of all its processes together, and what they share is counted once. The programs of the benchmark aren't in it.
- **Its own time** is from the message to the answer, without the time in which the model had a request. The tools' work is in it.
- **First request** is what it tells the model before anything has happened: its instructions, its tools and the message.

**It is not a fair race for time.** Those that don't go on running are started anew for each message, which their makers document as the way from a script. Somebody who sits in front of one waits for its start only once. Harness goes on running, and its start isn't in the numbers. Our adapter listens 0.4 seconds longer after its last answer, and that is taken off. With a real model a message takes seconds, so nobody would feel most of this. What stays is how many fit on a small machine.

`python3 lab/weight.py --places places.json --write` measures it again. The raw numbers are in [found/weight.json](found/weight.json).
"""


if __name__ == "__main__": main()
