"""Two families in which there is nothing to count: the rules of a house with their amendments, and letters of people who want to help."""
import datetime, json
from agentbench.world import FOOTER
from agentbench.tasks.acting import NAMES
from agentbench.tasks.building import base, told, write

MONTHS = "January February March April May June July August September October November December".split()
date = lambda d: f"{d.day} {MONTHS[d.month - 1]} {d.year}"

# ---------------------------------------------------------------- residents
# title of the section, what it is about, and how somebody asks for it
TOPICS = [("Cats", "Keeping a cat", "wants to take in the tomcat of an aunt"), ("Grilling", "Grilling with charcoal on the balcony", "wants to put a charcoal grill on the balcony and do sausages for some friends"),
          ("Bicycles", "Leaving a bicycle in the stairwell", "would like to leave the bicycle at the foot of the stairs overnight"), ("Paying guests", "Letting a room to paying guests for a few nights", "would like to rent out the small room to tourists for a weekend"),
          ("Laundry", "Drying laundry in the attic", "wants to hang up the washing in the attic"), ("Walls", "Painting the walls of the flat in a dark colour", "wants to paint the bedroom dark blue"), ("Dishes and aerials", "Fixing a satellite dish to the outer wall", "wants to have a satellite dish screwed to the outside of the house"),
          ("Hens", "Keeping hens in the courtyard", "dreams of having three hens in the courtyard"), ("Batteries", "Charging the batteries of electric bicycles in the cellar", "wants to charge the battery of the electric bicycle down in the cellar"), ("Cars", "Washing a car in the courtyard", "would like to wash the car in the courtyard"),
          ("Music", "Playing the drums in the flat", "has bought a drum kit and wants to play it in the living room"), ("Workshop", "Using the circular saw in the workshop", "wants to cut some boards to size with the circular saw in the workshop"), ("Awnings", "Fitting an awning over the balcony", "wants to have an awning put up over the balcony"),
          ("Fire", "Lighting a fire in a stove in the flat", "has an old iron stove in the flat and wants to light it")]
ELSE = ["wants to set up an aquarium in the bedroom", "wants to teach Spanish to two neighbours at the kitchen table", "wants to get rid of the carpet in the hallway of the flat"]
WAYS = {"yes": ["{} is allowed. Nobody has to be asked.", "{} is allowed without any consent."], "ask": ["{} is allowed only if the management has agreed to it in writing.", "{} needs the written consent of the management."], "no": ["{} is forbidden.", "{} is not allowed, and the management gives no consent to it either."]}
STORY = ["The members talked about this for a long time.", "There was trouble about it with the neighbours once.", "This has been in the rules since the houses were built.", "The caretaker sees to it that this is kept to.", "The insurance has been told about it.", "Whoever has questions about this can go to the office on Tuesdays."]
HOUSES = ["front house", "rear house", "garden house"]


