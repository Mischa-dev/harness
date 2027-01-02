"""Everyday life for the histories of `second_dev`: small talk, errands, and the long results of tools."""

PEOPLE = "Agneta Bogumil Cosima Dagny Ekkehard Faustine Gisbert Hjalmar Isaura Jokum Klothilde Lavinia Mechthild Nepomuk Odalys Perpetua Queenie Rosalba Sunniva Thekla".split()
STREETS = "Tanner Row,Old Quay,Larch Lane,Mill Brow,Station Parade,Chapel Hill,Weir Street,Priory Gate,Lime Walk,Cutler's Yard".split(",")
FOOD = "lentil soup,a cheese toastie,leftover curry,rye bread with egg,noodles,a baked potato,rice and beans,mushroom pie,pancakes,tomato salad".split(",")
SKY = "drizzle all morning,bright and cold,fog until ten,a stiff wind from the west,warm for once,sleet,a proper downpour,high cloud,clear skies,thunder in the distance".split(",")
THINGS = "envelopes,light bulbs,printer paper,hand soap,batteries,bin bags,tea,oat milk,sticky tape,paper towels,marker pens,coffee filters".split(",")
TOPICS = "how to descale a kettle,why hinges squeak,the history of the bus lane,what moths eat,how to fold a fitted sheet,why bread goes stale,where swifts sleep,how zips are made".split(",")
STATES = "delivered,on its way,held at the depot,signed for,handed to a neighbour,out for delivery".split(",")
SHOWS = "a film about a lighthouse,the quiz,a documentary on eels,an old western,the skating,a cooking contest,the news twice".split(",")


def small_talk(c):
    p, food, sky, thing = c.pick(PEOPLE), c.pick(FOOD), c.pick(SKY), c.pick(THINGS)
    return c.pick([
        (f"It's {sky} here. I'll have {food} for lunch.", "Enjoy it. Nothing is urgent before then."),
        (f"We are out of {thing} again.", f"I'll put {thing} on the shopping list."),
        (f"{p} sends regards, by the way.", "That's kind. I'll say hello back when we next write."),
        (f"I watched {c.pick(SHOWS)} last night and slept badly.", "Then let's keep today light."),
        (f"{p} brought {food} for everyone. Far too much of it.", "A good problem to have."),
        (f"My phone was at {c.n(2, 9)} percent all morning.", "The charger should be in the top drawer."),
        (f"There's a queue at the post office on {c.pick(STREETS)} again.", "It is usually shorter after three."),
        (f"I walked to work. {sky.capitalize()}, but I liked it.", "Good. How are the shoes holding up?"),
        (f"Remind me to laugh about {p}'s hat some day.", "I'll leave that one to you."),
        ("Nothing special today. Just checking that you're there.", "I'm here. All quiet."),
        (f"The lift is stuck again, so {p} carried everything up.", "Let me know if somebody should ring the caretaker."),
        (f"Is it me, or does the kitchen smell of {food.split()[-1]}?", "I can't smell it, but I believe you."),
    ])


def table(c, title, head, row, low, high):
    return title + "\n" + head + "\n" + "\n".join(row(i) for i in range(c.n(low, high)))


def parcels(c):
    return ("parcels", {"since": "yesterday"}, table(c, "Parcels", "number        to                 state", lambda i: f"PX{c.n(10_000_000, 99_999_999)}    {c.pick(STREETS):18} {c.pick(STATES)}", 4, 26))


def readings(c):
    return ("meter", {"what": c.pick(["heating", "water", "power"])}, table(c, "Readings", "hour   flow   back   use", lambda i: f"{i % 24:02}h    {c.n(38, 71)}.{c.n(0, 9)}   {c.n(22, 37)}.{c.n(0, 9)}   {c.n(0, 3)}.{c.n(100, 999)}", 12, 48))


def mails(c):
    line = lambda i: f"- {c.pick(PEOPLE)}: " + c.pick([f"newsletter, {c.pick(TOPICS)}", f"offer on {c.pick(THINGS)}", "out of office, back next week", f"photos of {c.pick(FOOD)}", f"thanks for the {c.pick(THINGS)}", "a chain letter, ignored"])
    return ("inbox", {"unread": "yes"}, table(c, "Unread, nothing that needs an answer:", "", line, 3, 18))


def article(c):
    p = lambda: c.pick(["Most people get this wrong the first time.", f"{c.pick(PEOPLE)} of the local museum has a theory.", "It takes longer than you would think.", "Vinegar helps, and so does patience.", "In the past this was done by hand.",
                        "Nobody has measured it properly.", "There are two schools of thought, and they don't speak to each other.", "The cheap version works just as well.", f"One reader swears by {c.pick(THINGS)}.", "In winter it is worse.", "Old books say the opposite."])
    return ("read_page", {"about": (t := c.pick(TOPICS))}, f"{t.capitalize()}\n\n" + "\n".join(" ".join(p() for _ in range(c.n(3, 6))) for _ in range(c.n(3, 14))))


def filler(c, at):
    """One small thing that happens. Yields (seconds since the last, event)."""
    roll = c.n(1, 100)
    if roll <= 46:
        said, answer = small_talk(c)
        yield 0, {"who": "owner", "text": said}
        yield c.n(6, 40), {"who": "agent", "text": answer}
    elif roll <= 56:
        p = c.pick(PEOPLE)
        yield 0, {"who": p, "text": c.pick([f"Has anyone seen my umbrella? I left it near {c.pick(STREETS)}.", f"I can bring {c.pick(FOOD)} tomorrow.", f"The {c.pick(THINGS)} are in the cupboard now.", "Sorry, wrong chat.", f"It's {c.pick(SKY)} on {c.pick(STREETS)}.", "Running ten minutes late, start without me."])}
    else:
        name, args, result = c.pick([parcels, readings, mails, article, article, readings])(c)
        ask, sum_up = {"parcels": ("Anything on the parcels?", "Nothing that needs you."), "meter": ("Are the meters behaving?", "All in the usual range."), "inbox": ("What's in the inbox?", "Nothing that needs an answer."),
                       "read_page": ("Find me something to read with my coffee.", "Here is one. The short version: patience, and vinegar.")}[name]
        yield 0, {"who": "owner", "text": ask}
        yield c.n(3, 9), {"who": "agent", "tool": name, "args": args, "result": result}
        yield c.n(5, 20), {"who": "agent", "text": sum_up}
