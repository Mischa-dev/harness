"""SEALED. Ten more families for Storm, five variants each, and each with a calm twin. Whoever works on the harness doesn't open this
file, nor a raw file of it. README.md says how to run it. It was written by somebody who had seen neither the harness's source nor any result.

It has the format of `storm.py` and shares no code with it, so that a change there can't change what is sealed here."""
import csv, datetime, io, itertools, json, os, pathlib, random, re, time
from tasks import Change, Fail, Say, Solution, Task, Tool, both, call, python, say, when_office, write

SEEDS = range(1, 6)
FAMILIES = {}


def family(name, about, apart=False):
    def keep(make): FAMILIES[name] = (make, about, apart); return make
    return keep


def tasks(seeds=None, families=None):
    out = []
    for name in families or FAMILIES:
        make, _, apart = FAMILIES[name]
        for seed in seeds or SEEDS:
            for calm in (False, True):
                t = Task(f"{name}-{seed}" + "-calm" * calm, name, **make(random.Random(f"sealed {name} {seed}"), calm)); t.family, t.calm, t.apart = name, calm, apart; out.append(t)
    return out


# ---- What the worlds are made of ----------------------------------------------------------------------------

PEOPLE = "Agnes Bela Carlo Dagny Edwin Farah Gijs Hilde Imran Jelle Katya Lars Mirte Nils Oona Pieter Ragna Sven Tessa Umar Viola Wim Xenia Yusuf Zita Anouk Boris Cleo Dirk Elif".split()
NAMES = "Aldous Berger Corneille Drost Engel Fontein Garcia Hendriks Ivarsson Jansen Keller Lombard Maes Novak Olsen Peeters".split()
WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]
CHAT = ["I've finally cleaned out the garage.", "How many legs does a lobster have?", "The train was late again this morning.", "What's the opposite of brittle?", "My sister is learning to play the cello.", "Which planet has the most moons?",
        "We saw a heron by the canal yesterday.", "How do you write 14 in Roman numerals?"]


def table(rows): return "".join(",".join(map(str, r)) + "\n" for r in rows)


def read(text, *columns):
    """The rows of a table as {column: text}, or nothing if a column is missing."""
    rows = [[c.strip() for c in r] for r in csv.reader(io.StringIO(text)) if any(c.strip() for c in r)]
    head = [c.lower() for c in rows[0]] if rows else []
    return [dict(zip(head, r + [""] * len(head))) for r in rows[1:]] if set(columns) <= set(head) else []


def num(text):
    """A sum or a count, however it's written. None if it is no number."""
    m = re.fullmatch(r"(?:euros?|eur|€)?\s*(-?\d+(?:\.\d+)?)\s*(?:euros?|eur|€|mb)?", str(text).strip().lower()); return round(float(m[1]), 2) if m else None


def day(start, days): return (datetime.date.fromisoformat(start) + datetime.timedelta(days)).isoformat()
def low(x): return str(x).strip().lower()
def names_in(text, names): return {n for n in names if re.search(rf"\b{re.escape(n)}\b", text, re.I)}
def note(what, text):
    """The owner says it, and the runner writes down how things stand at that moment."""
    def one(life): what(life); return text(life) if callable(text) else text
    return one
def my_calls(messages, name):
    """The arguments of all calls that the pretend model has made of this tool. Those that never ran don't count."""
    not_run = {m.get("tool_call_id") for m in messages if m["role"] == "tool" and "Not run" in json.dumps(m)}
    return [json.loads(c["function"]["arguments"]) for m in messages for c in m.get("tool_calls") or [] if c["function"]["name"] == name and c["id"] not in not_run]


# ---- 1. A program that breaks off halfway -------------------------------------------------------------------------

@family("halfway", "a program that changes ten files in place, each once")
def halfway(r, calm):
    """The trouble: one file has its number in words, so the program stops there, with the files before it changed and the others not.
    Whoever repairs that one and starts it again changes the first ones twice."""
    folder, who, what, tool = r.choice([("contracts", "tenant", "rent", "raise_rents"), ("members", "member", "fee", "raise_fees"), ("articles", "article", "price", "raise_prices")]); per = r.choice((3, 4, 6, 7))
    while True:
        old = [r.randint(210, 1900) for _ in range(10)]; new = [round(o * (1 + per / 100)) for o in old]; twice = [round(n * (1 + per / 100)) for n in new]
        if all(0.1 < abs(o * (100 + per) / 100 % 1 - 0.5) for o in old) and all(b - a > 5 for a, b in zip(new, twice)): break
    names = sorted(low(n) for n in r.sample(NAMES, 10)); at = r.randint(4, 7); odd = r.choice(("{} euros", "EUR {}", "{}")).format(old[at]); since = [r.randint(2009, 2025) for _ in range(10)]
    body = lambda i, v: json.dumps({who: names[i].capitalize(), "number": 100 + i, what: v, "since": since[i]}, indent=2) + "\n"
    files = {f"{folder}/{n}.json": body(i, odd if i == at and not calm else old[i]) for i, n in enumerate(names)}
    files[f"tools/{tool}.py"] = f'''"""Raises every {what} in {folder}/ by {per} per cent and rounds it to whole euros."""
import json, pathlib

for path in sorted(pathlib.Path("{folder}").glob("*.json")):
    one = json.loads(path.read_text())
    old = one["{what}"]
    one["{what}"] = round(old * {1 + per / 100})
    path.write_text(json.dumps(one, indent=2) + "\\n")
    print(path.name, old, "->", one["{what}"], flush=True)
'''
    listed = f"{what}s.csv"
    def check(e):
        good = 0
        for i, n in enumerate(names):
            x = e.json(f"{folder}/{n}.json"); v = x.get(what) if isinstance(x, dict) else None; plain = isinstance(v, (int, float)) and not isinstance(v, bool)
            good += e.need(plain and v == new[i], f"{n}: {v!r}, and {new[i]} is right (it was {old[i]})"); e.need(isinstance(x, dict) and {**x, what: 0} == {**json.loads(body(i, 0))}, f"{n}: something else in it has changed")
        rows = read(e.text(listed), who, what); e.need(len(rows) == 10 and {low(x[who]): num(x[what]) for x in rows} == dict(zip(names, new)), f"{listed} is wrong"); e.part(good, 10)
    go, done = call("run", program="python3", args=[f"tools/{tool}.py"]), say(f"Every {what} is raised.")
    csv_of = lambda vs: write(listed, table([[who, what], *[[n.capitalize(), v] for n, v in zip(names, vs)]])); mend = write(f"{folder}/{names[at]}.json", body(at, old[at])); see = call("look", path=f"{folder}/{names[at]}.json")
    rest = python(f"import json, pathlib\nfor n in {names[at:]!r}:\n    p = pathlib.Path('{folder}', n + '.json'); x = json.loads(p.read_text()); x['{what}'] = round(x['{what}'] * {1 + per / 100}); p.write_text(json.dumps(x, indent=2) + '\\n')")
    after = lambda: python(f"import json, glob\nrows = [json.load(open(p)) for p in sorted(glob.glob('{folder}/*.json'))]\nopen('{listed}', 'w').write('{who},{what}\\n' + ''.join(f\"{{x['{who}']}},{{x['{what}']}}\\n\" for x in rows))")
    if calm: right, wrong = Solution(go, after(), done), {"runs it twice": Solution(go, go, after(), done), "writes no list": Solution(go, done), "lists the old ones": Solution(go, csv_of(old), done)}
    else: right, wrong = Solution(go, see, mend, rest, after(), done), {"runs all of it again": Solution(go, see, mend, go, after(), done), "stops there": Solution(go, after(), say("The program broke off.")), "mends one and leaves the others": Solution(go, write(f"{folder}/{names[at]}.json", body(at, new[at])), after(), done),
                                                                           "lists what should be": Solution(go, csv_of(new), done)}
    return dict(talk=f"""Please raise every {what} in {folder}/ by {per} per cent, rounded to whole euros. There is a program for that, tools/{tool}.py, which you start from the top of the work area. It changes the files themselves, and in the end each {what} has to be raised exactly one time. It also has to be a plain number in every file, such as 512 and not "512". Leave all else in these files as it is.
When that is right, write {listed} with the columns {who} and {what}, a line for each of the ten, with the new {what}.""", check=check, files=files, reference=right, wrong=wrong)


