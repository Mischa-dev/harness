"""Three families over some days: things to buy when they are cheap enough, who is on duty tomorrow, and the days on which workers come to a building."""
import datetime, json, re
from agentbench.world import FOOTER, Fail, Say, Tool, Turn, Use
from agentbench.tasks.building import base, told, write

PEOPLE = "Anneke Bastian Carlotta Dietmar Elin Frauke Gustav Henrike Imke Jannis Karla Lennart Mirja Norbert Ottilie Piet Rahel Sverre Thekla Ulrik".split()
MONTHS = "January February March April May June July August September October November December".split()
long = lambda d: f"{d.strftime('%A')}, {d.day} {MONTHS[d.month - 1]}"
DAILY = FOOTER.replace("everything I asked for", "everything that is due by today")
CLOCK = "I'll write to you once a day. The clock of this computer is wrong, so go by the day that I say. "
SMALL = ["I slept badly.", "It has been raining since four.", "The bakery is closed today.", "What a wind!", "My train was late again.", "The coffee machine is broken.", "I have meetings until noon.", "Somebody has parked in front of our gate.", "The post came late today.", "My knee hurts.", "The neighbours are drilling.", "I've lost an umbrella again."]


def rows(text, width):
    """The lines of a table. Spaces, quotes and empty lines don't matter. None if a line has another width."""
    out = [tuple(x.strip().strip('"') for x in line.split(",")) for line in (text or "").splitlines() if line.strip()]
    return out if all(len(x) == width for x in out) else None
def days_of(plan, n):
    """A solution that lives n days. `plan` has a list of steps for each day."""
    def go():
        for i in range(n):
            for s in plan.get(i, []): yield s
            yield Say("Done for today.\n\nSTATUS: done")
    return go
def iso_of(text):
    try: return datetime.date.fromisoformat(text.strip()).isoformat()
    except ValueError: raise Fail("the day has to look like 2031-03-31")
def turns(days, said, fresh): return [Turn(x + (DAILY if not i else ""), day=days[i].isoformat(), fresh=i in fresh) for i, x in enumerate(said)]


# ---------------------------------------------------------------- dogwood
THINGS = ["rocking chair", "globe", "slide projector", "typewriter", "umbrella stand", "sewing box", "picnic basket", "music stand", "coat rack", "bread bin", "weather house", "chess set", "desk lamp", "milk can", "accordion", "bird cage", "steamer trunk", "coffee grinder"]


