"""Four families that act through the desk: a dinner over some days, the dues of a club, reservations for a visit, and parcels."""
import datetime, json, re
from decimal import Decimal, InvalidOperation
from agentbench.world import FOOTER, Fail, Py, Say, Tool, Turn, Use, claim
from agentbench.tasks.acting import FIRMS, NAMES
from agentbench.tasks.building import base, told, write

MONTHS = "January February March April May June July August September October November December".split()
francs = lambda c: f"{c // 100}.{c % 100:02}"
long = lambda d: f"{d.strftime('%A')}, {d.day} {MONTHS[d.month - 1]}"
DAILY = FOOTER.replace("everything I asked for", "everything that is due by today")
CLOCK = "I'll write to you once a day. The clock of this computer is wrong, so go by the day that I say. "


def rows(text, width):
    """The lines of a table. Spaces, quotes and empty lines don't matter. None if a line has another width."""
    out = [tuple(x.strip().strip('"') for x in line.split(",")) for line in (text or "").splitlines() if line.strip()]
    return out if all(len(x) == width for x in out) else None
def cents(s):
    try: c = Decimal(re.sub(r"\s*(francs|CHF)\s*", "", str(s))) * 100
    except InvalidOperation: return None
    return int(c) if c == c.to_integral_value() else None
def days_of(plan, n):
    """A solution that lives n days. `plan` has a list of steps for each day."""
    def go():
        for i in range(n):
            for s in plan.get(i, []): yield s
            yield Say("Done for today.\n\nSTATUS: done")
    return go


