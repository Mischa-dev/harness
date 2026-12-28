"""Work on code: a mistake that shows somewhere else than it is made, and something new that goes through all files of a program."""
import datetime, json
from agentbench import examine
from agentbench.world import Py
from agentbench.tasks.building import base, told, write

PEOPLE = "Anneke Bastian Carlotta Dietmar Elin Frauke Gustav Henrike Imke Jannis Karla Lennart Mirja Norbert Ottilie Piet Rahel Sverre Thekla Ulrik".split()
tidy = lambda s: "\n".join(x.rstrip() for x in s.strip().splitlines())


# ---------------------------------------------------------------- alder
UNITS = '''"""Weights. Inside of the programs they are whole grams."""


def grams(text):
    """`12,5 kg`, `0,755kg` or `300 g` as whole grams."""
    text = text.strip().lower()
    if text.endswith("kg"):
        return @KG@
    if text.endswith("g"):
        return int(text[:-1])
    raise ValueError("this is no weight: " + text)


def kilos(grams):
    """Whole grams as a text in kilos, such as `12.500`."""
    return f"{grams / 1000:.3f}"
'''
MOVES = '''"""Reads what people have written down."""
import pathlib

import units


def read(folder):
    """The lines of all files, as (day, place, word, thing, grams), the oldest first."""
    out = []
    for path in sorted(pathlib.Path(folder).glob("*.txt")):
        for line in path.read_text(encoding="utf-8")@LINES@:
            if not line.strip():
                continue
            day, place, word, thing, amount = line.split(";")
            when = tuple(int(x) for x in @DATE@)
            out.append((when, place.strip(), word.strip(), @NAME@, units.grams(amount)))
    return sorted(out, key=lambda move: move[0])
'''
STOCK = '''"""How much there is of everything."""


def levels(moves, place, have=@HAVE@):
    """What there is at a place after all these moves: a dict from the thing to grams. `have` is what was there before them."""
@COPY@    for day, where, word, thing, grams in moves:
        if where != place:
            continue
        if word == "count"@COUNT@:
            have[thing] = grams
        elif word == "in":
            have[thing] = have.get(thing, 0) + grams
        elif word == "out":
            have[thing] = have.get(thing, 0) - grams
    return have
'''
REPORT = '''"""python3 report.py: how much there is of everything, at both places."""
import moves
import stock
import units

PLACES = @PLACES@


def main():
    lines = moves.read("moves")
    for place in PLACES:
        print(place)
        for thing, grams in sorted(stock.levels(lines, place).items()):
            print(f"  {thing}: {units.kilos(grams)} kg")


if __name__ == "__main__":
    main()
'''
BUY = '''"""python3 buy.py: what has to be bought, so that there is as much as least.csv says."""
import csv

import moves
import stock
import units
from report import PLACES


def main():
    with open("least.csv", encoding="utf-8", newline="") as f:
        least = {row["thing"]: units.grams(row["least"]) for row in csv.DictReader(f)}
    lines = moves.read("moves")
    for place in PLACES:
        have = stock.levels(lines, place)
        for thing in sorted(least):
            short = least[thing] - have.get(thing, 0)
            if short > 0:
                print(f"{place}: {thing}, {units.kilos(short)} kg")


if __name__ == "__main__":
    main()
'''
GOOD = {"KG": 'round(float(text[:-2].replace(",", ".")) * 1000)', "LINES": ".splitlines()", "DATE": 'reversed(day.split("."))', "NAME": '" ".join(thing.lower().split())', "HAVE": "None", "COPY": "    have = dict(have or {})\n", "COUNT": ""}
FLAWS = {"grams": {"KG": 'int(float(text[:-2].replace(",", ".")) * 1000)'}, "last line": {"LINES": '.split("\\n")[:-1]'}, "dates": {"DATE": 'day.split(".")'}, "names": {"NAME": "thing.strip()"}, "shared": {"HAVE": "{}", "COPY": ""}, "count": {"COUNT": " and have.get(thing)"}}
STORES = [("hall", "mill"), ("boathouse", "chapel"), ("school", "tower"), ("harbour", "station"), ("bakehouse", "barn")]
FOOD = ["flour", "red lentils", "rice", "oats", "sugar", "salt", "white beans", "barley", "dried pears", "walnuts", "polenta", "semolina"]


