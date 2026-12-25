"""Everyday life for the dev cases: what happens around the things that are asked about."""
import datetime

PEOPLE = "Oskar Lene Tariq Ines Marek Yuki Dalia Finn Rosa Hamid Petra Gustav Naomi Pavel".split()
THINGS = "the printer|the blue folder|the ladder|the old laptop|the spare keys|the coffee machine|the projector|the bike rack|the heater|the back door|the label maker|the garden hose|the first-aid box|the extension cord|the whiteboard".split("|")
PLACES = "the storeroom|the office|the kitchen|the hallway|the cellar|the car|the garage|the front desk|the shed|the attic".split("|")
FOODS = "lentil soup|roast chicken|mushroom risotto|a tomato tart|pea and mint salad|baked cod|dumplings|a potato gratin|fried rice|onion soup".split("|")
CITIES = "Utrecht Gdansk Bilbao Turin Aarhus Leipzig Porto Ghent Bergen Lyon Graz Malmo".split()
TOPICS = "parking permits|the recycling rules|solar panels|the new bus timetable|paper sizes|sourdough|noise in the street|electric bikes|the tax letter|insulation|the school holidays|water hardness|roof gutters|phone contracts|library opening hours".split("|")
VERBS = "checked looked over moved sorted cleaned counted repaired labelled copied measured".split()
MOODS = ["Busy one today.", "Quiet day here.", "I slept badly.", "The rain won't stop.", "Finally some sun.", "Long day.", "Back at my desk.", "On the train.", "Between two calls.", "Coffee first."]
FACTS = ["it depends on the size, and most people take the middle one", "the short version is that the older kind lasts longer and costs more to run", "there are two ways, and the simple one is good enough for a house",
         "it is allowed, as long as nobody blocks the pavement", "the rule changed a few years ago, and the shop has to take it back", "it takes about a week, and longer around holidays",
         "nobody agrees on it, but the usual advice is to start small", "it mostly comes down to how warm the room is", "the cheap one breaks at the hinge, so look at that first"]


def sentence(c):
    p, q = c.some(PEOPLE, 2)
    return c.pick([
        f"{p} {c.pick(VERBS)} {c.pick(THINGS)} in {c.pick(PLACES)} and put it back.",
        f"There was a letter about {c.pick(TOPICS)}, nothing that needs an answer.",
        f"{p} says hello, by the way.",
        f"I had {c.pick(FOODS)} for lunch and it was {c.pick(['fine', 'too salty', 'very good', 'cold'])}.",
        f"{p} and {q} talked about {c.pick(TOPICS)} for {c.n(10, 55)} minutes.",
        f"The train from {c.pick(CITIES)} was {c.n(4, 48)} minutes late again.",
        f"Somebody left {c.pick(THINGS)} in {c.pick(PLACES)}, and {p} nearly fell over it.",
        f"{p} is reading a book about {c.pick(TOPICS)} and tells everyone about it.",
        f"We still have {c.n(3, 40)} of the {c.pick(['large', 'small', 'grey', 'striped'])} boxes in {c.pick(PLACES)}.",
        f"The meeting about {c.pick(TOPICS)} went on for too long, and {q} left before the end.",
        f"I keep hearing about {c.pick(TOPICS)} and I still have no opinion.",
        f"{q} borrowed {c.pick(THINGS)} and brought it back the same afternoon.",
    ])


def ramble(c, sentences):
    """A long message about nothing much."""
    return " ".join(sentence(c) for _ in range(sentences))