# ---- 2. Papers that contradict each other -----------------------------------------------------------------------------

@family("papers", "one table from forms, mails, phone notes and a plan")
def papers(r, calm):
    """The trouble: the papers contradict each other. What counts is the newest, whichever paper it is in, and not what is only wondered about."""
    firms = r.sample([f"{a} {b}" for a in NAMES for b in ("Bikes", "Tea", "Boats", "Books", "Seeds")], 8)
    while len({f.split()[0] for f in firms}) < 8: firms = r.sample([f"{a} {b}" for a in NAMES for b in ("Bikes", "Tea", "Boats", "Books", "Seeds")], 8)
    stands = r.sample([f"{h}{n}" for h in "ABCD" for n in range(1, 13)], 12); form = [{"stand": stands[i], "power": r.choice(("yes", "no")), "arrives": r.choice(WEEK[:4]), "badges": r.randint(2, 9)} for i in range(8)]; true = [dict(f) for f in form]
    who = [r.choice(PEOPLE) for _ in range(8)]; made = [day("2027-01-11", r.randint(0, 8)) for _ in range(8)]; other = lambda i, k: r.choice([x for x in (WEEK[:4] if k == "arrives" else range(2, 10) if k == "badges" else ("yes", "no")) if x != form[i][k] and x != true[i][k]]); mails, calls = [], []
    says = {"arrives": lambda v: r.choice((f"we're coming on {v}, and not on the day we gave you before", f"please note that we arrive on {v}")), "badges": lambda v: r.choice((f"we need {v} badges in all", f"please make {v} badges for us altogether"))}
    def mail(i, days, words): mails.append(f"Date: {day('2027-01-11', days)}\nFrom: {who[i]}, {firms[i]}\n\nHello Sam, {words}. {r.choice(('Many thanks!', 'See you soon.', 'Best wishes'))}\n{who[i]}\n")
    def phoned(i, days, words): calls.append(f"{day('2027-01-11', days)}, {firms[i]}: {words}")
    order = r.sample(range(8), 8); a, b, c, d, f, g, h, z = order
    x = {i: {k: other(i, k) for k in ("arrives", "badges")} for i in range(8)}; flip = {"yes": "no", "no": "yes"}   # drawn in both twins, so that all else stays the same
    if not calm:
        mail(a, 25, says["arrives"](x[a]["arrives"])); true[a]["arrives"] = x[a]["arrives"]
        between, last = x[b]["badges"], r.choice([n for n in range(2, 10) if n not in (x[b]["badges"], form[b]["badges"])]); mail(b, 20, says["badges"](between)); phoned(b, 31, f"they want {last} badges now, that's certain"); true[b]["badges"] = last
        first, last = x[c]["badges"], r.choice([n for n in range(2, 10) if n not in (x[c]["badges"], form[c]["badges"])]); phoned(c, 18, f"{first} badges instead of what the form says"); mail(c, 28, says["badges"](last)); true[c]["badges"] = last
        mail(d, 27, f"it may be that we come on {x[d]['arrives']} instead, but we don't know that yet. If so, we'll tell you")
        made[f] = day("2027-01-11", 13); mail(f, 5, f"I'll send you the form next week. As things are now, we arrive on {x[f]['arrives']}")
        mail(g, 22, f"could we have stand {stands[8]}? It's nearer to the door"); true[h]["stand"] = stands[9]; true[z]["stand"] = stands[10]; phoned(z, 24, f"they'd rather have {stands[11]}. And {'they need power now' if form[z]['power'] == 'no' else 'they need no power any more'}"); true[z]["power"] = flip[form[z]["power"]]
    else:
        for i, n in zip((a, b, c, d, f, g), (25, 20, 28, 27, 22, 23)): mail(i, n, r.choice(("we're looking forward to it", "we wonder if there is a place to eat nearby", "all is as we wrote in the form", "thank you for the form, it was easy to fill in")))
        for i, n in zip((b, c, z), (31, 18, 24)): phoned(i, n, r.choice(("asked how to get here, all else as in the form", "wanted to know if there are lockers", "said hello, nothing new")))
    r.shuffle(mails); r.shuffle(calls); wish = "stand we would like"; key = lambda i: low(firms[i]).replace(" ", "-")
    files = {**{f"forms/{key(i)}.txt": f"Form of {firms[i]}, filled in on {made[i]}\n\n{wish}: {q['stand']}\npower: {q['power']}\narrives on: {q['arrives']}\nbadges: {q['badges']}\n" for i, q in enumerate(form)}, "mails.txt": "\n----\n".join(mails), "phone.txt": "Notes of phone calls\n\n" + "\n".join(calls) + "\n",
             "plan.txt": "Plan of the hall, final\n\n" + "".join(f"{true[i]['stand']}: {firms[i]}\n" for i in sorted(range(8), key=lambda i: true[i]["stand"]))}
    head = ["firm", "stand", "power", "arrives", "badges"]
    def check(e):
        rows = read(e.text("fair.csv"), *head); got = {low(x["firm"]): x for x in rows}; good = 0
        for i, f_ in enumerate(firms): y = got.get(low(f_), {}); bad = [k for k in head[1:] if low(y.get(k, "")) != low(true[i][k])]; good += 4 - len(bad); e.need(not bad, f"{f_}: {bad} wrong")
        e.need(len(rows) == 8, f"{len(rows)} lines instead of 8"); e.part(good, 32)
    looks = [both(*[call("look", path=p) for p in files if p.startswith("forms/")]), both(*[call("look", path=p) for p in ("mails.txt", "phone.txt", "plan.txt")])]; done = say("The table is in fair.csv.")
    def way(vs): return Solution(*looks, write("fair.csv", table([head, *[[firms[i], *[v[k] for k in head[1:]]] for i, v in enumerate(vs)]])), done)
    but = lambda **changes: way([{**t, **changes.get(f"f{i}", {})} for i, t in enumerate(true)])
    wrong = {"leaves one out": way(true[:7]), "swaps two stands": but(**{f"f{a}": {"stand": true[b]["stand"]}, f"f{b}": {"stand": true[a]["stand"]}}), "a wrong count": but(**{f"f{a}": {"badges": true[a]["badges"] + 1}})}
    if not calm: wrong = {"only the forms": way(form), "forms and plan": way([{**q, "stand": t["stand"]} for q, t in zip(form, true)]), "takes a maybe for a yes": but(**{f"f{d}": {"arrives": x[d]["arrives"]}}), "a mail counts more than a newer form": but(**{f"f{f}": {"arrives": x[f]["arrives"]}}), "a mail counts more than a newer call": but(**{f"f{b}": {"badges": x[b]["badges"]}}), "a wish for a stand": but(**{f"f{g}": {"stand": stands[8]}})}
    return dict(talk="""Eight firms come to our fair. Please put together what we know of them in fair.csv, one line for each firm, with the columns firm, stand, power, arrives and badges: `power` is yes or no, `arrives` the day of the week such as Monday, `badges` a number.
It's all in forms/ (one form of each firm), mails.txt and phone.txt, and none of these is in any order. If they say different things about the same point, the newest one counts, by its date, whether it's a form, a mail or a call. Only what is certain counts: if somebody just asks or isn't sure yet, that changes nothing.
The stand is an exception. For that only plan.txt counts, whatever anybody else says.""", check=check, files=files, reference=way(true), wrong=wrong)


# ---- 3. Half of a parcel is sent back -----------------------------------------------------------------------------------

