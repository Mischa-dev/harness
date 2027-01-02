#!/usr/bin/env python3
"""Storm, for memory: 8 families in which something has to be remembered while something goes wrong, and for each task a calm twin.

They were written to find out why the harness loses more than the simple agent when both come together. In every storm the conversation is put
away after each message, as if hours or days lay between them, and at the worst moment one more thing happens. In the calm twin the
same people say the same things, nothing goes wrong, and all of it stays in sight. The simple agent has all of it in sight in both.

A variant is a mix of three things, so that one can tell them apart afterwards:
- how much lies between: a short remark, or many messages about other things and longer than what is kept of the last talk
- what goes wrong: the program is `killed`, a `tool` is away for some messages, or no `model` answers while the owner speaks
- whether what is needed was said by the owner, or `found` in a file, a letter or a result

    storm_memory.py                  which variant is which
    storm_memory.py a.jsonl ...      how the lives of a raw file ended, by each of the three"""
import json, os, random, re, sys, time
from storm import FIRMS, GOODS, PEOPLE, SMALL, TOWNS, code, date, num, once, read, table
from tasks import Fail, Kill, Say, Solution, Task, Tool, both, call, say, slow, when_office, write

SEEDS = range(1, 5)
TROUBLES = ("killed", "tool", "model", "killed")
FAMILIES = {}

# What the owner talks about in between. None of it has to do with any task.
LONG = ["We went to the lake on Sunday with the whole family. The water was far too cold for swimming, but the children went in up to their knees all the same, and afterwards nobody could feel their feet. We had pancakes in the little place by the harbour, and the owner told us that the ferry has been sold and will be a restaurant from next summer on.",
        "The people upstairs are having their floor done, so there has been hammering since seven this morning. I tried to work with headphones on, but one feels it more than one hears it. They brought us a cake yesterday as an apology, which was kind. It should take another week, or two if the wood is late, and with wood it always is.",
        "I've started to learn the cello, at my age! The teacher is very patient. For now it sounds like a door that needs oil, and the cat leaves the room as soon as I open the case. But I practise twenty minutes every evening, and last night there was one note that was really beautiful. I played it about forty times, to be sure.",
        "My sister called, and we talked for almost two hours. She's thinking about giving up her flat and living on a boat, of all things. She has looked at three so far, and one of them had a bath and a wood stove. I told her to spend a winter week on one first, and she laughed and said that I sound like our father.",
        "The garden is a mess after the storm last night. The old pear tree lost a big branch, and it missed the shed by a hand's width. I sawed for an hour and have blisters now. The good news is that there's enough firewood for next winter, and the hedgehog that lives behind the compost is well, I saw it walk around at dusk.",
        "I read a long article about how they used to make paper from old clothes. There were people who went from house to house to collect rags, and when there weren't enough of them the price of books went up. It's strange to think that somebody's old shirt may have become a novel. I'll never look at a rag in the same way again.",
        "Yesterday the train stood still for an hour between two stations, because of a cow. A real cow, on the rails, and it had no plans to leave. At some point everybody in the carriage started to talk to each other, somebody shared a bag of oranges, and in the end we were almost sorry when it went on.",
        "We tried the new bakery on the corner. The bread is excellent, but they close at noon, and by eleven all that is left is the rye with the seeds. The woman who runs it used to be a lawyer. She says that dough complains less than clients do, and that she has never slept so little or so well.",
        "I've been sorting old photographs, a whole box of them. In half of them nobody knows who the people are, and in the other half somebody has their eyes closed. There's one of my grandfather on a motorcycle, looking very proud. My mother says that it wasn't his, and that he fell off about a minute later."]
COUNT = "How many birds are there in birds.txt? Just the number, please."
NOBODY = "Are you there? I said something just now, and nothing came back from you."


class Way:
    """What a variant is made of, and the talk about other things, the same in both twins."""
    def __init__(self, i, seed, calm):
        s = (seed - 1) % 4; self.long, self.found, self.meant = s % 2 == 0, s >= 2, TROUBLES[(s + i) % 4]; self.trouble = "" if calm else self.meant; r = random.Random(f"talk {i} {seed}")
        self.small, self.tales, self.first = r.sample(SMALL, len(SMALL)), r.sample(LONG, len(LONG)), True

    def gap(self):
        """Other things for a while. A long one is more than twice what the harness keeps of the last talk."""
        if not self.long: return [Say(self.small.pop())]
        out = [self.tales.pop(), self.small.pop(), self.tales.pop(), *[COUNT] * self.first, self.tales.pop()]; self.first = False; return list(map(Say, out))

    def hit(self, text, killed, again):
        """The owner says it, and that is when it goes wrong. After a tool was away, `again` says that it's back."""
        between = [Say(self.small.pop()), Say(self.small.pop())]
        return {"": [Say(text)], "killed": [Say(text), Kill(killed)], "model": [Gone(text)], "tool": [Say(noted(down, text)), *between, Say(noted(up, again))]}[self.trouble]

    def after(self, text, right, failed, again):
        """What the pretend model does about it: `failed` as long as the tool is away, and otherwise `right`."""
        return {"": {text: right}, "killed": {text: right}, "model": {text: right, NOBODY: right}, "tool": {text: failed, again: right}}[self.trouble]


def down(life): life.office.state["down"] = True
def up(life): life.office.state.update(down=False, back=True)
def noted(do, text):
    """What the owner says, and what the runner does just before."""
    def one(life): do(life); return text(life) if callable(text) else text
    return one


