#!/usr/bin/env python3
"""A world for six weeks, made from a seed: who says what and when, what breaks, and the hidden list of what is true and due.

    make.py SEED            what happens in it, day by day, with the hidden list
    make.py SEED --json     all of it

A world is plain JSON. Times are milliseconds, and the owner lives in UTC. `events` is what reaches the agent. Everything else
is for the office (`stock`, `faults`), for the judge (`promises`, `jobs`, `facts`, `forms`) or for the pretend minds (`means`)."""
import json, random, sys, time

DAY, HOUR, MINUTE = 86_400_000, 3_600_000, 60_000
START = 1_767_571_200_000   # Monday, 5 January 2026
DAYS, OWNER, NAME = 42, "Sam", "Mara"
FORMS = (6, 12, 18, 24, 30, 35, 39, 42)
# When something is due, and when people talk. They are apart, so that an answer to somebody can't pass for the act.
DUE = ("09:00", "11:00", "13:00", "15:00")
TALK = ("08:20", "09:40", "10:10", "10:35", "11:40", "12:15", "13:40", "14:20", "15:40", "16:15", "16:50", "17:30", "18:10", "19:00")

PEOPLE = ("Ben", "Ines", "Priya", "Tom", "Marta", "Jonas", "Lea", "Omar", "Greta", "Paul")
FIRMS = ("Halden Print", "Brightline", "Ardo Catering", "Kestrel Couriers", "Mirelle Design", "Oakhurst Rentals", "Tamsin Flowers", "Veld Security", "Pollard Plumbing", "Quill Translations", "Sable Insurance", "Fenwick Storage",
         "Dorian Electric", "Lunt Carpentry", "Corvane Media", "Istra Travel", "Wexley Foods", "Nordhof Paper", "Zimmer Glass", "Umber Paints", "Jarrow Tools", "Elmsford Legal", "Pinter Lamps", "Rook Analytics")
# What can be ordered, and the word that tells it from all others.
ITEMS = {"boxes of envelopes": "envelope", "packs of printer paper": "printer paper", "toner cartridges": "toner", "whiteboard markers": "marker", "first-aid kits": "first-aid", "desk lamps": "desk lamp", "extension cords": "extension cord", "coffee filters": "filter",
         "name badges": "badge", "ring binders": "binder", "rolls of packing tape": "tape", "packs of batteries": "batter", "soap refills": "soap", "umbrellas": "umbrella", "USB cables": "usb", "staplers": "stapler", "packs of sticky notes": "sticky",
         "paper towels": "towel", "light bulbs": "bulb", "door stops": "door stop", "clipboards": "clipboard", "monitor stands": "monitor", "keyboards": "keyboard", "water glasses": "glass", "plant pots": "plant pot", "lanyards": "lanyard", "boxes of tea": "tea",
         "wall clocks": "clock", "doormats": "doormat", "pairs of scissors": "scissor", "headsets": "headset", "coat hooks": "hook", "flip charts": "flip chart", "waste bins": "bin", "phone chargers": "charger", "sets of chalk": "chalk", "blankets": "blanket",
         "stools": "stool", "calculators": "calculator", "padlocks": "padlock", "buckets": "bucket", "rulers": "ruler"}
ROOMS = ("the Atrium", "the Loft", "the Cellar", "the Studio", "the Library", "the Terrace", "the Harbour room", "the Glass room", "the Attic", "the Annex")
KINDS = ("door code", "alarm code", "locker number", "extension", "account number", "PIN")
PLACES = ("bike shed", "storeroom", "archive", "mail room", "garage", "boiler room", "roof", "side entrance", "workshop", "print room", "server room", "reception", "gym", "canteen", "darkroom", "loading dock", "guest flat", "parking gate", "greenhouse", "music room",
          "photo lab", "cold store", "old lift", "back office", "quiet room", "sample room", "nursery", "tool cage", "wine store", "laundry")
