#!/usr/bin/env python3
"""What 0, 1, 10, 100 and 1,000 parts cost: parts.py [--json FILE] [--bin FOLDER] [COUNT ...].

The same parts are there in four ways, one after the other:

available   a file in parts/ that no agent has
off         an agent has it, and it is switched off
idle        it is on and has one tool, which nobody calls
active      it is on and says something at each turn

Apart from each other are finding them (the first turn after a start), what each further turn takes, the end, memory at rest, and what
goes to the model. Instructions are counted and not timed, so a busy machine changes nothing. Times are the middle of
five and are only as good as the machine is quiet; the load is in the answer.

`--check` ends with 1 if one that is off or that nobody has costs anything, or if each of 100 costs more than three times what each of 10
does. With 65 parts and more all of them were once read anew at each turn, a thousand times the work, and nothing said so."""
import argparse, json, os, pathlib, re, shutil, signal, statistics, subprocess, sys, tempfile, time
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import gate

IDLE = 'part({ about: "One tool that nobody calls" })\ntool("greet@", "Greets", { who: "string who" }, ({ who }) => "Hello " + who)\n'
ACTIVE = 'part({ about: "Says something at each turn" })\non("turn", t => "It is day @.")\n'
WAYS = {"available": (IDLE, None), "off": (IDLE, "off any"), "idle": (IDLE, "any"), "active": (ACTIVE, "any")}

def put(home, way, count):
    source, line = WAYS[way]; os.makedirs(home + "/parts", exist_ok=True)
    for i in range(count): pathlib.Path(f"{home}/parts/p{i}.js").write_text(source.replace("@", str(i)))
    if line and count:
        with open(home + "/agents/ada/settings", "a") as f: f.write("".join(f"\npart p{i} {line}" for i in range(count)) + "\n")

def counted(bin, way, count, turns):
    d = tempfile.mkdtemp()
    l = gate.Life(bin, ("valgrind", "--tool=callgrind", "--trace-children=yes", f"--callgrind-out-file={d}/%p"), flags=lambda home: put(home, way, count)); l.s.settimeout(900)
    for i in range(turns): l.ask(f"The painter comes on day {i}."); l.settle()
    asked = l.end(counted=True); t = sum(int(re.search(r"^(?:summary|totals): (\d+)", p.read_text(), re.M)[1]) for p in pathlib.Path(d).iterdir()); shutil.rmtree(d)
    return t, max((int(x.split()[1]) for x in asked.splitlines() if x.strip()), default=0)

def timed(bin, way, count):
    l = gate.Life(bin, flags=lambda home: put(home, way, count)); l.s.settimeout(300); out = {"start_ms": l.started * 1e3}
    t = time.perf_counter(); l.ask("hello"); out["first_turn_ms"] = (time.perf_counter() - t) * 1e3; took = []
    for i in range(10): t = time.perf_counter(); l.ask(f"hello {i}"); took.append((time.perf_counter() - t) * 1e3)
    out["turn_ms"] = statistics.median(took); time.sleep(2); pids = l.pids()
    out["rest_own_kb"] = sum(int(re.search(r"^Anonymous:\s+(\d+)", gate.about(p, "smaps_rollup"), re.M)[1]) for p in pids); out["programs"] = len(pids)
    wakes = lambda: sum(int(re.search(r"^voluntary_ctxt_switches:\s+(\d+)", gate.about(p, f"task/{t}/status"), re.M)[1]) for p in pids for t in os.listdir(f"/proc/{p}/task"))
    a = wakes(); time.sleep(5); out["wakeups_in_5s"] = wakes() - a
    l.s.close(); t = time.perf_counter(); l.host.send_signal(signal.SIGTERM); l.host.wait(120); out["stop_ms"] = (time.perf_counter() - t) * 1e3
    l.fake.kill(); l.fake.wait(); shutil.rmtree(l.top, ignore_errors=True); return out

def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("counts", nargs="*", type=int, default=[0, 1, 10, 100, 1000]); p.add_argument("--json"); p.add_argument("--bin", default=str(gate.NOW)); p.add_argument("--rounds", type=int, default=5); p.add_argument("--check", action="store_true")
    o = p.parse_args(); bin = pathlib.Path(o.bin).resolve(); rows = []
    print(f"{'':10}{'parts':>6}{'find Minstr':>13}{'turn Minstr':>13}{'request':>10}{'start ms':>10}{'first ms':>10}{'turn ms':>9}{'rest KB':>9}{'wakes':>7}{'stop ms':>9}")
    for count in o.counts:
        for way in ["none"] if count == 0 else WAYS:
            w = "available" if way == "none" else way; row = {"parts": count, "way": way}
            try:
                one, _ = counted(bin, w, count, 1); many, request = counted(bin, w, count, 4)
                row |= {"first_instructions": one, "turn_instructions": (many - one) / 3, "request_bytes": request}
                all = [timed(bin, w, count) for _ in range(o.rounds)]; row |= {k: statistics.median(r[k] for r in all) for k in all[0]}
                print(f"{way:10}{count:>6}{one / 1e6:>13.1f}{row['turn_instructions'] / 1e6:>13.2f}{request:>10}{row['start_ms']:>10.1f}{row['first_turn_ms']:>10.1f}{row['turn_ms']:>9.2f}{row['rest_own_kb']:>9.0f}{row['wakeups_in_5s']:>7.0f}{row['stop_ms']:>9.1f}", flush=True)
            except Exception as e: row["failed"] = f"{type(e).__name__}: {e}"; print(f"{way:10}{count:>6}  failed: {row['failed'][:200]}", flush=True)
            rows.append(row)
    if o.json: pathlib.Path(o.json).write_text(json.dumps({"commit": gate.run("git", "-C", gate.HERE, "rev-parse", "--short", "HEAD").stdout.strip(), "load": os.getloadavg(), "rows": rows}, indent=1) + "\n")
    bad = [f"{r['way']} {r['parts']}: {r['failed'][:80]}" for r in rows if "failed" in r]
    if o.check and not bad:
        turn = {(r["way"], r["parts"]): r["turn_instructions"] for r in rows}; none = turn["none", 0]
        # Counting how a turn overlaps with rest is chance, up to some 0.2 million.
        for way in ("available", "off"):
            if (over := turn[way, 100] - none) > 2_000_000: bad.append(f"100 that are {way} add {over:,.0f} to a turn")
        for way in ("idle", "active"):
            ten, hundred = ((turn[way, n] - none) / n for n in (10, 100))
            if hundred > 3 * max(ten, 100_000): bad.append(f"each of 100 that are {way} adds {hundred:,.0f} to a turn, and each of 10 adds {ten:,.0f}")
    if bad: print("\n" + "\n".join(bad))
    sys.exit(bool(bad))

if __name__ == "__main__": main()