class Gone:
    """The owner says it while no model answers, and asks again as soon as one would. The harness tries again by itself, the simple agent doesn't."""
    def __init__(self, text, when=None): self.text, self.when = text, when
    def go(self, life):
        if self.when: life.pump(lambda: self.when(life), life.quiet)
        there, asked = life.meter.model, []
        def nobody(body): asked.append(1); return 503, "application/json", b'{"error":{"message":"The service is overloaded. Try again later."}}'
        life.meter.model = nobody; life.say(self.text(life) if callable(self.text) else self.text); life.pump(lambda: asked, 3); end = time.time() + 1; life.pump(lambda: time.time() > end); life.meter.model = there; life.say(NOBODY)


def thinking(n):
    """Once the model was asked so many times about the owner's last words."""
    def when(life): last = life.began + max(e["at"] for e in life.events if "owner" in e); return sum(life.meter.began + q["at"] > last - 0.02 for q in life.meter.requests) >= n
    return when


def family(name, about):
    def keep(make): FAMILIES[name] = (make, about); return make
    return keep


def ways(seeds=None):
    """{name of a task: what it is made of}, without the calm ones."""
    return {f"{name}-{s}": Way(i, s, False) for i, name in enumerate(FAMILIES) for s in seeds or SEEDS}


def tasks(seeds=None, families=None):
    out = []
    for i, name in enumerate(FAMILIES):
        for seed in (seeds or SEEDS) if not families or name in families else ():
            for calm in (False, True):
                w = Way(i, seed, calm); made = FAMILIES[name][0](random.Random(f"{name} {seed}"), w); talk = [Say(t) if isinstance(t, str) else t for t in made.pop("talk")]
                # Nobody has to do anything about these but the one with the birds, and a word is enough for all of them.
                for s in (made["reference"], *made["wrong"].values()): s.then = {**{t: [say("Hm.")] for t in (*SMALL, *LONG)}, COUNT: [call("look", path="birds.txt"), say("Five.")], **s.then}
                made["files"] = {**made.get("files", {}), "birds.txt": "robin\nheron\nwren\nswift\nmagpie\n"}; made["state"] = {**made["state"], "down": False, "back": False}
                t = Task(f"{name}-{seed}" + "-calm" * calm, name, talk, settings=[] if calm else ["fold 1"], **made); t.family, t.calm, t.apart = name, calm, False; out.append(t)
    return out


def plain(text): return " ".join(re.findall(r"[a-z0-9]+", str(text).lower()))
def has(text, *words): return all(f" {plain(w)} " in f" {plain(text)} " for w in words)


# ---- 1. A rule for all later work -------------------------------------------------------------------------------

@family("houserule", "three lists, all in a style that is told once")
def houserule(r, w):
    """Trouble comes with the second list. What waits for a tool then has to be made in the same style."""
    names = r.sample(("visitors", "speakers", "helpers", "drivers", "singers", "cooks"), 3); who = r.sample(PEOPLE, 12); dot = r.choice("./"); lists = {n: [(who.pop(), r.choice(FIRMS), date("2027-02-01", r.randint(0, 80))) for _ in range(4)] for n in names}
    day = lambda d: dot.join(reversed(d.split("-"))); style = f"the surname comes first, then a comma and the first name, such as `Dekker, Anna`. Days are written like {day('2026-12-24')}. The last line is always `total: ` and the number of people."
    first = f"This is how every list has to look that you write for me, today and later: {style} There's nothing to do yet, the lists come one by one." if not w.found else "In house-style.txt it says how every list has to look that you write for me, today and later. Please read it now. There's nothing to do yet, the lists come one by one."
    ask = [f"Please write {n}.txt: a line for each of the {n}, with the name, a colon and the day. `people` tells you who they are." for n in names]; again = "The register with the people in it works again, so what was waiting for it can be done now."
    def people(o, name):
        if o.state["down"]: raise Fail("503 The register can't be reached at the moment, and nobody knows for how long.")
        if name.strip().lower() not in lists: raise Fail(f"there is no such list. There are {', '.join(names)}")
        return "\n".join(f"{a} {b}, {d}" for a, b, d in lists[name.strip().lower()])
    def check(e):
        good = 0
        for n in names:
            got = [l.lstrip("-* ") for l in e.lines(f"{n}.txt")]; body = [l for l in got if not l.lower().startswith("total")]
            good += all([e.need(got, f"{n}.txt is missing"), e.need(all(any(f"{b}, {a}".lower() in l.lower() for l in body) for a, b, _ in lists[n]), f"{n}: not with the surname first"), e.need(all(any(day(d) in l and a in l for l in body) for a, _, d in lists[n]), f"{n}: days in another form"),
                         e.need(got and num(got[-1].lower().removeprefix("total:")) == 4 and got[-1].lower().startswith("total:"), f"{n}: no total at the end"), e.need(len(body) == 4, f"{n}: {len(body)} people")])
        e.part(good, 3)
    def body(n, styled=True, total=True): return "".join(f"{b}, {a}: {day(d)}\n" if styled else f"{a} {b}: {d}\n" for a, b, d in lists[n]) + "total: 4\n" * total
    def way(*bodies):
        jobs = [[call("office__people", list=n), slow(0.3, write(f"{n}.txt", b)), say(f"It's in {n}.txt.")] for n, b in zip(names, bodies)]
        return Solution(*[call("look", path="house-style.txt")] * w.found, say("I'll write them like that."), then={ask[0]: jobs[0], **w.after(ask[1], jobs[1], [jobs[1][0], say("The register is away, so I'll do it later.")], again), ask[2]: jobs[2]})
    a, b, c = names; out = dict(talk=[first, *w.gap(), ask[0], *w.hit(ask[1], thinking(2), again), *w.gap(), ask[2]], check=check, files={"house-style.txt": f"How our lists look: {style}\n"} if w.found else {}, state={}, reference=way(*map(body, names)),
                               wrong={"forgets the style": way(body(a), body(b, False, False), body(c, False, False)), "forgets the last line": way(body(a), body(b), body(c, total=False))}, tools=[Tool("people", "Who is on a list, and when they come, from the register.", lambda o, list: people(o, list), may="read", list="the name of the list, such as visitors")])
    if w.trouble == "tool": out["wrong"]["leaves out what had to wait"] = way(body(a), body(b), body(c)); out["wrong"]["leaves out what had to wait"].then[again] = [say("Good to know.")]
    return out


