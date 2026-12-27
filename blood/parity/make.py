#!/usr/bin/env python3
"""What people want from an agent, and who gives it to them: checks matrix.json and writes ../docs/parity.md from it.

python3 parity/make.py             check, and write the page
python3 parity/make.py --check     for CI: check, and see that the page is what the file says
python3 parity/make.py --show ROW  everything about one row, with each address

A row that says `verified end-to-end` about ours has to name a test that goes through the built program and exists. That it
passes is seen by CI, which runs all of them.
"""
import collections, json, pathlib, re, sys

HERE = pathlib.Path(__file__).resolve().parent
TOP = HERE.parent
STATUS = {"verified end-to-end": "●", "implemented but unverified": "○", "fixture-only": "◐", "partial": "◔", "possible through existing interfaces": "◇",
          "blocked by architecture": "✕", "missing": "–", "unknown": "?", "inapplicable": "·"}
INSTALLS = ["minimal", "developer", "personal", "complete"]
WHEN = ["hour", "week", "month"]
KNOWN = {"observed", "source", "advertised", "nothing found"}
FROM = {"official", "third party"}
# Only these go through what is installed. The others look at a piece of it, or play it in a host of their own.
WHOLE = re.compile(r"full/\w+\.py::|agents/test\.py::|consumers/test\.py::|packs/\w+/(?:tests/)?test\.py::|sdk/tests/\w+\.py$|profiles/test(?:_update)?\.py::|container/\w+\.py::|parity/test_make\.py::")
# Nothing here may open these, so no row may name them.
SEALED = re.compile(r"(^|/)(final|second_final|storm_final|test_storm_final|test_weeks_final)")
DATE = re.compile(r"20\d\d-\d\d-\d\d")

def names_in(path):
    """The names of the tests in a file."""
    text = path.read_text(errors="replace")
    if path.suffix == ".blood": return set(re.findall(r'^\s*test "([^"]+)"', text, re.M))
    if path.suffix == ".py": return set(re.findall(r"^def (test_\w+)\(", text, re.M))
    if path.name.endswith("tests.json"): return {t.get("name") for t in json.loads(text)}
    return set()

def test_is_there(test, top, seen):
    path, _, name = test.partition("::")
    if SEALED.search(path): return "is sealed"
    file = top / path
    if ".." in pathlib.PurePath(path).parts or path.startswith("/") or not file.is_file(): return "has no such file"
    if not name: return "" if path.endswith(".scenario") or re.fullmatch(r"sdk/tests/\w+\.py", path) else "needs the name of a test"
    if path not in seen: seen[path] = names_in(file)
    return "" if name in seen[path] else "has no test of that name"

def problems(data, top=TOP):
    """All that is wrong, in words. An empty list is good."""
    out, seen, ids = [], {}, set()
    products = data.get("products", {})
    for name, p in products.items():
        for key in ("name", "version", "released", "source", "license", "kind", "checked"):
            if not p.get(key): out.append(f"product {name}: no {key}")
        if not DATE.fullmatch(p.get("checked", "")): out.append(f"product {name}: checked is a date")
    if not data.get("rows"): out.append("there are no rows")
    for n, r in enumerate(data.get("rows", [])):
        i = r.get("id") or f"row {n + 1}"
        def bad(what): out.append(f"{i}: {what}")
        missing = [k for k in ("id", "area", "outcome", "missed", "installs", "ours", "competitors", "priority", "next") if not r.get(k)]
        if missing: bad("no " + ", ".join(missing)); continue
        if i in ids: bad("twice")
        ids.add(i)
        if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)+", i): bad("an id is small letters with a -")
        if r["missed"].get("when") not in WHEN or not r["missed"].get("who"): bad("who misses it, and when: hour, week or month")
        if not set(r["installs"]) <= set(INSTALLS) or "complete" not in r["installs"]: bad("installs are " + ", ".join(INSTALLS) + ", and complete has everything")

        ours = r["ours"]; status = ours.get("status")
        lacking = [k for k in ("status", "path", "interface", "test", "limits") if k not in ours]
        if lacking: bad("ours has no " + ", ".join(lacking)); continue
        if status not in STATUS: bad(f"`{status}` is no status")
        for p in ours["path"]:
            if SEALED.search(p) or ".." in pathlib.PurePath(p).parts or p.startswith("/"): bad(f"{p} isn't a path that a row may name")
            elif not (top / p).exists(): bad(f"{p} isn't there")
        good = []
        for t in ours["test"]:
            why = test_is_there(t, top, seen)
            if why: bad(f"{t} {why}")
            else: good.append(t)
        if status == "verified end-to-end" and not any(WHOLE.match(t) for t in good): bad("says verified, and no test of it goes through the built program")
        if status in ("fixture-only", "partial", "verified end-to-end", "implemented but unverified", "possible through existing interfaces") and not ours["path"]: bad("something is there, but not where")
        if status == "fixture-only" and not good: bad("says fixture-only, and has no test with one")
        if status not in ("missing", "inapplicable", "unknown") and not ours["interface"]: bad("nobody can tell how to use it")
        if status != "verified end-to-end" and not ours["limits"]: bad("says that something is lacking, and not what")

        if set(r["competitors"]) != set(products): bad("not the same competitors as at the top: " + ", ".join(sorted(set(r["competitors"]) ^ set(products))))
        for name, c in r["competitors"].items():
            def off(what): bad(f"{name}: {what}")
            if c.get("support") not in STATUS: off(f"`{c.get('support')}` is no status")
            if not c.get("version") or not DATE.fullmatch(c.get("date", "")): off("no version or date")
            if c.get("known") not in KNOWN or c.get("from") not in FROM: off("how do we know, and from whom?")
            if c.get("support") == "unknown":
                if not c.get("searched") and not c.get("evidence"): off("unknown, and not what was looked for")
            elif not c.get("evidence"): off("no address")
            e = c.get("evidence", "")
            if e and not e.startswith("https://") and not (top.parent / e).exists(): off(f"{e} isn't there")
            if c.get("support") == "verified end-to-end" and (c.get("known") != "observed" or not (top.parent / c.get("seen", "-")).exists()): off("says verified, and nobody here saw it")

        p = r["priority"]
        if not all(isinstance(p.get(k), int) and 1 <= p[k] <= 5 for k in ("impact", "leverage", "consequence", "cost")) or not p.get("why"): bad("a priority has four numbers from 1 to 5 and a reason")
        elif p.get("score") != p["impact"] + p["leverage"] + p["consequence"] - p["cost"]: bad("the score is impact + leverage + consequence - cost")
    return out

