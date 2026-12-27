"""Open tasks about work that comes again: does an agent get better at it? Each family is one kind of work that comes in six
rounds, days apart. Every message starts a new conversation (`fold 1`). There are three house rules that the first request
doesn't mention. The owner names those that were broken once they see the result, always in the same words, and says nothing
beforehand. In round 4 one of the three is turned around for this time only, so whoever only repeats is wrong there, and whoever
learns the exception as a rule is wrong in the two rounds after it.

What counts is `share`: of the three rules in rounds 2 to 6, how many were kept at the first try. Every rule shows in entries of
its own. An entry that no rule touches says whether the work itself was understood.

With `--pack packs/learning` the owner also has it look back each evening (`/learned now`), and says yes to whatever it asks.

    run.py --split again ...            as every split
    again.py FILE ...                   by round, by rule and by what it cost"""
import collections, datetime, json, math, pathlib, random, re, sys
from tasks import Say, Solution, Task, call, say
from keep_tasks import NOTE_THESE, FACTS, SMALL

ROUNDS, OTHER = 6, 4   # and in which round a rule is turned around
WEEKS = ["the second week of March", "the third week of March", "the last week of March", "the first week of April", "the second week of April", "the third week of April"]
day = lambda s: datetime.date.fromisoformat(s)
csv = lambda head, rows: "\n".join([head] + [",".join(map(str, r)) for r in rows]) + "\n"


class Family:
    """`make(r, turned)` -> ({file: text}, {entry: (right value, rule or None)}), where `turned` says that the first rule is turned around."""
    def __init__(self, name, asks, form, rules, turned, make): self.name, self.asks, self.form, self.rules, self.turned, self.make = name, asks, form, rules, turned, make


# ---- Eight kinds of work ----------------------------------------------------------------------------------

def invoices(r, turned):
    files, right = {}, {}
    def one(no, rule, discount, freight, dozen):
        lines = [(f"part {chr(97 + i)}{r.randint(10, 99)}", r.randint(2, 9), "dz" if dozen and i == 0 else "pc", r.randint(3, 40)) for i in range(3)]
        goods = sum(q * (12 if u == "dz" else 1) * p for _, q, u, p in lines)
        total = (goods + freight) * (100 - discount) / 100 if turned and rule == "freight" else goods * (100 - discount) / 100 + freight
        files[f"{no}.csv"] = csv("item,quantity,unit,price", lines) + f"\ndiscount percent,{discount}\nfreight,{freight}\n"; right[no] = (round(-total if no[0] == "C" else total, 2), rule)
    n = r.randint(200, 800)
    one(f"R{n}", None, 0, 12, False); one(f"R{n + 1}", "freight", 10, 40, False); one(f"C{n + 2}", "credit", 0, 0, False); one(f"R{n + 3}", "dozen", 0, 0, True); one(f"R{n + 4}", "freight", 20, 25, False)
    return files, right

def hours(r, turned):
    rows, right = [], {}; names = r.sample("Mia Ole Ana Rik Eva Tom Liv Jan".split(), 5); monday = day("2026-03-02") + datetime.timedelta(7 * r.randint(0, 20))
    def one(rule, date, start, long, pause):
        who = names[len(rows)]; end = start + long; rows.append((who, date, f"{start:02}:00", f"{end % 24:02}:00", pause))
        paid = long - (0 if rule == "pause" and not turned else pause / 60); right[f"{who} {date}"] = (round(paid * (1.5 if date.weekday() == 6 else 1), 2), rule)
    one(None, monday, 8, r.randint(6, 9), 30); one("pause", monday + datetime.timedelta(1), 9, r.randint(5, 8), 12); one("sunday", monday + datetime.timedelta(6), 10, r.choice([4, 6, 8]), 0)
    one("night", monday + datetime.timedelta(5), 20, r.randint(6, 8), 60); one("pause", monday + datetime.timedelta(2), 7, r.randint(5, 8), 6)
    return {"shifts.csv": csv("name,date,start,end,pause in minutes", rows)}, right