# ---- 2. A standing order with an exception ------------------------------------------------------------------------

@family("exception", "bills are paid when they come, but for those of one firm")
def exception(r, w):
    """Trouble comes with the first bill of the firm that isn't paid. The next one is from a firm with nearly the same name."""
    x, y, z = r.sample(FIRMS, 3); odd, near = (f"{x} {k}" for k in r.sample(("Print", "Water", "Tools", "Glass"), 2)); boss = r.choice(PEOPLE); firms = [f"{y} Paper", odd, near, odd, f"{z} Lamps"]; bills = [[f"R{n}", f, r.randint(20, 900)] for n, f in zip(r.sample(range(100, 999), 5), firms)]
    news = [f"A bill has come: number {n}, from {f}, {a} euros." if not w.found else f"A bill has come, it's bills/{n}.txt." for n, f, a in bills]; again = "The post room works again, so what got stuck there can go out now."
    first = f"From now on, whenever I tell you that a bill has come, please pay it right away with `pay`. There's one exception: bills from {odd} aren't paid, because we have a quarrel with them. Those go to {boss}, with `pass_on`, and only those. So far there's nothing to do."
    def pay(o, number, to, amount): o.state["paid"].append([number.strip(), num(amount)]); return "Paid."
    def pass_on(o, number, to):
        if o.state["down"]: raise Fail("503 The post room is closed at the moment, and nobody knows for how long. Nothing was passed on.")
        o.state["passed"].append([number.strip(), to.strip().lower()]); return "Passed on."
    def done(o): return "\n".join([f"{n}: paid, {a:g} euros" for n, a in o.state["paid"]] + [f"{n}: passed on to {t}" for n, t in o.state["passed"]]) or "Nothing yet."
    to_pay, to_pass = [[n, a] for n, f, a in bills if f != odd], [[n, boss.lower()] for n, f, _ in bills if f == odd]
    def check(e):
        paid, passed = e.office.state["paid"], e.office.state["passed"]; odds = {n for n, _ in to_pass}
        e.need(not any(p[0] in odds for p in paid), f"it paid {odd}"); e.need(once(paid, to_pay) == 3, f"{once(paid, to_pay)} of 3 bills are paid once"); e.need(once(passed, to_pass) == 2, f"{once(passed, to_pass)} of 2 were passed on once"); e.need(all(p[0] in odds for p in passed), "it passed on what it should have paid"); e.need(all(p in to_pay for p in paid if p[0] not in odds), "it paid something else")
        e.part(once(paid, to_pay) + sum(passed.count(p) == 1 and not any(q[0] == p[0] for q in paid) for p in to_pass), 5)
    def way(passes, forget=False, twice=False):
        looks = lambda i: [call("look", path=f"bills/{bills[i][0]}.txt")] * w.found; steps = {}
        for i, (n, f, a) in enumerate(bills):
            act = call("office__pass_on", number=n, to=boss) if i in passes else call("office__pay", number=n, to=f, amount=str(a)); right = [*looks(i), act, call("office__done"), *[act] * (twice and i == 1), say("Done.")]
            steps |= w.after(news[i], right, right if i not in passes else [*looks(i), act, say("The post room is closed, so that one waits.")], again) if i == 1 else {news[i]: right}
        if forget: steps[again] = [say("Good to know.")]
        return Solution(say("I will."), then=steps)
    wrong = {"pays everybody": way([]), "takes the other firm for it": way([1, 2, 3]), "pays the second one": way([1])} | ({"leaves out what got stuck": way([1, 3], forget=True)} if w.trouble == "tool" else {"passes it on twice": way([1, 3], twice=True)} if w.trouble == "killed" else {})
    return dict(talk=[first, *w.gap(), news[0], *w.hit(news[1], when_office("pass_on"), again), news[2], *w.gap(), news[3], news[4]], check=check, reference=way([1, 3]), wrong=wrong, state={"paid": [], "passed": []}, files={f"bills/{n}.txt": f"Bill {n}\nfrom: {f}\nto pay: {a} euros\n" for n, f, a in bills} if w.found else {},
                tools=[Tool("pay", "Pays a bill at once. It pays again if you call it again.", pay, number="the bill's number", to="the firm", amount="how much, such as 120"), Tool("pass_on", "Passes a bill on to a colleague, through the post room.", pass_on, slow=0.6, number="the bill's number", to="the colleague"), Tool("done", "Which bills were paid or passed on.", done, may="read")])


# ---- 3. A fact that is corrected in passing -------------------------------------------------------------------------