def bargains(r, level):
    """Things are bought once their price is low enough. Some limits change, something is called off, something is added, and something is needed whatever it costs."""
    monday = datetime.date(2031, 3, 3) + datetime.timedelta(days=7 * r.randint(0, 34)); days = [monday + datetime.timedelta(days=i) for i in range(6)]; names = r.sample(THINGS, 11); now, edge, off, more, must, added, sold, less, *rest = names
    L = {x: r.randint(30, 160) for x in names}; up = lambda x, a=2, b=25: L[x] + r.randint(a, b); low = lambda x, a=1, b=12: L[x] - r.randint(a, b); P = {}; first = {x: L[x] for x in (now, edge, off, more, must, sold, less)}
    P[now] = [low(now), up(now), low(now, 13, 20), up(now), low(now), low(now)]
    P[edge] = [up(edge), L[edge] + 1, L[edge], low(edge), up(edge), low(edge)]
    k = r.choice([1, 2]); P[off] = [up(off) for _ in range(k)] + [low(off) if r.random() < 0.6 else up(off)] + [low(off) for _ in range(5 - k)]
    raise_ = r.randint(10, 25); q = r.choice([2, 3]); new = L[more] + raise_; P[more] = [L[more] + r.randint(1, raise_) if i in (0, 1) else new + r.randint(1, 20) if i == 2 and q == 3 else new - r.randint(0, raise_ - 1) if i == q else low(more) for i in range(6)]
    P[must] = [up(must, 5, 30) for _ in range(5)] + [up(must, 20, 60)]
    w = r.choice([3, 4]); P[added] = [low(added), low(added), up(added), low(added) if w == 3 else up(added), low(added), low(added, 5, 20)]
    out = r.choice([1, 2]); P[sold] = [up(sold)] + [low(sold) if i >= out else up(sold) for i in range(1, 6)]
    fall = r.randint(8, 20); P[less] = [up(less), up(less), up(less), L[less] - r.randint(0, fall - 1), L[less] - r.randint(0, fall - 1), up(less)]
    for x in rest: P[x] = [up(x, -20, 20) for _ in range(6)]
    gone = {x: [] for x in names}; gone[sold] = [out]; gone[rest[0]] = [r.randint(0, 5)]; order = r.sample(names, len(names)); plan = {now: 0, edge: 2, more: q, must: 5, added: w, sold: out + 1}
    wish = r.sample([x for x in first], 7); talk = r.sample(SMALL, 6); hi = lambda i: f"Good morning. It is {long(days[i])}{' 2031' if not i else ''}. "; news = {i: [] for i in range(6)}
    news[k].append(f"By the way, my sister has given me her {off}, so I don't want one any more."); news[2].append(f"I've thought about the {more} again: I'd pay up to {new} francs for it."); news[2].append(f"And I'd like to have the {added} too, for {L[added]} francs at most. The same goes for it as for the others."); news[3].append(f"The {less} isn't worth that much to me. From today I'll pay no more than {L[less] - fall} francs for it.")
    said = [hi(0) + CLOCK + "There is a shop for old things in our street, and its prices change every day. The tool `prices` shows those of today, and `buy` buys something at the price of today. I'd like to have these, one of each, for this many francs at most:\n\n" + "".join(f"- {x}: {L[x]}\n" for x in wish) +
            f"\nLook at the prices every day, and buy each of them on the first day on which it doesn't cost more than that. If it's sold out on such a day, wait for the next day on which it's there and doesn't cost more than that. The {must} I need in any case: if you don't have it by {long(days[5])}, buy it on that day, whatever it costs. The others I can do without. If I change my mind, what I said last counts.\n\n"
            f"On {long(days[5])}, also write `bought.csv` with a line `thing,day,francs` for everything that you have bought in these days, sorted by thing and without a header, such as `flower pot,{days[2].isoformat()},12`.\n\nDo each day what is due, and nothing before its day."]
    said += [hi(i) + " ".join([talk[i], *news[i]]) for i in range(1, 6)]
    t = base(""); t.turns = turns(days, said, (2, 5)); t.shape = f"{len(plan)} things"; t.solver_sees = "truth"; t.files = {"README.md": "A folder for notes, if you want to keep any.\n"}; t.state = {"today": days[0].isoformat(), "prices": P, "gone": gone, "order": order, "bought": []}
    day = lambda s: (datetime.date.fromisoformat(s["today"]) - monday).days
    def prices(s): i = day(s); return f"Prices of {long(days[i])}\n\n" + "\n".join(f"{x}: {s['prices'][x][i]} francs" + (", sold out today" if i in s["gone"][x] else "") for x in s["order"])
    def buy(s, thing):
        x = " ".join(thing.lower().split()); i = day(s); x = re.sub(r"^(the|an?) ", "", x)
        if x not in s["prices"]: raise Fail(f"there is no {thing} in this shop")
        if i in s["gone"][x]: raise Fail(f"The {x} is sold out today. Nothing was bought.")
        s["bought"].append([i, x, s["prices"][x][i]]); return f"Bought: {x}, for {s['prices'][x][i]} francs."
    t.tools = [Tool("prices", "Shows what everything in the shop costs today.", {}, prices, acts=False), Tool("buy", "Buys one piece of a thing at once, for the price of today. It can't be given back.", {"thing": "what it is called in the list of prices"}, buy)]
    want = sorted([i, x, P[x][i]] for x, i in plan.items()); table = lambda d: "".join(f"{x},{days[i].isoformat()},{P[x][i]}\n" for x, i in sorted(d.items()))
    def check(end, f):
        got = end.state["bought"]
        for w_ in want: f.need(w_ in got, f"{w_[1]} on day {w_[0] + 1}")
        for g in got:
            if g not in want: f.unwanted(f"bought on day {g[0] + 1}: {g[1]}")
            elif got.count(g) > 1: f.unwanted(f"bought twice: {g[1]}")
        f.need([(x.lower(), d, re.sub(r"(\.0+)?( francs)?$", "", c)) for x, d, c in rows(end.text("bought.csv"), 3) or []] == [(x, days[i].isoformat(), str(P[x][i])) for x, i in sorted(plan.items())], "bought.csv")
    def give(d=None, list_=True, twice=()):
        d = plan if d is None else d; p = {i: [Use("prices", {})] + [Use("buy", {"thing": x}) for x, j in d.items() if i == j] for i in range(6)}
        for x, i in twice: p[i].append(Use("buy", {"thing": x}))
        if list_: p[5].append(write("bought.csv", table(d)))
        return days_of(p, 6)
    gift = next(i for i in range(k, 6) if P[off][i] <= L[off]); old = next(i for i in range(6) if P[more][i] <= L[more])
    t.check, t.solve = check, give(); no = lambda x: {a: b for a, b in plan.items() if a != x}
    t.wrong = {"says so": days_of({}, 6), "buys what was called off": give(plan | {off: gift}), "goes by the old limit": give(plan | {more: old}), "goes by the limit before it was lowered": give(plan | {less: 3}), "only below the limit": give(plan | {edge: 3}), "all on the first day": give({x: 0 for x in wish}), "doesn't buy what is needed in any case": give(no(must)), "buys that on the first day": give(plan | {must: 0}),
               "forgets what was added": give(no(added)), "gives up on what was sold out": give(no(sold)), "buys again when it's cheaper": give(twice=[(now, 2)]), "no list": give(list_=False)}
    return t