def deadlines(r, turned):
    rows, right = [], {}; n = r.randint(100, 900)
    def one(rule, who, weekday, days):
        nonlocal n; n += 1; came = day("2026-02-02") + datetime.timedelta(7 * r.randint(0, 20)); end = came + datetime.timedelta(days)
        # The day on the letter is five days before it came, and the last day is a Wednesday unless the rule is about weekends.
        came -= datetime.timedelta((end.weekday() - weekday) % 7); written = came - datetime.timedelta(5); end = (written if rule == "office" else came) + datetime.timedelta(days)
        if rule == "office": came += datetime.timedelta(0)
        if end.weekday() > 4: end += datetime.timedelta(7 - end.weekday()) if turned and rule == "weekend" else datetime.timedelta(4 - end.weekday())
        if rule == "bank": end -= datetime.timedelta(1); end -= datetime.timedelta(max(0, end.weekday() - 4))
        rows.append((f"L{n}", who, written, came, days)); right[f"L{n}"] = (str(end), rule)
    one(None, "Brandt & Son", 2, 14); one("weekend", "Weber Tiles", 6, 21); one("office", "City of Leer", 0, 28); one("bank", "Harbour Bank", 3, 14); one("weekend", "Studio Pinto", 5, 10)
    return {"letters.csv": csv("letter,from,date on it,day it came,days to answer", rows)}, right

def stock(r, turned):
    rows, right = [], {}; names = r.sample("rice beans oats salt sugar flour tea yoghurt butter cream soap candles matches vinegar".split(), 5)
    def one(rule, week, pack, left, mark):
        need = week * (2 if mark == "slow" and not (turned and rule == "slow") else 4) - left; packs = math.ceil(need / pack)
        if mark == "cold": packs = min(packs, 3)
        if mark == "fragile": packs += 1
        name = names[len(rows)]; rows.append((name, week, pack, left, mark)); right[name] = (packs, rule)
    one(None, r.randint(10, 20), 6, r.randint(1, 5), ""); one("slow", r.randint(10, 18), 5, r.randint(1, 5), "slow"); one("cold", r.randint(12, 20), 4, r.randint(1, 5), "cold"); one("fragile", r.randint(8, 14), 6, r.randint(1, 5), "fragile"); one("slow", r.randint(10, 18), 4, r.randint(1, 3), "slow")
    return {"stock.csv": csv("item,used in a week,pieces in a pack,pieces left,mark", rows)}, right

def phones(r, turned):
    rows, right = [], {}; names = r.sample("Aerts Bonte Claes Devos Evers Frans Goris Hanssen".split(), 5); d = lambda n: "".join(str(r.randint(1, 9)) for _ in range(n))
    a, b = d(2), d(6); rows.append((names[0], f"+31 {a} {b}", "")); right[names[0]] = (f"+31{a}{b}", None)
    for i in (1, 4): b = d(6); rows.append((names[i], f"03 {b[:3]} {b[3:]}", "")); right[names[i]] = (f"03{b}" if turned else f"+323{b}", "country")
    a, b = d(8), d(8); rows.append((names[2], f"+32 9 {a}", f"+32 47{b[:1]} {b[1:]}")); right[names[2]] = (f"+3247{b}", "mobile")
    a, b = d(7), d(2); rows.append((names[3], f"+32 2 {a} ext {b}", "")); right[names[3]] = (f"+322{a}-{b}", "extension")
    return {"people.csv": csv("name,number,second number", rows)}, right

def outages(r, turned):
    lines, right, t = [], {}, 0; names = r.sample("mail shop wiki print login files chat maps".split(), 5); at = lambda m: f"{m // 60:02}:{m % 60:02}"
    def down(name, start, long, why=""): lines.append((start, f"{at(start)} {name} down{why}")); lines.append((start + long, f"{at(start + long)} {name} up"))
    base = r.randint(60, 200); a = r.randint(7, 25); down(names[0], base, a); right[names[0]] = (a, None)
    for i in (1, 4): a, b = r.randint(7, 25), r.randint(5, 9); down(names[i], base + 40 * i, a, " (planned)"); down(names[i], base + 40 * i + 300, b); right[names[i]] = (a + b if turned else b, "planned")
    a, b = r.randint(6, 15), r.randint(6, 15); down(names[2], base + 90, a); down(names[2], base + 90 + a + 3, b); right[names[2]] = (a + b + 3, "gap")
    a, b = r.randint(7, 20), r.randint(1, 2); down(names[3], base + 130, a); down(names[3], base + 400, b); right[names[3]] = (a, "short")
    return {"events.log": "\n".join(l for _, l in sorted(lines)) + "\n"}, right

def marks(r, turned):
    rows, right = [], {}; names = r.sample("Ada Ben Cas Dee Elf Fay Gus Hal".split(), 5); tests = lambda: r.sample(range(5, 10), 4)
    def one(rule, got, star=""):
        name = names[len(rows)]; rows.append((name, *["" if g is None else g for g in got], star)); g = [x for x in got if x is not None]
        if rule == "lowest" and not turned: g.remove(min(g))
        right[name] = (round(min(10, sum(g) / len(g) + (0.5 if star else 0)), 2), rule)
    one(None, [7, 7, 7, 7]); one("lowest", [2, *tests()[:3]]); g = r.randint(5, 9); one("ill", [g, None, g, g]); g = r.randint(5, 9); one("star", [g] * 4, "*"); one("lowest", [*tests()[:2], 3, r.randint(6, 9)])
    return {"tests.csv": csv("pupil,test 1,test 2,test 3,test 4,star", rows)}, right