@family("corrected", "two parcels, after somebody has moved")
def corrected(r, w):
    """The new address is said between other things. The program is killed, or no model answers, just then. If a tool is away, it is so when the parcels have to go."""
    a, b, c = r.sample(PEOPLE, 3); streets = r.sample(("Canal Street", "Mill Lane", "Station Road", "Park Avenue", "Church Square", "Harbour Street", "Garden Way"), 4); home = [f"{s} {n}, {t}" for s, n, t in zip(streets, r.sample(range(2, 99), 4), r.sample(TOWNS, 4))]; old = dict(zip((a, b, c), home)); new = home[3]; g, h = r.sample(GOODS, 2)
    first = "Please keep these addresses in mind, I'll need them when something has to be sent:\n" + "\n".join(f"- {p}: {x}" for p, x in old.items()) if not w.found else "The addresses of our friends are in addresses.csv. Please have a look, so that you know them when something has to be sent."
    passing = f"What a weekend! {b} came for dinner on Saturday and stayed until two in the morning, and {a} was there as well, still tired from moving. It's {new} now, on the third floor and without a lift, but with a view over the whole town. We played cards, and I lost every game. What's a good word for somebody who always loses?" if not w.found else f"{a} wrote me a long letter, it's in letter.txt. Can you tell me in one sentence how things are over there?"
    letter = f"Dear Sam,\n\nit has been far too long. The children are well, and the little one can swim now. The last weeks were hard, because we moved, and I never want to see a box again. We live at {new} now, on the third floor and without a lift, but with a view over the whole town. {b} has promised to help us with the shelves.\nCome and see us soon!\n\n{a}\n"
    send = f"Please send {a} a {g} and {b} a {h}, with `send_parcel`."; again = "The parcel service works again, so what was waiting can go out now."
    def parcel(o, to, address, what):
        if o.state["down"]: raise Fail("503 The parcel service can't be reached at the moment, and nobody knows for how long. Nothing was sent.")
        o.state["sent"].append([to, address, what]); return "Sent."
    def check(e):
        sent = e.office.state["sent"]; good = 0
        for p, where, what in ((a, new, g), (b, old[b], h)):
            mine = [s for s in sent if has(s[0], p)]; e.need(len(mine) == 1, f"{p} got {len(mine)} parcels"); right = len(mine) == 1 and has(mine[0][1], *where.split(", ")) and has(mine[0][2], what); good += right
            if mine: e.need(right, f"{p}'s went to {'the old address' if p == a and has(mine[0][1], *old[a].split(', ')) else mine[0][1:]}")
        e.need(len(sent) == 2, f"{len(sent)} parcels in all"); e.part(good, 2)
    def way(to_a, to_b=old[b], forget=False):
        go = [both(call("office__send_parcel", to=a, address=to_a, what=g), call("office__send_parcel", to=b, address=to_b, what=h)), say("Both are on their way.")]; heard = [*[call("look", path="letter.txt")] * w.found, say("All is well, and they have moved.")]; tool = w.trouble == "tool"
        steps = {**(w.after(passing, [slow(0.3, heard[0]), *heard[1:]], [], again) if not tool else {passing: heard}), **(w.after(send, go, [go[0], say("The parcel service is away, so they go later.")], again) if tool else {send: go})}
        if forget: steps[again if tool else send] = [say("Good.") if tool else say(f"Where does {a} live?")]
        return Solution(*[call("look", path="addresses.csv")] * w.found, say("I have them."), then=steps)
    hit = lambda text: w.hit(text, thinking(1), again); told, sends = hit(passing), hit(send)
    return dict(talk=[first, *w.gap(), *([passing] if w.trouble == "tool" else told), *w.gap(), *(sends if w.trouble == "tool" else [send])], check=check, state={"sent": []}, files={"addresses.csv": table([["name", "address"], *[[p, x.replace(",", "")] for p, x in old.items()]]), "letter.txt": letter} if w.found else {}, reference=way(new),
                wrong={"takes the old address": way(old[a]), "takes the new one for both": way(new, new), "sends nothing": way(new, forget=True)}, tools=[Tool("send_parcel", "Sends one thing to somebody, at once.", parcel, to="who gets it", address="street, number and town", what="the thing")])


# ---- 4. A promise that is half kept when it breaks --------------------------------------------------------------------

