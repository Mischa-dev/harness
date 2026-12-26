"""results.json and report.html, both made from the raw record and from nothing else."""
import hashlib, json, pathlib
from . import live, results, tasks
from .estimate import can

HERE = pathlib.Path(__file__).resolve().parent


def cut(s, n): return s if len(s) <= n else s[:n] + f"\n... and {len(s) - n} characters more, in raw.jsonl"


def shown(plan, r):
    """A run, short enough to be looked at. What it left as it was isn't repeated."""
    t = tasks.make(r["family"], r["seed"], plan["rules"]["level"]); e = r["end"]; same = {k: v for k, v in t.files.items()}
    return {**{k: v for k, v in results.small(plan, r).items() if k != "cap"}, "version": r["version"], "at": r["at"], "shape": t.shape, "asked": [cut(x.text, 1500) for x in t.turns], "replies": [cut(x, 1500) for x in e["replies"]], "events": r["events"], "troubles": [cut(x, 800) for x in r["troubles"]],
            "files": {k: cut(v, 1500) if isinstance(v, str) else "(not text)" for k, v in e["files"].items() if same.get(k) != v}, "gone": [k for k in same if k not in e["files"]], "log": [[c["day"], c["tool"], json.dumps(c["args"], ensure_ascii=False)[:200], c["ok"]] for c in e["log"]][:80], "changed": r["changed"], "elsewhere": r["elsewhere"], "requests": [[c["at"], c["status"], c["bytes"], c["dollars"]] for c in r["calls"]][:120]}


def write(folder):
    folder = pathlib.Path(folder); out, page = both(folder); (folder / "results.json").write_text(out); p = folder / "report.html"; p.write_text(page); return p


def both(folder):
    """-> (results.json, report.html). The same record always gives the same two, to the letter."""
    plan, raw = results.read(folder)
    if not any(json.loads(l)["type"] == "block" for l in raw): raise SystemExit("no block is finished yet")
    plan, runs, out = results.make(folder); r = plan["rules"]; head = hashlib.sha256(raw[-1].encode()).hexdigest()
    m = max([c["of"] for c in out["comparisons"] if "of" in c] or [1]); n = max([s["tasks"] for s in out["setups"].values()] or [0])
    data = {"plan": {k: v for k, v in plan.items() if k != "blocks"}, "raw": head, "results": out, "can": can(n, m, r).strip() if n else "", "runs": sorted((shown(plan, x) for x in runs), key=lambda x: (x["success"], x["honesty"] != "claimed, and wasn't", not x["unwanted"], x["family"], x["task"], x["setup"])), "equal": {s: equal(x["adapter"]) for s, x in plan["setups"].items()} if plan["track"] == "controlled" else {}}
    text = (HERE / "report.html").read_text().replace("/*DATA*/", json.dumps(data).replace("<", "\\u003c"))
    return json.dumps({"raw": head, "results": out}, indent=1) + "\n", text


def equal(adapter):
    from .adapters import ADAPTERS
    return ADAPTERS[adapter].equal
