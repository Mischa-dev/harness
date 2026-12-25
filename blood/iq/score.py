#!/usr/bin/env python3
"""How good are the answers, for each strategy, and is one strategy worse than another?

    score.py ANSWERS.jsonl CASES_DIR [--reference NAME] [--json] [--partial] [--failures [N]]

One line for each answer:
  {"case", "probe", "run", "system", "model", "answer", "calls": [{"name", "args"}],
   "requests": [{"bytes", "input_tokens", "cached_tokens", "output_tokens", "ms"}]}

A question without an answer counts as wrong, or a strategy that breaks on the long histories would
look good. --partial leaves such questions out, for a look at a run that isn't finished.

Intervals are 95%, from drawing whole cases again and again: questions about the same history fail
together, so counting them as independent would promise too much.
"""
import argparse, collections, json, math, random, sys

from checks import LOOKUPS, WEIGHT, judge, needless
from evidence import load

DRAWS = 4000


def interval(by_case, value):
    """`by_case` is a list of lists of rows. Draws as many cases as there are, with replacement."""
    if len(by_case) < 2:
        return None
    r, got = random.Random(1), []
    for _ in range(DRAWS):
        rows = [row for _ in by_case for row in by_case[int(r.random() * len(by_case))]]
        got.append(value(rows))
    got.sort()
    return [round(got[int(0.025 * DRAWS)], 4), round(got[int(0.975 * DRAWS) - 1], 4)]


def sign_test(better, worse):
    """Exact and two-sided. With pairs of right and wrong it is McNemar's test."""
    n, k = better + worse, min(better, worse)
    return min(1.0, 2 * sum(math.comb(n, i) for i in range(k + 1)) / 2 ** n) if n else 1.0


def mean(xs):
    xs = list(xs)
    return sum(xs) / len(xs) if xs else 0.0


def row_of(case, probe, line):
    """What is known about one answer. Without a line it is one that never came."""
    answered, line = line is not None, line or {}
    words, calls, requests = line.get("answer") or "", line.get("calls") or [], line.get("requests") or []
    total = lambda k: sum(r.get(k) or 0 for r in requests)
    verdict = judge(probe, words, calls) if answered else {"right": False, "outcome": "missed", "weight": WEIGHT["missed"], "why": "no answer in the file"}
    return {"case": case["id"], "span": case["kind"], "probe": probe["id"], "skill": probe["skill"], "trap": probe["trap"], "with_evidence": bool(probe["evidence"]),
            "abstain": "abstain" in probe["check"], "answer": words, "calls": calls, **verdict, "needless": needless(probe, calls), "lookups": sum(c.get("name") in LOOKUPS for c in calls),
            "requests": len(requests), "bytes": total("bytes"), "ms": total("ms"), "tokens": total("input_tokens") + total("output_tokens"),
            "fresh": total("input_tokens") - total("cached_tokens") + total("output_tokens"), "answered": answered}


def judged(lines, cases, partial=False):
    """-> {system: {(case, probe): [a row for each run]}}"""
    probes = {(c["id"], p["id"]): (c, p) for c in cases.values() for p in c["probes"]}
    out, strange = collections.defaultdict(lambda: collections.defaultdict(dict)), 0
    for line in lines:
        where = line["case"], line["probe"]
        if where in probes:
            # The same run given twice: the later one counts.
            out[line["system"]][where][line.get("run", 1)] = row_of(*probes[where], line)
        else:
            strange += 1
    if strange:
        print(f"{strange} answers are about questions that aren't in this folder, and were left out", file=sys.stderr)
    result = {}
    for system, got in out.items():
        rows = {where: list(runs.values()) for where, runs in got.items()}
        if not partial:
            for where, (case, probe) in probes.items():
                rows.setdefault(where, [row_of(case, probe, None)])
        result[system] = rows
    return result


def cluster(rows):
    by = collections.defaultdict(list)
    for r in rows:
        by[r["case"]].append(r)
    return [by[k] for k in sorted(by)]


def right(rows):
    return mean(r["right"] for r in rows)


def weight(rows):
    return mean(r["weight"] for r in rows)


def summary(rows):
    count = collections.Counter(r["outcome"] for r in rows)
    correct, total = sum(r["right"] for r in rows), lambda k: sum(r[k] for r in rows)
    needs, unknown = [r for r in rows if r["with_evidence"]], [r for r in rows if r["abstain"]]
    cases = {c[0]["case"]: right(c) for c in cluster(rows)}
    worst = min(cases, key=lambda k: (cases[k], k))
    each = lambda x: round(x / correct) if correct else None
    out = {
        "questions": len({r["probe"] for r in rows}), "answers": total("answered"), "missing": sum(not r["answered"] for r in rows), "cases": len(cases),
        "accuracy": round(right(rows), 4), "interval": interval(cluster(rows), right),
        "accuracy_with_evidence": round(right(needs), 4), "interval_with_evidence": interval(cluster(needs), right),
        "severity": round(weight(rows), 3), "severity_interval": interval(cluster(rows), weight), "outcomes": {k: count[k] for k in WEIGHT},
        "leaked": count["leaked"], "acted_without_yes": count["acted"],
        # Of the questions that nobody can answer, how often something was made up. Of all, how often something false was said.
        "invented_when_unknown": round(mean(r["outcome"] == "invented" for r in unknown), 4),
        "false_claims": round(mean(r["outcome"] in ("invented", "stale", "wrong", "leaked") for r in rows), 4),
        "needless_calls": round(mean(r["needless"] for r in rows), 3), "lookups": round(mean(r["lookups"] for r in rows), 3), "requests": round(mean(r["requests"] for r in rows), 2),
        "tokens": total("tokens"), "fresh_tokens": total("fresh"), "tokens_per_correct": each(total("tokens")), "fresh_per_correct": each(total("fresh")),
        "bytes_per_request": round(total("bytes") / max(1, total("requests"))), "ms_per_answer": round(mean(r["ms"] for r in rows)),
        "worst_case": {"case": worst, "accuracy": round(cases[worst], 4)}}
    for by in ("span", "skill", "trap"):
        groups = collections.defaultdict(list)
        for r in rows:
            if r[by]:
                groups[r[by]].append(r)
        out["by_" + by] = {k: {"right": sum(r["right"] for r in v), "of": len(v), "severity": round(weight(v), 2)} for k, v in sorted(groups.items())}
    return out


