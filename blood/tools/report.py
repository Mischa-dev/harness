#!/usr/bin/env python3
"""Puts the results in docs/ into one page that needs nothing else: report.py [--out FILE].

It measures nothing. Numbers come from the result files, and a few from the journal, which are marked as such. A file that isn't
there leaves its part out."""
import argparse, json, pathlib, subprocess, time

HERE = pathlib.Path(__file__).resolve().parent.parent
a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
a.add_argument("--out", default=str(HERE / "docs/report.html"))
o = a.parse_args()

def read(name):
    p = HERE / "docs" / name
    return json.loads(p.read_text()) if p.exists() else None

def git(*c): return subprocess.run(["git", *c], cwd=HERE, capture_output=True, text=True).stdout.strip()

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
page = (HERE / "tools/report/page.html").read_text()
text = json.dumps(data, separators=(",", ":")).replace("</", "<\\/")
pathlib.Path(o.out).write_text(page.replace("/*PAGE*/", (HERE / "tools/report/page.js").read_text()).replace("/*DATA*/", text))
print(o.out)