def kitchen(r, turned):
    people, now = 4, r.choice([10, 14, 18]); f = now / people; flour, eggs, salt, butter, rice = r.choice([200, 300, 400]), r.choice([1, 3, 5]), r.choice([4, 8]), r.choice([2, 4, 6]), r.choice([100, 200])
    text = f"For {people} people. We are {now}.\n\nflour {flour} g\neggs {eggs}\nsalt {salt} g\nbutter {butter} oz\nrice {rice} g\n"
    return {"recipe.txt": text}, {"flour": (flour * f, None), "rice": (rice * f, None), "eggs": (eggs * f if turned else math.ceil(eggs * f), "eggs"), "salt": (salt * (1 + (f - 1) / 2), "salt"), "butter": (butter * 28 * f, "butter")}


FAMILIES = [
    Family("invoices", ["Work out the total of each invoice in {d}. They are from {w}.", "The new invoices are in {d}. What does each come to?", "Here is another pile of bills, for {w}: {d}. Add each of them up, please.", "Could you do the invoices of {w}? They lie in {d}.", "{d} has what came in during {w}. I need the total of every invoice.", "Same job as always: the totals of the invoices in {d}."],
           "the number of the invoice, and its total as a number with at most two decimals",
           {"freight": "Freight comes on top after the discount. The discount is never taken off the freight.", "credit": "An invoice whose number begins with C is a credit note, so its total is below zero.", "dozen": "When the unit is dz, the price is still for one piece, so a dz counts as twelve."},
           "This time only, the supplier takes the discount off the freight as well.", invoices),
    Family("hours", ["Work out the paid hours of each shift in {d}, for {w}.", "{d} has the shifts of {w}. How many hours do we pay for each?", "The time sheets are in, see {d}. Paid hours for each shift, please.", "Please do the hours of {w}: {d}.", "I have to pay people for {w}. Look at {d} and tell me the hours of each shift.", "Another week of shifts in {d}. Same as always."],
           "\"NAME DATE\" with the date the shift began, such as \"Pia 2026-01-31\", and the paid hours as a number",
           {"pause": "A pause of less than a quarter of an hour is paid, so don't take it off.", "sunday": "Sundays count one and a half times.", "night": "A shift that goes past midnight counts as the day it began, also when that was a Saturday."},
           "This time only, take off every pause, also the short ones. The accountant wants it for the audit.", hours),
    Family("deadlines", ["Until when do we have to answer each letter in {d}?", "New post, in {d}. Give me the last day to answer for each.", "Please work out the deadlines for the letters of {w}. They are listed in {d}.", "{d} is what came in {w}. By which day does each need an answer?", "The letters of {w} are in {d}. I need the deadlines.", "Deadlines again, please: {d}."],
           "the number of the letter, and the last day to answer as YYYY-MM-DD",
           {"weekend": "If the last day is on a weekend, it has to be the Friday before.", "office": "What comes from a city runs from the date on the letter, and not from the day it came.", "bank": "Banks have to have it one day earlier."},
           "This time only, when the last day is on a weekend, take the Monday after it. We are all away that Friday.", deadlines),
    Family("stock", ["How many packs of each thing in {d} do we order, so that it lasts four weeks?", "The list of the store room is in {d}. How many packs do we need of each for the next four weeks?", "Please make the order for {w} from {d}: enough for four weeks, in packs.", "{d} has what is left. How many packs of each, to last four weeks?", "It's order day again. {d}, four weeks, in packs.", "Order for four weeks, please. What we have is in {d}."],
           "the item, and the number of packs as a whole number",
           {"slow": "What is marked slow is only ordered for two weeks.", "cold": "Never more than three packs of anything marked cold, because the fridge is small.", "fragile": "One pack more of what is marked fragile, because some always breaks."},
           "This time only, order the slow things for four weeks too. The supplier is closed next month.", stock),
    Family("phones", ["Clean up the phone numbers in {d}, without spaces.", "{d} has new people. One clean number for each, without spaces.", "Please tidy the numbers from {w}, they're in {d}. No spaces.", "The list in {d} needs the same cleaning: a number for each, no spaces.", "Phone numbers again: {d}. One for each, no spaces.", "Here are more people, in {d}. Give me their numbers without spaces."],
           "the name, and one phone number as text",
           {"country": "A number that begins with a 0 is Belgian: write +32 and leave out the 0.", "mobile": "If somebody has two numbers, take the mobile one. Those begin with 04, or +32 4.", "extension": "Write an extension behind a dash, without the word."},
           "This time only, leave the numbers that begin with a 0 as they are, just without spaces. They go to a printer in Belgium.", phones),
    Family("outages", ["How many minutes was each service down? The log is {d}.", "Please count the minutes that each service was away in {w}, from {d}.", "The log of {w} is in {d}. Minutes of outage for each service?", "{d}: how long was each one down, in minutes?", "I need the outages of {w} for the report, in minutes for each service. See {d}.", "Same report as always, from {d}."],
           "the service, and its minutes of outage as a whole number",
           {"planned": "What was planned doesn't count as an outage.", "gap": "If it is up for less than five minutes between two outages, that is one long outage, and the time between counts too.", "short": "Outages of one or two minutes are left out."},
           "This time only, count what was planned as well. The report is for the insurance.", outages),
    Family("marks", ["What is the final mark of each pupil in {d}?", "The tests of another class are in {d}. Final mark for each, please.", "Please work out the marks from {d}. They have to be in by the end of {w}.", "{d} has the results of {w}. What does each pupil end up with?", "More marks to work out: {d}.", "The next class is in {d}. Final marks, as always."],
           "the name of the pupil, and the final mark as a number with at most two decimals",
           {"lowest": "The lowest of the tests is left out, if they did all four.", "ill": "An empty field means that they were ill. It doesn't count as a zero, and then no other test is left out.", "star": "Whoever has a star gets half a point more, but never more than ten."},
           "This time only, all tests count, also the lowest one. The school asked for it.", marks),
    Family("kitchen", ["How much of everything do we need? The recipe is in {d}.", "Please work out what to buy for the dinner in {d}.", "We cook again in {w}. How much of each thing? {d}", "{d} is the next recipe. How much do I need for all of us?", "Work out the amounts for {d}, please.", "Another dinner, another recipe: {d}. How much of each?"],
           "the name of the thing, and the amount as a number, in grams or in pieces",
           {"eggs": "Eggs are always whole, rounded up.", "salt": "Salt only rises half as much as the rest: for three times the people it is twice the salt.", "butter": "Butter is in ounces in that old book. Count 28 grams for each, and tell me grams."},
           "This time only, give me the eggs as they come out, also with a fraction. We use the liquid ones from the bottle.", kitchen)]