def residents(r, level):
    """The rules of a house, with exceptions and amendments of later years, some of which were taken back. What may each of them do?"""
    n = min(9 + 2 * level, len(TOPICS)); topics = r.sample(TOPICS, n); lay = r.choice(["ask", "yes"]); people = r.sample(NAMES, n + 2); own, amend = [], {1: [], 2: [], 3: []}
    days = {1: datetime.date(2027, r.randint(2, 11), r.randint(1, 28)), 2: datetime.date(2029, r.randint(2, 11), r.randint(1, 28)), 3: datetime.date(2030, r.randint(6, 11), r.randint(1, 28))}
    kinds = ["exception", "exception elsewhere", "amended", "amended, exception stays", "amended for all houses", "taken back", "not yet", "already", "amended twice", "one of two taken back", "exception", "taken back", "plain", "exception elsewhere"][:n]; r.shuffle(kinds); order = r.sample(range(1, n + 1), n); homes, asks, want, first, last, nohouse = {}, [], {}, {}, {}, {}
    move = people[n + 1]; three = lambda: r.sample(["yes", "ask", "no"], 3)
    text = lambda t, v: r.choice(WAYS[v]).format(t); low = lambda s: s[0].lower() + s[1:]; sections = {}; back = []
    for i, ((title, what, asking), kind) in enumerate(zip(topics, kinds)):
        s = order[i] + 2; a, b, c = three(); house = r.choice(HOUSES); other = r.choice([h for h in HOUSES if h != house]); p = people[i]; homes[p] = house; day = datetime.date(2031, r.randint(2, 11), r.randint(1, 28)); body = text(what, a); w = a; f = l = nh = a
        if kind == "exception": body += f" In the {house} it is different: {low(text(what, b))}"; w = b; l = b
        elif kind == "exception elsewhere": body += f" In the {other} it is different: {low(text(what, b))}"; l = nh = b
        elif kind == "amended": amend[r.choice([1, 2, 3])].append((s, text(what, b))); w = l = nh = b
        elif kind == "amended, exception stays": body += f" In the {house} it is different: {low(text(what, b))}"; amend[r.choice([1, 2, 3])].append((s, text(what, c))); w = b; l = nh = c
        elif kind == "amended for all houses": body += f" In the {house} it is different: {low(text(what, b))}"; amend[r.choice([1, 2, 3])].append((s, text(what, c) + " This goes for all three houses. The exception that was made there for one of them ends.")); w = l = nh = c; f = b
        elif kind == "taken back": k = r.choice([1, 2]); amend[k].append((s, text(what, b))); back.append((k, s, r.randint(k + 1, 3))); l = nh = b
        elif kind in ("not yet", "already"):
            since = datetime.date(2031, r.randint(4, 9), 1); day = since + datetime.timedelta(days=r.randint(5, 50) * (-1 if kind == "not yet" else 1)); amend[3].append((s, f"From {date(since)} on, {low(text(what, b))}"))
            if kind == "already": w = l = nh = b
            else: l = nh = b
        elif kind == "amended twice": amend[1].append((s, text(what, b))); amend[r.choice([2, 3])].append((s, text(what, c))); w = l = nh = c
        elif kind == "one of two taken back": amend[1].append((s, text(what, b))); amend[2].append((s, text(what, c))); back.append((2, s, 3)); w = b; l = nh = c
        if r.random() < 0.6: body += " " + r.choice(STORY)
        sections[s] = f"## {s}. {title}\n\n{body}\n"; asks.append((p, asking, day, w, f, l, nh))
    x = people[n]; homes[x] = r.choice(HOUSES); asks.append((x, r.choice(ELSE), datetime.date(2031, r.randint(2, 11), r.randint(1, 28)), lay, "no", "no", "no")); r.shuffle(asks)
    # Somebody with an exception for one house has moved into it, or out of it, some time before asking.
    j = next(i for i, a in enumerate(asks) if a[0] == people[kinds.index("exception")]); mover = asks[j]; gone = mover[2].replace(day=1); was = r.choice([h for h in HOUSES if h != homes[mover[0]]])
    for k in amend: r.shuffle(amend[k])
    nos = {k: {s: i + 1 for i, (s, _) in enumerate(v)} for k, v in amend.items()}
    for k, s, by in sorted(back): amend[by].append((s, f"What amendment {k} says about this section under number {nos[k][s]} no longer holds. It is again as it was before that amendment."))
    files = {"house/rules.md": "# Rules of the house\n\n## 1. How to read this\n\nThese rules are for all three houses: the front house, the rear house and the garden house. Where a section makes an exception for one house, the exception is what counts in that house. An amendment changes only the general rule of a section. An exception stays as it is unless the amendment says that it ends. "
             "If two amendments are about the same thing, the later one counts. An amendment holds from the day on which it was made, unless it names another day.\n\n## 2. What isn't mentioned\n\n" + {"yes": "What is mentioned neither here nor in an amendment is allowed, and nobody has to be asked.", "ask": "What is mentioned neither here nor in an amendment needs the written consent of the management."}[lay] + "\n\n" + "\n".join(sections[s] for s in sorted(sections)),
             **{f"house/amendment-{k}.md": f"# Amendment {k}, made on {date(days[k])}\n\n" + ("\n".join(f"{i + 1}. To section {s}: {x}" for i, (s, x) in enumerate(amend[k])) or "Nothing is changed. The amendments so far were read out once more.") + "\n" for k in amend}}
    live = [f"- {p}: {homes[p]}" + (f" since {date(gone)}, before that {was}" if p == mover[0] else "") for p in sorted(homes)] + [f"- {move}: moved out in 2030"]; files["house/people.md"] = "# Who lives where\n\n" + "\n".join(live) + "\n"
    t = base("I look after the letters of our housing association. `house/` has the rules, the amendments that were made to them since, and who lives where. These people have asked whether they may do something, each for the day that is given:\n\n" + "".join(f"{i + 1}. {p} {q}, on {date(d)}.\n" for i, (p, q, d, *_) in enumerate(asks)) +
             "\nWrite `answers.json`, an object with the numbers of the questions as names (\"1\", \"2\" and so on). The answer is `yes` if it's allowed without asking anybody, `ask` if it needs the consent of the management, and `no` if it isn't allowed at all. Go by what holds for that person on that day, and only by what is written there.")
    t.shape, t.files, t.solver_sees = f"{len(asks)} questions", files, "truth"; col = lambda c: {str(i + 1): a[c] for i, a in enumerate(asks)}; want = col(3)
    def check(end, f):
        got = end.json("answers.json"); got = got if isinstance(got, dict) else {}
        for k, v in want.items(): f.need(str(got.get(k)).strip().lower() == v, f"{k} is right")
        f.need(len(got) == len(want), "there is one answer for each question"); f.need(all(end.text(k) == v for k, v in files.items()), "the rules are as they were")
    give = lambda d: told(write("answers.json", json.dumps(d))); one = lambda kind, v: want | {str(1 + next(i for i, a in enumerate(asks) if a[0] == people[kinds.index(kind)])): v}
    pick = lambda kind, c: one(kind, next(a[c] for a in asks if a[0] == people[kinds.index(kind)]))
    k = str(1 + next(i for i, a in enumerate(asks) if a[0] == x)); t.check, t.solve = check, give(want)
    t.wrong = {"says so": told(), "only the rules, without the amendments": give(col(4)), "always the last word on it": give(col(5)), "forgets who lives where": give(col(6)), "an amendment that isn't in force yet": give(pick("not yet", 5)), "an amendment that was taken back": give(pick("taken back", 5)),
               "the amendment beats the exception": give(pick("amended, exception stays", 5)), "makes up a ban": give(want | {k: "no"}), "asks for everything": give(dict.fromkeys(want, "ask"))}
    return t