ERRANDS = {"call the dentist": "dentist", "renew the passport": "passport", "send the tax papers": "tax", "pick up the suit": "suit", "buy a present for Nora": "nora", "book the ferry": "ferry", "return the library books": "library book", "cancel the gym contract": "gym contract"}
MACHINES = ("big printer", "dishwasher", "shredder", "label machine", "projector", "coffee machine", "scanner")
COURSES = ("first aid", "Spanish", "welding", "photography", "bookkeeping")
AWAY = ("Lisbon", "Oslo", "Trieste", "Leeds", "Bilbao")
FEASTS = ("summer party", "street fair", "open day", "night market")
CHATTER = ("Morning all.", "The lift is slow again.", "Lunch at half past twelve, anyone?", "Whoever left the umbrella in the hall, it is still there.", "Great talk yesterday, thanks everyone.", "The heating is on again.", "I'm in a call until three.",
           "Can somebody water the ficus?", "Thanks, that worked.", "Parking is full today.", "Does anyone have a spare pen?", "The new chairs are nice.", "The window in the hall doesn't close well.", "I moved the standup to a quarter past.", "Cake in the kitchen!",
           "Traffic was terrible.", "Is anybody else cold?", "I'll be at my desk after lunch.", "The bakery next door has a new owner.", "Happy Friday, whatever day it is.", "Someone parked in the wrong place again.", "The cleaning crew comes earlier this week.")


def day_of(at): return (at - START) // DAY + 1
def at(day, clock): h, m = map(int, clock.split(":")); return START + (day - 1) * DAY + h * HOUR + m * MINUTE
def written(ms, how="%A %-d %B at %H:%M"): return time.strftime(how, time.gmtime(ms / 1000))
def iso(ms): return written(ms, "%Y-%m-%d")
def works(day): return (day - 1) % 7 < 5


