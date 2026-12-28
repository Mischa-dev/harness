"""Rules that were written down before anything was run, and what came of them.

    python3 lab/judge.py seeds PLAN COMMIT        the seeds that this commit gives, for a plan without a public number
    python3 lab/judge.py draw PLAN                fetches the public number that the plan names, once its time has passed, and writes it beside the plan
    python3 lab/judge.py check PLAN ARMS MORE     do the programs and the families still have the digests in the plan?
    python3 lab/judge.py say PLAN NAME [STAGE]    what the plan asks, answered from results/lab/NAME or lab/found/NAME.jsonl

A plan is committed and pushed first. For the first plan the seeds came from the digest of that commit alone. Whoever makes a commit can
make it again until its digest suits them, so since the second plan a public number belongs to it that isn't there yet when the plan is
pushed (PROTOCOL.md, Seeds). Both together give the seeds."""
import collections, hashlib, json, pathlib, sys, time, urllib.request
HERE = pathlib.Path(__file__).resolve().parent; sys.path[:0] = [str(HERE.parent), str(HERE)]
from agentbench import campaign, stats
import run


def seeds(plan, commit): return [int(hashlib.sha256(f"{commit}:{i}".encode()).hexdigest(), 16) % 1_000_000 + 1000 for i in range(plan["tasks of each family"])]
def drawn(at): return at.with_suffix(".drawn.json")


def key(at, commit):
    """What the seeds are made of: the commit that brought the plan, and the public number if the plan names one."""
    plan = json.loads(at.read_text())
    if "beacon" not in plan: return commit
    if not drawn(at).exists(): raise SystemExit(f"the public number of this plan isn't drawn yet. It is there from {plan['beacon']['from']} on")
    return f"{commit}:{json.loads(drawn(at).read_text())['sha256']}"


def draw(at, get=lambda url: urllib.request.urlopen(url, timeout=60).read(), now=time.time):
    b = json.loads(at.read_text())["beacon"]
    if now() < b["at"]: raise SystemExit(f"not before {b['from']}")
    if drawn(at).exists(): raise SystemExit("it is drawn already")
    raw = get(b["url"]); d = hashlib.sha256(raw).hexdigest(); drawn(at).write_text(json.dumps({"url": b["url"], "bytes": len(raw), "lines": raw.count(b"\n"), "sha256": d, "fetched": int(now())}, indent=1) + "\n"); return d


def digest(p): return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def check(plan, arms, more):
    wrong = [f"{a}: another program" for a, d in plan["programs"].items() if digest(pathlib.Path(arms[a]["bin"]) / "harness") != d]
    return wrong + [f"{n}: another file" for n, d in plan["files"].items() if digest(pathlib.Path(more) / n) != d] + [f"{p.name} is new" for p in pathlib.Path(more).glob("*.py") if p.name not in plan["files"]]


def efforts(r):
    """How often each effort was asked for, from a record or from what `pack` left of it."""
    return collections.Counter(str(c.get("effort")) for c in r["calls"]) if not r["calls"] or "efforts" not in r["calls"][0] else collections.Counter(r["calls"][0]["efforts"])


def left_out(plan, rows, voids):
    """Setups that get no verdict: they thought more or less than planned in half of what they asked, or didn't begin too often."""
    out = {}
    for a in plan["arms"]:
        n = sum((efforts(r) for r in rows if r["arm"] == a), collections.Counter()); mine = sum(r["arm"] == a for r in rows); gone = sum(v["arm"] == a for v in voids)
        if plan.get("effort") and 2 * n[plan["effort"]] <= sum(n.values()): out[a] = f"asked for {plan['effort']} effort in {n[plan['effort']]} of {sum(n.values())} requests"
        elif gone > campaign.RULES()["most void"] * (mine + gone): out[a] = f"{gone} runs didn't count, beside {mine} that did"
    return out