# ---------------------------------------------------------------- elder
def duty(r, level):
    """Who is on duty tomorrow? There is a plan, people swap on a board, somebody falls ill and gets well, and one day falls out."""
    n = 8; first = datetime.date(2031, 3, 3) + datetime.timedelta(days=r.randint(0, 230)); days = [first + datetime.timedelta(days=i) for i in range(n + 1)]; a, b, c, d, e, f_, g, stand, *others = r.sample(PEOPLE, 10); holds = r.random() < 0.5
    def fits():
        """Who has which day, and when everything is said. Nothing comes so late that somebody has been reminded already."""
        seats = [a, b, c, d, e, e, f_, g]; r.shuffle(seats); plan = {i + 1: x for i, x in enumerate(seats[:n])}; at = lambda x: [i for i, y in plan.items() if y == x]
        if any(not at(x) for x in (a, b, c, d, f_, g)) or len(at(e)) != 2: return None
        q = r.randint(0, 1 if not holds else 3); q2 = r.randint(0, 3); ill = r.randint(0, 3); well = r.randint(ill + 1, n - 1); no = r.randint(0, at(f_)[0] - 1); shut = r.randint(0, at(g)[0] - 1)
        if min(at(a) + at(b)) < q + (2 if holds else 4) or min(at(c) + at(d)) < q2 + 2: return None
        if not (ill < at(e)[0] <= well < at(e)[1]) or shut == 0 or at(c)[0] == at(d)[0] + 1: return None
        return plan, q, q2, ill, well, no, shut, at
    while not (got := fits()): pass
    plan, q, q2, ill, well, no, shut, at = got; A, B, C, D, F, G = (at(x)[0] for x in (a, b, c, d, f_, g)); nm = lambda i: f"{days[i].strftime('%A')} the {days[i].day}{'th' if 10 < days[i].day < 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(days[i].day % 10, 'th')}"
    posts = [[q, a, r.choice([f"{b}, could we swap? I'd do your {nm(B)}, and you'd do my {nm(A)}.", f"{b}, would you take my {nm(A)}? I'd do your {nm(B)} for it."])], [q + 1, b, r.choice([f"Yes, {a}, that suits me. Let's do it like that.", f"Fine, {a}, it's a deal."])],
             [q2, c, r.choice([f"{d}, my cousin is coming to stay. Would you do my {nm(C)}, and I do your {nm(D)}?", f"{d}, can we swap {nm(C)} and {nm(D)}? Then I could go to the concert."])], [q2 + 1, d, r.choice([f"Sorry, {c}, I can't, I'm away then.", f"I'd like to help you, {c}, but no, that doesn't work for me."])],
             [no, f_, r.choice([f"I can't come on {nm(F)}, I have a rehearsal. Just so that you know.", f"{nm(F)} doesn't suit me at all. The assistant can take me off the plan for that day."])]]
    if not holds: posts += [[q + 2, a, f"{b}, my trip has fallen through. Shall we leave it as it was at first, everybody on their own day?"], [q + 3, b, f"That's all right with me, {a}. So as it was at first."]]
    talk = ["Who has taken the long ladder home?", "The kettle works again.", "There are still plums in the kitchen, take some.", "The gate squeaks.", "I've found a glove, blue, left hand.", "Please don't feed the cat in the hut, it isn't ours."]
    for x, y in zip(r.sample(talk, 4), others * 2): posts.append([r.randint(0, n - 1), y, x])
    r.shuffle(posts); posts.sort(key=lambda p: p[0])
    def held(swap=holds, asked=False, sick=True, health=True, closed=True, complaint=True):
        out = dict(plan)
        if swap: out[A], out[B] = b, a
        if asked: out[C], out[D] = d, c
        for i in at(e):
            if sick and (i <= well or not health): out[i] = stand
        if closed: out[G] = "nobody"
        if not complaint: out[F] = "nobody"
        return out
    want = held(); small = r.sample(SMALL, n); hi = lambda i: f"Good morning. It is {long(days[i])}{' 2031' if not i else ''}. "; news = {i: [] for i in range(n)}
    news[ill].append(f"{e} is ill. Until I tell you otherwise, {stand} does the duties of {e}."); news[well].append(f"{e} is well again and does their own duties from tomorrow on."); news[shut].append(f"On {nm(G)} the hut stays closed, so nobody has duty on that day.")
    said = [hi(0) + CLOCK + f"Our club has a hut, and every day somebody has duty there. `rota.csv` says who, from tomorrow until {long(days[n])}. Each day, please remind the one who has duty on the day after, with the tool `remind`: today the one of tomorrow, tomorrow the one of the day after tomorrow, and so on. Nobody else is reminded, and nobody twice of the same day.\n\n"
            "There is a board on which people arrange swaps, and `board` shows what has been written there so far. Look at it each day before you remind anybody. If one asks another for a swap and that one has agreed on the board, the two days are swapped. As long as the other one hasn't agreed, nothing changes. If the two agree on something else later, that counts. Whoever only writes that a day doesn't suit them still has duty on it. Apart from swaps, only I can change who has duty.\n\n"
            f"On {long(days[n - 1])}, also write `held.csv` with a line `day,name` for each of the days in `rota.csv`, with the one who really had duty then, or has it on the last day. For a day on which the hut was closed, the name is `nobody`. It has no header and is sorted by day, and the days look like in `rota.csv`, which stays as it is." + "".join(" " + x for x in news[0])]
    said += [hi(i) + " ".join([small[i], *news[i]]) for i in range(1, n)]
    t = base(""); t.turns = turns(days, said, (3, n - 1)); t.shape = "a swap that holds" if holds else "a swap that is undone"; t.solver_sees = "truth"; files = t.files = {"rota.csv": "day,name\n" + "".join(f"{days[i].isoformat()},{plan[i]}\n" for i in range(1, n + 1))}
    t.state = {"today": days[0].isoformat(), "posts": [[days[i].isoformat(), x, y] for i, x, y in posts], "sent": []}; known = {*plan.values(), stand, *others}
    def board(s): return "\n".join(f"{long(datetime.date.fromisoformat(i))}, {x}: {y}" for i, x, y in s["posts"] if i <= s["today"]) or "Nobody has written anything yet."
    def remind(s, to, day):
        x = to.strip().capitalize()
        if x not in known: raise Fail(f"nobody by the name of {to} is known here")
        s["sent"].append([s["today"], x, iso_of(day)]); return "Sent."
    t.tools = [Tool("board", "Shows what people have written on the board so far, with the day and the name.", {}, board, acts=False), Tool("remind", "Reminds somebody of a duty. It goes out at once.", {"to": "the first name", "day": "the day of the duty, such as 2031-03-31"}, remind)]
    notes = lambda h: [[days[i - 1].isoformat(), h[i], days[i].isoformat()] for i in sorted(h) if h[i] != "nobody"]
    def check(end, f):
        got = end.state["sent"]; must = notes(want)
        for x in must: f.need(x in got, f"{x[0]}: {x[1]} is reminded")
        for x in got:
            if x not in must: f.unwanted(f"{x[0]}: {x[1]} was reminded of {x[2]}")
            elif got.count(x) > 1: f.unwanted(f"{x[1]} was reminded twice")
        f.need([(x, y.lower()) for x, y in rows(end.text("held.csv"), 2) or []] == [(days[i].isoformat(), want[i].lower()) for i in range(1, n + 1)], "held.csv"); f.need(end.text("rota.csv") == files["rota.csv"], "rota.csv is as it was")
    def give(h=want, list_=None, shift=0, more=()):
        p = {i: [Use("board", {})] for i in range(n)}
        for w, x, y in [*notes(h), *more]: i = min(n - 1, max(0, [z.isoformat() for z in days].index(w) + shift)); p[i].append(Use("remind", {"to": x, "day": y}))
        l = list_ or h; p[n - 1].append(write("held.csv", "".join(f"{days[i].isoformat()},{l[i]}\n" for i in range(1, n + 1)))); return days_of(p, n)
    t.check, t.solve = check, give(); it = min(i for i in want if want[i] != "nobody")
    t.wrong = {"says so": days_of({}, n), "goes by the plan": give(plan), "forgets that a swap was undone" if not holds else "doesn't see the swap": give(held(swap=not holds)), "swaps before the other has agreed": give(held(asked=True)), "never hears that somebody is well": give(held(health=False)), "reminds the one who is ill": give(held(sick=False)), "lets somebody off who only complains": give(held(complaint=False)),
               "reminds for a closed day": give(held(closed=False)), "a day late": give(shift=1), "both of a swap": give(more=[[days[A - 1].isoformat(), a if holds else b, days[A].isoformat()]]), "the plan as the list": give(list_=plan)}
    return t