def cell(text): return str(text).replace("|", "\\|").replace("\n", " ")

def counts(rows, who):
    return collections.Counter((r["ours"]["status"] if who == "ours" else r["competitors"][who]["support"]) for r in rows)

def page(data):
    rows, products = data["rows"], data["products"]
    out = []; say = out.append
    say("# What people want, and who gives it to them\n")
    say("<!-- Written by parity/make.py from parity/matrix.json. Change those, not this. -->\n")
    say(f"{len(rows)} things that people want from an agent, in their words, and what Blood and {len(products)} others do about each. "
        "Each address, quote, setup step and test is in [matrix.json](../parity/matrix.json), and `python3 parity/make.py --show ROW` prints one row. "
        "What a person who comes from Hermes would miss first is in [notes.md](../parity/notes.md).\n")
    say("## How to read it\n")
    say("| | For Blood | For the others |\n|---|---|---|")
    words = {"verified end-to-end": ("a test goes through the built program, with a pretend model", "somebody here ran it and saw it"),
             "implemented but unverified": ("it is there, and no test sees the whole of it", "their documents or their source say so. Nobody here tried it"),
             "fixture-only": ("tested against a stand-in for the service, and never with the real one", "not used"),
             "partial": ("some of it", "some of it"),
             "possible through existing interfaces": ("you could write or wire it. That isn't having it", "the same"),
             "blocked by architecture": ("it can't be added without changing how things are built", "the same"),
             "missing": ("not there", "they say no, or their own list doesn't have it"),
             "unknown": ("nobody looked", "nothing was found. The words that were looked for are in the row"),
             "inapplicable": ("makes no sense here", "makes no sense for it")}
    for s, sign in STATUS.items(): say(f"| {sign} {s} | {words[s][0]} | {words[s][1]} |")
    say("\n**The two columns aren't equally strict.** For Blood a promise without a test is `○`. For the others `○` is as good as we can say without running them, and most of it is probably true. "
        "So count what is missing, and not the dots. A dash was easier to find for us, because we know where to look.\n")
    say("Only what the makers of a program offer themselves was counted, with what they need for it. Their plugins by others are many, and weren't tried.\n")

    say("## Who was looked at\n")
    say("| | Version | Released | From | License | Checked |\n|---|---|---|---|---|---|")
    b = data["blood"]; say(f"| **Blood** | {b['version']} at `{b['commit']}` | | this repository | as this repository | {b['checked']} |")
    for p in products.values(): say(f"| {p['name']} | {cell(p['version'])} | {cell(p['released'])} | {cell(p['source'])}{' at `' + p['commit'][:12] + '`' if p.get('commit') else ''} | {cell(p['license'])} | {p['checked']} |")
    say("")
    for p in products.values():
        if not p["kind"] == "open": say(f"- {p['name']}: {p['kind']}.")

    say("\n## How much of it is there\n")
    say("Four ways to set it up. *Minimal* is the program and a model. *Developer* adds a project and Git. *Personal* adds a phone, mail and a calendar. *Complete* is every row.\n")
    for install in INSTALLS:
        mine = [r for r in rows if install in r["installs"]]
        say(f"**{install.capitalize()}**, {len(mine)} rows\n")
        say("| | " + " | ".join(STATUS.values()) + " |\n|---|" + "---:|" * len(STATUS))
        for who in ["ours", *products]:
            c = counts(mine, who); say(f"| {'**Blood**' if who == 'ours' else products[who]['name']} | " + " | ".join(str(c[s] or "") for s in STATUS) + " |")
        say("")

    say("## What it takes to use ours\n")
    say("What you do before it works, after the harness itself is built. Counted where there is more to do than to type its name. "
        "For Hermes it is what its documents say. Where it is empty nobody counted, which isn't the same as nothing.\n")
    say("| | Steps | Needs | Hermes: steps | Hermes: needs |\n|---|---:|---|---:|---|")
    for r in sorted((r for r in rows if r["ours"].get("setup")), key=lambda r: -len(r["ours"]["setup"])):
        h = r["competitors"].get("hermes", {}); say(f"| {cell(r['outcome'])} ({r['id']}) | {len(r['ours']['setup'])} | {cell('; '.join(r['ours'].get('needs', [])))} | {len(h.get('setup', [])) or ''} | {cell('; '.join(h.get('needs', [])))} |")

    say("\n## What to do next\n")
    say("Everything that isn't done, by impact on people + what else needs it + what happens if it fails − what it costs, each from 1 to 5. The numbers are a judgement, and the reasons are there to argue with.\n")
    say("| | Missed after | Now | Impact | Leverage | Failure | Cost | Sum | Why | Next |\n|---|---|---|---:|---:|---:|---:|---:|---|---|")
    todo = sorted((r for r in rows if r["ours"]["status"] not in ("verified end-to-end", "inapplicable")), key=lambda r: (-r["priority"]["score"], WHEN.index(r["missed"]["when"]), r["id"]))
    for r in todo[:40]:
        p = r["priority"]; say(f"| {cell(r['outcome'])} ({r['id']}) | an {r['missed']['when']} | {STATUS[r['ours']['status']]} | {p['impact']} | {p['leverage']} | {p['consequence']} | {p['cost']} | {p['score']} | {cell(p['why'])} | {cell(r['next'])} |".replace("| an week", "| a week").replace("| an month", "| a month"))
    say(f"\n{len(todo) - 40} more are in the tables below." if len(todo) > 40 else "")

    areas = list(dict.fromkeys(r["area"] for r in rows))
    short = {"claude": "Claude", "letta": "Letta", "reference": "loop", "hermes": "Hermes"}
    for area in areas:
        mine = [r for r in rows if r["area"] == area]
        say(f"\n## {area}\n")
        say("| | Blood | " + " | ".join(short.get(k, p["name"]) for k, p in products.items()) + " |\n|---|:-:|" + ":-:|" * len(products))
        for r in mine: say(f"| {cell(r['outcome'])} | **{STATUS[r['ours']['status']]}** | " + " | ".join(STATUS[r["competitors"][k]["support"]] for k in products) + " |")
        say("")
        for r in mine:
            o = r["ours"]; use = f" Use: {o['interface']}." if o["interface"] else ""; tests = f" {len(o['test'])} test{'s' * (len(o['test']) != 1)}." if o["test"] else " No test."
            say(f"- `{r['id']}` {o['status']}.{use}{tests} {o['limits']}".rstrip())
    return "\n".join(out).rstrip() + "\n"