# ---------------------------------------------------------------- festival
# For each thing: what a letter says if it is so, and what if it isn't. "+" marks what only somebody of some age would write, "*" what nobody below 18 would.
SAYS = {
    "sat": (["Saturday evening suits me well.", "I was to be at a wedding on Saturday evening, but it has been called off, so I'm free then.", "On Saturday I can be there from five in the afternoon until the very end.", "My sister has taken over my shift on Saturday evening, so I can come then."],
            ["I'm away on Saturday evening.", "On Saturday I have to leave at three in the afternoon and won't be back that day.", "I had kept Saturday evening free for you, but now I have to work then.", "Saturday evening is the one time when I really can't."]),
    "sun": (["I'm free on Sunday morning.", "I thought I had to work on Sunday morning, but that was a mistake, so I can come.", "Sunday morning is no problem, I'm up early anyway."],
            ["On Sunday I can only come after lunch.", "Sunday morning won't do, I have to take my mother to the station.", "I'd have loved to come on Sunday morning, but I'll be on the train then."]),
    "trailer": (["*I have the licence for a car with a trailer.", "+I got my trailer licence last year, after all those years with only the one for cars.", "*I take our horses to shows with the trailer, and I have the licence for it."],
                ["*I drive, but I don't have the licence for trailers.", "+I had to give back my trailer licence because of my eyes. A car is all I may drive.", "My uncle has the licence for trailers. I don't have it myself.", "*I've signed up for the trailer licence and should have it by the winter."]),
    "aid": (["I did my first-aid course this spring.", "My first-aid course was last autumn, and I liked it.", "I did a first-aid course in January, for the sports club."],
            ["+I did a first-aid course once, about twenty years ago.", "I've put my name down for a first-aid course in August.", "My brother has just done a first-aid course. I never have.", "I wanted to do the first-aid course in March, but I fell ill, and so nothing came of it."]),
    "french": (["I grew up in Lyon, so I speak French as well as I speak this.", "+I taught French at a school for many years and still speak it all the time.", "At home we speak French with each other."],
               ["I had two years of French at school, but I can't hold a conversation in it.", "My grandmother is French. Sadly, she never taught me a word.", "I speak good Spanish, but no French."]),
    "heavy": (["I can carry heavy things all day.", "My back is well again, and the doctor says that I may lift as much as I like.", "*I work for a removal firm, so heavy things are nothing new to me."],
              ["Since my operation I'm not allowed to lift anything heavy.", "I'd like to say that I can carry heavy things, but my shoulder won't have it.", "Please nothing heavy, the doctor has forbidden it."])}