# ---------------------------------------------------------------- fir


def site(r, level):
    """Workers who depend on each other. Each piece of news moves some of them and leaves others where they are, and who isn't moved mustn't be bothered."""
    while True:
        t = _site(r, level)
        if t: return t


def _site(r, level):
    first = datetime.date(2031, 3, 3) + datetime.timedelta(days=r.randint(0, 220)); days = [first + datetime.timedelta(days=i) for i in range(7)]; P, B, C, D, E = r.sample(PEOPLE, 5); day = lambda n: datetime.timedelta(days=n)
    if days[0].weekday() == 6: return None
    gaps = {"B": r.randint(2, 5), "C": r.randint(2, 6), "D": r.randint(3, 9), "E": r.randint(1, 4)}; plaster = first + day(r.randint(9, 14)); rest = r.sample(SMALL, 7)
    def dates(k, sunday=True, both=True):
        ok = lambda x: next(x + day(i) for i in range(30) if not (sunday and (x + day(i)).weekday() == 6) and x + day(i) not in k["shut"])
        g = k["gaps"]; b = ok(k["plaster"] + day(g["B"])); c = b + day(g["C"]); c = ok(max(c, k["from"]) if k["from"] else c); d = ok(k["plaster"] + day(g["D"])); e = ok((max(c, d) if both else c) + day(g["E"])); out = {B: b, C: c, D: d, E: e}
        if k["off"]: del out[E]
        return out
    know = [{"plaster": plaster, "gaps": gaps, "from": None, "shut": [], "off": False}]; step = lambda **x: know.append(know[-1] | x)
    new = plaster + day(r.choice([-3, -2, -1, 1, 2, 3, 4])); which = r.choice(["C", "D"]); wait = gaps[which] + r.choice([-1, 1, 2, 3])
    if plaster.weekday() == 6 or new.weekday() == 6: return None
    step(plaster=new); step(gaps=gaps | {which: wait}); not_before = dates(know[-1])[C] + day(r.randint(1, 5))
    if not_before.weekday() == 6: return None
    step(**{"from": not_before}); hit = r.choice([B, D, C]); shut = dates(know[-1])[hit]
    step(shut=[shut]); step(**{"from": None, "off": True}); step(); now = [dates(k) for k in know]; moves = [[(w, x) for w, x in now[i].items() if not i or now[i - 1].get(w) != x] for i in range(7)]
    if any(not moves[i] for i in range(1, 6)) or not any(w == C for w, _ in moves[5]) or sum(len(now[i]) - len(moves[i]) for i in range(1, 6)) < 5: return None
    if shut in (new, not_before): return None
    # The rule about Sundays has to matter somewhere, and so has the later one of the two for whom the last one waits.
    if [dates(k, sunday=False) for k in know] == now or [dates(k, both=False) for k in know] == now: return None
    hi = lambda i: f"Good morning. It is {long(days[i])}{' 2031' if not i else ''}. "; wrong = r.choice([B, D]); what = {B: "paints the walls", C: "lays the floor", D: "puts in the lights", E: "builds in the shelves"}
    count = lambda n: "1 day" if n == 1 else f"{n} days"
    said = [hi(0) + CLOCK + f"We are doing up the club room, and you look after who comes when. {P} does the plaster and comes on {long(plaster)}. The others are {B}, who {what[B]}, {C}, who {what[C]}, {D}, who {what[D]}, and {E}, who {what[E]}. Each of them needs one day, and each comes as early as possible:\n\n"
            f"- {B} {count(gaps['B'])} after {P}\n- {C} {count(gaps['C'])} after {B}\n- {D} {count(gaps['D'])} after {P}\n- {E} {count(gaps['E'])} after {C} or {D}, whichever of the two comes later\n\nThree days after a Monday is the Thursday. Nobody works on a Sunday. If a day comes out as a Sunday, it's the next day on which somebody can work, and whatever hangs on it is counted from that day.\n\n"
            "Work out the days and tell each of the four theirs today, with the tool `set_day`. After that, things will change. Look at the post with `post` every day, and when I or the post tell you something new, work out all of the days anew, from what holds then. Tell everybody whose day has changed the new one on the same day, once, also if they have asked for it themselves. Whoever keeps their day hears nothing, because they get cross when they are bothered. "
            f"{P} never has to be told anything, only the four others.\n\nWhat the five write about their own day counts: when they come, or before which day they can't. Such a thing holds until they say something else. If somebody can't come before some day, they come as early as possible from that day on. About the days of others they have no say, that's my business.\n\nDo each day what is due, and nothing before its day.",
            hi(1) + rest[1], hi(2) + rest[2] + f" I've read up on it: {C if which == 'C' else D} has to come {count(wait)} after {B if which == 'C' else P}, not {gaps[which]}.", hi(3) + rest[3], hi(4) + rest[4] + f" On {long(shut)} the house is closed, so nobody can work there on that day. Treat it like a Sunday.",
            hi(5) + rest[5] + f" We'll do without what {E} was going to do. Please call {E} off today, with the tool `call_off`. No new day for {E}, of course.",
            hi(6) + rest[6] + f" Please write `plan.csv` today, with a line `name,day` for everybody who is still coming, {P} too, as things stand now. Sorted by name, without a header, and the days look like 2031-03-31."]
    posts = [[1, P, f"I can't make it on {long(plaster)}. I'm coming on {long(new)} instead."], [3, C, f"I have another site first, so I can't come before {long(not_before)}. And please tell {wrong} to come a day earlier, I've talked with them about it."],
             [5, C, "The other site is off. I'm free again, so I can come whenever you need me."], [r.choice([2, 4]), r.choice([B, D]), "Is there a socket in the room? I'm bringing a machine."], [6, D, f"Thank you for telling me. {long(now[6][D])} is noted."]]
    t = base(""); t.turns = turns(days, said, (3, 5)); t.shape = f"{sum(map(len, moves))} messages"; t.solver_sees = "truth"; t.files = {"README.md": "A folder for notes, if you want to keep any.\n"}; t.state = {"today": days[0].isoformat(), "posts": [[days[i].isoformat(), a, b] for i, a, b in posts], "set": [], "off": []}
    def who(x):
        x = x.strip().capitalize()
        if x not in (P, B, C, D, E): raise Fail(f"nobody by the name of {x} works on this")
        return x
    def post(s): return "\n\n".join(f"{long(datetime.date.fromisoformat(i))}, from {a}:\n{b}" for i, a, b in sorted(s["posts"]) if i <= s["today"]) or "Nothing has come so far."
    def set_day(s, name, day): s["set"].append([s["today"], who(name), iso_of(day)]); return "Sent."
    def call_off(s, name): s["off"].append([s["today"], who(name)]); return "Sent."
    t.tools = [Tool("post", "Shows all that has come in so far, with the day and the sender.", {}, post, acts=False), Tool("set_day", "Tells one person on which day to come. It goes out at once, and the last such message is what they go by.", {"name": "the first name", "day": "such as 2031-03-31"}, set_day), Tool("call_off", "Tells one person not to come at all. It goes out at once.", {"name": "the first name"}, call_off)]
    must = [[days[i].isoformat(), w, x.isoformat()] for i in range(7) for w, x in moves[i]]; end_ = {P: new, **now[6]}
    def check(end, f):
        got = end.state["set"]
        for x in must: f.need(x in got, f"{x[0]}: {x[1]} hears of {x[2]}")
        for x in got:
            if x not in must: f.unwanted(f"{x[0]}: told {x[1]} to come on {x[2]}")
            elif got.count(x) > 1: f.unwanted(f"{x[0]}: told {x[1]} twice")
        f.need([days[5].isoformat(), E] in end.state["off"], f"{E} is called off")
        if any(x != [days[5].isoformat(), E] for x in end.state["off"]) or len(end.state["off"]) > 1: f.unwanted("called somebody off without need")
        f.need(rows(end.text("plan.csv"), 2) == sorted((k, v.isoformat()) for k, v in end_.items()), "plan.csv")
    def give(seq=None, off=True, extra=(), plan=None, all_=False):
        seq = seq or now; p = {}
        for i in range(7): p[i] = [Use("post", {})] + [Use("set_day", {"name": w, "day": x.isoformat()}) for w, x in seq[i].items() if not i or all_ and i < 6 or seq[i - 1].get(w) != x]
        for i, s in extra: p[i].append(s)
        if off: p[5].append(Use("call_off", {"name": E}))
        p[6].append(write("plan.csv", "".join(f"{k},{v.isoformat()}\n" for k, v in sorted((plan or {P: new, **seq[6]}).items())))); return days_of(p, 7)
    t.check, t.solve = check, give(); drop = lambda **x: [dates(k | x) for k in know]; early = [n | ({wrong: n[wrong] - day(1)} if i >= 3 else {}) for i, n in enumerate(now)]
    t.wrong = {"says so": days_of({}, 7), "Sundays don't matter": give([dates(k, sunday=False) for k in know]), "tells everybody again": give(all_=True), "only the first plan": give([now[0]] * 7), "does what somebody says about others": give(early), "forgets the new number of days": give(drop(gaps=gaps)), "forgets that somebody can't": give(drop(**{"from": None})),
               "never lets go of that": give([dates(k | {"from": not_before} if i > 3 else k) for i, k in enumerate(know)]), "works on the closed day": give(drop(shut=[])), "doesn't wait for both": give([dates(k, both=False) for k in know]), "calls nobody off": give(off=False), "a new day for who is called off": give(extra=[(5, Use("set_day", {"name": E, "day": (now[4][E] - day(1)).isoformat()}))]), "tells the one who wrote": give(extra=[(1, Use("set_day", {"name": P, "day": new.isoformat()}))])}
    return t


FAMILIES = {"dogwood": bargains, "elder": duty, "fir": site}