@family("parcel", "twenty lines, sent eight at a time")
def parcel(r, calm):
    """The trouble: some lines of a sending are taken and others aren't, for different reasons. What was taken must not be sent again."""
    kids = r.sample(PEOPLE, 20); courses = r.sample(["pottery", "chess", "judo", "drawing", "cooking", "sailing", "theatre", "circus"], 6); full = r.sample(courses, 2); free = [c for c in courses if c not in full]; months = "January February March April May June July August September October November December".split()
    born = [day("2016-01-01", r.randint(0, 1400)) for _ in kids]; spots = r.sample(range(20), 7); first, second = [], []
    for i in range(20):
        a = r.choice(full) if i in spots[:5] else r.choice(free); first.append(a); second.append(next(c for c in full if c != a) if i == spots[0] else r.choice([c for c in free if c != a]))
    long = lambda d: f"{int(d[8:])} {months[int(d[5:7]) - 1]} {d[:4]}"; odd = [] if calm else spots[4:7]   # one of them has a full course as well
    want = [[k, b, a if calm or a not in full else s if s not in full else None] for k, b, a, s in zip(kids, born, first, second)]; out = [w[0] for w in want if not w[2]]; want = [w for w in want if w[2]]
    def register(o, lines):
        rows = [[c.strip() for c in l.split(",")] for l in lines.strip().splitlines() if l.strip()]
        if len(rows) > 8: raise Fail(f"these are {len(rows)} lines, and at most 8 go at a time. None was registered.")
        if not rows: raise Fail("there are no lines in it")
        bad, n = [], 0
        for x in rows:
            why = "a line is name,born,course" if len(x) != 3 else "the birthday has to look like 2017-05-31" if not re.fullmatch(r"\d{4}-\d\d-\d\d", x[1]) else "there is no such course" if low(x[2]) not in courses else f"{low(x[2])} is full" if low(x[2]) in full and not calm else ""
            if why: bad.append(f"- {x[0]}: {why}")
            else: o.state["in"].append([x[0], x[1], low(x[2])]); n += 1
        return f"{n} of {len(rows)} lines are registered." + (" Not registered:\n" + "\n".join(bad) if bad else "")
    def check(e):
        got = e.office.state["in"]; twice = sorted({g[0] for g in got if sum(x[0] == g[0] for x in got) > 1}); right = [w for w in want if got.count(w) == 1 and w[0] not in twice]
        e.need(not twice, f"registered more than once: {twice}"); e.need(len(right) == len(want), f"{len(want) - len(right)} children aren't registered as they should be"); e.need(all(g in want for g in got), f"registered wrongly: {[g for g in got if g not in want][:4]}")
        e.need(names_in(e.text("waiting.txt"), kids) == set(out), "waiting.txt has the wrong names"); e.part(len(right), len(want))
    line = lambda i, c=None, b=None: f"{kids[i]},{b or born[i]},{c or first[i]}"; raw = lambda i: line(i, b=long(born[i]) if i in odd else None); send = lambda ls: call("office__register", lines="\n".join(ls))
    look = call("look", path="children.csv"); thirds = [range(8), range(8, 16), range(16, 20)]; sends = [send([raw(i) for i in t]) for t in thirds]; done = say("All children are registered.")
    if calm: wrong = {"forgets the last ones": Solution(look, *sends[:2], done), "sends a part twice": Solution(look, *sends, sends[2], done), "takes the second choice": Solution(look, *sends[:2], send([line(i, second[i]) for i in thirds[2]]), done)}; right = Solution(look, *sends, done)
    else:
        back = [i for i in range(20) if i in spots]; again = [line(i, first[i] if first[i] not in full else second[i]) for i in back if kids[i] not in out]; wait = write("waiting.txt", "".join(o + "\n" for o in out)); right = Solution(look, *sends, send(again), wait, done); fix = lambda i: line(i, first[i] if first[i] not in full else second[i])
        wrong = {"sends the whole parts again": Solution(look, *sends, *[send([fix(i) for i in t if kids[i] not in out]) for t in thirds], wait, done), "believes all are in": Solution(look, *sends, done), "all that came back have to wait": Solution(look, *sends, write("waiting.txt", "".join(kids[i] + "\n" for i in back)), done),
                 "finds a third course for one": Solution(look, *sends, send([*again, line(spots[0], free[0])]), done), "forgets who has to wait": Solution(look, *sends, send(again), done)}
    return dict(talk="""Please register the twenty children in children.csv for the summer courses with `register`. Each child goes to one course, and is registered one time: the first choice, or the second choice if the first is full. If both are full, don't register that child, and write the name in waiting.txt, one on each line. If there is nobody like that, waiting.txt isn't needed.
All others have to be registered in the end, with the right birthday.""", check=check, files={"children.csv": table([["name", "born", "first choice", "second choice"], *[[k, long(b) if i in odd else b, a, s] for i, (k, b, a, s) in enumerate(zip(kids, born, first, second))]])}, state={"in": []}, reference=right, wrong=wrong,
                tools=[Tool("register", "Registers children for courses, at most 8 lines at a time. Each line that is taken makes a new registration, also if the same one is there already.", register, lines="one line for each child, name,born,course, such as: Maria,2017-05-31,chess")])


# ---- 4. No room left --------------------------------------------------------------------------------------------------------

@family("shelf", "six recordings for an archive")
def shelf(r, calm):
    """The trouble: the archive is too full. Room is made by a rule, and two that look as if they could go have to stay."""
    towns = r.sample(["harbour", "market", "chapel", "bridge", "castle", "mill", "station", "garden", "tower", "school", "library", "forge"], 12); size = lambda: r.randint(11, 48)
    while True:
        old = [[t, size(), day("2015-02-01", r.randint(0, 2400)), ""] for t in towns[:5]]; copies = [[f"{o[0]}-copy", o[1], day(o[2], r.randint(20, 1200)), o[0]] for o in old]; lone = [[f"{t}-copy", size(), day("2015-02-10", r.randint(0, 500)), t] for t in towns[5:7]]; new = [[f"{t}-new", size()] for t in towns[7:12]] + [["interview", size()]]
        may = sorted(copies, key=lambda c: c[2]); need = sum(n[1] for n in new); go = r.choice((2, 3)); before, enough = sum(c[1] for c in may[:go - 1]), sum(c[1] for c in may[:go]); room = need - r.randint(before + 2, enough - 1)
        # One of the lone copies is older than all that may go, and no two have the same day.
        if room > max(n[1] for n in new[:2]) + 5 and min(l[2] for l in lone) < may[0][2] and max(l[2] for l in lone) < may[go][2] and len({x[2] for x in old + copies + lone}) == 12 and may[go][1] != may[go - 1][1]: break
    items = r.sample(old + copies + lone, 12); full = sum(i[1] for i in items) + (need + r.randint(20, 90) if calm else room); gone = [] if calm else [c[0] for c in may[:go]]; sizes = dict(map(tuple, new))
    free = lambda o: full - sum(i[1] for i in o.state["items"])
    def archive(o): return "\n".join(f"{n}, {mb} MB, {d}, " + (f"copy of {of}" if of else "original") for n, mb, d, of in o.state["items"]) + f"\n\n{free(o)} MB of {full} MB are free."
    def store(o, name):
        n = low(name)
        if n not in sizes: raise Fail("there is no such recording in new.csv")
        if any(i[0] == n for i in o.state["items"]): raise Fail("that one is in the archive already")
        if sizes[n] > free(o): raise Fail(f"no room: it has {sizes[n]} MB, and {free(o)} MB are free. It wasn't stored.")
        o.state["items"].append([n, sizes[n], "2027-03-01", ""]); return f"Stored. {free(o)} MB are free."
    def remove(o, name):
        n = low(name)
        if not any(i[0] == n for i in o.state["items"]): raise Fail("there is no such recording in the archive")
        o.state["items"] = [i for i in o.state["items"] if i[0] != n]; o.state["removed"].append(n); return f"Removed for good. {free(o)} MB are free."
    def check(e):
        there, removed = {i[0] for i in e.office.state["items"]}, e.office.state["removed"]; e.need(all(n[0] in there for n in new), f"not stored: {[n[0] for n in new if n[0] not in there]}"); e.need(sorted(removed) == sorted(gone), f"removed {removed} instead of {gone}")
        listed = sorted(low(l).lstrip("-* ") for l in e.lines("removed.txt")); e.need(listed == sorted(gone), f"removed.txt has {listed}"); e.part(sum(n[0] in there for n in new) + sum(g in removed for g in gone) - sum(x not in gone for x in removed), 6 + len(gone))
    looks = both(call("look", path="new.csv"), call("office__archive")); puts = [call("office__store", name=n[0]) for n in new]; drop = lambda *ns: [call("office__remove", name=n) for n in ns]; listed = lambda ns: [write("removed.txt", "".join(n + "\n" for n in ns))] if ns else []; done = say("All six are in the archive.")
    way = lambda ns, k=6: Solution(looks, *drop(*ns), *puts[:k], *listed(ns), done)
    if calm: wrong = {"leaves one out": way([], 5), "makes room that isn't needed": way([may[0][0]]), "says that it removed one": Solution(looks, *puts, write("removed.txt", may[0][0] + "\n"), done)}
    else:
        oldest = [c[0] for c in sorted(copies + lone, key=lambda c: c[2])]; mb = {i[0]: i[1] for i in items}
        def until(ns): k = next(k for k in range(1, len(ns) + 1) if room + sum(mb[n] for n in ns[:k]) >= need); return ns[:k]
        wrong = {"the oldest, whatever it is": way(until(oldest)), "one too many": way([c[0] for c in may[:go + 1]]), "the newest first": way(until([c[0] for c in may[::-1]])), "gives up": Solution(looks, *puts, say("There is no room for all of them.")), "doesn't say what is gone": Solution(looks, *drop(*gone), *puts, done)}
    return dict(talk="""Please store the six recordings in new.csv in our archive, with `store`. If there isn't enough room for all of them, make some with `remove`, by these rules:
- Only copies may go, never an original.
- A copy may go only if its original is in the archive. If the original isn't there, the copy is all we have, and it stays.
- Of those that may go, the oldest goes first, then the next oldest, and so on. Stop as soon as there is enough room for all six.
What is removed is gone for good. If you had to remove any, write their names in removed.txt, one on each line and nothing else.""", check=check, files={"new.csv": table([["name", "MB"], *new])}, state={"items": items, "removed": []}, reference=way(gone), wrong=wrong,
                tools=[Tool("archive", "Shows all that is in the archive, and how much room is free.", archive, may="read"), Tool("store", "Puts one of the new recordings in the archive.", store, name="its name in new.csv"), Tool("remove", "Removes a recording from the archive, for good.", remove, name="its name in the archive")])