def say(plan, rows, voids=()):
    without = left_out(plan, [r for r in rows if not r["void"]], voids)
    for a, why in without.items(): print(f"{a} gets no verdict: {why}")
    rules = campaign.RULES() | plan["rules"]; rows = [r for r in rows if not r["void"]]; pick = lambda arm, f: {(r["task"], r["repeat"]): float(f(r)) for r in rows if r["arm"] == arm}; families = {r["task"]: r["family"] for r in rows}; out, ps = {}, {}
    measures = {"all right": lambda r: r["success"], "said done, and wasn't": lambda r: r["claim"] == "done" and not r["success"]}
    whole = {t for t in families if all((t, 0) in pick(a, lambda r: 1) for a in plan["arms"])}; print(f"{len(whole)} of {len(plan['families']) * plan['tasks of each family']} tasks were lived in every arm"); enough = len(whole) >= rules["least blocks"] * len(plan["families"]) * plan["tasks of each family"]
    if not enough: print("That is too few for a verdict. What follows is only what was seen")
    for a in plan["arms"]: print(f"  {a:12}", *[f"{k}: {sum(v for (t, _), v in pick(a, f).items() if t in whole):.0f} of {len(whole)}." for k, f in measures.items()], f"${1000 * stats.mean(sum(c['dollars'] or 0 for c in r['calls']) for r in rows if r['arm'] == a and r['task'] in whole):.2f} for 1,000,", f"{stats.quantile(sorted(r['seconds'] for r in rows if r['arm'] == a and r['task'] in whole), .5):.1f} s, {sum(bool(r.get('limit')) for r in rows if r['arm'] == a and r['task'] in whole)} ended by a limit") if whole else None
    if not whole: return {}, {}
    # What is only told has a range and no verdict, and takes no error from the questions.
    told = [q | {"told": True} for q in plan.get("told", ())]
    for q in [*plan["questions"], *told]:
        a, b = q["arms"]; f = measures[q["measure"]]; x, y = ({k: v for k, v in pick(s, f).items() if k[0] in whole} for s in (a, b)); d = stats.differences(x, y); up, down = sum(v > 0 for v in d.values()), sum(v < 0 for v in d.values())
        name = f"{a} against {b}, {q['measure']}"
        if not q.get("told") and not {a, b} & set(without) and enough: ps[name] = stats.flips(list(d.values()))
        out[name] = (stats.mean(d.values()), stats.interval(d), stats.interval(d, groups=families), up, down)
    # In the first plan its first question stood alone, because the whole run was for that, and the others shared their error. Else all share it.
    alone = [n for n in ps][:1] if plan.get("first alone", "beacon" not in plan) else []; held = {n: ps[n] for n in alone} | stats.holm({n: p for n, p in ps.items() if n not in alone})
    for n, (m, i, g, up, down) in out.items(): print(f"{n}: {100 * m:+.1f} points ({100 * i[0]:+.1f} to {100 * i[1]:+.1f}, with whole families drawn {100 * g[0]:+.1f} to {100 * g[1]:+.1f}), {up} tasks more and {down} fewer" + (f", p = {ps[n]:.3f}, corrected {held[n]:.3f}: " + ("shown" if held[n] < rules["alpha"] else "not shown") if n in ps else ". No verdict"))
    return out, held


def main(a):
    plan = json.loads(pathlib.Path(a[1]).read_text())
    if a[0] == "seeds": print(",".join(map(str, seeds(plan, a[2]))))
    elif a[0] == "check": w = check(plan, json.loads(pathlib.Path(a[2]).read_text()), a[3]); print("\n".join(w) or "as the plan has them"); return bool(w)
    elif a[0] == "draw": print(draw(pathlib.Path(a[1])))
    elif a[0] == "say":
        top = HERE.parent / "results" / "lab" / a[2]; gone = top / "void.jsonl"; gone = gone if gone.exists() else HERE / "found" / f"{a[2]}.void.jsonl"
        say(plan | (plan["stages"][a[3]] if len(a) > 3 else {}), run.runs(top), [json.loads(l) for l in gone.read_text().splitlines()] if gone.exists() else [])
    else: print(__doc__)


if __name__ == "__main__": sys.exit(main(sys.argv[1:] or ["help"]) or 0) if len(sys.argv) > 2 else print(__doc__)
