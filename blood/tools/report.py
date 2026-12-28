#!/usr/bin/env python3
"""Puts the results in docs/ into one page that needs nothing else: report.py [--out FILE].

It measures nothing. Numbers come from the result files, and a few from the journal, which are marked as such. A file that isn't
there leaves its part out."""
import argparse, json, pathlib, subprocess, time

HERE = pathlib.Path(__file__).resolve().parent.parent
a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
a.add_argument("--phase", action="store_true", help="phase two instead: costs against limits, what people want, proofs and the pilot, into docs/phase-two.html")
a.add_argument("--out")
o = a.parse_args()

def read(name):
    p = HERE / "docs" / name
    return json.loads(p.read_text()) if p.exists() else None

def git(*c): return subprocess.run(["git", *c], cwd=HERE, capture_output=True, text=True).stdout.strip()

def phase():
    """From what the gate, the matrix, the list of claims and the benchmark say of themselves."""
    gate, ledger = read("gate.json"), json.loads((HERE / "proofs/ledger.json").read_text())
    rows = json.loads((HERE / "parity/matrix.json").read_text())["rows"]
    return {"made": time.strftime("%Y-%m-%d"), "commit": git("rev-parse", "--short", "HEAD"), "fixed": "fbd3f19", "since": "42abb6d", "counted": gate["commit"], "gate": [{k: r[k] for k in ("name", "fixed", "since", "now", "allowed")} for r in gate["exact"]],
            "parity": [{"area": r["area"], "outcome": r["outcome"], "status": r["ours"]["status"], "limits": r["ours"]["limits"]} for r in rows], "ledger": {"subsystems": ledger["subsystems"], "found": ledger["found"], "claims": [{k: c[k] for k in ("subsystem", "method", "claim", "limits")} for c in ledger["claims"]]},
            "runs": [{"name": n, "count": r["counts"]["counted"], "ended": r["counts"]["ended"], "setups": r["setups"], "losses": [l for l in r["losses"] if "minimal" not in l], "found": [{k: c[k] for k in ("a", "b", "difference", "corrected interval", "verdict")} for c in r["comparisons"] if c.get("primary") and "minimal" not in (c["a"], c["b"])]}
                     for n in ("held-2", "pilot") if (f := HERE.parent / f"agent-bench/published/{n}/results.json").exists() for r in [json.loads(f.read_text())["results"]]]}

def put(data, script, out, title=None):
    page = (HERE / "tools/report/page.html").read_text()
    if title: page = page.replace("<title>Harness Blood: what it takes to keep an agent</title>", f"<title>{title}</title>")
    text = json.dumps(data, separators=(",", ":")).replace("</", "<\\/")
    pathlib.Path(out).write_text(page.replace("/*PAGE*/", (HERE / "tools/report" / script).read_text()).replace("/*DATA*/", text)); print(out)

if o.phase: put(phase(), "phase.js", o.out or HERE / "docs/phase-two.html", "Harness Blood: phase two"); raise SystemExit

def small(v):
    """Of the comparison, only what the page shows."""
    out = []
    for key, s in v["systems"].items():
        t, found, cold = s.get("turns", {}), s.get("search", {}), s.get("cold", {})
        out.append({"key": key, "title": s["title"], "commit": s.get("commit"), "installed": s["size"]["installed"], "answer": (t.get("answer") or {}).get("p50"), "memory": (t.get("memory_first") or {}).get("Pss"),
                    "request": t.get("request_bytes_mean"), "kept": t.get("kept_bytes_per_turn"), "search": found.get("p50"), "each": s.get("agents", {}).get("kb_per_agent"), "start": (cold.get("start_to_answer") or {}).get("p50")})
    return out

data = {"made": time.strftime("%Y-%m-%d"), "commit": git("rev-parse", "--short", "HEAD"), "speed": read("speed.json"), "scale": read("scale-1000000.json"), "minds": read("minds-final.json"), "luna": read("minds-final-luna.json"), "waiting": read("waiting.json"),
        "context": {s: c for s in ("dev", "held", "final") if (c := read(f"context-{s}.json"))}, "first": {"held": read("context-held-first.json"), "final": read("context-final-before.json")}}
if (v := read("versus.json")): data["versus"] = small(v)
put(data, "page.js", o.out or HERE / "docs/report.html")
