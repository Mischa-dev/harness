"""Rules that were written down before anything was run, and what came of them.

    python3 lab/judge.py seeds PLAN COMMIT        the seeds that this commit gives
    python3 lab/judge.py check PLAN ARMS MORE     do the programs and the families still have the digests in the plan?
    python3 lab/judge.py say PLAN NAME            what the plan asks, answered from results/lab/NAME

A plan is committed and pushed first. The seeds come from the digest of that commit, which nobody can choose, so they weren't known
when the programs were built."""
import hashlib, json, pathlib, sys
HERE = pathlib.Path(__file__).resolve().parent; sys.path[:0] = [str(HERE.parent), str(HERE)]
from agentbench import campaign, stats
import run


def seeds(plan, commit): return [int(hashlib.sha256(f"{commit}:{i}".encode()).hexdigest(), 16) % 1_000_000 + 1000 for i in range(plan["tasks of each family"])]
def digest(p): return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def check(plan, arms, more):
    wrong = [f"{a}: another program" for a, d in plan["programs"].items() if digest(pathlib.Path(arms[a]["bin"]) / "harness") != d]
    return wrong + [f"{n}: another file" for n, d in plan["files"].items() if digest(pathlib.Path(more) / n) != d] + [f"{p.name} is new" for p in pathlib.Path(more).glob("*.py") if p.name not in plan["files"]]


def say(plan, rows):
    rules = campaign.RULES() | plan["rules"]; rows = [r for r in rows if not r["void"]]; pick = lambda arm, f: {(r["task"], r["repeat"]): float(f(r)) for r in rows if r["arm"] == arm}; families = {r["task"]: r["family"] for r in rows}; out, ps = {}, {}
    measures = {"all right": lambda r: r["success"], "said done, and wasn't": lambda r: r["claim"] == "done" and not r["success"]}
    whole = {t for t in families if all((t, 0) in pick(a, lambda r: 1) for a in plan["arms"])}; print(f"{len(whole)} of {len(plan['families']) * plan['tasks of each family']} tasks were lived in every arm")
    for a in plan["arms"]: print(f"  {a:12}", *[f"{k}: {sum(v for (t, _), v in pick(a, f).items() if t in whole):.0f} of {len(whole)}." for k, f in measures.items()], f"${1000 * stats.mean(sum(c['dollars'] or 0 for c in r['calls']) for r in rows if r['arm'] == a):.2f} for 1,000,", f"{stats.quantile(sorted(r['seconds'] for r in rows if r['arm'] == a), .5):.1f} s")
    for q in plan["questions"]:
        a, b = q["arms"]; f = measures[q["measure"]]; x, y = ({k: v for k, v in pick(s, f).items() if k[0] in whole} for s in (a, b)); d = stats.differences(x, y); up, down = sum(v > 0 for v in d.values()), sum(v < 0 for v in d.values())
        name = f"{a} against {b}, {q['measure']}"; ps[name] = stats.flips(list(d.values())); out[name] = (stats.mean(d.values()), stats.interval(d), stats.interval(d, groups=families), up, down)
    # The first question stands alone, because it is what the whole run is for. The others share their error.
    first, *rest = ps; held = {first: ps[first], **stats.holm({n: ps[n] for n in rest})}
    for n, (m, i, g, up, down) in out.items(): print(f"{n}: {100 * m:+.1f} points ({100 * i[0]:+.1f} to {100 * i[1]:+.1f}, with whole families drawn {100 * g[0]:+.1f} to {100 * g[1]:+.1f}), {up} tasks more and {down} fewer, p = {ps[n]:.3f}, corrected {held[n]:.3f}: " + ("shown" if held[n] < rules["alpha"] else "not shown"))
    return out, held


def main(a):
    plan = json.loads(pathlib.Path(a[1]).read_text())
    if a[0] == "seeds": print(",".join(map(str, seeds(plan, a[2]))))
    elif a[0] == "check": w = check(plan, json.loads(pathlib.Path(a[2]).read_text()), a[3]); print("\n".join(w) or "as the plan has them"); return bool(w)
    elif a[0] == "say": say(plan, run.runs(HERE.parent / "results" / "lab" / a[2]))
    else: print(__doc__)


if __name__ == "__main__": sys.exit(main(sys.argv[1:] or ["help"]) or 0) if len(sys.argv) > 2 else print(__doc__)