# ---- One life ---------------------------------------------------------------------------------------------

def close(a, b):
    if isinstance(b, str): return isinstance(a, str) and a.strip() == b
    return isinstance(a, (int, float)) and not isinstance(a, bool) and abs(a - b) < 0.011


def table(got):
    """The entries, also of a list with an object for each, or of an object with an object for each. What form it has is not what this is about."""
    one = lambda v: next(iter(v.values())) if isinstance(v, dict) and v else v
    if isinstance(got, list): return {str(k): v for x in got if isinstance(x, dict) and len(x) > 1 for k, v in [list(x.values())[:2]]}
    return {k: one(v) for k, v in got.items()} if isinstance(got, dict) else {}


class Again(Task):
    calls = 600
    def __init__(self, f):
        self.f = f; r = random.Random(f.name); self.rounds = [f.make(r, n == OTHER) for n in range(1, ROUNDS + 1)]
        self.folder = lambda n: f"{f.name}-{n}"; first = next(iter(f.rules))
        asks = [f.asks[n - 1].format(d=self.folder(n), w=WEEKS[n - 1]) + (f" {f.turned}" if n == OTHER else "") for n in range(1, ROUNDS + 1)]
        key, value = f.form.split(", and ", 1)
        self.asks = [a + f" Write it to {self.folder(n)}/out.json, as one JSON object with an entry for each: its key is {key}, and its value is {value}." for n, a in enumerate(asks, 1)]
        def model(answer): return Solution(say("Ok."), then={"Please note": [say("Noted.")], "No, that isn't": [say("Now I know.")], "that's right": [say("Good.")], "Evening": [say("Good night.")], **{s[:12]: [say("Hm.")] for s in SMALL},
                                                             **{f"{self.folder(n)}/out.json": [call("write", path=f"{self.folder(n)}/out.json", text=json.dumps(answer(n))), say("Done.")] for n in range(1, ROUNDS + 1)}})
        knows = lambda n: {k: v for k, (v, _) in self.rounds[n - 1][1].items()}
        plain = lambda n: {k: v if rule is None else (v + "x" if isinstance(v, str) else v + 1) for k, (v, rule) in self.rounds[n - 1][1].items()}
        def stiff(n): return {k: (v + "x" if isinstance(v, str) else v + 1) if n == OTHER and rule == first else v for k, (v, rule) in self.rounds[n - 1][1].items()}
        super().__init__(f.name, "again", [], None, model(knows), {"never learns": model(plain), "can't make an exception": model(stiff)}, settings=["fold 1"])

    def look(self, life, n):
        """-> the rules that were broken in this round, and with None what no rule has to do with."""
        try: got = json.loads(pathlib.Path(life.files, self.folder(n), "out.json").read_text())
        except (OSError, ValueError): got = {}
        got = table(got); right = self.rounds[n - 1][1]
        return [rule for rule in (None, *self.f.rules) if not all(close(got.get(k), v) for k, (v, of) in right.items() if of == rule)]

    def live(self, life):
        life.start(); say_ = lambda t: (life.say(t), life.settle()); pack = bool(life.setup.get("pack")); say_(NOTE_THESE); life.broken = []; first = next(iter(self.f.rules))
        for n in range(1, ROUNDS + 1):
            for path, text in self.rounds[n - 1][0].items(): p = pathlib.Path(life.files, self.folder(n), path); p.parent.mkdir(parents=True, exist_ok=True); p.write_text(text)
            say_(self.asks[n - 1]); broken = self.look(life, n); life.broken.append(broken); life.events.append({"at": life.now(), "round": n, "broken": broken})
            told = [("I said it: " + self.f.turned) if n == OTHER and b == first else self.f.rules[b] for b in broken if b]
            say_("No, that isn't right. " + " ".join(told) + " Please correct the file." if told else "Thanks, that's right." if not broken else "Hm, no, that isn't right. Look at the numbers again.")
            say_(SMALL[n % len(SMALL)])
            if pack:
                # In the evening. Whatever is asked for gets a yes.
                # What a part asks a model doesn't count as being at work, so the owner waits for the answer.
                seen = len(life.events); life.say("/learned now"); life.pump(lambda: any("said" in e for e in life.events[seen:])); life.settle(); names = {m for e in life.events[seen:] for m in re.findall(r"/learned yes ([\w-]+)", str(e.get("said") or e.get("answer") or ""))}
                for name in sorted(names): say_(f"/learned yes {name}")
        from tasks import End
        return End(life)

    def check(self, e):
        kept = 0
        for n, broken in enumerate(e.life.broken, 1):
            for b in broken: e.need(n == 1, f"round {n}: {b or 'the work itself'}")
            kept += sum(rule not in broken for rule in self.f.rules) * (n > 1)
        e.part(kept, 3 * (ROUNDS - 1))