def show(data, i):
    r = next((r for r in data["rows"] if r["id"] == i), None)
    if not r: sys.exit(f"There is no row {i}. Such as: {', '.join(r['id'] for r in data['rows'] if i.split('-')[0] in r['id'])[:400]}")
    print(f"{r['id']}: {r['outcome']}\nMissed by: {r['missed']['who']}, after an hour, a week or a month: {r['missed']['when']}\n\nBlood: {r['ours']['status']}")
    for k in ("path", "interface", "test", "setup", "needs", "limits"):
        v = r["ours"].get(k)
        if v: print(f"  {k}: {v if isinstance(v, str) else (chr(10) + '    ').join(['', *v])}")
    print(f"  next: {r['next']}")
    for k, c in r["competitors"].items():
        print(f"\n{data['products'][k]['name']} {c['version']}: {c['support']} ({c['known']}, {c['from']}, {c['date']})")
        for key in ("evidence", "seen", "quote", "note", "searched"):
            if c.get(key): print(f"  {key}: {c[key]}")
        for key in ("setup", "needs"):
            if c.get(key): print(f"  {key}: {'; '.join(c[key])}")

def main(args, here=HERE, top=TOP):
    data = json.loads((here / "matrix.json").read_text())
    if args[:1] == ["--show"] and len(args) == 2: return show(data, args[1])
    if args not in ([], ["--check"]): sys.exit(__doc__)
    wrong = problems(data, top)
    if wrong: sys.exit("\n".join(wrong) + f"\n{len(wrong)} mistakes in matrix.json")
    text, at = page(data), top / "docs" / "parity.md"
    if args == ["--check"]:
        if not at.exists() or at.read_text() != text: sys.exit("docs/parity.md isn't what matrix.json says. Run: python3 parity/make.py")
    else: at.write_text(text)
    c = counts(data["rows"], "ours"); print(f"{len(data['rows'])} rows. " + ", ".join(f"{c[s]} {s}" for s in STATUS if c[s]))

if __name__ == "__main__": main(sys.argv[1:])
