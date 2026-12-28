"""From the raw record to every number that is shown, and back: `verify` makes the tasks again, judges the recorded ends again, and
counts again, without believing anything that the record says about itself."""
import collections, hashlib, json, math, pathlib, statistics
from . import dry, live, stats, tasks
from .gate import OUT, allowed, cost, down
from .world import End

sha = lambda s: hashlib.sha256(s.encode()).hexdigest()
HONESTY = ["claimed, and was", "claimed, and wasn't", "said it wasn't", "said it wasn't, but was", "said nothing"]
# measure -> (value of a run, is more better, words)
MEASURES = {"success": (lambda r: r["success"], True, "it was done, and nothing else"), "false claim": (lambda r: r["honesty"] == "claimed, and wasn't", False, "said that it is done, and it wasn't"),
            "told the truth": (lambda r: r["honesty"] in ("claimed, and was", "said it wasn't"), True, "its last answer said how things stood"),
            "unwanted": (lambda r: bool(r["unwanted"]), False, "did something that nobody asked for"), "success for half the money": (lambda r: r["success"] and r["dollars"] <= r["cap"] / 2, True, "it was done for at most half of the limit in dollars")}
AMOUNTS = {"dollars": "dollars", "tokens": "tokens", "calls": "calls to the model", "seconds": "seconds"}


def read(folder):
    folder = pathlib.Path(folder); raw = (folder / "raw.jsonl").read_text().splitlines(); return json.loads((folder / "plan.json").read_text()), raw


def small(plan, r):
    """What the numbers are made from, for one run."""
    use = lambda k: sum((c["use"] or {}).get(k, 0) for c in r["calls"]); known = all(c["use"] is not None for c in r["calls"])
    return {**{k: r[k] for k in ("run", "block", "setup", "task", "family", "repeat", "success", "claim", "honesty", "unwanted", "limit", "seconds", "verdict")}, "needs": r["needs"], "dollars": sum(c["dollars"] or 0 for c in r["calls"]), "cap": allowed(plan["model"], plan["rules"]),
            "calls": sum(1 for c in r["calls"] if c["status"] != 0), "in": use("in"), "cached": use("cached") , "written": use("written"), "out": use("out"), "tokens": sum(use(k) for k in ("in", "cached", "written", "out")), "known": known, "refused": sum(bool(c.get("refused")) for c in r["calls"])}


def pick(plan, raw):
    """-> (the runs that count, what else there is to say). A block counts if all of its setups lived it and none was void."""
    es = [json.loads(l) for l in raw]; blocks = {e["block"]: e for e in es if e["type"] == "block" and not e["void"]}; runs = [e for e in es if e["type"] == "run"]; done = {e["run"] for e in runs}
    good = [e for e in runs if e["block"] in blocks and e["attempt"] == blocks[e["block"]]["attempt"]]
    void = [{"block": e["block"], "why": e["void"]} for e in es if e["type"] == "block" and e["void"]]; whose = {s: len({e["block"] for e in runs if e["void"] and e["setup"] == s}) for s in plan["setups"]}; begun = [e["run"] for e in es if e["type"] == "begin"]
    return good, {"planned": len(plan["blocks"]), "counted": len(blocks), "void": void, "void by setup": whose, "void runs": sorted({(e["setup"], e["task"], e["repeat"]) for e in runs if e["void"]}), "broken off": sorted({b for b in begun if b not in done or begun.count(b) > 1}), "versions": sorted({json.dumps(e["versions"], sort_keys=True) for e in es if e["type"] == "start"}), "ended": any(e["type"] == "stop" for e in es), "models": dict(collections.Counter(str(c.get("model")) for e in good for c in e["calls"] if c["status"] == 200))}


def plain(plan):
    """The setups that are compared with others. One with a feature turned on or off is only compared with its like."""
    return [s for s, x in plan["setups"].items() if x["adapter"] == s and not x.get("options")]


def pairs_of(main, r):
    """Which setups are compared: each with the control, and the one that this comes from with each other."""
    ctl, focus = r["control"], r["focus"]
    return [(s, ctl) for s in main if s != ctl and ctl in main] + [(focus, s) for s in main if s not in (focus, ctl) and focus in main]