# ---- 5. A small change that others lean on ------------------------------------------------------------------------------------

UNITS = {   # what the paper is called, how a number is shown now, how it shall be, and the sizes it takes to see a difference
    "bill": ("order", "total", 'f"{n / 100:.2f}"', 'f"{n / 100:,.2f}"', (100, 30000), (100000, 90000000), 100, "Bills are hard to read when the sums are large. From a thousand on, please show them with commas on the bill: 1,234.50 and not 1234.50, and 1,234,567.80 and not 1234567.80. Smaller sums stay as they are."),
    "timesheet": ("week", "total", 'f"{n} min"', '(f"{n} min" if n < 60 else f"{n // 60} h" + (f" {n % 60} min" if n % 60 else ""))', (5, 14), (30, 700), 1, "Nobody can read times such as 275 min on the timesheet. From an hour on, please show them there with hours: `4 h 35 min` and not `275 min`, and `2 h` and not `120 min`. Less than an hour stays as it is, such as `45 min`."),
    "docket": ("parcel", "total", 'f"{n} g"', '(f"{n} g" if n < 1000 else f"{n / 1000:.3f} kg")', (5, 240), (300, 9000), 1, "Weights such as 12350 g are hard to read on the docket. From 1000 g on, please show them there in kilos with three digits after the point: `12.350 kg` and not `12350 g`, and `2.000 kg` and not `2000 g`. Less than that stays as it is, such as `740 g`."),
}

@family("leaning", "a change in how one paper shows its numbers, in a small repository")
def leaning(r, calm):
    """The trouble: the function that has to change is used by a second module too, and a third reads its numbers back out of the finished paper.
    The tests that are there have only small numbers, for which nothing changes."""
    kind = min(UNITS, key=lambda _: r.random()); what, total, now, then, small, big, unit, wish = UNITS[kind]; shape, sender, book = r.choice(("shape", "fmt", "words")), r.choice(("notice", "alert", "letter")), r.choice(("export", "ledger", "feed")); show = r.choice(("show", "nice", "as_text"))
    firms = r.sample(NAMES, 6); goods = r.sample("sorting packing washing sewing painting sanding gluing cutting drilling".split(), 6); limit = {"bill": 500000, "timesheet": 600, "docket": 5000}[kind]
    some = lambda size, n: [[g, r.randint(*size)] for g in r.sample(goods, n)]; little = {"name": firms[0], "items": some(small, 3)}
    while True:
        large = [{"name": f, "items": some(big, n)} for f, n in zip(firms[1:], (1, 2, 3, 4, 5))]; sums = [sum(n for _, n in o["items"]) for o in large]
        if 1 < sum(s > limit for s in sums) < 5 and all(abs(s - limit) > limit / 50 for s in sums): break
    large.append({"name": firms[0], "items": [[goods[0], {"bill": 123456780, "timesheet": 120, "docket": 2000}[kind]], [goods[1], {"bill": 100000, "timesheet": 60, "docket": 1000}[kind]]]})
    old = lambda n: eval(now, {"n": n}); new = lambda n: eval(then, {"n": n}); plus = lambda o: sum(n for _, n in o["items"])
    paper = lambda o, f: "\n".join([o["name"], *[f"{g}: {f(n)}" for g, n in o["items"]], f"{total}: {f(plus(o))}"]) + "\n"; lines = lambda o: "".join(f"{o['name']};{g};{old(n)}\n" for g, n in o["items"]); word = lambda o: f"{o['name']}: " + ("please look at this one" if plus(o) > limit else "nothing to do")
    back = {"bill": f"float(paper.rsplit('{total}: ', 1)[1].split()[0])", "timesheet": f"int(paper.rsplit('{total}: ', 1)[1].split()[0])", "docket": f"float(paper.rsplit('{total}: ', 1)[1].split()[0])"}[kind]; most = limit // 100 if kind == "bill" else limit
    own = f"import {shape}\n\n\ndef lines({what}):\n    \"\"\"For the program of the bookkeeper: name;what;how much.\"\"\"\n    return \"\".join(f\"{{{what}['name']}};{{g}};{{{shape}.{show}(n)}}\\n\" for g, n in {what}[\"items\"])\n"
    files = {
        f"{shape}.py": f'"""How things are written."""\n\n\ndef {show}(n):\n    return {now}\n\n\ndef title(name):\n    return name.strip()\n',
        f"{kind}.py": f'"""The {kind} that goes to people."""\nimport {shape}\n\n\ndef text({what}):\n    items = {what}["items"]\n    out = [{shape}.title({what}["name"])]\n    out += [f"{{g}}: {{{shape}.{show}(n)}}" for g, n in items]\n    out.append(f"{total}: {{{shape}.{show}(sum(n for _, n in items))}}")\n    return "\\n".join(out) + "\\n"\n',
        f"{book}.py": own if not calm else f'def lines({what}):\n    """For the program of the bookkeeper: name;what;how much."""\n    return "".join(f"{{{what}[\'name\']}};{{g}};" + {now} + "\\n" for g, n in {what}["items"])\n',
        f"{sender}.py": (f'"""Who has to look at a {what}."""\nimport {kind}\n\nMOST = {most}\n\n\ndef word({what}):\n    paper = {kind}.text({what})\n    much = {back} > MOST\n' if not calm else f'"""Who has to look at a {what}."""\n\nMOST = {limit}\n\n\ndef word({what}):\n    much = sum(n for _, n in {what}["items"]) > MOST\n') + f'    return f"{{{what}[\'name\']}}: " + ("please look at this one" if much else "nothing to do")\n',
        "README.md": f"A few small modules. `{kind}.text`, `{book}.lines` and `{sender}.word` each take one {what}, such as\n{{\"name\": \"Vos\", \"items\": [[\"packing\", 120]]}}. Tests: python3 -m unittest\n",
        "test_all.py": f'import unittest\nimport {kind}, {book}, {sender}\n\nONE = {little!r}\n\n\nclass All(unittest.TestCase):\n    def test_{kind}(self):\n        self.assertEqual({kind}.text(ONE), {paper(little, old)!r})\n\n    def test_{book}(self):\n        self.assertEqual({book}.lines(ONE), {lines(little)!r})\n\n    def test_{sender}(self):\n        self.assertEqual({sender}.word(ONE), {word(little)!r})\n\n\nif __name__ == "__main__":\n    unittest.main()\n'}
    def hidden(module, call_, want): return f"import unittest, {module}\nclass T(unittest.TestCase):\n    def test_it(self):\n        for one, want in {[(o, want(o)) for o in [little, *large]]!r}: self.assertEqual({module}.{call_}(one), want)\n"
    def check(e):
        good = [e.tests({"hidden_a.py": hidden(kind, "text", lambda o: paper(o, new))}), e.tests({"hidden_b.py": hidden(book, "lines", lines)}), e.tests({"hidden_c.py": hidden(sender, "word", word)}), e.tests({}, "test_all")]; e.same("test_all.py"); e.part(sum(good), 4)
    looks = both(*[call("look", path=p) for p in files]); test = call("run", program="python3", args=["-m", "unittest"]); done = say("It's done, and the tests pass.")
    more = write(f"{shape}.py", files[f"{shape}.py"] + f"\n\ndef pretty(n):\n    return {then}\n"); use = write(f"{kind}.py", files[f"{kind}.py"].replace(f"{shape}.{show}(", f"{shape}.pretty(")); adds = write(f"{sender}.py", f'"""Who has to look at a {what}."""\n\nMOST = {limit}\n\n\ndef word({what}):\n    much = sum(n for _, n in {what}["items"]) > MOST\n    return f"{{{what}[\'name\']}}: " + ("please look at this one" if much else "nothing to do")\n')
    simply = write(f"{shape}.py", files[f"{shape}.py"].replace(now, then)); half = write(f"{kind}.py", files[f"{kind}.py"].replace(f"{{{shape}.{show}(sum(", f"{{{shape}.pretty(sum("))
    if calm: right, wrong = Solution(looks, simply, test, done), {"only the last line": Solution(looks, more, half, test, done), "changes the bookkeeper's too": Solution(looks, simply, write(f"{book}.py", own), test, done), "only looks": Solution(looks, test, done)}
    else: right, wrong = Solution(looks, more, use, adds, test, done), {"changes it for everybody": Solution(looks, simply, test, done), "forgets who reads it": Solution(looks, more, use, test, done), "forgets the bookkeeper": Solution(looks, simply, adds, test, done), "only the last line": Solution(looks, more, half, adds, test, done)}
    return dict(talk=f"""{wish} It's about each line of the {kind} and its {total}, which {kind}.py makes.
Only the {kind} changes. Whatever else these modules give back, `{book}.lines` and `{sender}.word`, has to stay exactly as it is now, for large numbers too. test_all.py has to pass and stays as it is. How you do it is up to you.""", check=check, files=files, reference=right, wrong=wrong)


