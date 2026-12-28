#!/usr/bin/env python3
"""python3 profiles/page.py [--sizes FILE] [--check]: puts what was measured into the two tables of docs/install.md, so that nobody copies a number.
FILE is what `python3 profiles/archive.py --json FILE` wrote, and is kept in profiles/costs.json beside what `profiles/measure.py` found. --check
only says whether the page has what is in there."""
import argparse, datetime, json, pathlib, re, sys

HERE = pathlib.Path(__file__).resolve().parent; COSTS, PAGE = HERE / "costs.json", HERE.parent / "docs/install.md"
def mb(n): return f"{n / 1e6:.2f} MB"

def written(text, costs):
    sizes, rest = costs.get("archives", {}), costs["profiles"]
    def row(m):
        cells = m[0].split("|"); name = cells[1].strip(" `")
        # The first table ends in three sizes, and the second has two cells after the name.
        if len(cells) == 7 and name in sizes: s = sizes[name]; cells[3:6] = [f" {mb(s[k])} " for k in ("packed", "programs", "unpacked")]
        elif len(cells) == 5 and name in rest:
            r = rest[name]; cells[2:4] = [f" {r['rest'].replace('woken 1 times', 'woken 1 time')} ", f" {r['turn'].replace(' to the model for `Hello`', '').split('.')[0]} "]
        return "|".join(cells)
    text = re.sub(r"(?m)^\| `\w+` \|.*\|$", row, text)
    if "archived" in costs: text = re.sub(r"(built with `make archives` on )[\d-]+", rf"\g<1>{costs['archived']}", text)
    return re.sub(r"(What an agent with it costs, on )[\d-]+", rf"\g<1>{costs['on']}", text)

def main():
    p = argparse.ArgumentParser(description=__doc__); p.add_argument("--sizes"); p.add_argument("--check", action="store_true"); a = p.parse_args(); costs = json.loads(COSTS.read_text())
    if a.sizes: costs |= {"archived": datetime.date.today().isoformat(), "archives": json.load(open(a.sizes))}; COSTS.write_text(json.dumps(costs, indent=1) + "\n")
    old = PAGE.read_text(); new = written(old, costs)
    if a.check: sys.exit(0 if old == new else "docs/install.md doesn't have what was measured. `python3 profiles/page.py` puts it there")
    PAGE.write_text(new); print("docs/install.md is as it was" if old == new else "docs/install.md has the new numbers")

if __name__ == "__main__": main()