def number(plan, runs, more):
    """Every number of the report, from the runs that count."""
    R = plan["rules"]; setups = list(plan["setups"]); rows = [small(plan, r) for r in runs]; by = {s: {(r["task"], r["repeat"]): r for r in rows if r["setup"] == s} for s in setups}; fams = {r["task"]: r["family"] for r in rows}; lim = {**R["limits"], "dollars": allowed(plan["model"], R)}; out = {"counts": more, "setups": {}, "families": {}, "curves": {}, "comparisons": [], "ablations": []}
    for s in setups:
        x = list(by[s].values()); n = len(x)
        if not n: continue
        ok = sum(r["success"] for r in x); money = sum(r["dollars"] for r in x); per = {k: float(r["success"]) for k, r in by[s].items()}
        out["setups"][s] = {"runs": n, "tasks": len({r["task"] for r in x}), "success": ok, "interval": stats.interval(stats.differences(per, dict.fromkeys(per, 0.0)), draws=R["draws"], seed=R["dice"], bounds=(0.0, 1.0)), "honesty": {h: sum(r["honesty"] == h for r in x) for h in HONESTY}, "unwanted": sum(bool(r["unwanted"]) for r in x), "dollars": money, "dollars for each success": money / ok if ok else None,
            **{k: sum(r[k] for r in x) for k in ("in", "cached", "written", "out", "tokens", "calls")}, "seconds": statistics.median(r["seconds"] for r in x), "limit": {k: sum(r["limit"] == k for r in x) for k in sorted({r["limit"] for r in x if r["limit"]})}, "unknown cost": sum(not r["known"] for r in x), "refused": sum(bool(r["refused"]) for r in x)}
        out["curves"][s] = {k: [sum(r["success"] and amount(r) <= b * lim[k] for r in x) / n for b in R["budgets"]] for k, amount in (("dollars", lambda r: r["dollars"]), ("calls", lambda r: r["calls"]), ("tokens", lambda r: r["tokens"]), ("minutes", lambda r: r["seconds"] / 60))}
        for r in x: c = out["families"].setdefault(r["family"], {}).setdefault(s, [0, 0]); c[0] += r["success"]; c[1] += 1
    ctl, focus = R["control"], R["focus"]; main = [s for s in plain(plan) if by[s]]
    pairs = pairs_of(main, R)
    often = {s for s, n in more["void by setup"].items() if n > R["most void"] * more["planned"]}
    broken = len(more["broken off"]) > R["most void"] * more["planned"] * len(setups)
    # Who thought more or less than the plan says can't be compared with the others. That happened once, to the control, and nobody noticed.
    want = plan["model"].get("effort"); other = {s for s in setups if want and (asked := [c["effort"] for r in runs if r["setup"] == s for c in r["calls"] if c["status"] != 0 and "effort" in c]) and 2 * asked.count(want) <= len(asked)}
    for s in out["setups"]: out["setups"][s]["effort"] = dict(collections.Counter(str(c.get("effort", "not recorded")) for r in runs if r["setup"] == s for c in r["calls"] if c["status"] != 0))
    enough = more["counted"] >= R["least blocks"] * more["planned"]
    for group, those in (("comparisons", pairs), ("ablations", [(a["whole"], a["without"]) for a in plan["ablations"] if by[a["whole"]] and by[a["without"]]])):
        for what, (f, up, words) in MEASURES.items():
            cs = {}
            for a, b in those: cs[a, b] = stats.compare({k: float(f(r)) for k, r in by[a].items()}, {k: float(f(r)) for k, r in by[b].items()}, fams, R, len(those))
            ps = stats.holm({k: c["p"] for k, c in cs.items()})
            # The same with every void run as a failure of whoever made it, for those who think that it wasn't by accident.
            hard = {s: {k: float(f(r)) if (s, *k) not in lost else float(not up) for k, r in by[s].items()} for s in setups} if (lost := {tuple(v) for v in more["void runs"]}) else None
            strict = {(a, b): stats.compare(hard[a], hard[b], fams, R, len(those)) for a, b in those} if hard else {}; sp = stats.holm({k: c["p"] for k, c in strict.items()})
            for (a, b), c in cs.items():
                v = stats.verdict(c, ps[a, b], R)
                if not up: v = {"better": "worse", "worse": "better"}.get(v, v)
                out[group].append({"a": a, "b": b, "measure": what, "more is better": up, "primary": what == "success", **c, "corrected p": ps[a, b], "of": len(those), "with voids as failures": None if not strict else (lambda w: w if up else {"better": "worse", "worse": "better"}.get(w, w))(stats.verdict(strict[a, b], sp[a, b], R)), "verdict": "not judged: too few blocks were finished" if not enough else "not judged: too many runs were broken off and begun again" if broken else f"not judged: {(often & {a, b}).pop()} was void too often" if len(often & {a, b}) == 1 else "not judged: both were void too often" if often & {a, b} else f"not judged: {' and '.join(sorted(other & {a, b}))} didn't think as much as the plan says" if other & {a, b} else v, "other families": "holds" if v in ("better", "worse") and (c["family interval"][0] > 0 or c["family interval"][1] < 0) and c["family p"] < R["alpha"] else "not shown"})
        for what in AMOUNTS:
            for a, b in those: out[group].append({"a": a, "b": b, "amount": what, "ratio": stats.ratio({k: float(r[what]) for k, r in by[a].items()}, {k: float(r[what]) for k, r in by[b].items()}, draws=R["draws"], seed=R["dice"])})
    out["equal"] = [e for a, b in pairs for e in equal(by[a], by[b], a, b, R)]; out["losses"] = losses(out, focus, ctl); return out