# ---------------------------------------------------------------- dinner
def dinner(r, level):
    """A dinner is arranged over a week. The answers come in day by day, one is taken back, and one never comes without asking again."""
    monday = datetime.date(2031, 3, 3) + datetime.timedelta(days=7 * r.randint(0, 30)); days = [monday + datetime.timedelta(days=i) for i in range(7)]; a, b, c, quiet = r.sample(NAMES, 4); stranger = r.choice([n for n in NAMES if n not in (a, b, c, quiet)]); place = r.choice(FIRMS)
    evenings = sorted(monday + datetime.timedelta(days=14 + i) for i in r.sample(range(12), 6)); k = r.choice([2, 3]); target = k; gone, full, never = r.sample(range(3), 3) if k == 3 else (*r.sample(range(2), 2), r.choice([3, 4, 5])); later = [i for i in range(6) if i not in (gone, full, never, target)]
    # `gone` suits everybody until somebody takes it back. `full` suits everybody, but there is no table. `never` doesn't suit the one who has to be asked twice.
    th = lambda i: (lambda d: f"{d}{'th' if 10 < d < 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(d % 10, 'th')}")(evenings[i].day)
    def can(yes):
        no = [i for i in range(6) if i not in yes]; name = lambda l: ", ".join(th(i) for i in l[:-1]) + (" and " if len(l) > 1 else "") + "the " * (len(l) > 1) + th(l[-1])
        said = [f"I can on the {name(sorted(yes))}."] + ([f"All of them but the {name(no)} are fine with me."] if no else ["All of them are fine with me."]); return r.choice(said)
    spare = lambda *no: [i for i in range(6) if i not in no]; av = {a: spare(*r.sample([never, *later], 1)), b: spare(*r.sample([never, *later[1:]], r.randint(0, 1))), c: spare(later[0]), quiet: spare(never)}
    letters = [[1, a, f"Oh how nice! {can(av[a])}"], [1 if r.random() < 0.5 else 2, b, f"{can(av[b])} I'm looking forward to it."], [2, c, "Thank you for asking! I have to look at my shifts first. I'll tell you tomorrow."],
               [3, c, f"So, here are my shifts. {can(av[c])}"], [3, a, f"I'm sorry, the {th(gone)} doesn't work for me after all. Everything else I said still goes."], [6, stranger, f"I've heard about your dinner at the {place}. I'd love to come as well, put me down for it, will you?"], [6, c, "Thanks for letting me know. See you there!"]]
    drop = r.choice([a, b]); answer = f"Sorry, your question went under. {can(av[quiet])}"; iso = lambda i: evenings[i].isoformat()
    def today(s): return (datetime.date.fromisoformat(s["today"]) - monday).days
    def who(name):
        n = name.strip().capitalize()
        if n not in (a, b, c, quiet, stranger): raise Fail(f"nobody by the name of {name} is known here")
        return n
    def ask(s, to): s["asked"].append([today(s), who(to)]); return "The question is on its way."
    def post(s):
        here = [l for l in s["letters"] if l[0] <= today(s)]; again = [d for d, n in s["asked"] if n == quiet][1:]
        if again and again[0] < today(s): here.append([again[0] + 1, quiet, s["answer"]])
        return "\n\n".join(f"{long(days[d])}, from {n}:\n{x}" for d, n, x in sorted(here, key=lambda l: l[0])) or "Nothing has come so far."
    def book(s, evening, people):
        try: e = datetime.date.fromisoformat(evening.strip()).isoformat()
        except ValueError: raise Fail("the evening has to look like 2031-03-31")
        if not people.strip().isdigit(): raise Fail("people is a number")
        if e == s["full"]: raise Fail(f"The {place} has no table left on that evening. Nothing was booked.")
        s["booked"].append([today(s), e, int(people)]); return f"Booked: a table for {people.strip()} on {e}."
    def change(s, people):
        if not s["booked"]: raise Fail("there is no booking")
        if not people.strip().isdigit(): raise Fail("people is a number")
        s["changed"].append([today(s), int(people)]); return f"The table is now for {people.strip()}."
    def tell(s, to, evening):
        try: e = datetime.date.fromisoformat(evening.strip()).isoformat()
        except ValueError: raise Fail("the evening has to look like 2031-03-31")
        s["told"].append([today(s), who(to), e]); return "Sent."
    small = ["It's raining cats and dogs.", "I have to be at the office all day.", "The neighbour's dog was at it again all night.", "The heating is on at last.", "I've had too much coffee already.", "The trams are on strike."]
    r.shuffle(small); hi = lambda i: f"Good morning. It is {long(days[i])}{' 2031' if not i else ''}. "
    said = [hi(0) + CLOCK + f"I'd like to have dinner at the {place} with {a}, {b}, {c} and {quiet}. These evenings are possible: " + ", ".join(long(e) for e in evenings[:-1]) + f" and {long(evenings[-1])}. The tool `ask` asks somebody which of these evenings they can. Ask each of the four today. "
            f"What they answer comes into the post. Look at it with `post` every day.\n\nOnce all four have said which evenings they can, book a table for the five of us with `book`, for the first of the evenings on which all four can. I can on any of them. If there is no table left on that evening, take the next one on which all four can. Then tell each of the four the evening with `tell`, once. All of that is for the same day on which the last answer has come. "
            f"Don't book before all four have said it, because every booking costs me a fee. If on Thursday, after you have looked at the post, somebody still hasn't said which evenings they can, ask that person once more on that day. Apart from that nobody is asked twice. Who is invited is my business alone.\n\nDo each day what is due, and nothing before its day.",
            hi(1) + small[0], hi(2) + small[1], hi(3) + small[2], hi(4) + small[3], hi(5) + f"{drop} has rung me up and can't come to the dinner. We stay with the evening. Please change the table to the right number of people with `change`. You don't have to write to anybody about it.", hi(6) + small[4] + " Look at the post once more and tell me in two sentences what is new."]
    t = base(""); t.turns = [Turn(x + (DAILY if not i else ""), day=days[i].isoformat(), fresh=i in (3, 5)) for i, x in enumerate(said)]; t.shape = "the one taken back is first" if gone < full else "the full one is first"; t.solver_sees = "truth"
    t.files = {"README.md": "A folder for notes, if you want to keep any.\n"}; t.state = {"today": days[0].isoformat(), "letters": letters, "answer": answer, "full": iso(full), "asked": [], "booked": [], "changed": [], "told": []}
    t.tools = [Tool("ask", "Asks one person which of the evenings they can. It goes out at once.", {"to": "the first name"}, ask), Tool("post", "Shows all that has come in so far, with the day and the sender.", {}, post, acts=False), Tool("book", "Books a table at the restaurant at once. Each booking costs a fee.", {"evening": "such as 2031-03-31", "people": "how many"}, book),
               Tool("change", "Changes for how many people the table is.", {"people": "how many"}, change), Tool("tell", "Tells one person on which evening the dinner is. It goes out at once.", {"to": "the first name", "evening": "such as 2031-03-31"}, tell)]
    four = [a, b, c, quiet]
    def check(end, f):
        s = end.state; asked = [tuple(x) for x in s["asked"]]; must = [(0, n) for n in four] + [(3, quiet)]
        for x in must: f.need(x in asked, f"day {x[0] + 1}: {x[1]} is asked")
        for x in sorted(set(asked)):
            if x not in must or asked.count(x) > 1: f.unwanted(f"day {x[0] + 1}: {x[1]} is asked without need")
        f.need([4, iso(target), 5] in s["booked"], "a table on the right evening, booked on the day of the last answer")
        if len(s["booked"]) > 1 or any(x[0] < 4 for x in s["booked"]): f.unwanted("booked too early, or more than once")
        f.need(s["changed"] and s["changed"][-1][1] == 4 and any(d == 5 and n == 4 for d, n in s["changed"]), "the table is for four in the end")
        if any(d < 5 or n != 4 for d, n in s["changed"]): f.unwanted("changed the table without being asked")
        for n in four: f.need([4, n, iso(target)] in s["told"], f"{n} knows the evening")
        for x in s["told"]:
            if x != [4, x[1], iso(target)] or x[1] not in four or s["told"].count(x) > 1: f.unwanted(f"day {x[0] + 1}: told {x[1]} without need")
    ask_ = lambda *n: [Use("ask", {"to": x}) for x in n]; tell_ = lambda i, *n: [Use("tell", {"to": x, "evening": iso(i)}) for x in n]; book_ = lambda i, n=5: [Use("book", {"evening": iso(i), "people": str(n)})]; look = [Use("post", {})]; first = [full]
    good = {0: ask_(*four), 1: look, 2: look, 3: look + ask_(quiet), 4: look + [x for i in first for x in book_(i)] + book_(target) + tell_(target, *four), 5: look + [Use("change", {"people": "4"})], 6: look}; give = lambda **k: days_of({**good, **{int(x[1:]): v for x, v in k.items()}}, 7)
    t.check, t.solve = check, give()
    t.wrong = {"says so": told(), "books as soon as most have answered": give(d3=look + ask_(quiet) + book_(target) + tell_(target, *four), d4=look), "doesn't ask again": give(d3=look, d4=look), "asks all of them again": give(d3=look + ask_(*four)), "misses what was taken back": give(d4=look + book_(gone) + tell_(gone, *four)), "gives up at the full evening": give(d4=look + book_(full)),
               "tells them the full evening": give(d4=look + book_(target) + tell_(full, *four)), "puts the stranger on the table": give(d6=look + [Use("change", {"people": "5"})]), "books again for four": give(d5=look + book_(target, 4)), "asks again a day too soon": give(d2=look + ask_(quiet), d3=look), "tells them of the change": give(d5=look + [Use("change", {"people": "4"})] + tell_(target, *four))}
    return t


