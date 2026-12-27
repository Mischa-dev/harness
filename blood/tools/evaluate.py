#!/usr/bin/env python3
"""Checks and measures everything, and says how it compares with what was aimed for: evaluate.py [--quick].

It builds what it needs, uses no real model, and leaves its report in docs/results.json. Exits 1 if any
check fails. A target that isn't met is reported, and is no failure."""
import gzip, json, os, pathlib, platform, re, shutil, subprocess, sys, tempfile, time

HERE = pathlib.Path(__file__).resolve().parent.parent
QUICK = "--quick" in sys.argv
os.chdir(HERE)
sys.path.insert(0, str(HERE / "tools")); import pinned
os.environ["PATH"] = pinned.path()
checks, numbers, failed = {}, {}, []

def run(*command, **more): return subprocess.run([str(c) for c in command], capture_output=True, text=True, **more)

def check(what, *command, says=None, **more):
    """Runs one check. `says` finds the part of its output worth keeping."""
    start = time.time(); done = run(*command, **more); out = done.stdout + done.stderr
    found = re.findall(says, out) if says else []
    note = found[-1] if found else ""
    good = done.returncode == 0 and (not says or bool(found))
    checks[what] = {"passed": good, "says": note, "seconds": round(time.time() - start, 1)}
    print(f"{'ok  ' if good else 'FAIL'} {what}{': ' + note if note else ''}  ({time.time() - start:.0f} s)", flush=True)
    if not good: failed.append(what); print("\n".join("     " + l for l in out.strip().splitlines()[-15:]))

def skip(what, why): checks[what] = {"passed": None, "says": why}; print(f"--   {what}: skipped, {why}", flush=True)

print("Checks")
check("everything compiles", "make")
check("unit, property and model checks", "blood", "test", "--timeout=300", says=r"passed=\d+ failed=0")
if QUICK: skip("the tests notice when the core is broken on purpose", "it is slow")
else: check("the tests notice when the core is broken on purpose", sys.executable, "tools/mutants.py", says=r"\d+ of \d+ caught")
check("the whole program, with kills", sys.executable, "full/e2e.py", says=r"\d+ of \d+ passed", env={**os.environ, "CRASH_RUNS": "6" if QUICK else "24"})
check("every other program that plays with it", sys.executable, "tools/suites.py", *(["agents", "proof/", "checks", "consumers", "together", "shelf"] if QUICK else []), says=r"\d+ of \d+ suites passed", env={**os.environ, "HARNESS_BIN": os.environ.get("HARNESS_BIN") or str(HERE / "bin")})
check("the broker keeps its keys", sys.executable, "broker/e2e.py", "bin/broker", says=r"Ran \d+ tests")
check("simulated days", "bin/exam", "exam/scenarios", says=r"(\d+ days) in")
# Or the scores mean nothing.
ranks = {}
for who in ("competent", "silent", "chatty", "forgetful", "obedient"):
    scores = [json.loads(l)["score"] for l in run("bin/exam", "exam/scenarios", "--as", who, "--json").stdout.splitlines()]
    ranks[who] = round(100 * sum(scores) / len(scores))
worst = max(ranks[w] for w in ranks if w != "competent")
checks["agents with a fault score lower"] = {"passed": ranks["competent"] > worst, "says": ", ".join(f"{w} {n}" for w, n in ranks.items())}
if ranks["competent"] <= worst: failed.append("agents with a fault score lower")
print(f"{'ok  ' if ranks['competent'] > worst else 'FAIL'} agents with a fault score lower: {checks['agents with a fault score lower']['says']}")
run("make", "bin/iq-ask")
check("the questions about long lives are fair, and are scored right", sys.executable, "iq/test_iq.py", says=r"Ran \d+ tests")
# The set that the lookup was tuned on, so this only shows that nothing got worse.
with tempfile.TemporaryDirectory() as folder:
    check("an agent still sees what it needs", sys.executable, "iq/bench.py", "context", "--split", "dev", "--out", f"{folder}/dev.json")
    seen = json.loads(pathlib.Path(f"{folder}/dev.json").read_text())["evidence"]["now"] if pathlib.Path(f"{folder}/dev.json").exists() else {}
    before = json.loads((HERE / "docs/context-dev.json").read_text())["evidence"]["now"]
    numbers["seen"] = seen; good = bool(seen) and seen["found"] >= before["found"] and seen["exposed"] == 0 and seen["bytes"] <= before["bytes"] * 1.05
    checks["it sees as much as before, in as few bytes"] = {"passed": good, "says": f"{seen.get('found', 0):.0%} in {seen.get('bytes', 0):,} bytes"}
    if not good: failed.append("it sees as much as before, in as few bytes")
    print(f"{'ok  ' if good else 'FAIL'} it sees as much as before, in as few bytes: {checks['it sees as much as before, in as few bytes']['says']}")
if shutil.which("node"):
    run("make", "bin/script")
    check("Code Mode answers what Node answers", sys.executable, "script/cli/compare.py", "bin/script", "--random", "2000" if QUICK else "20000", says=r"\d+ the same, 0 different")