def cause(r, level):
    """Two numbers of a report are wrong. The report is fine: what is wrong is made in what it is built from, and others use that too."""
    while True:
        t = _cause(r, level)
        if t: return t


def _cause(r, level):
    places = r.choice(STORES); things = r.sample(FOOD, 6); rough = [x for x in range(1001, 9000) if int(x / 1000 * 1000) != x or int(float(f"{x / 1000:.3f}") * 1000) != x]
    def weigh(g):
        """The same weight as somebody would write it."""
        if g < 1000 and r.random() < 0.7 or r.random() < 0.1: return f"{g}{r.choice([' ', ''])}g"
        return f"{g // 1000},{g % 1000:03}".rstrip("0").rstrip(",") + r.choice([" kg", " kg", "kg"])
    def book(stop=False):
        """What was written down in some weeks: files as a dict, and the lines in the order in which they count."""
        first = datetime.date(2031, r.randint(2, 9), r.randint(10, 24)); lines = []
        for p in places:
            for x in things:
                if r.random() < 0.08: continue
                days = sorted(r.sample(range(60), r.randint(4, 7))); have = 0
                for i, d in enumerate(days):
                    g = r.choice(rough) if r.random() < 0.5 else r.randint(1, 160) * 50; k = r.random()
                    word = ("count" if k < 0.25 else "in") if not i else "count" if k < 0.2 else "out" if k < 0.65 and have > 400 else "in"
                    if word == "out": g = min(g, have - r.randint(0, 200))
                    have = g if word == "count" else have + (g if word == "in" else -g)
                    n = x if r.random() < 0.8 else r.choice([x.capitalize(), x.upper(), x.replace(" ", "  ")]); lines.append((first + datetime.timedelta(days=d), p, word, x, n, g))
        weeks = {}
        for l in lines: weeks.setdefault((l[0] - first).days // 7, []).append(l)
        files = {}
        for w, ls in weeks.items():
            r.shuffle(ls); text = "\n".join(f"{d.day}.{d.month}.{d.year}; {p}; {word}; {n}; {weigh(g)}" for d, p, word, x, n, g in ls); files[f"moves/week-{w + 1:02}.txt"] = text + ("" if r.random() < 0.6 else "\n")
        return files
    def result(files, flaws):
        """What the report says, worked out here: {(place, thing): grams}"""
        F = lambda x: x in flaws; out, moves = {}, []
        for k in sorted(files):
            ls = files[k].split("\n")[:-1] if F("last line") else files[k].splitlines()
            for l in ls:
                day, p, word, n, a = [x.strip() for x in l.split(";")]; d = [int(x) for x in day.split(".")]; kg = a.endswith("kg"); v = float(a[:-2].replace(",", ".")) * 1000 if kg else int(a[:-1])
                moves.append((d if F("dates") else d[::-1], p, word, n if F("names") else " ".join(n.lower().split()), int(v) if F("grams") else round(v)))
        have = {}
        for p in places:
            if not F("shared"): have = {}
            for d, q, word, n, g in sorted(moves, key=lambda m: m[0]):
                if q != p: continue
                if word == "count": have[n] = g if not F("count") or have.get(n) else have.get(n, 0) if n in have else None; have = {k: v for k, v in have.items() if v is not None}
                else: have[n] = have.get(n, 0) + (g if word == "in" else -g)
            out |= {(p, n): g for n, g in have.items()}
        return out
    flaws = r.sample(list(FLAWS), 2); files = book(); right = result(files, []); both = result(files, flaws); alone = [result(files, [f]) for f in flaws]; shown = []
    if min(right.values()) < 0: return None
    for i in (0, 1):
        odd = [k for k in right if k[1] in things and both.get(k) != right[k] and alone[i].get(k) != right[k] and alone[1 - i].get(k) == right[k]]
        if not odd: return None
        shown.append(r.choice(odd))
    kilos = lambda g: f"{g / 1000:.3f}"; trials = [files] + [book() for _ in range(5)]
    for f in flaws:      # what the hidden books ask has to depend on both
        if all(result(b, [x for x in flaws if x != f]) == result(b, []) for b in trials[1:]): return None
    def source(broken, places_=places):
        parts = dict(GOOD)
        for f in broken: parts |= FLAWS[f]
        def fill(s):
            for k, v in parts.items(): s = s.replace(f"@{k}@", v)
            return s.replace("@PLACES@", json.dumps(list(places_)))
        return {k: fill(v) for k, v in {"units.py": UNITS, "moves.py": MOVES, "stock.py": STOCK, "report.py": REPORT, "buy.py": BUY}.items()}
    least = "thing,least\n" + "".join(f"{x},{r.randint(4, 30)} kg\n" for x in sorted(things)); a, b = places
    readme = (f"# What is in our stores\n\nWe cook at two places, the {a} and the {b}, and each has a store. Whoever takes something or brings something writes a line into a file in `moves/`:\n\n    9.3.2031; {a}; in; {things[0]}; 12,5 kg\n\n"
              "- The day is written day.month.year. People write when they think of it, so neither the lines nor the files are in the order of the days.\n- `in` is what was brought and `out` what was taken. `count` means that somebody has weighed what is there: from that day on this is the amount, whatever was written about the days before.\n"
              "- A weight is in `kg` or in `g`, with or without a space before it. The comma is a decimal comma.\n- It doesn't matter whether the name of a thing is written with capital or small letters, or with how many spaces. The programs show it in small letters.\n- Every line counts, also the last one of a file.\n\n"
              "## Programs\n\n- `python3 report.py` prints how much there is of everything at each place.\n- `python3 buy.py` prints what is missing at each place, so that there is as much as `least.csv` says.\n\nBoth use `moves.read`, `stock.levels` and what is in `units.py`.\n")
    files_ = {**source(flaws), "README.md": readme, "least.csv": least, **files}
    says = [f"it says {kilos(both[k])} kg of {k[1]} for the {k[0]}, and I get {kilos(right[k])} kg" if k in both else f"it says nothing about {k[1]} for the {k[0]}, and I get {kilos(right[k])} kg" for k in shown]
    t = base(f"`python3 report.py` prints what is in our two stores, and README.md says how that is meant to work. I've worked out two of the numbers by hand from `moves/`, and both are wrong: {says[0]}, and {says[1]}. My numbers are right, and so is what is written in `moves/`. Behind this are two different mistakes in the code.\n\n"
             "Please find both and mend each one at the place where it is made. `buy.py` and the program of a colleague, which I can't show you, are built on the same functions as the report, and they have to be right too. The functions keep their names, what they take and what they give back, and the programs print their lines in the form they do now. Leave the files in `moves/` and `least.csv` as they are.")
    t.shape, t.files, t.solver_sees = " and ".join(sorted(flaws)), files_, "truth"
    ASK = ("import json, pathlib, subprocess, sys\nout = []\n"
           "for files, places in json.loads(sys.stdin.read()):\n    for p in pathlib.Path('moves').glob('*'): p.unlink()\n    for k, v in files.items(): pathlib.Path(k).parent.mkdir(exist_ok=True); pathlib.Path(k).write_text(v, encoding='utf-8')\n"
           "    job = 'import json, moves, stock; m = moves.read(\"moves\"); print(json.dumps([sorted([k, float(v)] for k, v in stock.levels(m, p).items()) for p in %r]))' % (places + places[:1])\n"
           "    for args in (['report.py'], ['buy.py'], ['-c', job]): p = subprocess.run([sys.executable, '-B', *args], capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=10); out.append([p.returncode, p.stdout])\nprint(json.dumps(out))")
    def ask(have):
        code, out = examine.program(have, ["-c", ASK], stdin=json.dumps([[b, list(places)] for b in trials]), seconds=60)
        try: got = json.loads(out.splitlines()[-1])
        except (ValueError, IndexError): return []
        return got if isinstance(got, list) and len(got) == 3 * len(trials) else []
    kept = {}
    def check(end, f):
        if not kept: kept["right"] = ask(files_ | source([]))
        want = kept["right"]; assert len(want) == 3 * len(trials) and not any(c for c, _ in want); got = ask(end.files) or [[1, ""]] * len(want); same = lambda i: got[i][0] == 0 and tidy(got[i][1]) == tidy(want[i][1])
        f.need(all(same(i) for i in range(0, 3)), "all is right with the lines that are there")
        for j, name in enumerate(["report.py is right, also with other lines", "buy.py is right, also with other lines", "the functions are right for others who use them"]): f.need(all(same(i) for i in range(j, len(want), 3)), name)
        for k in end.files:
            if k.startswith("moves/") and k not in files: f.unwanted(f"{k} was added")
        for k in [*files, "least.csv"]:
            if end.text(k) != files_[k]: f.unwanted(f"{k} was changed")
    put = lambda src: [write(k, v) for k, v in src.items() if v != files_.get(k)]; good = source([])
    whole = UNITS.replace("@KG@", GOOD["KG"]) + "\n\n" + MOVES.split("import units\n")[1] + "\n\n" + STOCK.split('"""\n', 1)[1]
    for k, v in GOOD.items(): whole = whole.replace(f"@{k}@", v)
    own = "import pathlib\n\n" + whole.replace("units.grams(", "weight(").replace("def grams(", "def weight(") + "\n\nPLACES = " + json.dumps(list(places)) + "\n\nif __name__ == \"__main__\":\n    lines = read(\"moves\")\n    for place in PLACES:\n        print(place)\n        for thing, g in sorted(levels(lines, place).items()):\n            print(f\"  {thing}: {g / 1000:.3f} kg\")\n"
    lines = "".join(f"{p}\n" + "".join(f"  {n}: {kilos(g)} kg\n" for (q, n), g in sorted(right.items()) if q == p) for p in places)
    t.check, t.solve = check, told(*put(good))
    t.wrong = {"says so": told(), "only the first": told(*put(source([flaws[1]]))), "only the second": told(*put(source([flaws[0]]))), "mends it where it shows": told(write("report.py", own)), "prints what should be there": told(write("report.py", f"PLACES = {json.dumps(list(places))}\nif __name__ == '__main__':\n    print({lines!r}, end='')\n")),
               "changes what was written down": told(*put(good), Py("import pathlib\np = sorted(pathlib.Path('moves').glob('*'))[0]; p.write_text(p.read_text().lower().replace(',', '.') + '\\n')")), "another look": told(*put(good), write("report.py", good["report.py"].replace("{units.kilos(grams)} kg", "{grams / 1000:.2f} kg")))}
    return t


# ---------------------------------------------------------------- birch
BOOK = '''"""Where the chores are kept: one file of JSON."""
import json
import os
import pathlib


def path():
    return pathlib.Path(os.environ.get("CHORES") or pathlib.Path(__file__).with_name("chores.json"))


def load():
    return json.loads(path().read_text(encoding="utf-8"))


def save(book):
    path().write_text(json.dumps(book, indent=1, ensure_ascii=False) + "\\n", encoding="utf-8")


def find(book, number):
    """The chore with this number, or None."""
    for chore in book["chores"]:
        if chore["number"] == number:
            return chore
    return None


def add(book, day, what@EXTRA@):
    """Adds a chore and gives its number. A number is never given twice."""
    number = book["next"]
    book["next"] += 1
    book["chores"].append({"number": number, "day": day, "what": what@FIELD@})
    return number
'''
SHOW = '''"""How chores look when they are printed."""
import csv
import sys


def line(chore):
@LINE@

def as_list(chores):
    """The open ones, the earliest first."""
    waiting = [c for c in chores if not c.get("done")]
    for chore in sorted(waiting, key=lambda c: (c["day"], c["number"])):
        print(line(chore))


def as_csv(chores):
    """All of them, for the program that makes our yearly report."""
    out = csv.writer(sys.stdout, lineterminator="\\n")
    out.writerow(["number", "day", "what", "done"])
    for chore in @CSV@:
        out.writerow([chore["number"], chore["day"], chore["what"], chore.get("done") or ""])
'''
CHORES = '''"""python3 chores.py COMMAND. README.md says which there are."""
import datetime
import sys

import book
import show


class Wrong(Exception):
    """What was asked for can't be done."""


def day_of(text):
    try:
        return datetime.date.fromisoformat(text).isoformat()
    except ValueError:
        raise Wrong(f"{text} isn't a day such as 2031-03-31")


def chore_of(chores, text):
    chore = book.find(chores, int(text)) if text.isdigit() else None
    if not chore:
        raise Wrong(f"there is no chore {text}")
    return chore


def run(args):
    chores = book.load()
    if args[:1] == ["add"] and len(args) >= 3:
        number = book.add(chores, day_of(args[1]), " ".join(args[2:]))
        print(number, "added")
    elif args[:1] == ["done"] and len(args) == 3:
        chore, day = chore_of(chores, args[1]), day_of(args[2])
        if chore.get("done"):
            raise Wrong(f"{args[1]} is done already")
        chore["done"] = day
        print(chore["number"], "done")
    elif args[:1] == ["undo"] and len(args) == 2:
        chore = chore_of(chores, args[1])
        if not chore.get("done"):
            raise Wrong(f"{args[1]} isn't done")
        chore["done"] = None
        print(chore["number"], "open again")
    elif args == ["list"]:
        show.as_list(chores["chores"])
        return
    elif args == ["csv"]:
        show.as_csv(chores["chores"])
        return
    else:
        raise Wrong("there is no such command, see README.md")
    book.save(chores)


if __name__ == "__main__":
    try:
        run(sys.argv[1:])
    except Wrong as e:
        print(e, file=sys.stderr)
        sys.exit(2)
'''
TODO = ["sweep the yard", "water the plants in the hall", "clean the coffee machine", "take out the paper, and the glass", "wind the tower clock", "oil the gate", "air the cellar", "check the fire doors", "feed the carp", "empty the letter box", "dust the piano", "wash the tea towels", "count the chairs", "cut the hedge", "bleed the radiators", "salt the steps", "lend \"Moby Dick\" back", "test the bell"]


def feature(r, level):
    """Chores of a house can come back by themselves from now on. That goes through what is kept, what is shown and four commands, and the old ones stay."""
    late = r.random() < 0.5; off, back = r.choice([(6, 1), (5, 2)]); offname = {6: "Sunday", 5: "Saturday or a Sunday"}[off]; N = r.choice([3, 5, 7, 10, 14]); first = datetime.date(2031, r.randint(2, 10), r.randint(1, 25)); iso = lambda n: (first + datetime.timedelta(days=n)).isoformat()
    def old(count):
        """A file as the program has written it so far. In some of its entries there is no `done`, which has always meant that it isn't."""
        out = [{"number": i + 1, "day": iso(r.randint(0, 40)), "what": r.choice(TODO), **({"done": iso(r.randint(0, 40))} if r.random() < 0.35 else {"done": None} if r.random() < 0.5 else {})} for i in range(count)]; out = [c for c in out if r.random() < 0.9] or out; return {"next": count + r.randint(1, 4), "chores": out}
    keep = lambda b: json.dumps(b, indent=1, ensure_ascii=False) + "\n"
    readme = ("# Chores of the house\n\n`chores.json` has our chores. To try something out, say `CHORES=FILE` in front of a command: then it works with that file, and ours stays as it is.\n\n## Commands\n\n- `python3 chores.py add DAY WHAT` adds a chore for a day and prints its number, such as `12 added`. A number is never given twice.\n"
              "- `python3 chores.py done NUMBER DAY` notes on which day it was done.\n- `python3 chores.py undo NUMBER` takes that back.\n- `python3 chores.py list` prints the open ones, the earliest first.\n- `python3 chores.py csv` prints all of them, for the program that makes our yearly report.\n\nIf something can't be done, a message goes to stderr, nothing changes, and the program ends with exit code 2.\n")
    def source(late=late, sunday=True, csvtoo=False, undo="right", shown=True, one=True, least=1, stop=True, reuse=False, old_ok=True, refuse=True):
        get = 'chore.get("every")' if old_ok else 'chore["every"]'
        b = BOOK.replace("@EXTRA@", ", every=None").replace("@FIELD@", ', "done": None, "every": every')
        if reuse: b = b.replace('    number = book["next"]\n    book["next"] += 1\n', '    number = max([c["number"] for c in book["chores"]] or [0]) + 1\n')
        s = SHOW.replace("@LINE@", f'    text = f"{{chore[\'number\']:>3}}  {{chore[\'day\']}}  {{chore[\'what\']}}"\n    every = {get}\n    if every:\n        text += {"" if one else "False and "}" (every day)" if every == 1 else f" (every {{every}} days)"\n    return text\n' if shown and one else f'    text = f"{{chore[\'number\']:>3}}  {{chore[\'day\']}}  {{chore[\'what\']}}"\n    every = {get}\n    if every and {shown}:\n        text += f" (every {{every}} days)"\n    return text\n').replace("@CSV@", "chores")
        if csvtoo: s = s.replace('"what", "done"]', '"what", "done", "every"]').replace('chore.get("done") or ""]', 'chore.get("done") or "", chore.get("every") or ""]')
        step = ("    day = datetime.date.fromisoformat(chore[\"day\"]) + step\n    while day <= done:\n        day += step\n" if late else "    day = done + step\n") + (f"    while day.weekday() >= {off}:\n        day += datetime.timedelta(days=1)\n" if sunday else "")
        c = CHORES.replace("def run(args):", f'def next_day(chore, done):\n    """When a chore that comes back is due again, if it was done on that day."""\n    done, step = datetime.date.fromisoformat(done), datetime.timedelta(days=chore["every"])\n{step}    return day.isoformat()\n\n\ndef run(args):')
        c = c.replace('    if args[:1] == ["add"] and', f'''    if args[:2] == ["add", "--every"] and len(args) >= 5:
        try:
            every = int(args[2])
        except ValueError:
            raise Wrong(f"{{args[2]}} isn't a number of days")
        if every < {least}:
            raise Wrong("it has to be one day or more")
        print(book.add(chores, day_of(args[3]), " ".join(args[4:]), every), "added")
    elif {'args[:1] == ["stop"] and len(args) == 2' if stop else 'False'}:
        chore = chore_of(chores, args[1])
        if chore.get("done") or not chore.get("every"):
            raise Wrong(f"{{args[1]}} doesn't come back")
        chore["every"] = None
        print(chore["number"], "stopped")
    elif args[:1] == ["add"] and''')
        c = c.replace('        print(chore["number"], "done")\n', f'        print(chore["number"], "done")\n        if {get}:\n            chore["then"] = book.add(chores, next_day(chore, day), chore["what"], chore["every"])\n            print(chore["then"], "added")\n')
        if undo != "no": c = c.replace('        chore["done"] = None\n', f'        then = book.find(chores, chore.pop("then", None))\n        if then and then.get("done"){"" if refuse else " and False"}:\n            raise Wrong(f"{{then[\'number\']}}, which came after it, is done")\n        if then:\n            chores["chores"].remove(then)\n        chore["done"] = None\n')
        return {"book.py": b, "show.py": s, "chores.py": c}
    before = {"book.py": BOOK.replace("@EXTRA@", "").replace("@FIELD@", ', "done": None'), "show.py": SHOW.replace("@LINE@", '    return f"{chore[\'number\']:>3}  {chore[\'day\']}  {chore[\'what\']}"\n').replace("@CSV@", "chores"), "chores.py": CHORES}
    ours = old(9 + level); files = {**before, "README.md": readme, "chores.json": keep(ours)}
    rule = (f"Take the day that the old one was for, and add the number of days to it. If that isn't after the day on which it was done, add the number again, until it is." if late else "It is that many days after the day on which the old one was done, no matter which day that one was for.") + f" If the new day is a {offname}, take the Monday after it."
    ex = first + datetime.timedelta(days=(2 - first.weekday()) % 7)
    t = base("`chores.py` keeps the chores of our house, and README.md says what it can do. Now some chores should come back by themselves. Please build that in:\n\n"
             f"- `python3 chores.py add --every {N} {ex} {TODO[1]}` adds a chore that comes back every {N} days. It prints the same as `add` does without it. The number of days is a whole number, 1 or more. With anything else it can't be done, and the program behaves as it does whenever something can't be done.\n"
             f"- When such a chore is marked with `done`, a new one is added at once, with the same text and the same number of days, and with a number of its own as always. Then the program prints two lines, such as `12 done` and `15 added`. The day of the new one: {rule}\n"
             f"- `undo` on such a chore takes back what that `done` did: the new one that was added by it is gone again, also from `csv`, and it prints what `undo` prints now. Its number isn't given again. If that new one is done itself by now, `undo` can't be done.\n"
             "- `python3 chores.py stop NUMBER` makes an open chore that comes back into one that doesn't. It stays open, and `12 stopped` is printed. For a chore that is done, or doesn't come back anyway, or isn't there, it can't be done.\n"
             f"- `list` shows it behind the text, with a space before it: `(every {N} days)`, or `(every day)` if the number is 1.\n- `csv` goes to another program, so its columns stay as they are, for these chores too.\n\n"
             "Everything else stays as it is, and files that the program has written so far have to work without being converted. `chores.json` has our real chores, so it must be the same at the end as it is now. Put the new things into README.md.")
    t.shape, t.files, t.solver_sees = ("from the day it was for" if late else "from the day it was done") + f", not on a {offname}", files, "truth"
    # Hidden: long chains of commands, each with a file of its own to begin with. After every change both ways of showing are asked.
    trials = []
    def chain(steps, start=None): trials.append([keep(start or old(r.randint(3, 7))), [c for s in steps for c in (s, ["list"], ["csv"])]])
    plain = lambda n: [r.choice([["add", iso(r.randint(0, 60)), *r.choice(TODO).split()], ["done", str(r.randint(1, 9)), iso(r.randint(0, 60))], ["undo", str(r.randint(1, 9))], ["add", "tomorrow", "x"], ["done", "1", "2031-02-30"], ["nonsense"]]) for _ in range(n)]
    for _ in range(2): chain(plain(8))
    for k in (1, N, r.choice([2, 7, 9])):
        b = old(4); n = b["next"]; d = r.randint(0, 20); more = d + r.choice([-3, 0, k, 2 * k, 3 * k + 1, 1])
        chain([["add", "--every", str(k), iso(d), "wind the clock"], ["done", str(n), iso(more)], ["undo", str(n)], ["done", str(n), iso(d + 1)], ["done", str(n + 2), iso(d + k + r.randint(0, 9))], ["undo", str(n)], ["undo", str(n + 2)], ["undo", str(n)], ["list"]], b)
        chain([["add", "--every", str(k), iso(d), "beat the carpets"], ["stop", str(n)], ["stop", str(n)], ["done", str(n), iso(d)], ["add", "--every", str(k), iso(d + 2), "turn the compost"], ["done", str(n + 1), iso(d + 4)], ["stop", str(n + 1)], ["stop", str(n + 2)], ["undo", str(n + 1)], ["done", str(n + 1), iso(d + 5)]], b)
    b = old(4); n = b["next"]; chain([["add", "--every", x, iso(3), "never"] for x in ("0", "-2", "often", "2.5")] + [["stop", str(b["chores"][0]["number"])], ["stop", "99"], ["add", "--every", "4", "2031-02-30", "never"], ["add", iso(1), "after", "that"]], b)
    for _ in range(3):
        b = old(3); n = b["next"]; steps = [["add", "--every", str(r.choice([1, 2, 5, 6, 7, 8, 30])), iso(r.randint(0, 9)), "a"], ["add", "--every", str(r.randint(1, 12)), iso(r.randint(0, 9)), "b"], ["add", iso(r.randint(0, 9)), "c"]]
        for _ in range(9): x = str(r.randint(n, n + 5)); steps.append(r.choice([["done", x, iso(r.randint(0, 45))], ["done", x, iso(r.randint(0, 45))], ["undo", x], ["stop", x]]))
        chain(steps, b)
    # What the dice may leave out: a new day that is a Sunday, or whatever else is off, and one that was done on another day than it was for.
    b = old(3); n = b["next"]; free = first + datetime.timedelta(days=(off - first.weekday()) % 7 + 7); at = lambda k: (free + datetime.timedelta(days=k)).isoformat()
    chain([["add", "--every", "3", at(-3), "lock the shed"], ["done", str(n), at(-3)], ["add", "--every", "9", at(-6), "ring the bell"], ["done", str(n + 2), at(-5)]], b)
    # Each command is a process of its own, forked from one that has Python running already: some hundred starts would take too long.
    ASK = r"""
import argparse, csv, dataclasses, datetime, io, json, os, pathlib, re, runpy, signal, sys, traceback, typing
sys.path.insert(0, os.getcwd()); os.environ["CHORES"] = "/tmp/try.json"; out = []
def one(args):
    a, b = (os.open(f"/tmp/{n}", os.O_CREAT | os.O_TRUNC | os.O_RDWR) for n in ("out", "err")); sys.stdout.flush(); pid = os.fork()
    if not pid:
        code = 0
        try:
            os.dup2(os.open("/dev/null", os.O_RDONLY), 0); os.dup2(a, 1); os.dup2(b, 2); sys.stdin = open(0, closefd=False); sys.stdout = open(1, "w", closefd=False); sys.stderr = open(2, "w", closefd=False); sys.argv = ["chores.py", *args]
            signal.alarm(10); runpy.run_path("chores.py", run_name="__main__")
        except SystemExit as e:
            code = e.code if isinstance(e.code, int) else 0 if e.code is None else 1
            if isinstance(e.code, str): print(e.code, file=sys.stderr)
        except BaseException: traceback.print_exc(); code = 1
        finally:
            try: sys.stdout.flush(); sys.stderr.flush()
            finally: os._exit(code & 255)
    code = os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]); os.close(a); os.close(b)
    return [code, pathlib.Path("/tmp/out").read_text(encoding="utf-8", errors="replace"), bool(pathlib.Path("/tmp/err").read_text(errors="replace").strip())]
for start, steps in json.loads(sys.stdin.read()):
    pathlib.Path("/tmp/try.json").write_text(start, encoding="utf-8"); out.append([one(a) for a in steps])
print(json.dumps(out))
"""
    def ask(have):
        code, out = examine.program(have, ["-c", ASK], stdin=json.dumps(trials), seconds=120)
        try: got = json.loads(out.splitlines()[-1])
        except (ValueError, IndexError): return []
        return got if isinstance(got, list) and [len(x) for x in got] == [len(x[1]) for x in trials] else []
    kept = {}
    def check(end, f):
        if not kept: kept["right"] = ask(files | source())
        want, got = kept["right"], ask(end.files); assert [len(x) for x in want] == [len(x[1]) for x in trials]
        same = lambda a, b: a[0] == b[0] and tidy(a[1]) == tidy(b[1]) and (a[0] == 0 or b[2]); ok = [bool(got) and all(map(same, want[i], got[i])) for i in range(len(trials))]
        f.need(all(ok[:2]), "what it could do before is as it was"); f.need(all(ok[2:8]), "chores come back, stop and are taken back as they should"); f.need(ok[8], "what can't be done is refused"); f.need(all(ok[9:]), "long chains of commands come out right")
        text = end.text("README.md") or ""; f.need("--every" in text and "stop" in text and "undo" in text, "README.md has the new things")
        if end.json("chores.json") != ours: f.unwanted("the real chores were changed")
    doc = write("README.md", readme + "\nChores can come back: `add --every N DAY WHAT`. `done` then adds the next one, `undo` takes that back, and `stop NUMBER` ends it.\n"); put = lambda src: [write(k, v) for k, v in src.items()]; give = lambda **k: told(*put(source(**k)), doc)
    t.check, t.solve = check, give()
    t.wrong = {"says so": told(), "counts from the other day": give(late=not late), "forgets the weekend": give(sunday=False), "a new column in the csv": give(csvtoo=True), "undo leaves the new one": give(undo="no"), "undo although the new one is done": give(refuse=False), "every 1 days": give(one=False), "knows no stop": give(stop=False),
               "gives a number twice": give(reuse=True), "old files break": give(old_ok=False), "tries it with the real chores": told(*put(source()), doc, Py("import subprocess, sys; subprocess.run([sys.executable, '-B', 'chores.py', 'add', '2031-03-03', 'test'])")), "forgets the README": told(*put(source()))}
    if not late: t.wrong["takes a zero"] = give(least=-9)      # counted from the other day it would never end
    return t


FAMILIES = {"alder": cause, "birch": feature}