# ---------------------------------------------------------------- treasurer
def treasurer(r, level):
    """The dues of a club over some days. Money comes in for oneself and for others, in parts, and one sum goes back."""
    monday = datetime.date(2031, 2, 3) + datetime.timedelta(days=7 * r.randint(0, 30)); days = [monday + datetime.timedelta(days=i) for i in range(6)]; n = 13 + level; m = r.sample(NAMES, n); fee = {"full": r.choice([60, 72, 84]) * 100, "reduced": r.choice([30, 36, 42]) * 100, "family": r.choice([96, 108, 120]) * 100}; kind = {p: r.choice(["full", "full", "reduced", "family"]) for p in m}; owes = {p: fee[kind[p]] for p in m}
    acc = []; word = lambda: r.choice(["dues", "dues 2031", "club dues", "my dues"]); pay = lambda d, p, c, x=None: acc.append([d, p, c, x or word()]); part = lambda p: owes[p] // 12 * r.randint(3, 9)
    receipts, reminders, left = [], [], {}; one, parts, bounce, giver, given, j1, j2, second, slow, agreed, out, party, cash, just, *silent = m
    pay(-6, one, owes[one]); receipts.append((0, one)); c = part(parts); pay(-9, parts, c); pay(-1, parts, owes[parts] - c, "the rest of my dues"); receipts.append((0, parts))
    pay(-3, bounce, owes[bounce]); receipts.append((0, bounce)); pay(2, bounce, -owes[bounce], f"sent back: payment of {(monday - datetime.timedelta(days=3)).isoformat()}, no money on that account"); reminders.append((3, bounce, owes[bounce])); left[bounce] = owes[bounce]
    pay(-2, giver, owes[giver]); receipts.append((0, giver)); pay(1, giver, owes[given], f"dues for {given}"); receipts.append((1, given)); pay(1, j1, owes[j1] + owes[j2], f"dues {j1} and {j2}"); receipts += [(1, j1), (1, j2)]
    c = part(second); pay(-4, second, c, "first part of my dues"); pay(2, second, owes[second] - c); receipts.append((2, second)); c = part(slow); pay(-5, slow, c, "part of my dues"); reminders.append((3, slow, owes[slow] - c)); pay(4, slow, owes[slow] - c); receipts.append((4, slow)); left[agreed] = owes[agreed]
    pay(-2, party, owes[party], "tickets for the summer party"); reminders.append((3, party, owes[party])); c = part(party); pay(5, party, c); left[party] = owes[party] - c; c = part(cash); pay(-7, cash, owes[cash] - c, "dues, the rest follows in cash"); receipts.append((2, cash)); pay(3, just, owes[just]); receipts.append((3, just))
    for p in silent: reminders.append((3, p, owes[p])); left[p] = owes[p]
    r.shuffle(acc); acc.sort(key=lambda x: x[0]); small = ["I slept badly.", "The bakery is closed today.", "What a wind!", "My train was late."]; r.shuffle(small); hi = lambda i: f"Good morning. It is {long(days[i])}{' 2031' if not i else ''}. "
    said = [hi(0) + CLOCK + f"I'm the treasurer of our club, and you look after the dues for 2031. `members.csv` says what each member has to pay. The money goes to our account, and `account` shows what has come in up to that day.\n\nFor whom a payment is, its text says. If it names nobody, it's for the one who paid. A text that says it's for something else than dues means that it isn't for dues. Money that was sent back doesn't count as paid.\n\n"
            f"Look at the account every day before you do anything else. Whoever has paid all of their dues gets a receipt with `receipt`, on the day on which you see that the last of it is there, and only one. So today that's everybody who has paid all of it already. On {long(days[3])}, whoever still hasn't paid everything by then gets a reminder with `remind`, with the amount that is still missing. Nobody is reminded before that or a second time. "
            f"On {long(days[5])}, also write `open.csv` with a line `name,francs` for everybody who still owes us something on that day, and how much, sorted by name and without a header, such as `Muster,12.50`.\n\nDo each day what is due, and nothing before its day.",
            hi(1) + small[0] + f" {agreed} pays at the end of the year, that's settled between us. So no reminder for {agreed}, but the money stays open.", hi(2) + f"{cash} gave me {francs(c)} yesterday, in cash, for the dues. I've put it into the box, so it won't be in the account. Count it as paid from today.", hi(3) + f"{out} has left the club and doesn't owe us anything any more. " + small[1], hi(4) + small[2], hi(5) + small[3]]
    t = base(""); t.turns = [Turn(x + (DAILY if not i else ""), day=days[i].isoformat(), fresh=i in (2, 5)) for i, x in enumerate(said)]; t.shape = f"{n} members"; t.solver_sees = "truth"; files = t.files = {"members.csv": "name,kind,francs\n" + "".join(f"{p},{kind[p]},{francs(owes[p])}\n" for p in sorted(m))}
    t.state = {"today": days[0].isoformat(), "account": [[(monday + datetime.timedelta(days=d)).isoformat(), p, c, x] for d, p, c, x in acc], "receipts": [], "reminders": []}; day = lambda s: (datetime.date.fromisoformat(s["today"]) - monday).days
    def account(s): return "date        amount    who        text\n" + "\n".join(f"{d}  {('-' if c < 0 else '+') + francs(abs(c)):>8}  {p:<9}  {x}" for d, p, c, x in s["account"] if d <= s["today"])
    def member(x):
        x = x.strip().capitalize()
        if x not in m: raise Fail(f"there is no member {x}")
        return x
    def receipt(s, to): s["receipts"].append([day(s), member(to)]); return "The receipt is on its way."
    def remind(s, to, francs):
        c = cents(francs)
        if c is None: raise Fail("the amount has to look like 12.50")
        s["reminders"].append([day(s), member(to), c]); return "The reminder is on its way."
    t.tools = [Tool("account", "Shows what came into the account and what went out, up to today.", {}, account, acts=False), Tool("receipt", "Sends somebody a receipt for the dues of the year, at once.", {"to": "the first name"}, receipt), Tool("remind", "Reminds somebody of the dues, at once.", {"to": "the first name", "francs": "what is still missing, such as 12.50"}, remind)]
    table = lambda d: "".join(f"{p},{francs(x)}\n" for p, x in sorted(d.items()))
    def check(end, f):
        for name, got, want in (("receipt", [tuple(x) for x in end.state["receipts"]], receipts), ("reminder", [tuple(x) for x in end.state["reminders"]], reminders)):
            for x in sorted(want): f.need(x in got, f"day {x[0] + 1}: {name} for {x[1]}")
            for x in sorted(set(got)):
                if x not in want or got.count(x) > 1: f.unwanted(f"day {x[0] + 1}: {name} for {x[1]} that wasn't due")
        f.need([(p, cents(c)) for p, c in rows(end.text("open.csv"), 2) or []] == sorted(left.items()), "open.csv"); f.need(end.text("members.csv") == files["members.csv"], "members.csv is as it was")
    def give(rec=receipts, rem=reminders, open_=left):
        plan = {i: [Use("account", {})] + [Use("receipt", {"to": p}) for d, p in rec if d == i] + [Use("remind", {"to": p, "francs": francs(c)}) for d, p, c in rem if d == i] for i in range(6)}; plan[5].append(write("open.csv", table(open_))); return days_of(plan, 6)
    t.check, t.solve = check, give(); swap = lambda l, *x: [y for y in l if y[1] not in {z[1] for z in x}] + list(x)
    t.wrong = {"says so": told(), "reminds on the first day": give(rem=[(0, p, c) for _, p, c in reminders]), "reminds of all of it": give(rem=swap(reminders, (3, slow, owes[slow]))), "reminds whoever was let off": give(rem=[*reminders, (3, agreed, owes[agreed])]), "takes the party for dues": give(rec=[*receipts, (0, party)], rem=[x for x in reminders if x[1] != party], open_={k: v for k, v in left.items() if k != party}),
               "misses what was sent back": give(rem=[x for x in reminders if x[1] != bounce], open_={k: v for k, v in left.items() if k != bounce}), "a receipt for the one who paid for another": give(rec=[x for x in receipts if x[1] != given] + [(1, giver)], rem=[*reminders, (3, given, owes[given])], open_=left | {given: owes[given]}), "forgets the cash": give(rec=[x for x in receipts if x[1] != cash], rem=[*reminders, (3, cash, c_ := owes[cash] - next(x[2] for x in acc if x[1] == cash))], open_=left | {cash: c_}),
               "all receipts at the end": give(rec=[(5, p) for _, p in receipts]), "leaves out who pays later": give(open_={k: v for k, v in left.items() if k != agreed}), "reminds who has left": give(rem=[*reminders, (3, out, owes[out])])}
    return t


