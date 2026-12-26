#!/usr/bin/env python3
"""Looks whether a report says what its sources say, and whether its numbers follow from its data.

    must sources with did run python3 .research.py report.md
    must sources with did run python3 .research.py report.md --claims claims.json --all-numbers

What was really read comes from the harness's own log, `.did.json`, so a source that nobody opened is no source. It can tell that
something is *in* a source. It can't tell that it is true, or that a quote is fair, and it says so. It ends with 0 if all holds,
with 1 if something doesn't, and with 77 if it can't tell. Python 3.9 and nothing else.

`claims.json` is written by whoever wrote the report:

    [{"says": "Rents rose by 4.1%", "source": "https://example.org/rents", "quote": "an increase of 4.1 percent"},
     {"says": "1,204 trips", "data": "trips.csv", "take": "count", "where": {"city": "Porto"}},
     {"says": "42.5 km", "data": "trips.csv", "take": "mean", "of": "km", "where": {"city": "Porto"}}]
"""
import argparse, csv, json, math, pathlib, re, statistics, sys

class CantTell(Exception): pass
plain = lambda s: re.sub(r"\s+", " ", str(s).translate(str.maketrans("“”„‘’–—\u00a0", '"""\'\'-- '))).strip().lower()
bare = lambda u: re.sub(r"[).,;:!?\]>'\"]+$", "", u).split("#")[0].rstrip("/")
NUMBER = r"(?<![\w.,-])[-−]?\d[\d,]*(?:\.\d+)?"

def number(text):
    m = re.search(NUMBER, str(text)); return float(m[0].replace(",", "").replace("−", "-")) if m else None

def places(text):
    """How exact a number is that somebody wrote: 42.5 stands for anything that rounds to it."""
    m = re.search(NUMBER, str(text)); return len(m[0].split(".")[1]) if m and "." in m[0] else 0

def values(v):
    if isinstance(v, str): return [v]
    return [t for x in (v.values() if isinstance(v, dict) else v if isinstance(v, list) else []) for t in values(x)]

def read_in(did):
    """Each address that was opened in this turn, and what came back."""
    out = {}
    for d in did.get("did", []):
        # Only words that came from outside have `got`, and only a value that is an address was opened: a report that names one wasn't.
        if not d.get("worked") or "got" not in d: continue
        for u in values(d.get("with")):
            if re.fullmatch(r"https?://\S+", u): out[bare(u)] = out.get(bare(u), "") + "\n" + str(d["got"])
    return out

def recount(c, folder):
    rows = list(csv.DictReader(open(folder / c["data"], newline="", encoding="utf-8")))
    for k, v in (c.get("where") or {}).items():
        if rows and k not in rows[0]: raise KeyError(k)
        rows = [r for r in rows if r[k] == str(v)]
    take = c.get("take")
    if take == "count": return float(len(rows))
    values = [float(r[c["of"]].replace(",", "")) for r in rows if r[c["of"]].strip()]
    how = {"sum": math.fsum, "mean": statistics.fmean, "median": statistics.median, "min": min, "max": max}
    if take not in how: raise ValueError(f"`take` is count, {', '.join(how)}")
    return float(how[take](values))