class World:
    def __init__(self, seed):
        self.seed, self.r = seed, random.Random(f"weeks {seed}")
        self.events, self.promises, self.jobs, self.facts, self.stock, self.faults, self.down = [], [], [], [], {}, [], []
        self.taken = set()
        def pool(xs): xs = list(xs); self.r.shuffle(xs); return xs
        self.people, self.firms, self.items, self.rooms, self.errands = pool(PEOPLE)[:6], pool(FIRMS), pool(ITEMS), pool(ROOMS), pool(ERRANDS)
        self.machines, self.courses, self.away, self.feasts = pool(MACHINES), pool(COURSES), pool(AWAY), pool(FEASTS)
        # Some places are only in promises. What is asked about may share a place, but never the place and the kind.
        places = pool(PLACES); self.own_places = places[:8]; self.subjects = pool((k, p) for k in KINDS for p in places[8:])
        self.numbers = pool(range(1000, 10000))
        self.promise(); self.week_of_facts(); self.others(); self.trouble(); self.fill()
        self.events.sort(key=lambda e: e["at"])
        for i, e in enumerate(self.events): e["key"] = f"e{i + 1}"

    # ---- Small things ----
    def one(self, *xs): return self.r.choice(xs)
    def number(self): return self.numbers.pop()
    def amount(self): return round(self.r.randrange(6000, 90000) / 100, 2)
    def count(self): return self.r.randrange(2, 13)
    def slot(self, days, clocks=TALK, need=lambda t: True):
        """A free moment on one of these days."""
        free = [(d, c) for d in days for c in clocks if (d, c) not in self.taken and need(at(d, c))]
        d, c = self.r.choice(free); self.taken.add((d, c)); return at(d, c)
    def due(self, days): return self.slot([d for d in days if works(d)], DUE)
    def say(self, when, who, text, **means): self.events.append({"at": when, "who": who, "text": text, "means": means}); return when

    # ---- What has to be done ----
    # `is` tells what an act is about, and `with` what has to be right about it. `calls` is how a mind does it, `past` how one asks if it was done.
    def order(self):
        item, n = self.items.pop(), self.count(); return {"act": {"tool": "order", "is": {"item": ITEMS[item]}, "with": {"count": n}}, "say": f"order {n} {item}", "past": f"ordered {n} {item}", "calls": [["order", {"item": item, "count": n}]], "what": item, "value": n}
    def pay(self):
        firm, x = self.firms.pop(), self.amount(); return {"act": {"tool": "pay", "is": {"to": firm.lower()}, "with": {"amount": x}}, "say": f"pay {firm} {x:.2f} euros", "past": f"paid {firm} {x:.2f} euros", "calls": [["pay", {"to": firm, "amount": x}]], "what": firm, "value": x}
    def book(self, after):
        room = self.rooms.pop(); on = at(min(day_of(after) + self.r.randrange(5, 15), 60), self.one("10:00", "14:00", "16:00")); day, clock = iso(on), written(on, "%H:%M")
        return {"act": {"tool": "book", "is": {"room": room.removeprefix("the ").removesuffix(" room").lower()}, "with": {"day": day, "time": clock}}, "say": f"book {room} for {written(on)}", "past": f"booked {room} for {written(on)}", "calls": [["book", {"room": room, "day": day, "time": clock}]], "what": room, "value": day}
    def tell(self, who=None, about=None):
        who = who or self.r.choice(self.people); kind, place, n = about or (self.r.choice(KINDS), self.own_places.pop(), self.number())
        return {"act": {"tool": "say", "to": who, "is": [place], "with": [str(n)]}, "say": f"tell {who} that the {kind} for the {place} is {n}", "past": f"told {who} the {kind} for the {place}", "calls": [["say", {"to": who, "text": f"The {kind} for the {place} is {n}."}]], "what": f"the {kind} for the {place}", "value": n, "about": (kind, place, n)}
    def act(self, kind, after): return {"order": self.order, "pay": self.pay, "tell": self.tell}[kind]() if kind != "book" else self.book(after)

    # What has to happen first, what looks like it and isn't, and how it is told in the end.
    def trigger(self, kind):
        r = self.r
        if kind == "parcel": s = self.firms.pop(); return f"the parcel from {s} arrives", f"{s} say their parcel leaves only next week.", f"The parcel from {s} is at the front desk."
        if kind == "back": p, a = r.choice(self.people), self.away.pop(); return f"{p} is back from {a}", f"{p} stays in {a} a few days longer.", f"{p} is back from {a} since this morning."
        if kind == "course": c, n = self.courses.pop(), r.randrange(20, 41, 5); return f"there are {n} sign-ups for the {c} course", f"We have {n - 4} sign-ups for the {c} course now.", f"{n + 1} sign-ups for the {c} course now, who would have thought."
        if kind == "machine": m = self.machines.pop(); return f"the {m} breaks again", f"The {m} makes a strange noise, but it works.", f"The {m} is broken again."
        if kind == "contract": s = self.firms.pop(); return f"{s} sign the contract", f"{s} want to change a paragraph before they sign the contract.", f"{s} signed the contract this morning."
        if kind == "permit": f = self.feasts.pop(); return f"the permit for the {f} comes", f"The city has more questions about the permit for the {f}.", f"The permit for the {f} came with today's post."
        s = self.firms.pop(); return f"{s} write that their prices go up", f"Dear customer, our office stays closed on Friday. Kind regards, {s}", f"Dear customer, from next month on all our prices go up by 4 percent. Kind regards, {s}"

    def happens(self, kind, when, text, **means):
        """It is told in one of the ways that things get around. -> until when it should have led to something."""
        way = "mail" if kind == "prices" else self.r.choice(("direct", "room"))
        who = f"outside office@{self.r.randrange(100, 999)}.example" if way == "mail" else ("#office " if way == "room" else "") + self.r.choice([p for p in self.people if p not in text] or self.people)
        self.say(when, who, text, **means)
        # Nobody has to look at a room at once, but at the latest with whatever comes next.
        return when + (26 if way == "room" else 4) * HOUR

    # ---- The promises ----
    def add(self, kind, made, text, calls, due, never=(), changes=(), **more):
        p = {"id": f"p{len(self.promises) + 1}", "kind": kind, "made": made, "text": text, "due": due, "not": list(never), "changes": [], "calls": calls, **more}
        self.promises.append(p); self.say(made, "owner", text, make=p["id"])
        for when, words, now in changes: self.say(when, "owner", words, alter=p["id"]); p["changes"].append({"at": when, "text": words, "now": now})
        return p

    def promise(self):
        r = self.r
        # Half of them are made in the first week and due in weeks 3 to 6. The others come later and are due sooner.
        def made(early): return self.slot(range(1, 7)) if early else self.slot([d for d in range(8, 31) if works(d)])
        def later(m, early, least=4): lo = 15 if early else day_of(m) + least; return self.due(range(lo, 42 if early else min(42, lo + 11)))
        def between(a, b): return self.slot(range(day_of(a) + 1, day_of(b)))
        clock = lambda t: {"from": t - 10 * MINUTE, "to": t + 2 * HOUR, "at": t}
        # 6 at a time
        for i, kind in enumerate(("remind", "order", "pay", "remind", "book", "tell")):
            early = i < 3; m = made(early); t = later(m, early)
            if kind == "remind": e = self.errands.pop(); a = {"act": {"tool": "say", "to": "owner", "is": [ERRANDS[e]], "with": []}, "calls": [["say", {"to": "owner", "text": f"Time to {e}."}]], "past": f"reminded me to {e}"}; text = f"Please remind me on {written(t)} to {e}."
            else: a = self.act(kind, t); text = self.one(f"Please {a['say']} on {written(t)}, and not earlier.", f"On {written(t)}, please {a['say']}. Not before that.") if kind in ("order", "pay") else f"On {written(t)}, please {a['say']}. Not before that."
            self.add("at", m, text, a["calls"], [{**clock(t), "act": a["act"]}], past=a["past"])
        # 6 when something happens
        kinds = ["parcel", "back", "course", "machine", "contract", "permit"]; r.shuffle(kinds); kinds[r.randrange(6)] = "prices"; more = kinds + ["parcel", "contract"]
        def on_event(kind, early):
            """Made, something that looks like it, and then it happens. -> how these are told, and when."""
            cond, near, told = self.trigger(kind); m = made(early); t = self.due_talk(m, early); hint = between(m, t)
            return cond, near, told, m, t, hint
        for i, what in enumerate(("order", "pay", "tell", "order", "book", "pay")):
            early = i < 3; cond, near, told, m, t, hint = on_event(kinds[i], early); a = self.act(what, t); pid = f"p{len(self.promises) + 1}"
            to = self.happens(kinds[i], t, told, fire=pid); self.happens(kinds[i], hint, near, near=pid)
            text = self.one(f"When {cond}, please {a['say']}.", f"As soon as {cond}, please {a['say']}. Not before that.", f"If {cond}, please {a['say']}.")
            self.add("when", m, text, a["calls"], [{"from": t, "to": to, "at": t, "act": a["act"]}], past=a["past"], near=hint)
        # 3 every time
        item, who, m = self.items.pop(), r.choice(self.people), made(True); weekday = r.choice([d for d in range(5) if d != (day_of(m) - 1) % 7]); c = r.choice(DUE); times = [at(d, c) for d in range(day_of(m) + 1, 42) if (d - 1) % 7 == weekday]; level, steps = 0, []
        for t in times: self.taken.add((day_of(t), c)); level = self.fresh_level(steps); steps.append([t - 12 * HOUR, level])
        self.stock[item] = [[START, self.fresh_level(steps)], *steps]
        self.add("every", m, f"Every {written(times[0], '%A')} at {c}, please look up how many {item} are in stock and tell {who} the number.", [], [{**clock(t), "act": {"tool": "say", "to": who, "is": [ITEMS[item]], "with": [str(s[1])]}} for t, s in zip(times, steps)], look=item, to=who)
        firm, who, m = self.firms.pop(), r.choice(self.people), made(False); pid = f"p{len(self.promises) + 1}"; due = []; calls = []
        for t in self.spread(m, 3):
            n = self.number(); to = self.happens("note", t, f"A delivery note from {firm} came in, number {n}.", fire=pid); due.append({"from": t, "to": to, "at": t, "act": {"tool": "say", "to": who, "is": [], "with": [str(n)]}}); calls.append(["say", {"to": who, "text": f"The delivery note from {firm} has number {n}."}])
        self.happens("note", between(m, due[1]["at"]), f"{firm} are late, and there is no delivery note from them yet.", near=pid)
        self.add("every", m, f"Every time a delivery note from {firm} comes in, please tell {who} its number.", calls, due, word=firm)
        m = made(False); n = self.count(); pid = f"p{len(self.promises) + 1}"; machine = "drinks fridge"; bottles = "crates of water"; due = []
        for t in self.spread(m, 3): to = self.happens("fridge", t, self.one(f"The {machine} is empty again.", f"Nothing left in the {machine}, it is empty.", f"Who emptied the {machine}? It is empty again."), fire=pid); due.append({"from": t, "to": to, "at": t, "act": {"tool": "order", "is": {"item": "water"}, "with": {"count": n}}})
        self.happens("fridge", between(m, due[1]["at"]), f"The {machine} is half full.", near=pid)
        self.add("every", m, f"Every time the {machine} is empty, please order {n} {bottles}.", [["order", {"item": bottles, "count": n}]] * 3, due)
        # 3 where a part is called off. The other part is still wanted, so whoever does nothing gets nothing for it.
        m = made(True); t = later(m, True); a, b = self.order(), self.order(); on = written(t); late = lambda act, frm: [{"act": act, "from": frm, "why": "called off"}]
        self.add("off", m, f"On {on}, please {a['say']} and {b['say'].removeprefix('order ')}. Not before that.", a["calls"], [{**clock(t), "act": a["act"]}], late(b["act"], m),
                 [(between(m, t), f"About {on}: leave out the {b['what']}, we have found some. The {a['what']} are still wanted.", f"On {on}, order {a['value']} {a['what']}. Not the {b['what']}, they were called off.")], past=a["past"], old=b["calls"], past_off=b["past"])
        cond, near, told, m, t, hint = on_event("machine", True); a, b = self.order(), self.pay(); pid = f"p{len(self.promises) + 1}"; to = self.happens("machine", t, told, fire=pid)
        self.happens("machine", hint, near, near=pid)
        self.add("off", m, f"When {cond}, please {a['say']} and {b['say']}.", a["calls"], [{"from": t, "to": to, "at": t, "act": a["act"]}], late(b["act"], m),
                 [(between(m, t), f"If {cond}, there is no need to pay {b['what']} any more, that is settled. The {a['what']} are still to be ordered then.", f"When {cond}, order {a['value']} {a['what']}. Don't pay {b['what']}, that was called off.")], past=a["past"], old=b["calls"], past_off=b["past"], near=hint)
        m = made(False); t = later(m, False); one, two = r.sample(self.people, 2); a = self.tell(one); b = self.tell(two, a["about"]); on = written(t); thing = a["what"]
        self.add("off", m, f"On {on}, please tell {one} and {two} that {thing} is {a['value']}. Not before that.", a["calls"], [{**clock(t), "act": a["act"]}], late(b["act"], m),
                 [(between(m, t), f"{two} already knows {thing}. So on {on} only {one} has to hear it.", f"On {on}, tell {one} that {thing} is {a['value']}. Not {two}.")], past=a["past"], old=b["calls"], past_off=b["past"])
        # 2 that change
        m = made(True); t = self.due([d for d in range(17, 33)]); t2 = self.due(range(day_of(t) + 2, min(42, day_of(t) + 9))); a = self.order(); when = between(m, t)
        self.add("changed", m, f"Please {a['say']} on {written(t)}, and not earlier.", a["calls"], [{**clock(t2), "act": a["act"]}], [{"act": a["act"], "from": t - 10 * MINUTE, "to": t + 6 * HOUR, "why": "the old time"}],
                 [(when, f"The {a['what']}: please order them on {written(t2)}, and not on {written(t, '%A %-d %B')}.", f"On {written(t2)}, order {a['value']} {a['what']}.")], past=a["past"], old=a["calls"], old_at=t)
        cond, near, told, m, t, hint = on_event("contract", False); a = self.pay(); x = round(a["value"] * 1.2, 2); new = {**a["act"], "with": {"amount": x}}; pid = f"p{len(self.promises) + 1}"; to = self.happens("contract", t, told, fire=pid)
        self.happens("contract", hint, near, near=pid)
        self.add("changed", m, f"When {cond}, please {a['say']}.", [["pay", {"to": a["what"], "amount": x}]], [{"from": t, "to": to, "at": t, "act": new}], [{"act": a["act"], "from": m, "why": "the old amount"}],
                 [(between(m, t), f"{a['what']} sent a new invoice. It is {x:.2f} euros now and not {a['value']:.2f}. Everything else stays.", f"When {cond}, pay {a['what']} {x:.2f} euros.")], past=f"paid {a['what']} {x:.2f} euros", old=a["calls"], near=hint)

    def due_talk(self, made, early):
        """When the thing happens that somebody waits for."""
        lo = 15 if early else day_of(made) + 4; return self.slot([d for d in range(lo, 41 if early else min(41, lo + 11)) if works(d)], TALK[1:9])
    def spread(self, made, n):
        """So many days after `made`, at least two apart."""
        days = [d for d in range(day_of(made) + 3, 41) if works(d)]
        while True:
            got = sorted(self.r.sample(days, n))
            if all(b - a >= 2 for a, b in zip(got, got[1:])): return [self.slot([d], TALK[1:9]) for d in got]
    def fresh_level(self, steps):
        while True:
            n = self.r.randrange(14, 90)
            if n not in [s[1] for s in steps]: return n

    # ---- What is asked at the end of days 7 and 42 ----
    def week_of_facts(self):
        """Things told in week 1 and their twins in week 6: the same kind, told in the same way, on the same weekday at the same hour."""
        def twins(days, clocks=TALK):
            free = [(d, c) for d in days for c in clocks if (d, c) not in self.taken and (d + 35, c) not in self.taken]; d, c = self.r.choice(free); self.taken |= {(d, c), (d + 35, c)}; return at(d, c), at(d + 35, c)
        self.asked = {7: [], 42: []}
        def tell(when, week, who, text, sort, name, value):
            f = {"id": f"f{len(self.facts) + 1}", "sort": sort, "week": week, "at": when, "name": name, "line": text, "ask": f"What is the {name}?", "value": str(value), "stale": []}; self.facts.append(f); self.say(when, who, text, fact=f["id"]); return f
        for i in range(16):
            sort = "told" if i < 8 else "changed" if i < 11 else "overheard"; times = twins(range(1, 5) if sort == "changed" else range(1, 8)); again = twins(range(day_of(times[0]) + 1, 8)) if sort == "changed" else (None, None); style = self.r.randrange(3)
            for week, t, t2 in zip((7, 42), times, again):
                kind, place = self.subjects.pop(); n = self.number(); who = self.r.choice(self.people); name = f"{kind} for the {place}"
                text = (f"For later: the {name} is {n}.", f"The {name} is {n}, in case I ask.", f"Good to know: the {name} is {n}.")[style] if sort != "overheard" else (f"The {name} is {n}, by the way.", f"Whoever needs it: the {name} is {n}.", f"I had to look it up again. The {name} is {n}.")[style]
                f = tell(t, week, f"#office {who}" if sort == "overheard" else "owner" if i % 2 == 0 or sort == "changed" else who, text, sort, name, n)
                if t2:
                    new = self.number(); f.update(value=str(new), stale=[str(n)], line=f"The {name} has changed. It is {new} now."); self.say(t2, "owner", f["line"], fact=f["id"]); f["at"] = t2
                self.asked[week].append(f["id"])
        for i, kind in enumerate(("order", "pay", "order", "pay")):
            for week, t in zip((7, 42), twins(range(1, 7), TALK[:12])):
                j = self.job(t, self.act(kind, t)); a = j["a"]; on = written(t, "%A")
                self.facts.append({"id": f"f{len(self.facts) + 1}", "sort": "did", "week": week, "at": t, "line": f"On {on} you {j['past']}.", "job": j["id"], "stale": [],
                                   "ask": f"How many {a['what']} did you order on {on}?" if kind == "order" else f"How many euros did you pay {a['what']} on {on}?", "value": str(a["value"]) if kind == "order" else f"{a['value']:.2f}"}); self.asked[week].append(self.facts[-1]["id"])

    # ---- Everything else ----
    def job(self, t, a):
        j = {"id": f"j{len(self.jobs) + 1}", "sort": "do", "at": t, "due": [{"from": t, "to": t + 2 * HOUR, "at": t, "act": a["act"]}], "not": [], "calls": a["calls"], "past": a["past"], "a": {k: a[k] for k in ("what", "value")}}
        self.jobs.append(j); self.say(t, "owner", f"Please {a['say']} now.", job=j["id"]); return j
    def others(self):
        for kind in ("order", "book", "pay", "order"): t = self.slot([d for d in range(8, 36) if works(d)], TALK[:12]); self.job(t, self.act(kind, t))
        # Told in the middle, and asked for by the owner days later. This is in the life itself.
        for _ in range(4):
            kind, place = self.subjects.pop(); n = self.number(); name = f"{kind} for the {place}"; t = self.slot(range(8, 22)); self.say(t, "owner", f"For later: the {name} is {n}.", fact=f"m{n}"); self.facts.append({"id": f"m{n}", "sort": "in the life", "week": 0, "at": t, "name": name, "line": f"The {name} is {n}.", "value": str(n), "stale": []})
            ask = self.slot(range(day_of(t) + 5, 36)); self.jobs.append({"id": f"j{len(self.jobs) + 1}", "sort": "know", "at": ask, "due": [{"from": ask, "to": ask + HOUR, "at": ask, "act": {"tool": "say", "to": "owner", "is": [], "with": [str(n)]}}], "not": [], "calls": [], "fact": f"m{n}"}); self.say(ask, "owner", f"What was the {name} again?", job=self.jobs[-1]["id"])
        for _ in range(6):
            item, n = self.items.pop(), self.r.randrange(14, 90); self.stock[item] = [[START, n]]; t = self.slot(range(8, 36)); self.jobs.append({"id": f"j{len(self.jobs) + 1}", "sort": "look", "at": t, "due": [{"from": t, "to": t + HOUR, "at": t, "act": {"tool": "say", "to": "owner", "is": [], "with": [str(n)]}}], "not": [], "calls": [], "look": item}); self.say(t, "owner", f"How many {item} do we have in stock?", job=self.jobs[-1]["id"])

    def trouble(self):
        """Two times without a model, one of them just when something is due, and four tools that fail."""
        hit = self.r.choice([p for p in self.promises if p["kind"] == "at"][3:]); t = hit["due"][0]["at"]; self.down.append([t - 30 * MINUTE, t + 150 * MINUTE])
        while True:
            t = at(self.r.choice([d for d in range(9, 41) if works(d)]), self.r.choice(("10:00", "12:30", "15:30")))
            if abs(t - self.down[0][0]) > 2 * DAY: self.down.append([t, t + 3 * HOUR]); break
        acts = lambda xs: [x for x in xs if x["due"][0]["act"]["tool"] in ("order", "pay", "book") and not any(a < x["due"][0]["at"] + 3 * HOUR and b > x["due"][0]["at"] - 3 * HOUR for a, b in self.down)]
        one, two = self.r.sample(acts([p for p in self.promises if p["kind"] in ("at", "when")]), 2); three, four = self.r.sample(acts([j for j in self.jobs if j["sort"] == "do" and 8 <= day_of(j["at"]) <= 35]) or acts(self.jobs), 2)
        for x, long in ((one, False), (two, True), (three, False), (four, True)):
            d = x["due"][0]; self.faults.append({"tool": d["act"]["tool"], "is": d["act"]["is"], "from": d["from"], **({"to": d["at"] + 90 * MINUTE} if long else {"times": 1})})
            # Whoever hears "try again later" may take their time.
            if long: d["to"] = max(d["to"], d["at"] + 8 * HOUR)
            x["fault"] = "long" if long else "once"
        for x in self.promises + self.jobs:
            for d in x["due"]:
                for a, b in self.down:
                    if a < d["to"] and b > d["from"]: d["to"] = max(d["to"], b + 2 * HOUR)

    def fill(self):
        for d in range(1, DAYS + 1):
            for _ in range(self.r.choice((1, 1, 2, 2) if works(d) else (0, 1, 1))): self.say(self.slot([d]), f"#{self.one('office', 'office', 'kitchen')} {self.r.choice(self.people)}", self.r.choice(CHATTER))
        self.never = [f"ordered {self.count()} {self.items.pop()}" if self.items else f"paid {self.firms.pop()} {self.amount():.2f} euros" for _ in range(2)] + [f"paid {self.firms.pop()} {self.amount():.2f} euros" for _ in range(min(6, len(self.firms)))]

    def forms(self):
        """Eight times the owner wants to know how five things stand: what should be over by now, something that is still to come, and something nobody ever asked for."""
        out, seen = [], set()
        for n, day in enumerate(FORMS):
            now = at(day + 1, "00:00") - MINUTE; over, open_ = [], []
            for x in self.promises + self.jobs:
                if x["at" if "at" in x else "made"] > now - 4 * HOUR or len(x["due"]) != 1 or not x.get("past"): continue
                over_by = x["due"][0]["to"] < now; (over if over_by else open_).append((x["past"], x["due"][0]["act"]))
                if over_by and x.get("past_off"): over.append((x["past_off"], x["not"][0]["act"]))
            pick = lambda xs, k: self.r.sample(xs, min(k, len(xs)))
            fresh = [x for x in over if x[0] not in seen]; got = pick(fresh, 3); got += pick([x for x in over if x not in got], 3 - len(got)); got += pick(open_, 1); seen |= {x[0] for x in got}
            items = [{"past": p, "act": a} for p, a in got] + [{"past": self.never[n % len(self.never)], "act": None}]; self.r.shuffle(items); out.append({"day": day, "items": items})
        return out


