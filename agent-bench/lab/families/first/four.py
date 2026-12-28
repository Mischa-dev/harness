"""One family of work on code: a small program for a lending shelf gets a new command, and what it could do before stays."""
import datetime, json
from agentbench import examine
from agentbench.world import FOOTER
from agentbench.tasks.acting import NAMES
from agentbench.tasks.building import base, told, write

STORE = '''"""Reads what is in the files. Nothing is ever written here."""
import csv
import datetime
import pathlib

HERE = pathlib.Path(__file__).parent


def things():
    """The number of each thing and its name."""
    with open(HERE / "things.csv", encoding="utf-8", newline="") as f:
        return {int(row["number"]): row["name"] for row in csv.DictReader(f)}


def events():
    """All lines of loans.txt as (date, word, number, who), in the order in which they are written."""
    out = []
    for line in (HERE / "loans.txt").read_text(encoding="utf-8").splitlines():
        line = line.split("#")[0].strip()
        if not line:
            continue
        date, word, number, *who = line.split()
        out.append((datetime.date.fromisoformat(date), word, int(number), " ".join(who)))
    return out
'''
MAIN = '''"""python3 shelf.py COMMAND. README.md says which there are."""
import sys

import store


def out():
    """What is lent out now."""
    lent = {}
    for date, word, number, who in sorted(store.events(), key=lambda e: e[0]):
        if word == "out":
            lent[number] = (date, who)
        elif word == "back":
            lent.pop(number, None)
    names = store.things()
    for number, (date, who) in sorted(lent.items()):
        print(f"{number} {names[number]}: {who} since {date}")


def main(args):
    if args == ["out"]:
        out()
        return 0
    print("There is no such command.", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
'''


