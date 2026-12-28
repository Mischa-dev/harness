#!/usr/bin/env python3
"""Measures the harness and the one it started from in the same way, taking turns: speed.py [--rounds N] [--out FILE].

Both are built for size, use the same pretend model that answers at once, the same disk and the same measuring
program, `full/measure.py`. They take turns, so a slow minute of the machine hits both. Every round's numbers are
kept. The middle of the rounds is given with the lowest and the highest of them.

Memory is given for the harness alone and with its broker, because both have to run. Run it on a quiet machine:
the load before each round is written down as well. The turns are timed on the disk and once more in memory, where
only the harness's own work is left."""
import argparse, json, os, pathlib, platform, statistics, subprocess, sys, tempfile, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import pinned

HERE = pathlib.Path(__file__).resolve().parent.parent
a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
a.add_argument("--rounds", type=int, default=5); a.add_argument("--out", default=str(HERE / "docs/speed.json"))
o = a.parse_args()
PROGRAMS = {"at the start": HERE / "bin/baseline/blood/bin/small", "now": HERE / "bin/small"}
for name, p in PROGRAMS.items():
    if not (p / "harness").exists(): sys.exit(f"{p} isn't built. `make baseline` and `make evaluate` do that.")

def run(*command, **more): return subprocess.run([str(c) for c in command], capture_output=True, text=True, check=True, **more).stdout

def loop(p, where=None):
    with tempfile.TemporaryDirectory(dir=where) as folder: return {(l := json.loads(x))["what"]: l for x in run(p / "bench", folder).splitlines() if x.strip()}

def look_up(p, messages):
    with tempfile.TemporaryDirectory() as folder: return [json.loads(l) for l in run(p / "bench", folder, "find", messages).splitlines()]

def use(p, count): return json.loads(run(sys.executable, HERE / "full/measure.py", count, env={**os.environ, "HARNESS_BIN": str(p), "SHORT": "1", "FAKE": str(PROGRAMS["at the start"] / "fake")}))

def numbers(p):
    out, l, m = {}, loop(p), loop(p, "/dev/shm")
    if p == PROGRAMS["now"]:
        for n in (10_000, 100_000, 1_000_000):
            rare, common = look_up(p, n)
            for what, found in (("", rare), ("_common_words", common)): out |= {f"search_{n}_messages{what}_{q}_us": found[f"{q}_us"] for q in ("p50", "p99")}
    for what, key in (("one turn with a tool call, 100 in a row", "loop_turn"), ("the next 1000", "loop_turn_later"), ("make a new agent", "new_agent"), ("open an agent with 1100 turns of history", "open_1100_turns"),
                      ("the first turn after a pause, with 1100 turns behind it", "first_turn_after_pause")):
        if what in l: out |= {f"{key}_{q}_us": l[what][f"{q}_us"] for q in ("p50", "p95", "p99")}
        if what in m: out |= {f"{key}_without_a_disk_{q}_us": m[what][f"{q}_us"] for q in ("p50", "p99")}
    one, many = use(p, 1), use(p, 1000)
    out |= {"start_ms": one["start_ms"], "start_to_answer_ms": one["start_to_answer_ms"], "burst_of_500_ms": many["burst_of_500_ms"], "idle_cpu_ms_in_10s": many["idle_cpu_ms_in_10s"]}
    out |= {f"answer_{q}_ms": one["reply_ms"][q] for q in ("p50", "p95", "p99")}
    for name, m in (("one agent", one), ("1000 agents", many)):
        h, b = m["idle_kb"], m["broker_idle_kb"]
        out |= {f"idle_kb, {name}, own, harness": h["RssAnon"], f"idle_kb, {name}, own, with broker": h["RssAnon"] + b["RssAnon"],
                f"idle_kb, {name}, with shared code, harness": h["Pss"], f"idle_kb, {name}, with shared code, with broker": h["Pss"] + b["Pss"], f"idle_kb, {name}, own, after a burst": m["settled_after_burst_kb"]["RssAnon"]}
    out["bytes_for_each_more_agent"] = round((many["idle_kb"]["RssAnon"] - one["idle_kb"]["RssAnon"]) * 1024 / 999)
    return out

def middle(xs):
    return {"median": statistics.median(xs), "from": min(xs), "to": max(xs), "rounds": xs}

def stolen():
    """Time that this machine wanted and others on the same host got, and all the time it used or wanted. In hundredths of a second."""
    v = list(map(int, open("/proc/stat").readline().split()[1:9])); return v[7], sum(v) - v[3] - v[4]
rounds, load, taken = {n: [] for n in PROGRAMS}, [], []
for i in range(o.rounds):
    for n in list(PROGRAMS)[:: 1 if i % 2 == 0 else -1]:
        load.append(os.getloadavg()[0]); t = time.time(); a = stolen(); rounds[n].append(numbers(PROGRAMS[n])); b = stolen(); taken.append(round(100 * (b[0] - a[0]) / max(1, b[1] - a[1]), 1)); print(f"  round {i + 1}, {n}: {time.time() - t:.0f} s", file=sys.stderr, flush=True)
out = {"when": time.strftime("%Y-%m-%d"), "machine": {"cores": os.cpu_count(), "kernel": platform.release(), "cpu": next((l.split(":")[1].strip() for l in open("/proc/cpuinfo") if l.startswith("model name")), "")},
       "compiler": run(pinned.home() / "blood", "--version").strip(), "commit": run("git", "rev-parse", "--short", "HEAD", cwd=HERE).strip(), "at_the_start": "3e3c400", "disk": run("findmnt", "-no", "FSTYPE,OPTIONS", "-T", tempfile.gettempdir()).strip(),
       "load_before_each": [round(x, 2) for x in load], "percent_taken_by_other_machines": taken, "bytes": {n: {f: (p / f).stat().st_size for f in ("tiny", "harness", "broker", "hook", "page") if (p / f).exists() and (n != "now" or f not in ("hook", "page"))} for n, p in PROGRAMS.items()},
       "numbers": {n: {k: middle([r[k] for r in rs]) for k in rs[0]} for n, rs in rounds.items()}}
pathlib.Path(o.out).write_text(json.dumps(out, indent=1) + "\n")
print(f"{'':52}{'at the start':>24}{'now':>24}")
for k in out["numbers"]["now"]:
    f = lambda n: (lambda m: f"{m['median']:g} ({m['from']:g}-{m['to']:g})" if m else "-")(out["numbers"][n].get(k))
    print(f"{k:52}{f('at the start'):>24}{f('now'):>24}")