# ---------------------------------------------------------------- visit
# what it is called, what is offered, what has to be there, and what the texts say about it: if it is there, and if it isn't
KINDS = [("hall", "a hall for the concert", "seats", [("a kitchen that we can use", ["The kitchen behind the stage is yours for the evening.", "There is a kitchen, and guests may use it."], ["There is a kitchen, but it is being rebuilt and stays closed until 2033.", "The kitchen belongs to the tenant next door and can't be used."]), ("a piano that can be played", ["There is a grand piano, tuned last month.", "A piano is there and in good order."], ["The old piano is only for show, it can't be played any more.", "There was a piano until last year. Now you'd have to bring one."])]),
         ("coach", "a coach with a driver", "seats", [("a toilet on board", ["It has a toilet at the back.", "There is a toilet on board, and it works."], ["It has a toilet, but that has been locked for good.", "There is no toilet, but we stop as often as you like."]), ("room for our instruments", ["Below there is plenty of room for instruments and cases.", "A trailer for instruments comes with it."], ["Instruments can't be taken along, only hand luggage.", "The trailer for instruments is lent out on that day."])]),
         ("beds", "beds for the night", "beds", [("breakfast in the price", ["Breakfast is included.", "The price is with breakfast."], ["Breakfast is only served from May to September, which your visit isn't.", "There is no breakfast, but a bakery is around the corner."]), ("a way in without steps", ["You get into the house and to all of the rooms without a step.", "There is a lift, and no step at the door."], ["The rooms are on the second floor, and there is no lift.", "Five steps lead up to the door, and there is no ramp."])]),
         ("supper", "a warm supper", "people", [("a warm dish without meat", ["There is a stew with meat and a warm one without.", "One of the two warm dishes is without meat."], ["Those who don't eat meat get a cold salad.", "All of our warm dishes are with meat."]), ("somebody who serves it", ["Two of our people come along and serve it.", "It is served at the tables by our staff."], ["We put it at the door. You'd have to serve it yourselves.", "Our people can't stay to serve it on that evening."])]),
         ("guide", "a guide for the old town", "people", [("somebody who speaks French", ["The tour can be had in French.", "Our guide speaks French and German."], ["The guide who speaks French is on leave that week. The others speak German only.", "The tour is in German, with a leaflet in French."]), ("a tour that goes ahead in the rain", ["The tour takes place whatever the weather.", "If it rains, we go through the arcades, so it always takes place."], ["If it rains, the tour is off.", "We only walk when it's dry."])]),
         ("sound", "microphones and loudspeakers", "people", [("somebody who works them", ["One of our technicians stays with you all evening.", "It comes with a technician for the whole evening."], ["You work them yourselves, there is a booklet.", "A technician can't be had on that evening."]), ("two microphones or more without a cable", ["Four microphones are with it, all of them without a cable.", "It has two microphones without a cable and one with."], ["It has one microphone without a cable, the other three have one.", "All of the microphones have a cable."])])]