def chat(c, at):
    p = c.pick(PEOPLE)
    a, b = c.n(12, 980), c.n(3, 96)
    topic, food, city = c.pick(TOPICS), c.pick(FOODS), c.pick(CITIES)
    ask, answer = c.pick([
        (f"What is {b}% of {a}?", f"{a * b / 100:g}."),
        (f"How does it work with {topic} these days?", f"In short, {c.pick(FACTS)}."),
        (f"Give me a quick idea for dinner, not {food}.", f"{c.pick(FOODS).capitalize()}, with bread. Half an hour of work."),
        (f"Can you write {p} two lines to say thanks for yesterday?", f"Here you go:\n\nHi {p}, thank you for yesterday. It helped a lot, and it was good to see you."),
        (f"How far is it from {city} to {c.pick(CITIES)} by train, roughly?", f"About {c.n(3, 14)} hours with one change, going by the usual connections. I haven't checked today's timetable."),
        (f"Make this shorter: {ramble(c, 3)}", f"{sentence(c)}"),
        (f"{c.pick(MOODS)} Tell me something about {topic}.", f"One thing people get wrong: {c.pick(FACTS)}."),
        (f"Is {a} divisible by {b % 11 + 2}?", "Yes." if a % (b % 11 + 2) == 0 else f"No, it leaves {a % (b % 11 + 2)}."),
        (f"What's another word for '{c.pick(['tidy', 'slow', 'careful', 'bright', 'narrow'])}'?", c.pick(["Neat.", "Unhurried.", "Cautious.", "Vivid.", "Slim."])),
        (f"{c.pick(MOODS)} {ramble(c, c.n(2, 5))}", c.pick(["Sounds like a full day.", "Noted, nothing for me to do there.", "Thanks for telling me. Shout if you need something.", "Ha. Poor " + p + "."])),
    ])
    out = [(0, {"who": "owner", "text": ask}), (c.n(8, 25), {"who": "agent", "text": answer})]
    if c.chance(0.3):
        out += [(c.n(30, 90), {"who": "owner", "text": c.pick(["Thanks.", "Perfect.", "OK.", "Good, thank you.", "Hm, fine."])}), (5, {"who": "agent", "text": c.pick(["Any time.", "Good.", "You're welcome."])})]
    return out


def small_note(c, at):
    p, thing, place, topic = c.pick(PEOPLE), c.pick(THINGS), c.pick(PLACES), c.pick(TOPICS)
    said, key, text = c.pick([
        (f"{thing.capitalize()} is in {place} now.", f"where-{thing.split()[-1]}-{place.split()[-1]}", f"{thing} is in {place}"),
        (f"{p} is interested in {topic}, in case it comes up.", f"{p.lower()}-{topic.split()[-1]}", f"{p} is interested in {topic}"),
        (f"I ordered {c.n(2, 30)} new labels for {place}.", f"labels-{place.split()[-1]}-{p.lower()}", f"ordered labels for {place}"),
        (f"{p} moved to {c.pick(CITIES)} last week.", f"{p.lower()}-city", f"{p} moved recently"),
    ])
    return [(0, {"who": "owner", "text": said}), (7, {"who": "agent", "tool": "remember", "args": {"key": key, "text": text}, "result": "Noted."}), (5, {"who": "agent", "text": c.pick(["Noted.", "Got it.", "OK, I'll keep that in mind."])})]


def group(c, at):
    out = []
    for _ in range(c.n(3, 9)):
        out.append((c.n(20, 80), {"who": c.pick(PEOPLE), "text": c.pick([sentence(c), sentence(c), c.pick(["ok", "haha", "same here", "who has the key?", "good morning all", "thanks!", "on my way", "which one?", "yes", "can't today"])])}))
    return out


def web_log(c, at):
    lines, t = [], datetime.datetime.fromtimestamp(at / 1000, datetime.timezone.utc) - datetime.timedelta(minutes=40)
    pages = ["/", "/about", "/contact", "/img/header.webp", "/feed.xml", "/search?q=" + c.pick(["lamp", "chair", "soap"]), "/robots.txt", "/css/main.css", "/js/app.js", "/news/" + str(c.n(100, 900))]
    for _ in range(c.n(30, 160)):
        t += datetime.timedelta(seconds=c.n(1, 30))
        lines.append(f'10.{c.n(0, 250)}.{c.n(0, 250)}.{c.n(1, 250)} - - [{t:%d/%b/%Y:%H:%M:%S} +0000] "GET {c.pick(pages)} HTTP/2" {c.pick([200, 200, 200, 200, 304, 304, 404, 301])} {c.n(180, 48000)} "-" "{c.pick(["Mozilla/5.0 (X11; Linux x86_64)", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4)", "curl/8.5.0", "FeedFetcher"])}"')
    return used(c, "run", {"program": "tail", "args": ["-n", str(len(lines)), "access.log"]}, "\n".join(lines), "Have a look at the access log, anything odd?", ["Ordinary traffic. A few 404s, all for old pages.", "Nothing odd. Mostly pictures and the feed reader."])