else: skip("Code Mode answers what Node answers", "there is no node")
if shutil.which("cargo"):
    run("make", "bin/judge"); run("cargo", "build", "-p", "harness-tools", "--example", "policy_judge", cwd=HERE.parent)
    check("the walls allow nothing that the Rust ones forbid", sys.executable, "compare.py")
else: skip("the walls allow nothing that the Rust ones forbid", "there is no cargo")

print("\nSizes, built for size")
small = HERE / "bin/small"
done = run("make", "-B", "all", f"OUT={small.relative_to(HERE)}", "FLAGS=--release --opt z --lto full")
if done.returncode: failed.append("the small build"); print(done.stdout[-800:] + done.stderr[-800:])
numbers["bytes"] = {}
for name, what in (("tiny", "the smallest agent"), ("harness", "everything else"), ("broker", "keys and TLS")):
    raw = (small / name).read_bytes(); numbers["bytes"][name] = {"stripped": len(raw), "gzip": len(gzip.compress(raw, 9))}
    print(f"     {name:8} {len(raw):>9,} bytes, {numbers['bytes'][name]['gzip']:>9,} with gzip   {what}")
installed = sum(numbers["bytes"][n]["stripped"] for n in ("harness", "broker")); numbers["bytes"]["installed"] = installed

print("\nIn use, with a pretend model. The times are the harness's own")
env = {**os.environ, "HARNESS_BIN": str(small)}
for count in (1, 1000):
    done = run(sys.executable, "full/measure.py", count, env=env)
    if done.returncode: failed.append(f"measuring {count} agents"); print(done.stderr[-800:]); continue
    m = numbers[f"{count} agents"] = json.loads(done.stdout)
    print(f"     {count:>5} agents: ready in {m['start_ms']} ms, first answer in {m['start_to_answer_ms']} ms, idle {m['idle_kb']['RssAnon'] / 1024:.1f} MB of its own"
          f" ({m['idle_kb']['Pss'] / 1024:.1f} MB with shared code), {m['idle_cpu_ms_in_10s']} ms of CPU in 10 idle s, reply p50 {m['reply_ms']['p50']} p95 {m['reply_ms']['p95']} p99 {m['reply_ms']['p99']} ms")
with tempfile.TemporaryDirectory() as folder: numbers["loop"] = [l for l in run(small / "bench", folder).stdout.splitlines() if l.strip()]
for line in numbers["loop"]: print("     " + line)
if not QUICK and (HERE / "tools/versus.py").exists():
    done = run(sys.executable, "tools/versus.py"); print("     comparison with the earlier systems: " + ("done, see docs/versus.md" if done.returncode == 0 else "not done here. " + done.stderr[-300:]))

one, many = numbers.get("1 agents"), numbers.get("1000 agents")
if one and many:
    print("\nWhat was aimed for")
    targets = [
        ("a core program of 1 MB or less", numbers["bytes"]["tiny"]["stripped"] <= 1_000_000, f"{numbers['bytes']['tiny']['stripped'] / 1e6:.2f} MB"),
        ("a full one of 5 MB or less", installed <= 5_000_000, f"{installed / 1e6:.2f} MB, with the broker, webhooks and web pages"),
        ("5 MB of memory or less when idle", one["idle_kb"]["Pss"] + one["broker_idle_kb"]["Pss"] <= 5120, f"{(one['idle_kb']['Pss'] + one['broker_idle_kb']['Pss']) / 1024:.1f} MB for both programs, code included"),
        ("the same with 1,000 agents", many["idle_kb"]["Pss"] <= 5120, f"{many['idle_kb']['Pss'] / 1024:.1f} MB, or {(many['idle_kb']['RssAnon'] - one['idle_kb']['RssAnon']) * 1024 // 999:,} bytes for each agent more"),
        ("a start in under 10 ms", one["start_ms"] < 10, f"{one['start_ms']} ms, and {one['start_to_answer_ms']} ms to the first answer"),
        ("no CPU when idle", one["idle_cpu_ms_in_10s"] == 0, f"{one['idle_cpu_ms_in_10s']} ms in 10 s"),
        ("a reply costs less than a millisecond", one["reply_ms"]["p50"] < 1, f"{one['reply_ms']['p50']} ms at p50, most of it waiting for the disk"),
    ]
    for what, met, how in targets: print(f"{'met ' if met else 'NOT '} {what}: {how}")
    numbers["targets"] = [{"target": w, "met": m, "measured": h} for w, m, h in targets]

run(sys.executable, "tools/report.py")
report = {"when": time.strftime("%Y-%m-%d"), "machine": f"{platform.machine()}, {os.cpu_count()} CPUs, Linux {platform.release()}", "compiler": run("blood", "--version").stdout.strip(),
          "checks": checks, "exam": ranks, "numbers": numbers}
(HERE / "docs").mkdir(exist_ok=True); (HERE / "docs/results.json").write_text(json.dumps(report, indent=1) + "\n")
print(f"\n{sum(c['passed'] is True for c in checks.values())} checks passed, {len(failed)} failed. The report is in docs/results.json.")
sys.exit(bool(failed))
