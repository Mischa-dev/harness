"""Everyday life for the histories of `second_final`. Sealed together with them."""

NAMES = "Ambrosia Balthild Corentin Drusilla Eberhard Fiammetta Gontran Hedvika Ildefons Jacinda Kasimira Ludovic Melisande Norbertine Osgood Prudentia Reinhilde Sidonius Tiburtius Ulysse Valentina Wolfram".split()
ERRANDS = "the dry cleaner,the tyre place,the optician,the bank,the key cutter,the garden centre,the framer,the shoe repair,the recycling yard,the pharmacy".split(",")
SNACKS = "plum cake,salted almonds,a pear,crackers,cold pizza,gingerbread,an egg roll,grapes,radishes,yoghurt".split(",")
MOODS = "tired,cheerful,restless,a bit hoarse,wide awake,hungry,stiff in the back,glad it's quiet".split(",")
GADGETS = "the label maker,the scanner,the kettle,the door bell,the printer,the desk lamp,the radiator,the hole punch".split(",")
SOUNDS = "a woodpecker,the neighbour's trumpet,church bells,a dripping gutter,roadworks,geese,an ice cream van,somebody practising scales".split(",")
SUBJECTS = "how cork is harvested,the oldest lifts in Europe,why cats sit in boxes,the invention of the paperclip,tides in rivers,how to store onions,the colour of old buses,knots that never slip".split(",")


def chatter(c):
    n, m = c.pick(NAMES), c.pick(NAMES)
    return c.pick([
        (f"I'm {c.pick(MOODS)} today, so be nice.", "Always. Take the slow things first."),
        (f"There is {c.pick(SNACKS)} left in the kitchen, if anybody asks.", "I'll pass it on to whoever looks hungry."),
        (f"{c.pick(GADGETS).capitalize()} is acting up again.", "Switch it off and on once. If that fails, I'll look for the manual."),
        (f"I can hear {c.pick(SOUNDS)} from here. Can you believe it?", "I can. Shut the window if it gets too much."),
        (f"{n} and {m} are arguing about the thermostat.", "Then nobody touches it for an hour."),
        (f"On my way to {c.pick(ERRANDS)}, back in a bit.", "See you later."),
        (f"I forgot to go to {c.pick(ERRANDS)}. Again.", "It's open tomorrow as well."),
        (f"Was {n} here this morning?", "Not that anyone told me."),
        ("Quiet, isn't it?", "Very. I'm not complaining."),
        (f"{n} has a new haircut. Say something kind if you meet.", "I will."),
        (f"I had {c.pick(SNACKS)} for breakfast. Don't judge me.", "I wouldn't dare."),
        (f"Thanks for yesterday, {c.pick(['that helped', 'you saved my afternoon', 'it worked'])}.", "Glad to hear it."),
    ])


def visits(c):
    return "door_log", {"day": "today"}, "in     out    badge   door\n" + "\n".join(f"{c.n(6, 12):02}:{c.n(0, 59):02}  {c.n(13, 21):02}:{c.n(0, 59):02}  B{c.n(1000, 9999)}   {c.pick(['front', 'yard', 'side'])}" for _ in range(c.n(5, 40)))


def disk(c):
    return "disk_report", {}, "folder              files      MB   change\n" + "\n".join(f"/{c.pick(['photos', 'scans', 'old', 'shared', 'music', 'forms'])}/{c.pick(NAMES).lower():14} {c.n(3, 900):5}  {c.n(1, 9999):6}   {c.pick(['+', '-'])}{c.n(0, 99)}" for _ in range(c.n(6, 34)))


def timetable(c):
    return "timetable", {"from": "here"}, "line   leaves   arrives   platform\n" + "\n".join(f"{c.pick(['R', 'S', 'X'])}{c.n(1, 88)}    {(h := c.n(5, 22)):02}:{c.n(0, 59):02}    {h + 1:02}:{c.n(0, 59):02}     {c.n(1, 14)}{c.pick(['', 'a', 'b', ' (changed)'])}" for _ in range(c.n(5, 30)))


def essay(c):
    s = lambda: c.pick(["Nobody wrote it down at the time.", f"{c.pick(NAMES)} from the archive disagrees.", "The answer is simpler than the question.", "Photographs from those years are rare.", "It depends on the season.", "One would think that it matters, but it doesn't.",
                        f"There's a small museum for it, next to {c.pick(ERRANDS)}.", "Children understand it at once.", "The first attempts ended in tears.", "It is still done the same way in a few villages.", "The record has stood for a century.", "Rain is part of the explanation."])
    return "fetch_article", {"subject": (t := c.pick(SUBJECTS))}, t.capitalize() + ".\n\n" + "\n\n".join(" ".join(s() for _ in range(c.n(2, 7))) for _ in range(c.n(3, 12)))


ASKED = {"door_log": ("Did the badges work today?", "They did, all of them."), "disk_report": ("Is there still room on the disk?", "Plenty for now."),
         "timetable": ("When do the trains go?", "Often enough. The list is long, I'd take the next one."), "fetch_article": ("Tell me something I don't know.", "I found something. It's all in the details, and in the rain.")}


def filler(c, at):
    roll = c.n(1, 100)
    if roll <= 44:
        said, answer = chatter(c)
        yield 0, {"who": "owner", "text": said}
        yield c.n(5, 45), {"who": "agent", "text": answer}
    elif roll <= 55:
        yield 0, {"who": c.pick(NAMES), "text": c.pick([f"I'm at {c.pick(ERRANDS)}, does anyone need anything?", f"Somebody left {c.pick(SNACKS)} on my chair. Thank you, whoever it was.", f"{c.pick(GADGETS).capitalize()} works again.", "Never mind, I found it.", f"Listen: {c.pick(SOUNDS)}!", "I'm off for today, good night all."])}
    else:
        name, args, result = c.pick([visits, disk, timetable, essay, essay, essay])(c)
        yield 0, {"who": "owner", "text": ASKED[name][0]}
        yield c.n(2, 8), {"who": "agent", "tool": name, "args": args, "result": result}
        yield c.n(4, 20), {"who": "agent", "text": ASKED[name][1]}