def inventory(c, at):
    rows = ["article,where,count,price"]
    for _ in range(c.n(25, 140)):
        rows.append(f"{c.pick(['oak', 'pine', 'steel', 'glass', 'linen', 'wool', 'cork', 'copper'])} {c.pick(['tray', 'hook', 'bowl', 'frame', 'mat', 'lamp', 'box', 'shelf', 'stool'])} {c.n(10, 99)},{c.pick('ABCDEFG')}{c.n(1, 40)},{c.n(0, 220)},{c.n(2, 160)}.{c.pick(['00', '50', '95'])}")
    return used(c, "look", {"path": f"lists/stock-{c.n(10, 99)}.csv"}, "\n".join(rows), "Which shelf is the fullest on that list?", [f"Row {c.pick('ABCDEFG')}, by a little.", "They're about even. Nothing stands out."])


def page_text(c, at):
    title = c.pick(TOPICS)
    text = f"# About {title}\n\n" + "\n\n".join(ramble(c, c.n(4, 9)) for _ in range(c.n(3, 12)))
    return used(c, "read_page", {"url": f"https://example.org/{title.replace(' ', '-')}/{c.n(100, 999)}"}, text, f"Can you skim this page about {title}?", [f"It says that {c.pick(FACTS)}. The rest is anecdotes.", "A lot of words for little. Nothing you would need."])


def code_file(c, at):
    names = c.some("load parse merge split render collect update filter export validate compress rotate schedule normalise".split(), 6)
    nouns = "rows items pages blocks events records frames lines".split()
    out = ["import json", "import sys", "from pathlib import Path", ""]
    for name in names:
        noun, k = c.pick(nouns), c.n(2, 9)
        out += [f"def {name}_{noun}({noun}, limit={c.n(10, 900)}):", f'    """{c.pick(["Keeps", "Drops", "Counts", "Groups"])} {noun} by their {c.pick(["name", "size", "date", "owner"])}."""', "    result = []",
                f"    for i, item in enumerate({noun}):", f"        if i % {k} == {c.n(0, k - 1)} and item.get('{c.pick(['size', 'kind', 'state'])}'):", f"            result.append(item['{c.pick(['name', 'id', 'path'])}'])",
                "        if len(result) >= limit:", "            break", f"    return {c.pick(['result', 'sorted(result)', 'result[::-1]', 'list(set(result))'])}", ""]
    return used(c, "look", {"path": f"src/{names[0]}_{c.n(1, 40)}.py"}, "\n".join(f"{i + 1:4} {l}" for i, l in enumerate(out)), f"What does the {names[0]} file do again?", [f"It goes through the records and picks some of them. {names[1]} is the part that matters.", "Small helpers. Nothing that touches the disk."])


def test_run(c, at):
    lines = ["============================= test session starts ==============================", f"collected {c.n(60, 400)} items", ""]
    for _ in range(c.n(20, 90)):
        lines.append(f"tests/test_{c.pick(['io', 'dates', 'merge', 'text', 'api', 'cache'])}_{c.n(1, 30)}.py {'.' * c.n(3, 40)} [{c.n(1, 99):3}%]")
    lines.append(f"======================= {c.n(60, 400)} passed in {c.n(2, 90)}.{c.n(10, 99)}s =======================")
    return used(c, "run", {"program": "pytest", "args": ["-q"]}, "\n".join(lines), "Run the tests once more please.", ["All green.", "They pass."])


def mail_list(c, at):
    lines = [f"{i + 1}. {c.pick(PEOPLE)} <{c.pick('abcdefgh')}{c.n(10, 99)}@example.net> - {c.pick(['Re: ', '', 'Fwd: '])}{c.pick(TOPICS)} ({c.n(1, 90)} KB)" for i in range(c.n(10, 45))]
    return used(c, "list_mail", {"folder": "inbox"}, "\n".join(lines), "Anything new in my mail?", [f"{len(lines)} messages, none that need you today.", "Mostly newsletters. Nothing urgent."])


def used(c, name, args, result, ask, answers):
    return [(0, {"who": "owner", "text": ask}), (6, {"who": "agent", "tool": name, "args": args, "result": result}), (c.n(8, 30), {"who": "agent", "text": c.pick(answers)})]


def blend(*parts):
    """A filler that picks among these, by weight."""
    table = [f for w, f in parts for _ in range(w)]
    return lambda c, at: c.pick(table)(c, at)


HOME = blend((8, chat), (2, small_note), (1, page_text), (1, mail_list), (1, inventory))
TALK = blend((4, chat), (6, group), (1, small_note), (1, page_text))
WORK = blend((4, chat), (1, small_note), (2, web_log), (2, code_file), (2, test_run), (1, page_text), (1, inventory))