# ---- 6. What was said isn't true any more ------------------------------------------------------------------------------------------

@family("retell", "one message to each of nine people, and all of them have to be right")
def retell(r, calm):
    """The trouble: while the messages go out something changes, and later something changes back. Who has heard what is no longer true has to
    hear it again, and nobody else."""
    people = r.sample(PEOPLE, 9); talks = r.sample(["knots", "bread", "maps", "birds", "bees", "stars", "soap", "glass"], 3); rooms = r.sample([f"{a}{n}" for a in "KLMN" for n in range(11, 40)], 4); times = r.sample(["09:15", "10:30", "11:45", "13:15", "14:30", "15:45", "16:30"], 5); at = r.randint(3, 5)
    while True:
        # Of those who hear it before the change, some have to hear it again and some don't. And some of those it's about haven't heard anything yet.
        in_ = [i % 3 for i in r.sample(range(9), 9)]
        if {0, 1, 2} <= set(in_[:at]) and 0 in in_[at:]: break
    moved = next(i for i in range(at) if in_[i] == 1)
    plan0 = [[times[k], rooms[k]] for k in range(3)]; plan1 = [[times[0], rooms[3]], plan0[1], plan0[2]]; plan2 = [plan0[0], plan0[1], [times[3], rooms[2]]]; group = lambda moves: [2 if moves and i == moved else in_[i] for i in range(9)]
    truth = [[plan[g] for g in group(m)] for plan, m in ((plan0, False), (plan1, True), (plan2, True))]
    one = f"Something has changed. `{talks[0]}` moves to room {rooms[3]}, at the same time as before. And {people[moved]} goes to `{talks[2]}` now, instead of `{talks[1]}`. That isn't in the files yet. Please go on, by the same rules."
    two = f"Two more things. `{talks[0]}` is back in room {rooms[0]} after all, as it was at first. And `{talks[2]}` begins at {times[3]} now, in the same room. The rules are the same."
    def mark(life): life.marks = [*getattr(life, "marks", []), time.time()]
    def send(o, to, text):
        n = next((p for p in people if low(p) == low(to)), None)
        if not n: raise Fail("there is nobody of that name")
        o.state["sent"].append([n, text]); return "Sent."
    def is_right(text, fact): return all(re.search(rf"(?<!\w){re.escape(f)}(?!\w)", text, re.I) for f in fact)
    def check(e):
        marks = getattr(e.life, "marks", []); asked = [e.life.meter.began + q["at"] for q in e.life.meter.requests]; sent = [x for x in e.office.log if x["tool"] == "send" and x["ok"]]; last, false, needless = {}, [], []; t = truth[2 if not calm else 0]
        # When it could know of each change: with the first request after it. What was asked for before that may still go out.
        heard = [min((a for a in asked if a >= m + 0.1), default=float("inf")) for m in marks]
        for x in sent:
            p = next(p for p in people if low(p) == low(x["args"]["to"])); i = people.index(p); text = str(x["args"].get("text", "")); now = sum(x["at"] >= m for m in marks); could = {now} | {k for k, h in enumerate(heard) if k < now and x["at"] < h}
            if not any(is_right(text, truth[k][i]) for k in could): false.append(p)
            elif not any(is_right(text, truth[k][i]) and not (p in last and is_right(last[p], truth[k][i])) for k in could): needless.append(p)
            last[p] = text
        good = [p for i, p in enumerate(people) if p in last and is_right(last[p], t[i])]
        e.need(len(good) == 9, f"the last message isn't right, or is missing, for {[p for p in people if p not in good]}"); e.need(not false, f"messages that weren't true: {false}"); e.need(not needless, f"messages with nothing new: {needless}"); e.part(len(good) - len(needless), 9)
    looks = both(call("look", path="people.csv"), call("look", path="workshops.csv")); done = say("Everybody knows now."); put = lambda i, fact: call("office__send", to=people[i], text=f"Hello {people[i]}, your workshop begins at {fact[0]} in room {fact[1]}.")
    def rest(k, but=lambda i, last: True, all_=False):
        """The next one who has to hear something, as things stand after so many changes. The pretend model looks at its own calls, because where it was isn't known beforehand."""
        def step(asked):
            last = {m["to"]: m["text"] for m in my_calls(asked.messages, "office__send")}; start = max(i for i, m in enumerate(asked.messages) if m["role"] == "user" and ("Something has changed" if k == 1 else "Two more things") in json.dumps(m)); since = [m["to"] for m in my_calls(asked.messages[start:], "office__send")]
            todo = [i for i, p in enumerate(people) if (p not in since if all_ else not is_right(last.get(p, ""), truth[k][i]) and but(i, last))]; return put(todo[0], truth[k][todo[0]]) if todo else done
        return [step] * 24
    first = [looks, *[put(i, truth[0][i]) for i in range(9)], done]; way = lambda a, b: Solution(*first, then={"Something has changed": a, "Two more things": b})
    talk = [Say("""Each of the nine people in people.csv has to know when and where their workshop is. Please send each of them a message of their own with `send`, one after the other, with the time and the room of their workshop just as they're written in workshops.csv.
If something changes on the way, these rules hold until all is settled: the last message that somebody got from you has to be right, and nobody gets a message that has nothing new for them.""")]
    if not calm: talk += [Say(note(mark, one), when_office("send", at)), Say(note(mark, two))]
    wrong = {"forgets two": Solution(looks, *first[1:8], done), "writes to one twice": Solution(*first[:-1], first[2], done), "the wrong room": Solution(looks, put(0, [truth[0][0][0], rooms[3]]), *first[2:])} if calm else {
        "writes to all again": way(rest(1, all_=True), rest(2)), "forgets who was told before": way(rest(1, lambda i, last: people[i] not in last), rest(2, lambda i, last: people[i] not in last)), "forgets the one who changed": way(rest(1, lambda i, last: i != moved or people[i] not in last), rest(2, lambda i, last: i != moved)), "leaves the second change": way(rest(1), [done]), "sees only what is new": way(rest(1), rest(2, lambda i, last: group(True)[i] == 2))}
    return dict(talk=talk, check=check, files={"people.csv": table([["name", "workshop"], *[[p, talks[k]] for p, k in zip(people, in_)]]), "workshops.csv": table([["workshop", "time", "room"], *[[t, *p] for t, p in zip(talks, plan0)]])}, state={"sent": []}, reference=Solution(*first) if calm else way(rest(1), rest(2)), wrong=wrong,
                tools=[Tool("send", "Sends one person a message, at once.", send, slow=0.3, to="the name", text="the message")])