def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("report"); a.add_argument("--claims"); a.add_argument("--all-numbers", action="store_true", help="every number in the report has to be in a claim")
    a.add_argument("--least", type=int, default=0, metavar="N", help="so many sources at least")
    o = a.parse_args(); wrong, unsure, held = [], [], []
    try: text = pathlib.Path(o.report).read_text(encoding="utf-8")
    except OSError: print(f"Doesn't hold: there is no {o.report}"); return 1
    if not pathlib.Path(".did.json").exists(): raise CantTell("what was done isn't here. The line needs `with did`")
    opened = read_in(json.loads(pathlib.Path(".did.json").read_text(encoding="utf-8")))

    cited = sorted({bare(u) for u in re.findall(r"https?://[^\s\"'<>\\]+", text)})
    for u in cited:
        if u in opened: held.append(f"{u} was opened")
        else: wrong.append(f"{u} is given as a source, and was never opened")
    local = [m for m in re.findall(r"\]\((?!https?://|#|mailto:)([^)\s]+)", text)]
    for f in local:
        if pathlib.Path(f.split("#")[0]).exists(): held.append(f"{f} is there")
        else: wrong.append(f"{f} is given as a source, and there is no such file")
    claims = json.loads(pathlib.Path(o.claims).read_text(encoding="utf-8")) if o.claims and pathlib.Path(o.claims).exists() else []
    if o.claims and not claims: wrong.append(f"{o.claims} isn't there, or has nothing in it")
    sources = set(cited) | set(local) | {c["data"] for c in claims if c.get("data")}
    if len(sources) < o.least: wrong.append(f"It names {len(sources)} sources, and it takes {o.least}")

    # A quote with a source in the same paragraph has to be in one of the sources of that paragraph.
    for para in re.split(r"\n\s*\n", text):
        here = [bare(u) for u in re.findall(r"https?://[^\s\"'<>\\]+", para)]
        for q in re.findall(r"[\"“]([^\"“”]{12,})[\"”]", para):
            if not here: unsure.append(f"“{q[:80]}” is a quote without a source beside it"); continue
            if any(plain(q).rstrip(".,") in plain(opened.get(u, "")) for u in here): held.append(f"“{q[:60]}” is in its source")
            elif all(u in opened for u in here): wrong.append(f"“{q[:80]}” isn't in what was read at {', '.join(here)}")

    for c in claims:
        says = str(c.get("says", ""))
        if not says or plain(says) not in plain(text): wrong.append(f"“{says[:80]}” is a claim that the report doesn't make"); continue
        if c.get("source"):
            u, q = bare(c["source"]), c.get("quote", "")
            if u not in opened: wrong.append(f"“{says[:60]}”: {u} was never opened")
            elif len(plain(q)) < 8: wrong.append(f"“{says[:60]}”: there is no quote for it")
            elif plain(q) not in plain(opened[u]): wrong.append(f"“{says[:60]}”: “{q[:80]}” isn't in what was read at {u}")
            elif number(says) is not None and number(says) not in [number(n) for n in re.findall(NUMBER, q)]: wrong.append(f"“{says[:60]}”: its number isn't in the quote “{q[:80]}”")
            else: held.append(f"“{says[:60]}” has a quote that is in {u}")
        elif c.get("data"):
            try: right = recount(c, pathlib.Path("."))
            except (OSError, KeyError, ValueError, statistics.StatisticsError, TypeError, AttributeError) as e: wrong.append(f"“{says[:60]}” can't be worked out again from {c['data']}: {type(e).__name__} {e}"); continue
            said = number(says)
            if said is None: wrong.append(f"“{says[:60]}” has no number in it")
            # Half of the last place that was written, and a hair for how machines keep numbers.
            elif abs(said - right) > 0.5 * 10 ** -places(says) + 1e-9 * max(1, abs(right)): wrong.append(f"“{says[:60]}”: {c['take']} of {c.get('of', 'rows')} in {c['data']} is {right:g}")
            else: held.append(f"“{says[:60]}” follows from {c['data']}")
        else: wrong.append(f"“{says[:60]}” has neither a source nor data")

    if o.all_numbers:
        covered = {number(n) for c in claims for n in re.findall(NUMBER, str(c.get("says", "")))}
        body = re.sub(r"https?://\S+|\]\([^)]*\)|^#.*$|^\s*\d+\.\s|\[\d+\]", " ", text, flags=re.M)
        loose = sorted({n for n in re.findall(NUMBER, body) if number(n) not in covered and not (n.isdigit() and 1900 <= int(n) <= 2100)})
        if loose: wrong.append("These numbers aren't in any claim: " + ", ".join(loose[:20]))

    for w in wrong: print("Doesn't hold: " + w)
    for u in unsure: print("For a person to judge: " + u)
    for h in held: print("Holds: " + h)
    if not wrong and not held: raise CantTell("the report has nothing in it that can be checked")
    print("That something is in a source doesn't make it true.")
    return 1 if wrong else 77 if unsure else 0

if __name__ == "__main__":
    try: sys.exit(main())
    except CantTell as e: print(f"Can't be told: {e}"); sys.exit(77)