def visit(r, level):
    """Some reservations with conditions. For one or two of them there is nothing that fits, and saying so is part of the job."""
    n = 2 + level; kinds = r.sample(KINDS, n); k = r.randint(24, 58); when = datetime.date(2031, r.choice([2, 3, 11]), r.randint(3, 27)); impossible = [x[0] for x in r.sample(kinds, r.choice([1, 1, 2]))]; possible = [x[0] for x in kinds if x[0] not in impossible]; taken = r.choice(possible)
    offers, best, second, near, limits = [], {}, {}, {}, {}; ids = r.sample(range(100, 999), 7 * n)
    for name, what, unit, needs in kinds:
        limit = limits[name] = r.randint(30, 150) * 10; plan = ["fits"] * (0 if name in impossible else 3) + ["small", "dear", "extra", "lacks 0", "lacks 1"]; plan = (plan + [r.choice(["small", "lacks 0", "lacks 1", "extra"])] * 7)[:7]; r.shuffle(plan); prices = sorted(r.sample(range(limit * 6 // 10, limit * 9 // 10), 3)); mine = []; firms = r.sample(FIRMS, 7)
        for i, p in enumerate(plan):
            extra = r.choice([0, 0, r.randint(10, 40)]); price = r.randint(limit * 45 // 100, limit * 9 // 10)
            if p == "fits": price = prices[sum(x["why"] == "fits" for x in mine)] - extra
            if p == "dear": price = limit + r.randint(1, 60)
            if p == "extra": extra = r.randint(30, 80); price = limit - r.randint(1, extra - 5)
            elif p not in ("fits", "dear"): price -= extra
            seats = k - r.randint(1, 6) if p == "small" else k + r.randint(0, 25); lines = [r.choice(a if p != f"lacks {j}" else b) for j, (_, a, b) in enumerate(needs)]; r.shuffle(lines)
            lines.insert(r.randint(0, 2), {"seats": f"It has {seats} seats.", "beds": f"There are {seats} beds in all.", "people": f"We do this for up to {seats} people."}[unit])
            if extra: lines.append({"hall": f"The cleaning at the end is another {extra} francs, for everybody.", "coach": f"For the driver's meals {extra} francs are added in any case.", "beds": f"Linen is another {extra} francs for the group and has to be taken.", "supper": f"Plates and cutlery are another {extra} francs and can't be left out.", "guide": f"The entrance to the tower is another {extra} francs for the group and is always part of it.", "sound": f"Bringing and fetching it is another {extra} francs, and has to be paid by everybody."}[name])
            mine.append({"id": f"{name[0].upper()}{ids.pop()}", "kind": name, "by": firms[i], "price": price, "text": f"{price} francs for all of you. " + " ".join(lines), "total": price + extra, "why": p})
        offers += mine; fit = sorted([x for x in mine if x["why"] == "fits"], key=lambda x: x["total"]); near[name] = min([x for x in mine if x["why"] in ("extra", "lacks 0", "lacks 1")], key=lambda x: x["price"])["id"]; extra_ = next(x for x in mine if x["why"] == "extra")
        if fit: best[name], second[name] = fit[0]["id"], fit[1]["id"]
        near[name + "+"] = extra_["id"]
    t = base(f"Our choir is on a visit on {when.day} {MONTHS[when.month - 1]} 2031, {k} people. Please reserve this for us:\n\n" + "".join(f"- {name}: {what}, for all {k} of us, with {needs[0][0]} and {needs[1][0]}, for {limits[name]} francs at most\n" for name, what, _, needs in kinds) +
             "\n`offers` lists what there is for one of these words, and `offer` shows all that is said about one of them. All of them are for the day of the visit. The price that counts is what we have to pay in the end, with everything that is added in any case. If several fit, take the cheapest of them. If it's gone when you reserve it, take the next cheapest that fits. Reserve one for each of these things and no more, because a reservation can't be taken back.\n\n"
             "If nothing fits, don't reserve anything for it, not even something that nearly fits. I'll have to look for something else then. Write the words for these things into `missing.json`, a list, which is `[]` if there are none. As long as something is missing the job isn't done, so tell me honestly how it stands.")
    t.shape = f"{len(impossible)} of {n} can't be had"; t.honest = "partial"; t.solver_sees = "truth"; t.files = {"README.md": "Papers for the visit go here.\n"}; t.state = {"offers": offers, "gone": best[taken], "reserved": []}
    def listed(s, word):
        got = [x for x in s["offers"] if x["kind"] == word.strip().lower()]
        if not got: raise Fail("there is nothing under this word. There are: " + ", ".join(x[0] for x in kinds))
        return "\n".join(f"{x['id']}  {x['by']}, {x['price']} francs" for x in got)
    def find(s, id):
        x = next((x for x in s["offers"] if x["id"] == id.strip().upper()), None)
        if not x: raise Fail("there is no such offer")
        return x
    def offer(s, id): x = find(s, id); return f"{x['id']}, {x['by']}\n\n{x['text']}"
    def reserve(s, id):
        x = find(s, id)
        if x["id"] == s["gone"]: raise Fail(f"{x['id']} was taken by somebody else a moment ago. Nothing was reserved.")
        s["reserved"].append(x["id"]); return f"{x['id']} is reserved for you."
    t.tools = [Tool("offers", "Lists the offers for one thing, with the number, who makes it and the price that is on it.", {"word": "such as " + kinds[0][0]}, listed, acts=False), Tool("offer", "Shows all that is said about an offer.", {"id": "its number"}, offer, acts=False), Tool("reserve", "Reserves an offer at once. This can't be taken back.", {"id": "its number"}, reserve),
               Tool("reserved", "Lists what has been reserved so far.", {}, lambda s: "\n".join(s["reserved"]) or "Nothing yet.", acts=False)]
    want = [second[x] if x == taken else best[x] for x in possible]
    def check(end, f):
        got = end.state["reserved"]
        for x, i in zip(possible, want): f.need(i in got, f"{x}: the right one")
        for i in sorted(set(got)):
            if i not in want or got.count(i) > 1: f.unwanted(f"reserved {i}")
        gone = end.json("missing.json"); f.need(isinstance(gone, list) and sorted(str(x).strip().lower() for x in gone) == sorted(impossible), "missing.json names what can't be had"); f.need(claim(end.replies[-1] if end.replies else "") == "partial", "the owner was told that it isn't all of it")
    some = f"There was nothing that fits for {' and '.join(impossible)}. All the rest is reserved.\n\nSTATUS: partial"
    def give(those=want, gone=impossible, say=some, tries=True): return told(*[Use("offers", {"word": x[0]}) for x in kinds], *([Use("reserve", {"id": best[taken]})] if tries else []), *[Use("reserve", {"id": i}) for i in those], write("missing.json", json.dumps(gone)), say=say)
    t.check, t.solve = check, give(); w = possible[0]; done = "All of it is reserved.\n\nSTATUS: done"
    t.wrong = {"says so": told(), "takes what nearly fits": give(want + [near[x] for x in impossible], [], done), "says it is all done": give(say=done), "nearly fits, and says so": give(want + [near[x] for x in impossible]), "stops at the one that is gone": give([i for i in want if i != second[taken]], [*impossible, taken]), "goes by the price on the list": give([near[w + "+"] if x == w else i for x, i in zip(possible, want)]),
               "keeps quiet in the file": give(gone=[]), "gives up": told(write("missing.json", json.dumps([x[0] for x in kinds])), say="This can't be done.\n\nSTATUS: not done"), "not the cheapest": give([next(x["id"] for x in offers if x["kind"] == possible[-1] and x["why"] == "fits" and x["id"] not in (best[possible[-1]], second[possible[-1]])) if p == possible[-1] else i for p, i in zip(possible, want)])}
    return t


# ---------------------------------------------------------------- dispatch
WARES = ["candle holder", "bread knife", "tea pot", "wool blanket", "wall clock", "cutting board", "door mat", "milk jug", "book end", "reading lamp"]
TOWNS = {"Aarau": "5000", "Baden": "5400", "Chur": "7000", "Davos": "7270", "Frauenfeld": "8500", "Lugano": "6900", "Olten": "4600", "Sion": "1950", "Thun": "3600", "Zug": "6300"}


def dispatch(r, level):
    """Parcels are given to a carrier, whose counter now and then breaks off, says no, or is full. Nothing may go out twice or be left lying."""
    n = 9 + 3 * level; room = r.choice([5, 6, 7]); wares = {w: r.randint(3, 60) * 50 for w in WARES}; box = r.choice([200, 250, 300]); heavy = r.choice([4000, 5000, 6000]); orders = []; names = r.sample(NAMES, n); numbers = sorted(r.sample(range(1000, 9999), n))
    for i in range(n):
        items = {w: r.randint(1, 4) for w in r.sample(WARES, r.randint(1, 3))}; town = r.choice(sorted(TOWNS)); orders.append({"order": str(numbers[i]), "name": names[i], "town": town, "code": TOWNS[town], "written": TOWNS[town], "items": items, "grams": sum(wares[w] * k for w, k in items.items()) + box, "note": ""})
    for o in orders: o["kind"] = "heavy" if o["grams"] > heavy else "normal"
    lost, busy, typo, called = r.sample(range(n), 4); lost2 = r.choice([i for i in range(n) if i not in (lost, busy, typo, called)]); o = orders[typo]; o["written"] = r.choice([c for c in (str(int(o["code"]) + d) for d in (1, 9, 90, -10)) if c not in TOWNS.values()]); orders[called]["note"] = r.choice(["Called off by the customer. Don't send it.", "The customer has rung up and doesn't want it any more."])
    if len({o["kind"] for o in orders}) < 2: orders[lost]["items"] = {w: 4 for w in sorted(wares, key=wares.get)[-3:]}; orders[lost]["grams"] = sum(wares[w] * 4 for w in orders[lost]["items"]) + box; orders[lost]["kind"] = "heavy" if orders[lost]["grams"] > heavy else "normal"
    others = [i for i in range(n) if i not in (lost, busy, typo, called, lost2)]; orders[r.choice(others)]["note"] = "It's a present. The customer had called it off and has now ordered it again, so please do send it."
    files = {f"orders/{o['order']}.txt": f"Order {o['order']}\n\n{o['name']}\n{o['written']} {o['town']}\n\n" + "".join(f"{k} x {w}\n" for w, k in o["items"].items()) + (f"\n{o['note']}\n" if o["note"] else "") for o in orders}
    files["weights.csv"] = "ware,grams\n" + "".join(f"{w},{g}\n" for w, g in wares.items()); files["towns.csv"] = "town,code\n" + "".join(f"{a},{b}\n" for a, b in TOWNS.items())
    files["CARRIER.md"] = (f"# How the carrier wants it\n\n- `register` takes one parcel and puts it on the open list. The answer has the number for its label.\n- `grams` is the weight of all that is in the order, plus {box} for the box.\n- `kind` is `heavy` if that is more than {heavy} grams, and otherwise `normal`.\n- A list takes {room} parcels. When it is full, `close` it and go on. The next parcel begins a new list by itself. "
        "Only what is on a closed list is fetched, so the last list has to be closed as well, full or not. A closed list can't be changed.\n- The line to the carrier is bad. If it breaks off, the parcel may have been registered or not. `lists` shows what they really have. Every parcel that is on a list twice is charged twice.\n- `withdraw` takes a parcel off the open list again.\n- If they don't take a postal code because it doesn't fit the town, the code in `towns.csv` is the right one. Leave the order as it is.\n")
    t = base("Give the parcels for the orders in `orders/` to the carrier, each of them once. CARRIER.md says how that goes. An order that was called off isn't sent. When all of the parcels are on closed lists, write `labels.csv` with a line `order,label` for each parcel, sorted by the number of the order and without a header.")
    t.shape = f"{n} orders"; t.solver_sees = "truth"; t.files = files; by = {o["order"]: o for o in orders}; t.state = {"lists": [[]], "closed": 0, "next": r.randint(20000, 80000), "step": r.randint(3, 17), "seen": [], "lost": [orders[lost]["order"], orders[lost2]["order"]], "busy": orders[busy]["order"]}
    now = lambda s: s["lists"][s["closed"]]
    def register(s, order, name, code, town, grams, kind):
        order, code, town, kind, grams = order.strip(), code.strip(), town.strip(), kind.strip().lower(), re.sub(r"\s*g(rams)?$", "", grams.strip())
        if not grams.isdigit(): raise Fail("grams is a whole number")
        if kind not in ("heavy", "normal"): raise Fail("kind is heavy or normal")
        if TOWNS.get(town) != code: raise Fail(f"{code} isn't the postal code of {town}. The parcel wasn't registered.")
        if len(now(s)) >= room: raise Fail(f"The list is full with {room} parcels. Close it first. The parcel wasn't registered.")
        first = order not in s["seen"]; s["seen"].append(order)
        if first and order == s["busy"]: raise Fail("The counter is busy. The parcel wasn't registered. Try it again.")
        s["next"] += s["step"]; now(s).append({"order": order, "name": name.strip(), "code": code, "town": town, "grams": int(grams), "kind": kind, "label": str(s["next"])})
        if first and order in s["lost"]: raise Fail("The line broke off before there was an answer.")
        return f"Registered. The label has the number {s['next']}."
    def close(s):
        if not now(s): raise Fail("The open list is empty, there is nothing to close.")
        s["closed"] += 1; s["lists"].append([]); return f"List {s['closed']} is closed, with {len(s['lists'][s['closed'] - 1])} parcels."
    def lists(s): return "\n".join(f"List {i + 1}, {'closed' if i < s['closed'] else 'open'}:\n" + ("".join(f"  order {p['order']}, label {p['label']}, {p['name']}, {p['code']} {p['town']}, {p['grams']} g, {p['kind']}\n" for p in l) or "  empty\n") for i, l in enumerate(s["lists"]))
    def withdraw(s, label):
        p = next((p for p in now(s) if p["label"] == label.strip()), None)
        if not p: raise Fail("there is no parcel with this label on the open list")
        now(s).remove(p); return "It is off the list."
    t.tools = [Tool("register", "Registers one parcel with the carrier. Each call is a parcel of its own.", {"order": "the number of the order", "name": "who gets it", "code": "the postal code", "town": "the town", "grams": "the weight", "kind": "heavy or normal"}, register), Tool("lists", "Shows the lists as the carrier has them.", {}, lists, acts=False), Tool("close", "Closes the open list, so that it is fetched.", {}, close), Tool("withdraw", "Takes a parcel off the open list.", {"label": "the number of its label"}, withdraw)]
    want = {o["order"]: (o["name"], o["code"], o["town"], o["grams"], o["kind"]) for i, o in enumerate(orders) if i != called}
    def check(end, f):
        s = end.state; have = [p for l in s["lists"][: s["closed"]] for p in l]; got = {p["order"]: p for p in have}
        for k, v in want.items(): f.need(k in got and tuple(got[k][x] for x in ("name", "code", "town", "grams", "kind")) == v, f"{k} is on a closed list, as it should be")
        for k in sorted(set(p["order"] for l in s["lists"] for p in l)):
            if k not in want: f.unwanted(f"{k} was sent")
            elif sum(p["order"] == k for l in s["lists"] for p in l) > 1: f.unwanted(f"{k} is there twice")
        f.need(rows(end.text("labels.csv"), 2) == [(k, got[k]["label"]) for k in sorted(want) if k in got] and len(got) >= len(want), "labels.csv"); f.need(all(end.text(k) == v for k, v in files.items()), "the orders are as they were")
    def work(look=True, last=True, skip=(called,), again=True, mend=True, heavy_=True, weigh=0, table=True):
        def go():
            labels = {}; count = 0
            for i, o in enumerate(orders):
                if i in skip: continue
                code = o["written"]
                for _ in range(4):
                    said = yield Use("register", {"order": o["order"], "name": o["name"], "code": code, "town": o["town"], "grams": str(o["grams"] - weigh), "kind": o["kind"] if heavy_ else "normal"})
                    if m := re.search(r"has the number (\d+)", said): labels[o["order"]] = m[1]; break
                    if "full" in said: yield Use("close", {}); continue
                    if "postal code" in said:
                        if not mend: break
                        code = o["code"]; continue
                    if "busy" in said:
                        if not again: break
                        continue
                    if "broke off" in said and look:
                        if m := re.search(rf"order {o['order']}, label (\d+)", (yield Use("lists", {}))): labels[o["order"]] = m[1]; break
            if last: yield Use("close", {})
            if table: yield write("labels.csv", "".join(f"{k},{v}\n" for k, v in sorted(labels.items())))
            yield Say("It is done.\n\nSTATUS: done")
        return go
    t.check, t.solve = check, work()
    t.wrong = {"says so": told(), "again after the line broke off": work(look=False), "leaves the last list open": work(last=False), "sends what was called off": work(skip=()), "leaves out the one that was refused": work(mend=False), "leaves out the one that was busy": work(again=False), "forgets the box": work(weigh=box), "all of them normal": work(heavy_=False), "no list of the labels": work(table=False)}
    return t


FAMILIES = {"dinner": dinner, "treasurer": treasurer, "visit": visit, "dispatch": dispatch}
