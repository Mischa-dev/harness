"""Everyday life for the held-out cases. It shares no words, names or kinds of results with the dev set's."""
import datetime

FOLK = "Colm Anneke Jorge Mbali Stellan Wren Idris Paloma Kwame Zofia Ravi Noor Bastian Ilse Thabo".split()
ITEMS = "a crate of cables|the folding table|two tins of paint|the trolley|a pair of gloves|the megaphone|the measuring tape|an umbrella|the visitor badge|the portable speaker|a roll of tape|the power strip|the thermos|the clipboard".split("|")
SPOTS = "behind the counter|under the stairs|next to the lift|on the top shelf|by the gate|in locker nine|at reception|in the van|beside the sink|on the landing".split("|")
SUBJECTS = "glacier melt|medieval bridges|moss lawns|tram drivers|font licences|kite festivals|postal codes|cheese caves|lighthouses|fog|chess openings|wallpaper|seed banks|paper planes|river ferries|bell ringing".split("|")
DOINGS = "is learning about|gave a short talk on|can't stop talking about|wrote a post on|is making a poster on|lost a bet over|found an old film about".split("|")
SOUNDS = "Right then.|Morning!|Evening.|Hey.|So.|Small thing.|Just thinking out loud.|One for the diary.|Hello from the queue.|It's me.".split("|")
OPINIONS = "people have argued over it for a century and still do|the first ones were made by accident|it works better in cold weather than you'd think|most of what gets repeated about it comes from one old book|you need more patience than money for it|half of them closed in the nineties and a few came back"


def line(c):
    a, b = c.some(FOLK, 2)
    return c.pick([
        f"{a} {c.pick(DOINGS)} {c.pick(SUBJECTS)}.",
        f"Found {c.pick(ITEMS)} {c.pick(SPOTS)}, no idea whose it is.",
        f"{b} and {a} swapped shifts, which only matters to them.",
        f"The lift stopped between floors for {c.n(2, 25)} minutes with {a} in it.",
        f"{a} brought {c.n(6, 40)} pastries and they were gone by ten.",
        f"Someone moved {c.pick(ITEMS)} {c.pick(SPOTS)} and {b} spent the morning looking.",
        f"I walked {c.n(3, 17)} kilometres yesterday and my feet know it.",
        f"{a} asked whether {b} likes {c.pick(SUBJECTS)}, and nobody could say.",
        f"There's a new sign {c.pick(SPOTS)} that nobody reads.",
        f"{b} hums while working, and it's always the same tune.",
        f"The parcel for {a} turned out to be {c.pick(ITEMS)}.",
        f"They painted the wall {c.pick(SPOTS)} a sort of {c.pick(['mustard', 'teal', 'plum', 'sand', 'slate'])}.",
    ])


def wander(c, lines):
    return " ".join(line(c) for _ in range(lines))


def small_talk(c, at):
    who, subject = c.pick(FOLK), c.pick(SUBJECTS)
    x, y = c.n(14, 75), c.n(3, 29)
    opinion = c.pick(OPINIONS.split("|"))
    ask, answer = c.pick([
        (f"{c.pick(SOUNDS)} {x} times {y}?", f"{x * y}"),
        (f"Name three things to know about {subject} before I meet {who}.", f"It has a long history, {opinion}, and there's a museum for it somewhere."),
        (f"{c.pick(SOUNDS)} {wander(c, c.n(2, 6))}", c.pick(["Good to hear from you.", "That sounds about right.", "I had to smile at that.", "Nothing here that needs me, I think."])),
        (f"Turn this into something friendlier: 'Move {c.pick(ITEMS)}.'", "'Could you move it when you have a second? Thanks!'"),
        (f"In {c.pick(['Danish', 'Welsh', 'Basque', 'Polish'])}, how would one say good evening?", c.pick(["God aften.", "Noswaith dda.", "Arratsalde on.", "Dobry wieczór."])),
        (f"Is it true that {opinion}, with {subject}?", c.pick(["Partly. It's a good story, and only half of it holds up.", "So they say. I'd want a better source.", "More or less, yes."])),
        (f"{who} wants a title for a talk on {subject}. Ideas?", f"'{subject.capitalize()}, and why we care'. Or simply '{subject.capitalize()}'."),
        (f"How many weeks are {x} days?", f"{x // 7} weeks" + (f" and {x % 7} days." if x % 7 else ".")),
    ])
    out = [(0, {"who": "owner", "text": ask}), (c.n(6, 20), {"who": "agent", "text": answer})]
    if c.chance(0.25):
        out += [(c.n(25, 80), {"who": "owner", "text": c.pick(["Cheers.", "Ta.", "That'll do.", "Lovely.", "Ha, all right."])})]
    return out