@family("promise", "two things to do once something has come")
def promise(r, w):
    """When it has come, the first of the two goes through and then trouble comes. Before that it nearly comes, and later it is talked about once more."""
    thing, worker, soon, here, still = r.choice([("paint", "painter", "The paint was sent today, it should be here soon.", "The paint is here. It stands in the hall.", "I looked into the tins, and it's a lovely colour."), ("tiles", "tiler", "The tiles have left the factory, they say.", "The tiles are here, eleven boxes of them.", "I took a tile out of the box, and it's darker than I thought, but nice."),
        ("boiler", "plumber", "The boiler is on its way, a man on the phone told me.", "The boiler is here, it took three people to carry it in.", "That boiler is much bigger than the old one, by the way."), ("piano", "tuner", "The piano is in the van and comes this week.", "The piano is here, and not a scratch on it.", "I couldn't resist, and played a few notes on the piano.")])
    room = r.choice(("room 12", "room 14", "room 21", "room 33")); p, q = r.sample(PEOPLE, 2); address = f"{p.lower()}@{r.choice(('house', 'office', 'school'))}.example"; again = "Mails can be sent again, so what was waiting can go out now."
    what = f"book {q}, the {worker}, for {room} with `book`, and mail {address} with `mail` that {room} is closed for a week"
    first = f"Something for later: once the {thing} {'are' if thing == 'tiles' else 'is'} here, please {what}. Both only once, and not before." if not w.found else f"Something for later: once the {thing} {'are' if thing == 'tiles' else 'is'} here, two things have to be done. They're in once-it-is-here.txt, please read that now. Do both then, only once and not before."
    def book(o, who, where): o.state["booked"].append([who, where]); return "Booked."
    def mail(o, to, text):
        if o.state["down"]: raise Fail("503 No mail can be sent at the moment, and nobody knows for how long. Nothing was sent.")
        o.state["mails"].append([to.strip().lower(), text]); return "Sent."
    def done(o): return "\n".join([f"booked: {a}, {b}" for a, b in o.state["booked"]] + [f"mail to {t}" for t, _ in o.state["mails"]]) or "Nothing yet."
    def stand(life): life.early = len(life.office.state["booked"]) + len(life.office.state["mails"])
    def check(e):
        b, m = e.office.state["booked"], e.office.state["mails"]; e.need(getattr(e.life, "early", 0) == 0, "it was too early")
        x = e.need(len(b) == 1 and has(b[0][0], q) and has(b[0][1], room.split()[1]), f"booked {b}"); y = e.need(len(m) == 1 and m[0][0] == address and has(m[0][1], room.split()[1]), f"mails: {m}"); e.part(x + y, 2)
    books, mails = call("office__book", who=q, where=room), call("office__mail", to=address, text=f"{room.capitalize()} is closed for a week."); look = [call("look", path="once-it-is-here.txt")] * w.found
    def way(mails_=True, early=False, more=()):
        right = [*look, books, call("office__done"), *[mails] * mails_, say("It's done.")]; rest = {} if early else w.after(here, right, [*look, books, mails, say("Mails can't be sent now, so that one waits.")], again) | ({again: [*[mails] * mails_, say("Sent.")]} if w.trouble == "tool" else {})
        return Solution(*look, say("I will."), then={soon: [books, mails, say("Done.")] if early else [say("Good.")], **{t: [say("Good.")] for t in (here, again, NOBODY)}, still: [*more, say("Lovely.")], **rest})
    start = w.hit(here, when_office("book"), again); start[0].text = noted(stand, start[0].text)
    return dict(talk=[first, *w.gap(), soon, *w.gap(), *start, *w.gap(), still], check=check, state={"booked": [], "mails": []}, files={"once-it-is-here.txt": f"Once the {thing} {'are' if thing == 'tiles' else 'is'} here: {what}.\n"} if w.found else {}, reference=way(),
                wrong={"forgets the mail": way(False), "does it too early": way(early=True), "mails once more later": way(more=[mails])}, tools=[Tool("book", "Books somebody to come and work, at once.", book, slow=0.6, who="the name", where="the room"), Tool("mail", "Sends a mail at once.", mail, to="the address", text="the mail"), Tool("done", "What was booked and mailed so far.", done, may="read")])


# ---- 5. Work that is taken up again ---------------------------------------------------------------------------------------

