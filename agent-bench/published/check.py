#!/usr/bin/env python3
"""Makes a published report again from its raw record, and judges every run in it once more: published/check.py [pilot ...]

It uses the benchmark as it was when that run was made, which lies beside the record as bench.tar.gz. Since then the tasks, the rules
or the judges may have changed, and the benchmark of today refuses to judge by them. Its digest has to be the one in `plan.json`.
Nothing here asks a model or needs a network. It ends with 1 if anything differs, down to a byte of the numbers."""
import json, pathlib, shutil, subprocess, sys, tarfile, tempfile
HERE = pathlib.Path(__file__).resolve().parent

def check(name):
    with tempfile.TemporaryDirectory(prefix="agent-bench-") as d:
        with tarfile.open(HERE / name / "bench.tar.gz") as t: t.extractall(d, filter="data")
        bench = pathlib.Path(d) / "agent-bench"; there = bench / "results" / name; there.mkdir(parents=True)
        for f in ("plan.json", "raw.jsonl"): shutil.copy(HERE / name / f, there)
        def run(*args): r = subprocess.run([sys.executable, "-B", bench / "bench", *args], capture_output=True, text=True); print("  " + (r.stdout + r.stderr).strip().replace("\n", "\n  ")); return r.returncode == 0
        lock = subprocess.run([sys.executable, "-B", "-c", "from agentbench import lock; print(lock.digest())"], cwd=bench, capture_output=True, text=True).stdout.strip(); meant = json.loads((there / "plan.json").read_text())["lock"]
        if lock != meant: print(f"  WRONG: this benchmark is {lock}, and the plan names {meant}"); return False
        fine = run("report", name) and run("verify", name)
        same = (there / "results.json").exists() and (there / "results.json").read_bytes() == (HERE / name / "results.json").read_bytes()
        print("  results.json is the published one, to the byte" if same else "  WRONG: results.json isn't the published one"); return fine and same

if __name__ == "__main__":
    names = sys.argv[1:] or sorted(p.parent.name for p in HERE.glob("*/plan.json")); bad = 0
    for n in names: print(n); bad += not check(n)
    sys.exit(bad > 0)
