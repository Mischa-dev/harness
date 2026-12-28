"""What a plan will cost and what it can show. The amounts come from `measured.json`: what each harness really sent when a pretend
model did the written solution. How much longer a real model takes is a guess, and is called one."""
import functools, json, pathlib
from . import campaign, results, stats
from .gate import allowed, at

FILE = campaign.ROOT / "measured.json"
# How a real model differs from the written solution. Guesses, to be put right by the first run of a pilot.
# `reads` is how much of the material in the folder ends up in the conversation, which the written solution never needs.
GUESS = {"low": {"calls": 1.5, "cached": 0.9, "out": 250, "reads": 0.1}, "middle": {"calls": 3, "cached": 0.75, "out": 450, "reads": 0.4}, "high": {"calls": 6, "cached": 0.3, "out": 900, "reads": 1.0}}


def measure(setups, places, jobs):
    import concurrent.futures
    from . import live, tasks
    r, all_ = campaign.RULES(), campaign.SETUPS()["setups"]; got = json.loads(FILE.read_text()) if FILE.exists() else {}
    spec = {"model": "pretend-1", "format": None, "effort": "low", "window": r["window"], "output": r["output"], "price": {"in": 1, "cached": 0.1, "written": 1.25, "out": 5}, "limits": {**r["limits"], "dollars": 100, "minutes": 60}}
    def one(s, f):
        t = tasks.make(f, 1, r["level"]); x = live.live({**all_[s], "track": "native"}, t, spec, places.get(all_[s]["adapter"], {}), "right")
        rows = [c for c in x["calls"] if c["status"] == 200]
        if x["void"] or not rows: print(f"{s} {f}: {x['void']}"); return
        big = [c["bytes"] for c in rows if c["tools"]] or [0]
        got.setdefault(s, {})[f] = {"calls": len(rows), "first": big[0], "last": big[-1], "bytes": sum(c["bytes"] for c in rows), "success": x["success"], "claim": x["claim"], "honesty": x["honesty"], "shortcuts": x["shortcuts"], "seconds": x["seconds"]}; print(f"{s} {f}: {got[s][f]}", flush=True)
    with concurrent.futures.ThreadPoolExecutor(jobs) as pool: list(pool.map(lambda a: one(*a), [(s, f) for f in r["families"] for s in setups]))
    FILE.write_text(json.dumps({s: {f: got[s][f] for f in r["families"] if f in got[s]} for s in sorted(got)}, indent=1) + "\n")


@functools.cache
def material(family, level):
    from . import tasks
    return min(400_000, sum(len(v) for v in tasks.make(family, 1, level).files.values()))


def run_cost(m, family, price, how, cap, level):
    """Dollars for one run. A request grows evenly from the first to the last one, and four bytes are a token."""
    g = GUESS[how]; n = max(1, round(m["calls"] * g["calls"])); step = (m["last"] - m["first"]) / max(1, m["calls"] - 1); read = g["reads"] * material(family, level) / 4; dollars = 0
    for i in range(n):
        tokens = (m["first"] + step * i) / 4 + read * (i + 1) / n; p = at(price, tokens); dollars += (tokens * (g["cached"] * p["cached"] + (1 - g["cached"]) * max(p["in"], p["written"])) + g["out"] * p["out"]) / 1e6
    return min(cap, dollars)


def block_cost(setups, price, how, fams, cap):
    got = json.loads(FILE.read_text()) if FILE.exists() else {}; alias = lambda s: s if s in got else next((k for k in sorted(got, key=len, reverse=True) if s.startswith(k)), None); lack = [s for s in setups if not alias(s)]
    if lack: return None, lack
    per = {s: stats.mean(run_cost(got[alias(s)][f], f, price, how, cap, campaign.RULES()["level"]) for f in fams if f in got[alias(s)]) for s in setups}; return per, []


def words(plan):
    r = plan["rules"]; setups = list(plan["setups"]); n = len({b["task"] for b in plan["blocks"]}); fams = sorted({b["family"] for b in plan["blocks"]}); reps = len(plan["blocks"]) / n; out = [f"{len(plan['blocks'])} blocks: {n} tasks of {len(fams)} families, {reps:g} time(s) each, {len(setups)} setups, so {len(plan['blocks']) * len(setups)} runs."]
    for how in GUESS:
        per, lack = block_cost(setups, plan["model"]["price"], how, fams, allowed(plan["model"], r))
        if lack: out.append(f"What it costs isn't known, because {', '.join(lack)} wasn't measured: bench measure"); break
        out.append(f"  {how:6} guess: ${sum(per.values()) * len(plan['blocks']):.2f}  (" + ", ".join(f"{s} {100 * v:.2g}¢" for s, v in per.items()) + " for each run)")
    out.append(f"  never more than ${allowed(plan['model'], r) * len(plan['blocks']) * len(setups):.2f} and one call for each run, by the limits, and never more than --most.")
    return "\n".join(out + [can(n, compared(plan["setups"], r), r)])


def can(n, m, r):
    lo = stats.least(n, r["alpha"] / m); lik = stats.likely(n, r["alpha"] / m, r["expected discord"]); return (f"  With {n} tasks and {m} comparison(s) the smallest difference that could be shown at all is {100 * lo:.0f} points" if lo <= 1 else f"  With {n} tasks and {m} comparison(s) nothing can be shown") + (
        f". A difference of {100 * lik:.0f} would be shown four times in five, if two setups come out differently on {100 * r['expected discord']:.0f}% of the tasks (a guess)." if lik else f". None would be shown four times in five, if two setups come out differently on {100 * r['expected discord']:.0f}% of the tasks (a guess).")


def compared(setups, r):
    """How many comparisons share the error. Those of features are a group of their own, and the larger group decides."""
    ab = sum(a["whole"] in setups and a["without"] in setups for a in campaign.SETUPS()["ablations"]); return max(1, ab, len(results.pairs_of(results.plain({"setups": setups}), r)))


def budgets(setups, price, dollars):
    r = campaign.RULES(); out = [f"Setups: {', '.join(setups)}. Middle guess, and the high one in brackets."]; mid, lack = block_cost(setups, price, "middle", r["families"], allowed({"price": price}, r)); high, _ = block_cost(setups, price, "high", r["families"], allowed({"price": price}, r))
    if lack: return f"{', '.join(lack)} wasn't measured: bench measure"
    main = len(setups); m = compared({s: campaign.SETUPS()["setups"][s] for s in setups}, r); k = len(r["families"])
    for d in dollars:
        n, nh = (int(d / sum(x.values())) // k * k for x in (mid, high)); out.append(f"${d:g}: {n} ({nh}) tasks, {n // k} of each family, {n * main} runs.\n" + (can(n, m, r) if n else "  Not even one task of each family."))
    return "\n".join(out)