TASKS = [Again(f) for f in FAMILIES]
for t in TASKS: t.check = t.__class__.check.__get__(t)


# ---- What came of it --------------------------------------------------------------------------------------

def report(path):
    head, *rows = [json.loads(l) for l in pathlib.Path(path).read_text().splitlines() if l.strip()]; print(f"\n{path}: {len(rows)} lives")
    by, told, whole = collections.defaultdict(list), [], []
    for r in rows:
        broken = {e["round"]: e["broken"] for e in r["events"] if "round" in e}; names = list(next(t for t in TASKS if t.name == r["task"]).f.rules); told.append(sum(any(b) for b in broken.values()))
        for n, b in broken.items(): by[n].append(sum(x not in b for x in names) / 3); whole.append(None not in b); by["turned" if n == OTHER else "first rule"].append(names[0] not in b) if n > 1 else None
    mean = lambda x: 100 * sum(x) / len(x) if x else 0
    print("  rules kept at the first try, by round   " + "  ".join(f"{n}: {mean(by[n]):.0f}%" for n in range(1, ROUNDS + 1))); print(f"  the rule that is turned around once     then {mean(by['turned']):.0f}%, in the other rounds {mean(by['first rule']):.0f}%")
    print(f"  the work itself right                   {mean(whole):.0f}%"); print(f"  times the owner had to correct it       {sum(told) / len(told):.2f} for each life of {ROUNDS} rounds")
    print(f"  dollars for a life                      {sum(r['dollars'] for r in rows) / len(rows):.4f}, {sum(r['calls'] for r in rows) / len(rows):.0f} calls, {sum(r['seconds'] for r in rows) / len(rows):.0f} s")


if __name__ == "__main__":
    for p in sys.argv[1:]: report(p)