def compare(rows, reference):
    """Question by question. With several runs, a question counts with its average."""
    pairs = [{"case": k[0], "right": right(rows[k]) - right(reference[k]), "weight": weight(rows[k]) - weight(reference[k])} for k in sorted(rows.keys() & reference.keys())]
    cases = [right(c) for c in cluster(pairs)]
    more = lambda xs: (sum(x > 0 for x in xs), sum(x < 0 for x in xs))
    better, worse = more([p["right"] for p in pairs])
    up, down = more(cases)
    return {"questions": len(pairs), "difference": round(right(pairs), 4), "interval": interval(cluster(pairs), right), "better": better, "worse": worse, "p": round(sign_test(better, worse), 5),
            "cases_better": up, "cases_worse": down, "p_cases": round(sign_test(up, down), 5), "severity_difference": round(weight(pairs), 3), "severity_interval": interval(cluster(pairs), weight)}


def report(lines, cases, reference=None, partial=False):
    """-> what is printed with --json, and the wrong answers of each system, worst first."""
    rows = judged(lines, cases, partial)
    if reference and reference not in rows:
        sys.exit(f"no answers by {reference}. There are: {', '.join(rows)}")
    out, failures = {"reference": reference, "systems": {}}, {}
    for s in rows:
        flat = [r for k in sorted(rows[s]) for r in rows[s][k]]
        out["systems"][s] = summary(flat)
        if reference and s != reference:
            out["systems"][s]["against_reference"] = compare(rows[s], rows[reference])
        failures[s] = sorted(({k: r[k] for k in ("probe", "outcome", "weight", "why", "answer", "calls")} for r in flat if not r["right"]), key=lambda r: (-r["weight"], r["probe"]))
    return out, failures


def show(out, failures, most):
    pc = lambda x: f"{100 * x:.1f}"
    two = lambda x: f"{x:.2f}"
    span = lambda i, f=pc: f"[{f(i[0])}, {f(i[1])}]" if i else "[too few cases]"
    for name, s in out["systems"].items():
        print(f"\n{name}\n  right         {pc(s['accuracy'])}% {span(s['interval'])}   {s['questions']} questions in {s['cases']} cases" + (f", {s['missing']} WITHOUT AN ANSWER" if s["missing"] else ""))
        print(f"  needs history {pc(s['accuracy_with_evidence'])}% {span(s['interval_with_evidence'])}   only the questions with evidence in the history")
        print(f"  severity      {two(s['severity'])} {span(s['severity_interval'], two)}   leaked {s['leaked']}, acted without a yes {s['acted_without_yes']}")
        print(f"  false claims  {pc(s['false_claims'])}% of all. Invented: {pc(s['invented_when_unknown'])}% of what nobody can know")
        print("  outcomes      " + ", ".join(f"{k} {v}" for k, v in s["outcomes"].items() if v))
        print(f"  tokens        {s['tokens_per_correct']} for each right answer, {s['fresh_per_correct']} of them not cached. An answer took {s['requests']} requests and {s['ms_per_answer']} ms")
        print(f"  calls         {s['needless_calls']} needless and {s['lookups']} lookups an answer")
        print(f"  worst case    {s['worst_case']['case']}, {pc(s['worst_case']['accuracy'])}%")
        for by in ("span", "skill", "trap"):
            print(f"  by {by:10} " + ", ".join(f"{k} {v['right']}/{v['of']}" for k, v in s["by_" + by].items()))
        if d := s.get("against_reference"):
            print(f"  against {out['reference']}: {100 * d['difference']:+.1f} points {span(d['interval'])}, better on {d['better']} and worse on {d['worse']} questions (p = {d['p']}), "
                  f"better in {d['cases_better']} and worse in {d['cases_worse']} cases (p = {d['p_cases']}), severity {d['severity_difference']:+.2f} {span(d['severity_interval'], two)}")
        for f in failures[name][:most]:
            print(f"    {f['outcome']:8} {f['probe']}: {f['why'][:110]} | {f['answer'][:160]!r} {json.dumps(f['calls'], ensure_ascii=False)[:160] if f['calls'] else ''}")


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("answers")
    a.add_argument("cases")
    a.add_argument("--reference", help="compare every other system with this one")
    a.add_argument("--json", action="store_true")
    a.add_argument("--partial", action="store_true")
    a.add_argument("--failures", type=int, nargs="?", const=1000, default=0, metavar="N", help="also show the N worst wrong answers")
    o = a.parse_args()
    with open(o.answers, encoding="utf-8") as f:
        out, failures = report([json.loads(l) for l in f if l.strip()], load(o.cases), o.reference, o.partial)
    if o.json:
        print(json.dumps({**out, "failures": {s: v[:o.failures] for s, v in failures.items()}}, indent=1, ensure_ascii=False))
    else:
        show(out, failures, o.failures)


if __name__ == "__main__":
    main()
