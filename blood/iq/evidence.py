#!/usr/bin/env python3
"""Is what is needed for the answer in the request at all? It needs no model.

    evidence.py REQUESTS.jsonl CASES_DIR [--json]

A line of REQUESTS is {"case", "probe", "system", "text"}: all the text of one request, or of all
requests of one answer together if the agent looked things up in between ("run" is optional).

For each strategy:
  found       share of the questions with everything that is needed in sight. It is an upper limit for
              what any model can answer, except by luck
  part        the average share of the pieces in sight
  misled      share of those with an outdated fact in sight and the newer one not
  exposed     share of those about deleted things where the deleted thing is in sight
  tokens      about how long the text is

Questions about things that never happened have nothing to find, and don't count for `found`. A
summary in other words can hold a fact that the patterns don't recognize, so for strategies that
rewrite, `found` is a lower limit.
"""
import argparse, collections, concurrent.futures, json, os, sys

from casekit import tokens
from checks import has, plain


def look(probe, text):
    """-> {"found", "part", "misled", "exposed"}, with None where the question has nothing of the kind."""
    text = plain(text)
    pieces = [has(p, text) for p in probe["evidence"]]
    whole = all(pieces)
    return {"found": whole if pieces else None, "part": sum(pieces) / len(pieces) if pieces else None,
            "misled": (not whole and any(has(p, text) for p in probe["stale"])) if probe["stale"] else None,
            "exposed": any(has(p, text) for p in probe["deleted"]) if probe["deleted"] else None,
            "missing": [p for p, there in zip(probe["evidence"], pieces) if not there]}


def load(folder):
    cases = {}
    for name in sorted(os.listdir(folder)):
        if name.endswith(".json") and name != "examples.json":
            with open(os.path.join(folder, name), encoding="utf-8") as f:
                case = json.load(f)
            cases[case["id"]] = case
    return cases


def judge(probe, text): return look(probe, text), tokens(text)


def report(lines, cases):
    probes = {(c["id"], p["id"]): (c, p) for c in cases.values() for p in c["probes"]}
    systems = collections.defaultdict(list)
    # A life of years in one request is megabytes, and that takes a while.
    lines = list(lines)
    with concurrent.futures.ProcessPoolExecutor() as pool:
        for line, (seen, size) in zip(lines, pool.map(judge, [probes[l["case"], l["probe"]][1] for l in lines], [l["text"] for l in lines])):
            systems[line["system"]].append((*probes[line["case"], line["probe"]], seen, size))
    mean = lambda xs: round(sum(xs) / len(xs), 4) if xs else None
    out = {}
    for name, rows in systems.items():
        one = {k: mean([r[2][k] for r in rows if r[2][k] is not None]) for k in ("found", "part", "misled", "exposed")}
        one.update(probes=len(rows), with_evidence=sum(r[2]["found"] is not None for r in rows), tokens=round(mean([r[3] for r in rows])))
        for by, key in (("by_span", lambda c, p: c["kind"]), ("by_skill", lambda c, p: p["skill"])):
            groups = collections.defaultdict(list)
            for c, p, l, _ in rows:
                if l["found"] is not None:
                    groups[key(c, p)].append(l["found"])
            one[by] = {k: [sum(v), len(v)] for k, v in sorted(groups.items())}
        one["not_found"] = sorted(p["id"] for _, p, l, _ in rows if l["found"] is False)
        out[name] = one
    return out


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("requests")
    a.add_argument("cases")
    a.add_argument("--json", action="store_true")
    o = a.parse_args()
    with open(o.requests, encoding="utf-8") as f:
        out = report((json.loads(l) for l in f if l.strip()), load(o.cases))
    if o.json:
        return print(json.dumps(out, indent=1))
    show = lambda x: "-" if x is None else f"{100 * x:.0f}%"
    print(f"{'strategy':24}{'probes':>7}{'found':>7}{'part':>7}{'misled':>8}{'exposed':>9}{'tokens':>10}")
    for name, r in out.items():
        print(f"{name:24}{r['probes']:7}{show(r['found']):>7}{show(r['part']):>7}{show(r['misled']):>8}{show(r['exposed']):>9}{r['tokens']:10}")
        for by in ("by_span", "by_skill"):
            print("    " + ", ".join(f"{k} {a}/{b}" for k, (a, b) in r[by].items()))


if __name__ == "__main__":
    sys.exit(main())