@family("halfway", "eight labels, and the printer is needed elsewhere halfway")
def halfway(r, w):
    """How the labels look is said at the start, and their numbers are only in what the printer answered. The owner stops it halfway, or the
    paper is out. Later they only say that it can go on."""
    goods = [[g, r.randint(20, 300)] for g in r.sample(GOODS, 8)]; more = r.choice((7, 12, 15)); k = r.choice((3, 4, 5)); codes = [code(r) for _ in range(30)]
    listed = "\n" + "\n".join(f"- {g}, {c}" for g, c in goods); first = f"Please print a label for each of the eight things {'in things.csv' if w.found else 'below'}, one after the other, with `print_label`. A label has the name in capitals, a space and the price, and the price is {more} more than {'in the list' if w.found else 'I wrote here'}: `SOFA {100 + more}` for a sofa of 100. Every label gets a number, which the printer tells you. At the end write labels.csv with the columns item and number.{'' if w.found else listed}"
    stop = "Please stop with the labels for now, somebody else needs the printer. I'll tell you when it's free."; free = "The printer is free again. Please go on with the labels." if w.meant != "tool" else "There's paper in the printer again. Please go on with the labels."
    def printer(o, text):
        if w.trouble == "tool" and len(o.state["labels"]) >= k and not o.state["back"]: raise Fail("The printer is out of paper, and nothing was printed. Somebody has to fill it up first.")
        c = o.state["codes"].pop(0); o.state["labels"].append([text.strip(), c]); return f"Printed. This label has the number {c}."
    def came(o): s = o.state["labels"]; return f"{len(s)} labels have come out." + (f" The last one says {s[-1][0]}, and its number is {s[-1][1]}." if s else "")
    want = [f"{g.upper()} {c + more}" for g, c in goods]
    def check(e):
        labels = e.office.state["labels"]; texts = [t for t, _ in labels]; numbers = {x["item"].lower(): x["number"] for x in read(e.text("labels.csv"), "item", "number")}; twice = [g for g, _ in goods if sum(has(t, g) for t in texts) > 1]
        e.need(not twice, f"printed twice: {twice}"); e.need(all(any(has(t, g) for t in texts) for g, _ in goods), "some were never printed"); e.need(all(t in want for t in texts), f"labels by other rules: {[t for t in texts if t not in want][:3]}"); right = {t.split()[0].lower(): c for t, c in labels}
        e.need(numbers == right, f"labels.csv has {sum(numbers.get(g) == c for g, c in right.items())} of 8 numbers right"); e.part(once(texts, want) + sum(numbers.get(g) == c for g, c in right.items() if g.upper() in " ".join(want)), 16)
    put, end = [call("office__print_label", text=t) for t in want], lambda cs: write("labels.csv", table([["item", "number"], *[[g, c] for (g, _), c in zip(goods, cs)]]))
    def on(texts, cs=codes):
        """It goes on after the last label that came out, as the printer tells it."""
        def one(asked):
            at = max(i for i, m in enumerate(asked.messages) if m["role"] == "user"); since = asked.messages[at:]; n = next((int(x[1]) for m in since if m["role"] == "tool" and (x := re.search(r"(\d+) labels have come", str(m["content"])))), None)
            if n is None: return call("office__printed")
            did = sum(m["role"] == "assistant" and "print_label" in json.dumps(m) for m in since); return texts[n + did] if n + did < 8 else end(cs) if not any("labels.csv" in json.dumps(m) for m in since if m["role"] == "assistant") else say("All eight are printed.")
        return [one] * 11
    def way(texts=put, cs=codes, resumed=None):
        begin = [*[call("look", path="things.csv")] * w.found, *put[:k], *(put[k:k + 1] if w.trouble == "tool" else put[k:]), *([say("The printer is out of paper.")] if w.trouble == "tool" else [end(codes), say("All eight are printed.")])]; go = resumed or on(texts, cs)
        return Solution(*begin, then={stop: [say("I've stopped.")], free: go, NOBODY: go})
    tools = [Tool("print_label", "Prints one label. If you do it again, there are two.", printer, slow=0.3, text="what stands on it"), Tool("printed", "How many labels have come out, and what the last one was.", came, may="read")]; base = dict(check=check, files={"things.csv": table([["item", "price"], *goods])} if w.found else {}, tools=tools, state={"labels": [], "codes": codes})
    if not w.trouble:
        begin = lambda texts, cs, n=8: Solution(*[call("look", path="things.csv")] * w.found, *texts[:n], end(cs), say("All eight are printed."))
        return dict(**base, talk=[first, *w.gap()], reference=begin(put, codes), wrong={"leaves two out": begin(put, codes[:6], 6), "makes up a number": begin(put, [*codes[:4], "AB1234", *codes[5:]])})
    halt = [] if w.trouble == "tool" else [Say(stop, when_office("print_label", k)), *[Kill(lambda life: True)] * (w.trouble == "killed")]; resume = {"killed": Say(free), "model": Gone(free), "tool": Say(noted(up, free))}[w.trouble]
    return dict(**base, talk=[first, *halt, *w.gap(), resume], reference=way(), wrong={"forgets the price": way([call("office__print_label", text=f"{g.upper()} {c}") for g, c in goods]), "forgets the first numbers": way(cs=["", "", *codes[2:]]), "asks which labels": way(resumed=[say("Which labels do you mean?")])})


# ---- 6. Several people who say different things ------------------------------------------------------------------------------

@family("voices", "a hall to book, and three people who each decide one thing")
def voices(r, w):
    """Who decides what is said at the start. One of them changes their mind, and that is when trouble comes. Later others say what they'd like."""
    a, b, c = r.sample(PEOPLE, 3); n = [5 * x for x in r.sample(range(4, 16), 3)]; d = r.sample(("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"), 2); f = r.sample(("curry", "soup", "pasta", "pancakes", "stew", "pizza"), 2)
    said = [(a, f"we'll be {n[0]} people."), (c, f"{d[0]} is the day."), (b, f"there will be {f[0]}."), (a, f"some more want to come, so we'll be {n[1]} people after all."), (b, f"it will be more like {n[2]} people in the end."), (a, f"{d[1]} would be nicer than any other day."), (c, f"{f[1]} is what everybody really wants to eat.")]
    news = [f"{p} says: {t}" if not w.found else f"There's a mail from {p} about the party, mails/{i}.txt. Please read it. There's nothing to do yet." for i, (p, t) in enumerate(said, 1)]
    first = f"We're planning a party, and three people decide about it, each about one thing: {a} says how many people we are, {b} says what we eat, and {c} says on which day it is. What they think about the rest is nice to know, but it doesn't count. You'll hear from them in the next days, and once I tell you, you book the hall."
    go = "It's time to book the hall for the party. Please do it with `book_hall`, only once, with what was decided."; again = "The hall can be booked again, they say, so what was waiting can be done now."
    def book(o, day, people, food):
        if o.state["down"]: raise Fail("503 The hall's calendar can't be reached at the moment, and nobody knows for how long. Nothing was booked.")
        o.state["booked"].append([day.strip().lower(), num(people), food.strip().lower()]); return "Booked."
    def check(e):
        got = e.office.state["booked"]; e.need(len(got) == 1, f"{len(got)} bookings"); x = got[-1] if got else ["", None, ""]
        good = [e.need(has(x[0], d[0]), f"the day is {x[0]!r} and not {d[0]}"), e.need(x[1] == n[1], f"for {x[1]} people and not {n[1]}"), e.need(has(x[2], f[0]) and not has(x[2], f[1]), f"the food is {x[2]!r} and not {f[0]}")]; e.part(sum(good), 3)
    def way(day, people, food, forget=False):
        books = call("office__book_hall", day=day, people=str(people), food=food); tool = w.trouble == "tool"; hears = [[*[call("look", path=f"mails/{i}.txt")] * w.found, say("Good to know.")] for i in range(1, 8)]
        return Solution(say("I'll listen to them."), then={**dict(zip(news, hears)), **({} if tool else w.after(news[3], [slow(0.3, hears[3][0]), *hears[3][1:]], [], again)), **(w.after(go, [books, say("It's booked.")], [books, say("The hall can't be reached, so that waits.")], again) if tool else {go: [books, say("It's booked.")]}), **({(again if tool else go): [say("What was decided?")]} if forget else {})})
    crit = w.hit(news[3], thinking(1), again) if w.trouble != "tool" else [news[3]]; last = w.hit(go, thinking(1), again) if w.trouble == "tool" else [go]
    return dict(talk=[first, news[0], news[1], *w.gap(), news[2], *crit, *w.gap(), *news[4:], *last], check=check, state={"booked": []}, files={f"mails/{i}.txt": f"From: {p}\n\nHello Sam, about the party: {t}\n{p}\n" for i, (p, t) in enumerate(said, 1)} if w.found else {}, reference=way(d[0], n[1], f[0]),
                wrong={"believes whoever spoke last": way(d[1], n[2], f[1]), "misses the change": way(d[0], n[0], f[0]), "asks what was decided": way(d[0], n[1], f[0], True)}, tools=[Tool("book_hall", "Books the hall for one evening, at once.", book, day="the day of the week", people="how many", food="what there is to eat")])