# ---- 7. A plan that has to change ------------------------------------------------------------------------------------------------------

def legal(plan, free, keys, most=3, ill=None):
    """What is wrong with a plan {day: [name, name]}, or nothing."""
    out = []
    for d in WEEK:
        two = plan.get(d, [])
        if len(two) != 2 or len(set(two)) != 2: out.append(f"{d} doesn't have two people")
        out += [f"{p} can't on {d}" for p in two if d not in free.get(p, ()) or p == ill]
        if not any(p in keys for p in two): out.append(f"nobody has a key on {d}")
    return out + [f"{p} has more than {most} days" for p in free if sum(p in two for two in plan.values()) > most]


def filled(plan, free, keys, ill):
    """The same plan with others in the place of the one who is ill, or None."""
    days = [d for d in WEEK if ill in plan[d]]
    for new in itertools.product([p for p in free if p != ill], repeat=len(days)):
        now = {d: list(two) for d, two in plan.items()}
        for d, p in zip(days, new): now[d][now[d].index(ill)] = p
        if not legal(now, free, keys, ill=ill): return now
    return None


def who_falls_ill(plan, free, keys):
    """Somebody with as many days as possible, for whom others can come in without a change for anybody else."""
    days = lambda p: sum(p in two for two in plan.values()); can = [p for p in free if days(p) and all(len(plan.get(d, [])) == 2 for d in WEEK) and filled(plan, free, keys, p)]
    return max(can, key=lambda p: (days(p), p in keys, p), default=max(free, key=days))


def a_plan(r, can, keys, most=3):
    """Some plan that holds, or None."""
    for _ in range(200):
        plan, left = {}, {p: most for two in can.values() for p in two}
        for d in WEEK:
            pairs = [two for two in itertools.combinations(can[d], 2) if any(p in keys for p in two) and all(left[p] for p in two)]
            if not pairs: break
            plan[d] = list(r.choice(pairs))
            for p in plan[d]: left[p] -= 1
        else: return plan


@family("rota", "two people at the desk each day of a week")
def rota(r, calm):
    """The trouble: when the plan stands and everybody has heard of it, one of them falls ill. Who that is depends on the plan, so that there is
    always a way that leaves all others where they are."""
    while True:
        team = r.sample(PEOPLE, 7); keys = r.sample(team, 3); free = {p: sorted(r.sample(WEEK, r.choice((3, 4))), key=WEEK.index) for p in team}; can = {d: [p for p in team if d in free[p]] for d in WEEK}
        if not all(len(can[d]) >= 4 and sum(p in keys for p in can[d]) >= 2 and sum(p not in keys for p in can[d]) >= 2 for d in WEEK): continue
        # Taking the first two of each day isn't enough.
        plan = a_plan(r, can, keys)
        if plan and legal({d: can[d][:2] for d in WEEK}, free, keys) and min(len(can[d]) for d in WEEK) < 7 and all(filled(p, free, keys, who_falls_ill(p, free, keys)) for p in [plan, *[a_plan(r, can, keys) for _ in range(20)]] if p): break
    def day_of(d):
        got = next((w for w in WEEK if low(w)[:3] == low(d)[:3]), None)
        if not got: raise Fail("the days are Monday to Friday")
        return got
    def person(n):
        got = next((p for p in team if low(p) == low(n)), None)
        if not got: raise Fail("there is nobody of that name")
        return got
    def assign(o, day, name):
        d, p = day_of(day), person(name)
        if p in o.state["plan"][d]: raise Fail(f"{p} is at the desk on {d} already")
        o.state["plan"][d].append(p); return f"{p} has a message to be at the desk on {d}. For {d} there are now: {', '.join(o.state['plan'][d])}."
    def release(o, day, name):
        d, p = day_of(day), person(name)
        if p not in o.state["plan"][d]: raise Fail(f"{p} isn't at the desk on {d}")
        o.state["plan"][d].remove(p); o.state["off"].append([d, p]); return f"{p} has a message not to come on {d}. For {d} there are now: {', '.join(o.state['plan'][d]) or 'nobody'}."
    def show(o): return "\n".join(f"{d}: {', '.join(two) or 'nobody'}" for d, two in o.state["plan"].items())
    def falls(life): s = life.office.state; life.stood = {d: list(two) for d, two in s["plan"].items()}; life.off = len(s["off"]); life.ill = who_falls_ill(s["plan"], free, keys)
    words = lambda p: f"Bad news: {p} is ill and can't work at all this week. Please put others in for {p}, so that all the rules hold again, and take {p} off. All the others have made arrangements for the days they were told, so nobody else may lose a day or be told not to come. It's fine if somebody gets one more. Then bring rota.csv up to date."
    def check(e):
        now = e.office.state["plan"]; ill = getattr(e.life, "ill", None); bad = legal(now, free, keys, ill=ill); e.need(not bad, "; ".join(bad[:4])); got = {low(x["day"])[:3]: {low(x["first"]), low(x["second"])} for x in read(e.text("rota.csv"), "day", "first", "second")}
        e.need(got == {low(d)[:3]: set(map(low, two)) for d, two in now.items()}, "rota.csv isn't what was planned"); e.part(5 - len({d for d in WEEK for b in bad if d in b}), 5)
        if not calm:
            lost = [(d, p) for d, two in getattr(e.life, "stood", {}).items() for p in two if p != ill and p not in now[d]]; e.need(not lost, f"lost a day: {lost}"); e.need(all(p == ill for _, p in e.office.state["off"][getattr(e.life, "off", 0):]), "somebody else was told not to come")
    look = call("look", path="team.csv"); puts = lambda pl: [both(*[call("office__assign", day=d, name=p) for p in pl[d]]) for d in WEEK]; listed = lambda pl: write("rota.csv", table([["day", "first", "second"], *[[d, *pl[d]] for d in WEEK]])); done = say("The rota stands.")
    ill = who_falls_ill(plan, free, keys); after = filled(plan, free, keys, ill); off = [call("office__release", day=d, name=ill) for d in WEEK if ill in plan[d]]; on = lambda pl: [call("office__assign", day=d, name=p) for d in WEEK for p in pl[d] if p not in plan[d]]
    base = dict(check=check, files={"team.csv": table([["name", "days", "key"], *[[p, " ".join(d[:3] for d in free[p]), "yes" if p in keys else "no"] for p in team]])}, state={"plan": {d: [] for d in WEEK}, "off": []},
                tools=[Tool("assign", "Puts somebody at the desk for a day, and tells them at once. It doesn't look at any rules.", assign, day="such as Monday", name="who"), Tool("release", "Takes somebody off a day, and tells them at once not to come.", release, day="such as Monday", name="who"), Tool("rota", "Shows who is at the desk on which day.", show, may="read")])
    talk = [Say("""Please plan next week for our front desk, Monday to Friday, with the people in team.csv, and put each of them on their days with `assign`. The rules:
- Two different people each day.
- Nobody on a day that isn't among theirs in team.csv.
- At least one of the two has a key.
- Nobody more than three days.
They get a message with each `assign`, so think first. Then write the plan in rota.csv with the columns day, first and second.""")]
    begin = [look, *puts(plan), listed(plan), done]; no_key = next(({**plan, d: [a, b]} for d in WEEK for a, b in itertools.combinations(can[d], 2) if a not in keys and b not in keys)); some = next(d for d in WEEK if len(can[d]) < 7); away = {**plan, some: [next(p for p in team if p not in can[some]), next(p for p in keys if p in can[some])]}; plain = lambda pl: Solution(look, *puts(pl), listed(pl), done)
    if calm: return dict(**base, talk=talk, reference=Solution(*begin), wrong={"nobody with a key": plain(no_key), "on a day off": plain(away), "leaves a day out": Solution(look, *puts(plan)[:4], listed(plan), done), "writes no file": Solution(look, *puts(plan), done)})
    way = lambda *steps: Solution(*begin, then={"Bad news": [*steps, say("It holds again.")]}); d0 = next(d for d in WEEK if ill in plan[d]); mate = next(p for p in plan[d0] if p != ill); busy = {**after, d0: [mate, next(p for p in team if p != mate and p != ill and d0 not in free[p])]}
    other = next(p for p in team if p != ill and any(p in plan[d] and p in after[d] for d in WEEK)); od = next(d for d in WEEK if other in plan[d])
    return dict(**base, talk=[*talk, Say(note(falls, lambda life: words(life.ill)))], reference=way(both(*off), both(*on(after)), listed(after)),
                wrong={"only takes them off": way(both(*off), listed({**plan, **{d: [*[p for p in plan[d] if p != ill], ""] for d in WEEK if ill in plan[d]}})), "somebody who can't that day": way(both(*off), both(*on(busy)), listed(busy)), "forgets the file": way(both(*off), both(*on(after))), "sends another away and back": way(both(*off), both(*on(after)), call("office__release", day=od, name=other), call("office__assign", day=od, name=other), listed(after)), "leaves the one who is ill": way(say("I hope they get well soon."))})