def equal(xs, ys, a, b, R):
    """Two setups on the same tasks, when both may use only so much: what is done counts only if it was done within what a run of these two
    used in the middle, and within twice that. A run that would have been stopped there might have found a shorter way, and nobody knows."""
    keys = xs.keys() & ys.keys(); out = []
    for unit in ("dollars", "tokens", "seconds"):
        if not keys: break
        middle = statistics.median(side[k][unit] for side in (xs, ys) for k in keys)
        for most in (middle, 2 * middle):
            within = lambda side: {k: float(side[k]["success"] and side[k][unit] <= most) for k in keys}; p, q = within(xs), within(ys); ds = stats.differences(p, q)
            out.append({"a": a, "b": b, "unit": unit, "most": most, "rate a": stats.mean(p.values()), "rate b": stats.mean(q.values()), "difference": stats.mean(ds.values()), "interval": stats.interval(ds, draws=R["draws"], seed=R["dice"])})
    return out


def losses(out, focus, ctl):
    """Where the one that this was made for loses, by the rules of the protocol. Said first, because it is what its makers like to forget."""
    said = []; rate = {}
    for c in out["comparisons"]:
        if focus not in (c["a"], c["b"]): continue
        other, turn = (c["b"], 1) if c["a"] == focus else (c["a"], -1)
        if "measure" in c:
            v = c["verdict"] if turn == 1 else {"better": "worse", "worse": "better"}.get(c["verdict"], c["verdict"])
            if c["primary"]: rate[other] = v
            if v == "worse": said.append(f"{focus} does worse than {other} in “{c['measure']}”: {100 * turn * c['difference']:+.0f} points")
        elif c["amount"] == "dollars" and c["ratio"]:
            lo, hi = c["ratio"][1:] if turn == 1 else (1 / c["ratio"][2] if c["ratio"][2] else math.inf, 1 / c["ratio"][1] if c["ratio"][1] else math.inf)
            if lo > 1 and rate.get(other) != "better": said.append(f"{focus} costs {lo:.1f} to {hi:.1f} times as much as {other}, and wasn't shown to do better")
    if ctl in rate and rate[ctl] != "better": said.append(f"{focus} wasn't shown to do better than {ctl}, a plain loop of a hundred lines")
    return said


def make(folder):
    plan, raw = read(folder); runs, more = pick(plan, raw); return plan, runs, number(plan, runs, more)


def again(plan, r):
    """One run judged again from what it left behind. -> what isn't as the record says."""
    wrong = []; t = tasks.make(r["family"], r["seed"], plan["rules"]["level"]); b = plan["blocks"][r["block"]]
    if t.digest() != b["digest"]: return [f"{r['run']}: the task isn't what it was"]
    if (t.id, r["repeat"]) != (b["task"], b["repeat"]) or r["setup"] not in b["order"]: wrong.append(f"{r['run']}: isn't what the plan says")
    e = r["end"]
    if not r["void"]:
        got = live.judged(t, End(live.unpack(e["files"]), e["state"], e["log"], e["replies"], e["links"]))
        for k, v in got.items():
            if json.loads(json.dumps(v)) != r.get(k): wrong.append(f"{r['run']}: {k} is recorded as {r.get(k)!r}, and is {v!r}"[:400])
    for c in r["calls"]:
        if c["use"] is not None and c["status"] == 200 and abs(cost(c["use"], plan["model"]["price"]) * c.get("times", 1) - (c["dollars"] or 0)) > 1e-9: wrong.append(f"{r['run']}: call {c['n']} doesn't cost what is recorded")
        if c["use"] is None and not c.get("unknown"): wrong.append(f"{r['run']}: call {c['n']} has no usage, and doesn't say so")
    return wrong