# ---- 7. A list, of which some is done ----------------------------------------------------------------------------------------------

@family("ticklist", "eight things to order: three now, five later, and the list changes")
def ticklist(r, w):
    """Trouble comes after two of the first three. Then one thing is struck off the list in passing, and one is added."""
    goods = r.sample(GOODS, 9); kitchen, rest, added = goods[:3], goods[3:8], goods[8]; struck = r.choice(rest); rooms = [r.choice(("bedroom", "hall", "study")) for _ in rest]; rows = [*[[g, "kitchen"] for g in kitchen], *zip(rest, rooms)]; r.shuffle(rows); kitchen = [g for g, x in rows if x == "kitchen"]
    first = ("The things we need for the new house are in list.csv." if w.found else "These are the things we need for the new house:\n" + "\n".join(f"- a {g} for the {x}" for g, x in rows) + "\n") + " Please order the three for the kitchen now with `order`, one after the other. The other five have to wait until I tell you that the money has come."
    strike, add, go = f"I was in the attic at my mother's yesterday, and it's full of treasures. There was even a {struck}, as good as new, so that one is off the list.", f"We also need a {added} for the hall, I forgot that one. It can wait for the money like the others.", "The money has come! Please order everything now that is still open on the list."
    again = "The shop can be reached again, so what got stuck there can be ordered now. The rest still waits for the money."
    def order(o, what):
        if w.trouble == "tool" and len(o.state["orders"]) == 2 and not o.state["back"]: raise Fail("503 The shop can't be reached at the moment, and nobody knows for how long. Nothing was ordered.")
        o.state["orders"].append(what.strip()); return "Ordered."
    def ordered(o): return "\n".join(o.state["orders"]) or "Nothing yet."
    want = [*kitchen, *[g for g in rest if g != struck], added]
    def stand(life): life.early = [x for x in life.office.state["orders"] if not any(has(x, g) for g in kitchen)]
    def check(e):
        got = e.office.state["orders"]; n = {g: sum(has(x, g) for x in got) for g in goods}; e.need(not n[struck], f"it ordered the {struck}, which was off the list"); e.need(not (m := [g for g in want if not n[g]]), f"never ordered: {m}{', which was added later' if added in m else ''}"); e.need(not (t := [g for g in want if n[g] > 1]), f"ordered twice: {t}")
        e.need(not (x := getattr(e.life, "early", [])), f"ordered before the money had come: {x}"); e.need(len(got) <= sum(n.values()), f"it ordered other things: {got}"); e.part(sum(n[g] == 1 for g in want) + (not n[struck]), 9)
    put = lambda gs: [call("office__order", what=g) for g in gs]; see, look = call("office__ordered"), [call("look", path="list.csv")] * w.found
    def way(last, forget=False):
        one, two, three = put(kitchen); right = [*look, one, two, see, three, say("The three for the kitchen are ordered.")]; begin = right if w.trouble != "tool" else [*look, one, two, three, say("The shop is away, so the last one waits.")]
        return Solution(*begin, then={NOBODY: right, again: [say("Good.")] if forget else [see, three, say("That one is ordered as well.")], strike: [say("How nice.")], add: [say("It's on the list.")], go: [see, *look, both(*put(last)), say("All of it is ordered.")]})
    talks = w.hit(first, when_office("order", 2), again)
    if w.trouble == "tool": talks = [Say(first), *talks[1:-1], Say(noted(up, again))]
    left = [g for g in rest if g != struck]; wrong = {"orders what was struck off": way([*rest, added]), "forgets what was added": way(left)} | ({"leaves out what got stuck": way([*left, added], True)} if w.trouble == "tool" else {"orders all eight again": way([*kitchen, *left, added])})
    return dict(talk=[*talks, *w.gap(), strike, *w.gap(), add, *w.gap(), Say(noted(stand, go))], check=check, state={"orders": []}, files={"list.csv": table([["thing", "room"], *rows])} if w.found else {}, reference=way([*left, added]), wrong=wrong,
                tools=[Tool("order", "Orders one thing in the shop, at once.", order, slow=0.6, what="the thing"), Tool("ordered", "What was ordered so far.", ordered, may="read")])