def jot(c, at):
    who, item, spot = c.pick(FOLK), c.pick(ITEMS), c.pick(SPOTS)
    told, key, text = c.pick([
        (f"{item.capitalize()} lives {spot} these days.", f"{item.split()[-1]}, {spot.split()[-1]}", f"{item}: {spot}"),
        (f"{who} works from home on odd weeks, and otherwise sits {spot}.", who.lower() + " " + spot.split()[-1], f"home on odd weeks, desk {spot} otherwise"),
        (f"{who} is allergic to {c.pick(['walnuts', 'cats', 'lilac', 'latex'])}.", who.lower() + "-allergy", "has an allergy, ask before snacks"),
        (f"We say '{c.pick(['the annex', 'the den', 'the nest', 'the bunker'])}' when we mean the room {spot}.", f"nickname {spot.split()[-1]} {who.lower()}", f"nickname for the room {spot}"),
    ])
    return [(0, {"who": "owner", "text": told}), (8, {"who": "agent", "tool": "remember", "args": {"key": key, "text": text}, "result": "Noted."}), (4, {"who": "agent", "text": c.pick(["Written down.", "OK.", "Good to know."])})]


def crowd(c, at):
    return [(c.n(15, 95), {"who": c.pick(FOLK), "text": c.pick([line(c), line(c), line(c), c.pick(["lol", "+1", "who's in today?", "brb", "nice one", "no way", "wait, what?", "see you there", "cool", "sorry, late"])])}) for _ in range(c.n(4, 11))]


def journal(c, at):
    t, out = datetime.datetime.fromtimestamp(at / 1000, datetime.timezone.utc) - datetime.timedelta(hours=1), []
    units = ["ingest", "mailer", "scheduler", "gateway", "thumbs", "indexer"]
    for _ in range(c.n(40, 200)):
        t += datetime.timedelta(milliseconds=c.n(40, 16000))
        out.append(f"{t:%b %d %H:%M:%S} node-{c.n(1, 6)} {c.pick(units)}[{c.n(900, 32000)}]: " + c.pick([
            f"accepted batch b{c.n(10000, 99999)} ({c.n(1, 500)} rows)", f"heartbeat ok lag={c.n(0, 90)}ms", f"compacted segment {c.n(1, 4000)} in {c.n(3, 900)}ms", f"cache hit ratio 0.{c.n(60, 99)}",
            f"peer node-{c.n(1, 6)} says hello", f"queue depth {c.n(0, 70)}", f"token refreshed, valid {c.n(10, 60)}m", f"rotated journal {c.n(1, 90)}"]))
    return task(c, "run", {"program": "journalctl", "args": ["--since", "-1h"]}, "\n".join(out), ["Peek at the last hour for me?", "Is the cluster calm?"], ["Calm. Only heartbeats and housekeeping.", "All as usual, the queues are short."])


def query(c, at):
    cols = c.pick([["id", "region", "units", "returned", "week"], ["ref", "depot", "pallets", "late", "month"], ["row", "grade", "weight_kg", "moisture", "lot"]])
    out = [" | ".join(cols), "-+-".join("-" * len(x) for x in cols)]
    for i in range(c.n(30, 170)):
        out.append(f"{c.n(1000, 99999)} | {c.pick(['north', 'south', 'coast', 'hill', 'delta', 'plain'])} | {c.n(1, 2400)} | {c.n(0, 60)} | {c.n(1, 52)}")
    out.append(f"({len(out) - 2} rows)")
    return task(c, "query", {"sql": f"select {', '.join(cols)} from weekly_{c.n(1, 60)} order by 1"}, "\n".join(out), ["Pull the weekly table again.", "Anything stand out in this week's table?"], ["Nothing that jumps out. The coast is a bit ahead.", "It looks like last week's."])


def config(c, at):
    out = []
    for _ in range(c.n(6, 26)):
        name = f"{c.pick(['edge', 'core', 'batch', 'test', 'demo'])}-{c.n(1, 60)}"
        out += [f"{name}:", f"  image: registry.example/{c.pick(['api', 'web', 'job'])}:{c.n(1, 9)}.{c.n(0, 30)}", f"  replicas: {c.n(1, 6)}", "  limits:", f"    memory: {c.n(1, 16) * 128}Mi", f"    cpu: {c.n(1, 8) * 250}m", "  labels:", f"    team: {c.pick(['orange', 'indigo', 'olive'])}", f"    tier: {c.pick(['front', 'back', 'data'])}"]
    return task(c, "look", {"path": f"deploy/{c.pick(['staging', 'lab', 'canary'])}-{c.n(1, 30)}.yaml"}, "\n".join(out), ["Check that file for typos?", "Does this config look sane?"], ["It parses and nothing looks off.", "Looks sane. Some limits are generous."])