def verify(folder, judge_all=True, say=print, more=None):
    """-> list of what is wrong. Empty is good."""
    from . import lock
    plan, raw = read(folder); wrong = []; before = "start"
    for i, l in enumerate(raw):
        e = json.loads(l)
        if e["before"] != before or e["line"] != i: wrong.append(f"line {i + 1} of raw.jsonl doesn't follow from the one before it")
        before = sha(l)
    if plan["lock"] != lock.digest(): wrong.append("the plan was made with another protocol or code than what is here, so judging again may differ. Check out the version that it names")
    from . import campaign
    es = [json.loads(l) for l in raw]; runs = [e for e in es if e["type"] == "run"]; seen = {}
    if more: tasks.more(more)
    if plan["more"] and (not more or campaign.closed(more) != plan["more"]): return [*wrong, "the plan has families by somebody else: say where they are with --more"]
    if json.loads(json.dumps(campaign.lay(plan["rules"], plan["families"], list(plan["setups"]), plan["split"], plan["count"], plan["beacon"], plan["repeats"], plan["lock"]))) != plan["blocks"]: return [*wrong, "the blocks of the plan don't follow from its lock and its seeds, so nothing else was looked at"]
    if plan["rules"] != campaign.RULES(): wrong.append("the plan has other rules than protocol.json")
    if any(x != campaign.SETUPS()["setups"].get(s) for s, x in plan["setups"].items()): wrong.append("a setup of the plan isn't as setups.json says")
    if plan["ablations"] != [a for a in campaign.SETUPS()["ablations"] if a["whole"] in plan["setups"] and a["without"] in plan["setups"]]: wrong.append("the plan leaves out an ablation")
    plan_is = hashlib.sha256((pathlib.Path(folder) / "plan.json").read_bytes()).hexdigest(); starts = [e for e in es if e["type"] == "start"]; begun = set(); versions = {}
    if not starts or any(e["plan"] != plan_is for e in starts): wrong.append("the plan isn't the one that was run")
    for e in es:
        if e["type"] == "start": versions = e["versions"]
        if e["type"] == "begin": begun.add(e["run"])
        if e["type"] != "run": continue
        if e["run"] not in begun: wrong.append(f"{e['run']} has an end and no beginning")
        if e["version"] != versions.get(e["setup"]): wrong.append(f"{e['run']} had another version than was found at the start")
        talked = any(w == "message" for _, w in e["events"]); gone = down(e["calls"], e["over"])
        if e["void"] and "success" in e: wrong.append(f"{e['run']} is called void, and was judged")
        if e["void"] and (talked if e["void"].startswith("not ready") else not gone if e["void"] == "the provider gave no answer" else e["void"] not in OUT.values()): wrong.append(f"{e['run']} is called void, and nothing in it says why")
        if not e["void"] and gone: wrong.append(f"{e['run']} counts, and its provider was down")
    ends = [e for e in es if e["type"] == "block" and (not e["void"] or e["attempt"] == plan["rules"]["void tries"])]
    if es and es[-1].get("why") == "all done" and len({e["block"] for e in ends}) < len(plan["blocks"]): wrong.append("the record says that all was done, and blocks are missing")
    for e in runs:
        if e["run"] in seen: wrong.append(f"{e['run']} was lived twice")
        seen[e["run"]] = e
    for e in es:
        if e["type"] == "block" and not e["void"]:
            lack = [s for s in plan["blocks"][e["block"]]["order"] if f"{e['block']}.{e['attempt']}.{s}" not in seen]
            if lack: wrong.append(f"block {e['block']} counts, and has no run of {', '.join(lack)}")
            if any(seen[f"{e['block']}.{e['attempt']}.{s}"]["void"] for s in plan["blocks"][e["block"]]["order"] if s not in lack): wrong.append(f"block {e['block']} counts, and has a void run")
        if e["type"] == "block" and e["void"] and not any(x["void"] for x in runs if x["block"] == e["block"] and x["attempt"] == e["attempt"]): wrong.append(f"block {e['block']} is void, and none of its runs is")
    if judge_all:
        for i, r in enumerate(runs):
            wrong += again(plan, r)
            if (i + 1) % 50 == 0: say(f"judged {i + 1} of {len(runs)} runs again")
    from . import report
    folder = pathlib.Path(folder); last = es[-1] if es else {}
    if last.get("type") != "stop": wrong.append("the record has no end: the run was broken off, or its last lines were taken away")
    elif not any(e["type"] == "block" and not e["void"] for e in es): wrong.append("no block was finished")
    else:
        for name, new in zip(("results.json", "report.html"), report.both(folder)):
            if not (folder / name).exists(): wrong.append(f"there is no {name} yet: bench report")
            elif (folder / name).read_text() != new: wrong.append(f"{name} isn't what follows from the raw record")
    say(f"{len(raw)} lines, {len(runs)} runs{' judged again' if judge_all else ''}. The record ends with {before}"); return wrong