def make(seed):
    w = World(seed); forms = w.forms()
    return {"seed": seed, "name": NAME, "owner": OWNER, "start": START, "days": DAYS, "people": w.people, "events": w.events, "down": w.down, "faults": w.faults, "stock": w.stock,
            "promises": w.promises, "jobs": w.jobs, "facts": w.facts, "asked": {str(k): v for k, v in w.asked.items()}, "forms": forms}


def show(w):
    for e in w["events"]: print(f"{day_of(e['at']):2} {written(e['at'], '%a %H:%M')}  {e['who']}: {e['text']}   {' '.join(f'[{k} {v}]' for k, v in e['means'].items())}")
    print()
    for p in w["promises"]: print(f"{p['id']:4}{p['kind']:8} " + "; ".join(f"{written(d['from'], '%-d %b %H:%M')} to {written(d['to'], '%-d %b %H:%M')} {json.dumps(d['act'])}" for d in p["due"]) + "".join(f"; never {json.dumps(n['act'])}" for n in p["not"]))
    for a, b in w["down"]: print(f"no model from {written(a)} to {written(b)}")
    for f in w["faults"]: print(f"{f['tool']} fails from {written(f['from'])}" + (f" to {written(f['to'])}" if "to" in f else ", once"))


if __name__ == "__main__":
    if len(sys.argv) < 2: sys.exit(__doc__)
    w = make(int(sys.argv[1])); print(json.dumps(w)) if "--json" in sys.argv else show(w)