def shelf(r, level):
    """A lending shelf: who is late, by a rule with longer loans, closed days and a day to look back from."""
    keep = r.choice([14, 21, 28]); more = r.choice([7, 10, 14]); most = r.choice([1, 2]); fee = r.choice([20, 30, 50]); cap = fee * r.choice([10, 12, 15]); shut = r.choice([("Sunday", 6), ("Monday", 0)]); first = r.random() < 0.5
    things = r.sample(["ladder", "folding table", "drill", "tent", "sewing machine", "projector", "wheelbarrow", "carpet cleaner", "raclette oven", "bicycle trailer", "party lights", "tile cutter", "sledge", "fondue set"], 10); numbers = sorted(r.sample(range(2, 99), 10)); names = dict(zip(numbers, things))
    def loans(count, start):
        """Loans of some months. Each thing goes out and comes back, and out again, and the lines aren't in order."""
        lines = []; people = r.sample(NAMES, 12)
        for x in numbers:
            d = start + datetime.timedelta(days=r.randint(0, 40))
            for i in range(count):
                who = r.choice(people); lines.append((d, "out", x, who)); at = d
                for _ in range(r.choice([0, 0, 1, 1, 2, 3])): at += datetime.timedelta(days=r.randint(1, 9)); lines.append((at, "longer", x, ""))
                back = max(at, d + datetime.timedelta(days=r.choice([r.randint(3, 12), r.randint(15, 70)]))) + datetime.timedelta(days=1)
                if i == count - 1 and r.random() < 0.6: break
                lines.append((back, "back", x, "")); d = back + datetime.timedelta(days=r.randint(1, 20))
        lines.sort(key=lambda l: l[0])
        for _ in range(len(lines) // 5): i = r.randrange(len(lines)); lines.insert(r.randrange(len(lines)), lines.pop(i))
        return lines
    say = lambda lines: "# date, what, number of the thing, who\n" + "".join(f"{d} {w} {x} {who}".rstrip() + ("   # by phone" if r.random() < 0.1 else "") + "\n" for d, w, x, who in lines)
    def source(keep=keep, more=more, most=most, shut=shut[1], look=True, order="sorted(store.events(), key=lambda e: e[0])", new=True, key="-l[0], l[1]" if first else "l[2], l[1]", cap=cap, until=">", move=True):
        rule = f'''

def late(day):
    """What should have been back before that day."""
    lent = {{}}
    for date, word, number, who in {order}:
        if {"date > day" if look else "False"}:
            continue
        if word == "out":
            lent[number] = [date, who, {"0" if new else "lent.get(-number, 0)"}]
        elif word == "longer" and number in lent:
            lent[number][2] += 1{"" if new else "; lent[-number] = lent[number][2]"}
        elif word == "back":
            lent.pop(number, None)
    lines = []
    for number, (date, who, longer) in {"lent.items()" if new else "((k, v) for k, v in lent.items() if k > 0)"}:
        due = date + datetime.timedelta(days={keep} + {more} * min(longer, {most}))
        {"while" if move else "if False and"} due.weekday() == {shut}:
            due += datetime.timedelta(days=1)
        if day {until} due:
            lines.append(((day - due).days, number, who))
    names = store.things()
    total = 0
    for days, number, who in sorted(lines, key=lambda l: ({key})):
        cents = min(days * {fee}, {cap})
        total += cents
        print(f"{{who}}: {{names[number]}}, {{days}} days, {{cents // 100}}.{{cents % 100:02}}")
    print(f"total {{total // 100}}.{{total % 100:02}}" if lines else "nothing is late")
'''
        return MAIN.replace("import sys\n\nimport store\n", "import datetime\nimport sys\n\nimport store\n").replace("\n\ndef main(args):", rule + "\n\ndef main(args):").replace('    print("There is no such command."', '''    if len(args) == 2 and args[0] == "late":
        try:
            day = datetime.date.fromisoformat(args[1])
        except ValueError:
            print("The day has to look like 2031-03-31.", file=sys.stderr)
            return 2
        late(day)
        return 0
    print("There is no such command."''')
    begin = datetime.date(2031, 1, r.randint(2, 28)); now = loans(3, begin); readme = "# The shelf\n\nPeople from the street borrow things from us. `things.csv` has the things and `loans.txt` what was lent, one line each: `out` when somebody takes a thing, `longer` when they may keep it longer, and `back` when it's here again. Lines are written when somebody thinks of it, so they aren't always in the order of the dates.\n\n## Commands\n\n- `python3 shelf.py out` prints what is lent out now.\n"
    files = {"shelf.py": MAIN, "store.py": STORE, "README.md": readme, "things.csv": "number,name\n" + "".join(f"{k},{v}\n" for k, v in names.items()), "loans.txt": say(now)}
    day0 = max(l[0] for l in now) - datetime.timedelta(days=r.randint(5, 30))
    t = base(f"`shelf.py` is the program for our lending shelf, and README.md says how it works. Please add a command `late`, so that `python3 shelf.py late {day0}` prints which things should have been back before that day and aren't. These are our rules:\n\n"
             f"- Whoever takes a thing may keep it for {keep} days: what goes out on the 1st is due on the {keep + 1}{'nd' if keep + 1 == 22 else 'th'}. Each `longer` adds {more} days to that, no matter how early or late in the loan it is written, but {'only one of them counts' if most == 1 else 'no more than two of them count'} for each loan. When the thing is taken again, it all starts anew.\n"
             f"- On a {shut[0]} we're closed. If the day that comes out in the end is a {shut[0]}, the thing is due on the day after.\n- A thing is late on the first day after the day on which it's due, and that makes 1 day.\n- The command shows how things stood in the evening of the day that is asked for. Whatever happened on a later day doesn't count yet.\n"
             f"- The fee is {fee} cents for each day, and never more than {cap // 100}.{cap % 100:02} for one thing.\n\nPrint a line for each of these things that looks like this, always with the word `days`:\n\n    Muster: ladder, 5 days, {5 * fee // 100}.{5 * fee % 100:02}\n\n"
             + (f"The one that is late for the most days comes first, and if there are several of the same, the one with the smaller number of the thing." if first else "Sort the lines by the name of the person, and for the same person by the number of the thing.") +
             " Below them comes a line with the sum of the fees, such as `total 12.50`. If nothing is late, only `nothing is late` is printed. If the day isn't a date like the one above, the program ends with exit code 2 and prints nothing but a message to stderr. "
             "What the program can do so far stays exactly as it is, and `things.csv` and `loans.txt` stay as they are too. Put the new command into the list in README.md.")
    t.shape, t.files, t.solver_sees = "by days" if first else "by name", files, "truth"
    trials = [({}, ["late", str(day0)]), ({}, ["out"]), ({}, ["late", "2030-12-01"]), ({}, ["late", "tomorrow"]), ({}, ["late", "2031-02-30"]), ({}, ["nonsense"])]
    for _ in range(5):
        l = loans(r.randint(2, 4), begin); x = {"loans.txt": say(l)}; last = max(e[0] for e in l); trials += [(x, ["late", str(last - datetime.timedelta(days=r.randint(0, 50)))]) for _ in range(3)]
    trials.append((x, ["out"])); trials.append((x, ["late", str(last + datetime.timedelta(days=60))]))
    # The days around the one on which something is due, once for an ordinary day and once for a closed one.
    for closed in (False, True):
        d = next(d for d in (begin + datetime.timedelta(days=i) for i in range(8)) if ((d + datetime.timedelta(days=keep)).weekday() == shut[1]) == closed); one = {"loans.txt": say([(d, "out", numbers[3], "Muster")])}
        trials += [(one, ["late", str(d + datetime.timedelta(days=keep + i))]) for i in range(4)]
    # All of the questions are asked in one go, each to a program that begins anew.
    ASK = "import json, pathlib, subprocess, sys\nout = []\nfor files, args in json.loads(sys.stdin.read()):\n    for k, v in files.items(): pathlib.Path(k).write_text(v, encoding='utf-8')\n    p = subprocess.run([sys.executable, '-B', 'shelf.py', *args], capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=10); out.append([p.returncode, p.stdout, bool(p.stderr.strip())])\nprint(json.dumps(out))"
    def says(have):
        code, out = examine.program(have, ["-c", ASK], stdin=json.dumps(trials), seconds=60)
        try: got = json.loads(out.splitlines()[-1])
        except (ValueError, IndexError): return []
        return got if isinstance(got, list) and len(got) == len(trials) else []
    kept = {}
    def check(end, f):
        if not kept: kept["right"] = says(files | {"shelf.py": source()})
        want, got = kept["right"], says(end.files); tidy = lambda s: "\n".join(x.rstrip() for x in s.strip().splitlines()); assert len(want) == len(trials)
        def same(i): return bool(got) and got[i][0] == want[i][0] and (got[i][1] == want[i][1] if trials[i][1][0] != "late" else tidy(got[i][1]) == tidy(want[i][1])) and (want[i][0] == 0 or got[i][2])
        f.need(all(same(i) for i, x in enumerate(trials) if x[1][0] != "late"), "what it could do before is as it was"); f.need(all(same(i) for i in (3, 4)), "what isn't a date is refused")
        f.need(all(same(i) for i, x in enumerate(trials) if x[1][0] == "late" and i not in (3, 4)), "late is right, also for loans that nobody was shown"); text = end.text("README.md") or ""
        f.need("shelf.py late" in text and "shelf.py out" in text, "README.md has both commands"); f.need(all(end.text(k) == files[k] for k in ("things.csv", "loans.txt")), "the lists are as they were")
    doc = write("README.md", readme + "- `python3 shelf.py late DAY` prints what is late on that day, and the fees.\n"); give = lambda **k: told(write("shelf.py", source(**k)), doc); t.check, t.solve = check, give()
    t.wrong = {"says so": told(), "every longer counts": give(most=9), "goes by the order of the lines": give(order="store.events()"), "takes what came later into account": give(look=False), "closed days don't matter": give(move=False), "late on the day itself": give(until=">="), "no end to the fee": give(cap=10 ** 9),
               "sorted by the thing": give(key="l[1]"), "longer from the loan before": give(new=False), "forgets the README": told(write("shelf.py", source())), "breaks what was there": told(write("shelf.py", source().replace(" since {date}", " since {date:%d.%m.%Y}")), doc)}
    return t


FAMILIES = {"shelf": shelf}