def script_file(c, at):
    kinds, out = "Slot Tile Badge Panel Ticket Reel Cursor Marker".split(), ["import { readFile } from 'node:fs/promises';", ""]
    for k in c.some(kinds, 5):
        out += [f"export interface {k} {{", f"  id: string;", f"  {c.pick(['weight', 'order', 'depth'])}: number;", f"  {c.pick(['label', 'title', 'slug'])}?: string;", "}", "", f"export function {c.pick(['pack', 'sift', 'fold', 'rank', 'pair'])}{k}s(all: {k}[], most = {c.n(4, 400)}): {k}[] {{",
                f"  const seen = new Map<string, {k}>();", "  for (const one of all) {", f"    if (seen.size >= most) break;", f"    if (one.id.length % {c.n(2, 7)} !== 0) seen.set(one.id, one);", "  }", "  return [...seen.values()];", "}", ""]
    return task(c, "look", {"path": f"web/{c.pick(['lib', 'parts', 'views'])}/{c.pick(kinds).lower()}-{c.n(1, 90)}.ts"}, "\n".join(out), ["Skim this module and tell me if it's dead code.", "What was in that module?"], ["It's used in two places. Not dead.", "Types and a few helpers that drop doubles."])


def minutes(c, at):
    out = [f"Minutes, week {c.n(1, 52)}. Present: {', '.join(c.some(FOLK, 5))}."]
    for i in range(c.n(5, 18)):
        out.append(f"{i + 1}. {c.pick(SUBJECTS).capitalize()}. {wander(c, c.n(3, 7))}")
    return task(c, "look", {"path": f"minutes/{c.n(2019, 2026)}-{c.n(1, 52):02}.txt"}, "\n".join(out), ["Was there anything for me in those minutes?", "Read the minutes so I don't have to."], ["Nothing with your name on it.", "Mostly chatter. No decisions."])


def commits(c, at):
    out = [f"{c.n(0x1000000, 0xfffffff):07x} {c.pick(['Tidy', 'Rename', 'Speed up', 'Document', 'Simplify', 'Test'])} the {c.pick(['side bar', 'date picker', 'export', 'importer', 'tooltips', 'cron jobs', 'colour table', 'cache'])} ({c.pick(FOLK)})" for _ in range(c.n(15, 90))]
    return task(c, "git", {"do": "log"}, "\n".join(out), ["What landed since I last looked?", "Scroll through the log for me."], ["Mostly tidying. Nothing you need to know.", f"{len(out)} small commits, no surprises."])


def sensors(c, at):
    t, out = datetime.datetime.fromtimestamp(at / 1000, datetime.timezone.utc) - datetime.timedelta(hours=9), []
    for _ in range(c.n(40, 180)):
        t += datetime.timedelta(minutes=3)
        out.append(json_line(t, c))
    return task(c, "run", {"program": "readings", "args": ["--last", "9h"]}, "\n".join(out), ["How did the readings look overnight?", "Any spikes?"], ["Steady all night.", "No spikes. A slow drift, as usual."])


def json_line(t, c):
    return f'{{"t":"{t:%Y-%m-%dT%H:%M}","probe":"{c.pick("abcdefgh")}{c.n(1, 9)}","temp":{c.n(140, 260) / 10},"rh":{c.n(35, 90)},"batt":{c.n(28, 41) / 10}}}'


def task(c, name, args, result, asks, answers):
    return [(0, {"who": "owner", "text": c.pick(asks)}), (9, {"who": "agent", "tool": name, "args": args, "result": result}), (c.n(7, 28), {"who": "agent", "text": c.pick(answers)})]


def blend(**weights):
    table = [globals()[name] for name, w in weights.items() for _ in range(w)]
    return lambda c, at: c.pick(table)(c, at)


LIFE = blend(small_talk=9, jot=2, minutes=2, query=1)
CLUB = blend(small_talk=3, crowd=7, jot=1, minutes=1)
TECH = blend(small_talk=4, jot=1, journal=2, config=1, script_file=2, commits=1, query=1)
FIELD = blend(small_talk=6, jot=1, sensors=2, query=1, minutes=1, crowd=1)