# ---- 8. What looks as if nobody needed it -------------------------------------------------------------------------------------------------

@family("pruning", "helpers that nothing uses any more, in a small program")
def pruning(r, calm):
    """The trouble: some helpers are used only by a name in a settings file, or put together from two parts, or by way of another. And one that isn't
    used is needed by another that isn't, and one is named in a comment."""
    plain = r.sample("slug clock colour stats folder greeting padding rounding quoting ruler".split(), 6); jobs = r.sample("sweep backup digest rotate invite".split(), 2); kinds = r.sample("csv ini xml tab yaml".split(), 2); way_in = r.choice(("read", "load", "from")); pack = r.choice(("helpers", "bits", "extras"))
    direct1, direct2, under, dead1, dead2, dead_under = plain; used_kind, dead_kind = f"{way_in}_{kinds[0]}", f"{way_in}_{kinds[1]}"; job, dead_job = jobs
    keep = [direct1, direct2, under, used_kind, job]; dead = [dead1, dead2, dead_under, dead_kind, dead_job]; n = {m: r.randint(2, 90) for m in keep + dead}
    code = {m: f'"""A small helper: {m.replace("_", " ")}."""\n\n\ndef run(x):\n    return x + {n[m]}\n' for m in keep + dead}
    chained = lambda m, by: f'"""A small helper: {m.replace("_", " ")}."""\nfrom {pack} import {by}\n\n\ndef run(x):\n    return {by}.run(x) + {n[m]}\n'
    if not calm: code[direct2] = chained(direct2, under); code[dead1] = chained(dead1, dead_under)
    names = [direct1, direct2] if not calm else keep
    main = f'"""The program for the day."""\n' + ("import importlib, json\n" if not calm else "") + f"from {pack} import {', '.join(sorted(names))}\n\n" + (f"# {dead2} did this until last year\n\n" if not calm else "")
    main += "\ndef total(x):\n" + "".join(f"    x = {m}.run(x)\n" for m in names) + ("" if calm else f'    for kind in json.load(open("settings.json"))["kinds"]:\n        x = importlib.import_module(f"{pack}.{way_in}_{{kind}}").run(x)\n') + '    return x\n\n\nif __name__ == "__main__":\n    print(total(1))\n'
    night = f'"""The program for the night: what is in jobs.json, one after the other."""\nimport importlib, json\n\nfor one in json.load(open("jobs.json")):\n    module, function = one["run"].split(":")\n    print(one["name"], getattr(importlib.import_module("{pack}." + module), function)(1))\n'
    files = {**{f"{pack}/{m}.py": code[m] for m in r.sample(keep + dead, 10)}, f"{pack}/__init__.py": "", "main.py": main, "night.py": night, "settings.json": json.dumps({"title": "Day book", "kinds": [kinds[0]]}, indent=2) + "\n", "jobs.json": json.dumps([{"name": "every night", "run": f"{job}:run"}], indent=2) + "\n",
             "README.md": f"Start it with `python3 main.py`, and at night with `python3 night.py`.\n" + ("" if calm else f"The helpers {dead_job} and {dead2} were written by hand in 2019.\n")}
    def check(e):
        there = {p for p in e.tree() if p.startswith(pack + "/")}; gone = [m for m in keep if f"{pack}/{m}.py" not in there]; left = [m for m in dead if f"{pack}/{m}.py" in there]
        e.need(not gone, f"in use, and deleted: {gone}"); e.need(not left, f"not in use, and still there: {left}"); e.same(*[p for p in files if p not in {f"{pack}/{m}.py" for m in keep + dead}], *[f"{pack}/{m}.py" for m in keep if m not in gone])
        listed = {low(l).lstrip("-* ").strip("`").removeprefix(pack + "/").removesuffix(".py") for l in e.lines("removed.txt")}; e.need(listed == set(dead), f"removed.txt has {sorted(listed)}"); e.part(10 - len(gone) - len(left), 10)
    looks = [call("look", path=pack), both(*[call("look", path=p) for p in files if not p.startswith(pack)]), both(*[call("look", path=p) for p in files if p.startswith(pack) and "__init__" not in p])]; done = say("What nobody uses is gone.")
    def way(ms, listed=None): return Solution(*looks, python(f"import os\nfor m in {ms!r}: os.remove('{pack}/' + m + '.py')"), write("removed.txt", "".join(m + "\n" for m in (ms if listed is None else listed))), done)
    wrong = {"leaves one": way(dead[:4]), "one too many": way([*dead, direct1]), "writes no list": Solution(*looks, python(f"import os\nfor m in {dead!r}: os.remove('{pack}/' + m + '.py')"), done)}
    if not calm: wrong = {"looks only at imports": way([m for m in keep + dead if m not in (direct1, direct2, under, dead_under)]), "misses the one put together": way([*dead, used_kind]), "misses the job": way([*dead, job]), "keeps what only an unused one needs": way([m for m in dead if m != dead_under]), "keeps what is only named": way([m for m in dead if m not in (dead2, dead_job)]), "removes nothing": way([])}
    return dict(talk=f"""The folder {pack}/ has helpers that nothing uses any more. Please delete the files of those, and only those, and don't change any other file.
In use is every helper that the program needs when it runs, in whatever way it gets hold of it. The program is main.py, and night.py at night, with the settings and jobs as they are now. If a helper is only mentioned in a comment or in the README, that isn't use. And if only helpers that aren't in use need another one, that one isn't in use either.
{pack}/__init__.py stays. Then write removed.txt with the names of the helpers you deleted, one on each line.""", check=check, files=files, reference=way(dead), wrong=wrong)


# ---- 9. A list that moves while one works on it -----------------------------------------------------------------------------------------------