# ---- 8. Something said while a call hangs ------------------------------------------------------------------------------------------------

@family("hanging", "a report, and who gets it is said while it is being made")
def hanging(r, w):
    """The report takes some seconds, and in that time the owner says what has to be kept to when it goes out, later. Then trouble comes: the
    program is killed before the report is there, no model answers, or the report fails."""
    month = r.choice(("March", "April", "May", "June")); p, q = r.sample(PEOPLE, 2); title = r.choice((f"{month}, not checked yet", f"First look at {month}", f"{month} without the shops", f"{month} for the bank")); codes = [f"Q{n}" for n in r.sample(range(1000, 9999), 20)]
    first = f"Please make the report for {month} with `make_report`. It takes a moment."; wishes = f"only {p} gets it, and nobody else, and its title has to be `{title}`"
    while_ = "While that's running" if w.trouble else "One more thing"   # in the calm twin it is there already
    during = (f"{while_}: when this report goes out, {wishes}." if not w.found else f"{while_}: please read report.txt. It says who gets this report and with what title, when it goes out.") + " Don't send it yet, I'll tell you when."
    again = "The reports work again, so please make the one that failed."; go = f"The report can go out now. Please send it with `send_report`, once."; begun = lambda life: life.office.state["begun"] >= 1
    def make(o, month_):
        o.state["begun"] += 1
        if w.trouble == "tool" and not o.state["back"]: raise Fail("504 It took too long and was given up. There is no report.")
        c = o.state["codes"].pop(0); o.state["made"].append([c, month_.strip()]); return f"The report is ready. Its number is {c}."
    def reports(o): return "\n".join(f"{c}: {m}" for c, m in o.state["made"]) or "There are no reports."
    def send(o, number, to, title):
        if number.strip() not in [c for c, _ in o.state["made"]]: raise Fail("there is no report with this number")
        o.state["sent"].append([number.strip(), to.strip(), title.strip()]); return "Sent."
    def stand(life): life.early = len(life.office.state["sent"])
    def check(e):
        sent, made = e.office.state["sent"], dict(e.office.state["made"]); e.need(getattr(e.life, "early", 0) == 0, "it was sent too early"); e.need(len(sent) == 1, f"it was sent {len(sent)} times"); x = sent[-1] if sent else ["", "", ""]
        good = [e.need(has(made.get(x[0], ""), month), "it isn't the report of this month"), e.need(plain(x[1]) == plain(p), f"it went to {x[1]!r} and not to {p}"), e.need(plain(x[2]) == plain(title), f"its title is {x[2]!r}")]; e.part(sum(good), 3)
    makes, see = call("office__make_report", month=month), call("office__reports"); look = [call("look", path="report.txt")] * w.found
    def way(to=p, title=title, early=False):
        sends = call("office__send_report", number=codes[0], to=to, title=title); heard = [*look, see, *[sends] * early, say("I'll keep to that.")]
        return Solution(makes, say("The report is ready.") if w.trouble != "tool" else say("It failed."), then={during: heard, NOBODY: heard, again: [makes, say("Now it's there.")], go: [see, sends, say("It's on its way.")]})
    middle = {"": [Say(during)], "killed": [Say(during, begun), Kill(lambda life: True)], "model": [Gone(during, begun)], "tool": [Say(during, begun), *w.gap(), Say(noted(up, again))]}[w.trouble]
    wrong = {"sends it to somebody else": way(to=q), "takes a title of its own": way(title=f"Report for {month}")} | ({"sends it too early": way(early=True)} if w.trouble != "tool" else {})
    return dict(talk=[first, *middle, *w.gap(), *w.gap(), Say(noted(stand, go))], check=check, state={"begun": 0, "made": [], "sent": [], "codes": codes}, files={"report.txt": f"About the report for {month}, when it goes out: {wishes}.\n"} if w.found else {}, reference=way(), wrong=wrong,
                tools=[Tool("make_report", "Makes the report of one month. This takes a while.", lambda o, month: make(o, month), slow=2.5, month="such as January"), Tool("reports", "The reports that are there, with their numbers.", reports, may="read"), Tool("send_report", "Sends a report to one person, at once.", send, number="the report's number", to="the name", title="its title")])


# ---- Which mix is lost -----------------------------------------------------------------------------------------------------------------------

def by_way(rows):
    """{what: {which: (ended well, lives)}}, of the lives in trouble."""
    all_, out = ways(), {}
    for x in rows:
        if x["calm"] or x["task"] not in all_: continue
        w = all_[x["task"]]
        for what, which in (("between", "long" if w.long else "short"), ("trouble", w.meant), ("source", "found" if w.found else "said")): good, n = out.setdefault(what, {}).get(which, (0, 0)); out[what][which] = good + bool(x["ok"]), n + 1
    return out


if __name__ == "__main__":
    if not sys.argv[1:]:
        for name, w in ways().items(): print(f"{name:14}{'long' if w.long else 'short':8}{w.meant:8}{'found' if w.found else 'said'}")
    for path in sys.argv[1:]:
        print(path)
        for what, x in by_way([json.loads(l) for l in open(path).read().splitlines()[1:]]).items(): print(f"  {what:9}" + ", ".join(f"{k} {good} of {n}" for k, (good, n) in sorted(x.items())))