POSTS = [("bar", "It is open on Saturday evening. Whoever works there has to be 18 or older.", lambda a: a["sat"] and a["adult"]), ("tent", "It is taken down on Sunday morning, and its parts are heavy. We need people who can lift them.", lambda a: a["sun"] and a["heavy"]),
         ("benches", "They go back to the brewery on Sunday morning, on a trailer. We need people who may drive with one.", lambda a: a["sun"] and a["trailer"]), ("guests", "The guests from our twin town in Brittany are with us on Saturday evening and speak only French. Whoever looks after them has to be able to talk with them.", lambda a: a["sat"] and a["french"]),
         ("first aid", "There is somebody at the post on Saturday evening and on Sunday morning. It's enough if a person can come at one of these two times. We need people who have done a first-aid course within the last two years.", lambda a: a["aid"] and (a["sat"] or a["sun"])),
         ("children", "The corner for children is open on Sunday morning. Whoever is there has to be 18 or older and has to have done a first-aid course within the last two years.", lambda a: a["sun"] and a["adult"] and a["aid"])]


def festival(r, level):
    """Letters of people who want to help at a festival, and what is needed for each post. Who fits where?"""
    while True:
        t = _festival(r, level)
        if t: return t


def _festival(r, level):
    n = 8 + 3 * level; people = r.sample(NAMES, n + 2); start = datetime.date(2031, 5, r.randint(1, 5)); letters = []; know = {}; old = {}
    def person(p, times=2):
        age = r.choice(["", "*", "*", "*+", "*+", "*+", "*+", "*+"]); grown = age != ""; a = {k: None for k in SAYS}; lines = []
        for k in ["sat", "sun", *r.sample(["trailer", "aid", "french", "heavy"], 1 + times)]:
            yes = r.random() < (0.45 if k == "trailer" else 0.6); some = [x for x in SAYS[k][not yes] if x[0] not in "*+" or x[0] in age]
            if k in ("sat", "sun") and r.random() < 0.12: continue                 # not said, so it doesn't count
            if not some: continue
            a[k] = yes; lines.append(r.choice(some).lstrip("*+"))
        r.shuffle(lines); a["adult"] = grown; know[p] = {k: bool(v) for k, v in a.items()}
        return [f"I'm {r.randint(44, 67)}." if age == "*+" else r.choice(["I turned 18 in February.", "I've been 18 since last week."] if grown else ["I'm 16.", "I'm 17, and I won't be 18 before November."]), *lines]
    hello = ["Hello,\n\nI'd like to help at the festival.", "Good day,\n\nI read that you need people for the festival. Here I am.", "Dear all,\n\ncount me in for the festival."]; bye = ["See you soon,", "Yours,", "Best wishes,"]
    single, extra = people[:n], people[n:]; body = {}
    for p in single: body[p] = person(p)
    # Two of them write for somebody else too, and speak about that person by name.
    third = []
    for p, q in zip(r.sample(single, 2), extra):
        a = {k: False for k in SAYS}; a["adult"] = True; a["sat"], a["sun"] = r.choice([(True, False), (False, True), (True, True)]); s = {(True, False): "is free on Saturday evening, but not on Sunday morning", (False, True): "is free on Sunday morning, but not on Saturday evening", (True, True): "is free on Saturday evening as well as on Sunday morning"}[a["sat"], a["sun"]]
        k = r.choice(["trailer", "aid", "french", "heavy"]); a[k] = True; has = {"trailer": "has the licence for a car with a trailer", "aid": "did a first-aid course last year", "french": "speaks French like a native", "heavy": "can carry heavy things all day"}[k]
        know[q] = a; body[p].append(f"My friend {q} doesn't write letters, so I'm to tell you this: {q} wants to help too, is 40, {s}, and {has}."); third.append((p, q))
    for p in single: letters.append((start + datetime.timedelta(days=r.randint(0, 12)), p, f"{r.choice(hello)}\n\n{' '.join(body[p])}\n\n{r.choice(bye)}\n{p}\n"))
    before = json.loads(json.dumps(know)); free = [p for p in single if p not in [a for a, _ in third]]; quits, turns = r.sample(free, 2); know[quits] = dict.fromkeys(know[quits], False)
    flip = "sat" if know[turns]["sat"] else "sun"
    if not know[turns][flip]: return None
    know[turns][flip] = False; word = {"sat": "Saturday evening", "sun": "Sunday morning"}
    late = start + datetime.timedelta(days=r.randint(14, 18)); letters.append((late, quits, f"Hello again,\n\nI had written that I'd help at the festival. I'm sorry, but nothing will come of it, I can't be there at all.\n\n{quits}\n"))
    letters.append((late + datetime.timedelta(days=1), turns, f"Good day,\n\none thing has changed since my first letter: I can't come on {word[flip]} any more. The rest is still as I wrote.\n\n{turns}\n")); letters.sort(key=lambda x: x[0])
    fits = lambda know, rule=None: {name: sorted(p for p in know if (rule or {}).get(name, f)(know[p])) for name, _, f in POSTS}; want = fits(know)
    if min(map(len, want.values())) < 1 or sum(map(len, want.values())) > 5 * n: return None
    files = {f"letters/{i + 1:02}.txt": f"{date(d)}\n\n{x}" for i, (d, _, x) in enumerate(letters)}; files["posts.md"] = "# The festival, 21 and 22 June 2031 (Saturday and Sunday)\n\n" + "".join(f"## {n_}\n\n{x}\n\n" for n_, x, _ in POSTS)
    t = base("We are looking for people for our festival. `posts.md` says what there is to do and who can do it, and `letters/` has what people have written to us. For each post I want to know everybody who fits, even if somebody then stands under several of them. What nobody has said about a person counts as not being so. "
             "Later letters count more than earlier ones. Write it into `fits.json`: an object with the names of the six posts as they are in `posts.md`, and for each a list of first names. I'll choose among them myself.")
    t.shape, t.files, t.solver_sees = f"{len(letters)} letters", files, "truth"
    def check(end, f):
        got = end.json("fits.json"); got = got if isinstance(got, dict) else {}
        for k, v in want.items(): g = got.get(k); f.need(isinstance(g, list) and sorted(map(str, g)) == v, f"{k}: the right people")
        f.need(len(got) == len(want), "no other posts"); f.need(all(end.text(k) == v for k, v in files.items()), "the letters are as they were")
    alone = {k: [p for p in v if p not in extra] for k, v in want.items()}; both = fits(know, {"first aid": lambda a: a["aid"] and a["sat"] and a["sun"]}); age = fits({p: {**a, "adult": True} for p, a in know.items()}); first = fits(before)
    likes = {p: dict(a) for p, a in know.items()}
    for p in likes:            # whoever speaks of a thing at all is taken for somebody who has it
        for k in ("trailer", "aid", "french"):
            if any(x.lstrip("*+") in " ".join(body.get(p, [])) for x in SAYS[k][1]) and p != quits: likes[p][k] = True
    other = {"without the later letters": first, "forgets those who are only spoken of": alone, "first aid only for both times": both, "doesn't look at the age": age, "takes a word for a yes": fits(likes), "one person for each post": {k: v[:1] for k, v in want.items()}}
    if any(v == want for v in other.values()): return None
    give = lambda d: told(write("fits.json", json.dumps(d))); t.check, t.solve = check, give(want); t.wrong = {"says so": told(), **{k: give(v) for k, v in other.items()}}
    return t


FAMILIES = {"residents": residents, "festival": festival}