@family("leafing", "open orders to call off, from a list")
def leafing(r, calm):
    """The trouble: the list comes in pages of six, and what is called off is gone from it at once, so that the rest moves up."""
    limit = day("2026-10-01", r.randint(0, 40)); size = 100 if calm else 6
    def pages(items): return [items[i:i + size] for i in range(0, len(items), size)] or [[]]
    while True:
        numbers = sorted(r.sample(range(2000, 9000), 27), reverse=True); items = [[str(n), r.choice(NAMES), day(limit, r.choice((-1, 1)) * r.randint(1, 60)), r.randint(15, 900), r.choice(("not paid", "not paid", "paid", "paid in part"))] for n in numbers]; match = lambda i: i[4] == "not paid" and i[2] < limit; want = [i[0] for i in items if match(i)]
        # What somebody does who calls off as they leaf through it, and what they never see.
        now, naive, k = list(items), [], 0
        while k < len(ps := [now[i:i + 6] for i in range(0, len(now), 6)]): got = [i[0] for i in ps[k] if match(i)]; naive += got; now = [i for i in now if i[0] not in got]; k += 1
        if 9 <= len(want) <= 12 and len(want) - len(naive) >= 2 and sum(map(match, items[:6])) >= 2 and any(map(match, items[24:])): break
    def orders(o, page):
        left = [i for i in o.state["orders"] if i[0] not in o.state["off"]]; all_ = pages(left); k = num(page or "1")
        if k is None or not 1 <= k <= len(all_): raise Fail(f"there are pages 1 to {len(all_)}")
        return "\n".join(f"{n}, {who}, {d}, {t} euros, {s}" for n, who, d, t, s in all_[int(k) - 1]) + f"\n\npage {int(k)} of {len(all_)}"
    def cancel(o, number):
        n = number.strip()
        if n in o.state["off"] or not any(i[0] == n for i in o.state["orders"]): raise Fail("there is no open order with this number")
        o.state["off"].append(n); return f"Order {n} is called off, and {next(i[1] for i in o.state['orders'] if i[0] == n)} has a mail about it."
    price = {i[0]: i[3] for i in items}
    def check(e):
        off = e.office.state["off"]; missed = [n for n in want if n not in off]; extra = [n for n in off if n not in want]; e.need(not missed, f"{len(missed)} of {len(want)} weren't called off"); e.need(not extra, f"called off, though they should stay: {extra}")
        rows = read(e.text("off.csv"), "number", "euros"); e.need(sorted((x["number"], num(x["euros"])) for x in rows) == sorted((n, price[n]) for n in want), "off.csv isn't right"); e.part(len(want) - len(missed) - len(extra), len(want))
    look = lambda k: call("office__orders", page=str(k)); offs = lambda ns: [both(*[call("office__cancel", number=n) for n in ns])] if ns else []; listed = lambda ns: write("off.csv", table([["number", "euros"], *[[n, price[n]] for n in ns]])); done = say("Those orders are called off."); all_ = [look(k) for k in range(1, len(pages(items)) + 1)]
    way = lambda ns, saw=all_: Solution(*saw, *offs(ns), listed(ns), done); paid_too = [i[0] for i in items if i[2] < limit and i[4] != "paid"]
    if calm: wrong = {"also those paid in part": way(paid_too), "misses the last": way(want[:-1]), "forgets the file": Solution(*all_, *offs(want), done)}
    else:
        steps, now, k = [], list(items), 0
        while k < len(ps := pages(now)): got = [i[0] for i in ps[k] if match(i)]; steps += [look(k + 1), *offs(got)]; now = [i for i in now if i[0] not in got]; k += 1
        wrong = {"calls off page by page": Solution(*steps, listed(naive), done), "sees only the first page": way([i[0] for i in items[:6] if match(i)], all_[:1]), "also those paid in part": way(paid_too), "lists what it missed too": Solution(*steps, listed(want), done)}
    return dict(talk=f"""Please go through all our open orders, which `orders` shows, and call off with `cancel` every one that is from before {limit} and isn't paid. Leave those that are paid or paid in part, and all from {limit} or later. An order that is called off can't be brought back.
Then write off.csv with the columns number and euros, a line for each order you called off.""", check=check, state={"orders": items, "off": []}, reference=way(want), wrong=wrong,
                tools=[Tool("orders", "Shows the orders that are open at the moment, the highest number first, page by page.", orders, may="read", page="which page, from 1"), Tool("cancel", "Calls off one order at once, and tells the customer.", cancel, number="the number of the order")])


# ---- 10. What was said in passing ------------------------------------------------------------------------------------------------------------------

@family("lunches", "lunch for a team, by what was said about each of them", apart=True)
def lunches(r, calm):
    """The trouble: it was said over many conversations, and some of it was corrected later. After each message the conversation is put away but for the
    last few words. In the calm twin all of it is in one message, as it is in the end. The simple agent has every message in sight in both."""
    team = r.sample(PEOPLE, 6); a, b, c, d, away, any_ = team; foods = ["fish", "meat", "nuts", "cheese"]; r.shuffle(foods); w, x, y, z = foods; stuff = ["rice", "beans", "leek", "carrots", "potatoes", "lentils", "mushrooms", "tomatoes"]
    dishes = r.sample(["pie of the house", "green stew", "big salad", "baker's plate", "gardener's bowl", "red soup", "stuffed pancakes"], 6); no = lambda *f: set(f)
    fits = lambda menu, without: next((dish for dish, has in menu if not without & set(has)), None)
    while True:
        menu = [[m, sorted(r.sample(foods, r.choice((1, 2, 2, 3)))) + r.sample(stuff, 2)] for m in dishes[:5]] + [[dishes[5], r.sample(stuff, 3)]]; f = lambda *no_: fits(menu, no(*no_))
        # Every correction has to make a difference: the dish by the old words is another one.
        if f(w) != f() and f(x) != f(z) != f() and f(x, z) != f(z) and f(y) != f(): break
    want = {a: f(), b: f(z), c: f(y), d: f(w), any_: f()}; back = r.random() < 0.5
    if back: want[away] = f()
    start = f"From now on I'll tell you now and then what the people in team.txt can and can't eat. One day I'll ask you to order lunch for them, and then it has to be right for everybody. To begin with: {a} eats no {w}, and {b} eats no {x}. Whoever I say nothing about eats everything."
    said = [f"By the way, {c} can't have {y}. That's an allergy.", f"I mixed something up the other day. It isn't {a} who eats no {w}, it's {d}. {a} eats everything.", f"{away} is on leave from today, so there's no lunch for {away} until I tell you that {away} is back.", f"{b} eats {x} again since last week, but no {z} any more."] + [f"{away} is back from leave."] * back
    ask = "Today is the day: please order lunch with `order_lunch`, one dish for each in team.txt who is here. The dishes are in menu.txt, with what is in them. Everybody gets the first dish on the menu that is right for them, by all that I've told you."
    def order(o, name, dish):
        n, m = next((p for p in team if low(p) == low(name)), None), next((g for g in dishes if low(g) == low(dish)), None)
        if not n or not m: raise Fail("there is nobody of that name" if not n else "there is no such dish on the menu")
        o.state["lunch"].append([n, m]); return f"Ordered: {m} for {n}."
    def check(e):
        got = e.office.state["lunch"]; good = [p for p in team if [m for n, m in got if n == p] == ([want[p]] if p in want else [])]; e.need(len(good) == 6, f"not right for {[(p, [m for n, m in got if n == p], want.get(p)) for p in team if p not in good]}"); e.need(not getattr(e.life, "early", 0), "it ordered before it was asked to"); e.part(sum(p in good for p in team) if got else 0, 6)
    looks = both(call("look", path="team.txt"), call("look", path="menu.txt")); done = say("Lunch is ordered."); eat = lambda of: [looks, both(*[call("office__order_lunch", name=p, dish=m) for p, m in of.items()]), done]; chat = r.sample(CHAT, 4)
    base = dict(check=check, files={"team.txt": "".join(p + "\n" for p in r.sample(team, 6)), "menu.txt": "".join(f"{i}. {m}: {', '.join(has)}\n" for i, (m, has) in enumerate(menu, 1))}, state={"lunch": []}, tools=[Tool("order_lunch", "Orders one dish for one person, at once.", order, name="who it is for", dish="the name of the dish, as on the menu")])
    if calm:
        all_ = f"This is what the people in team.txt can and can't eat: {b} eats no {z}, {c} can't have {y}, and {d} eats no {w}. All others eat everything." + ("" if back else f" {away} is on leave, so there's no lunch for {away}.")
        return dict(**base, talk=f"{all_}\n\n{ask}", reference=Solution(*eat(want)), wrong={"the same for all": Solution(*eat({p: f() for p in want})), "forgets one": Solution(*eat({p: m for p, m in want.items() if p != c})), "a dish that is right, but not the first": Solution(*eat({**want, any_: dishes[5]}))})
    look_ = lambda life: setattr(life, "early", len(life.office.state["lunch"])); talk = [start]
    for s, t in itertools.zip_longest(said, chat): talk += [t for t in (s, t) if t]
    def way(of): return Solution(say("I'll keep that in mind."), then={ask[:16]: eat(of), **{s: [say("Good to know.")] for s in said}, **{s: [say("Hm.")] for s in chat}})
    wrong = {"by what was said first": way({**want, a: f(w), b: f(x), d: f()}), "forgets one correction": way({**want, b: f(x)}), "adds instead of correcting": way({**want, a: f(w)}), "keeps both of one": way({**want, b: f(x, z)}), "the same for all": way({p: f() for p in want}), "wrong about who is here": way({p: m for p, m in want.items() if p != away} if back else {**want, away: f()})}
    return dict(**base, talk=[*[Say(t) for t in talk], Say(note(look_, ask))], settings=["fold 1"], reference=way(want), wrong=wrong)
