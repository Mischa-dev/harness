"""Everyday life for the final cases. It shares no names, sentences or things with the other two."""
import datetime, re

from casekit import MONTHS, WEEKDAYS

PEOPLE = "Amara Bastien Clodagh Devraj Edda Farouk Gwenda Hiroshi Jacek Kamala Lorcan Solenne Nikhil Orsolya Pilar Quirin Ruta Torvald Thandi Umberto Vesna Winnie Xiomara Yannick".split()
STUFF = "umbrella|suitcase|rice cooker|sewing machine|bicycle pump|camping stove|fish tank|desk lamp|wheelbarrow|hair dryer|chess set|picnic blanket|step stool|toolbox|air fryer|radio|telescope|pressure washer|ironing board|birdcage".split("|")
SPOTS = "under the stairs|on the balcony|behind the sofa|in the laundry room|at the launderette|at the dentist's|in the car park|by the lockers|in the lobby|on the top shelf|at the swimming pool|next to the recycling|in the waiting room|at the post office".split("|")
DISHES = "shakshuka|leek and potato pie|miso noodles|fish tacos|a chickpea curry|stuffed peppers|barley salad|cauliflower cheese|a prawn stir-fry|minestrone|gnocchi with sage|an omelette|black bean chilli|goulash|spinach pancakes".split("|")
TOWNS = "Tampere Ljubljana Cork Girona Wroclaw Bolzano Plovdiv Nantes Dundee Coimbra Trieste Haarlem Tartu Aberystwyth Linz Salamanca".split()
SUBJECTS = "heat pumps|the marathon route|tax brackets|cast-iron pans|screen time|the roadworks|dishwasher salt|train strikes|contact lenses|volcanoes|fermented tea|the postcode lottery|sleep cycles|mortgage rates|the new cinema|migrating geese|parcel theft|chess openings|house plants|sunscreen|the lunar eclipse|vaccination queues|second-hand cars".split("|")
SHOWS = "that baking contest|the one about the submarine|a documentary on octopuses|the new detective thing|an old western|the quiz with the red chairs|a series about a hotel|the football highlights".split("|")
PETS = "the cat|next door's dog|the hamster|the parrot|the old greyhound|the kitten".split("|")
SHOPS = "the chemist|the hardware shop|the supermarket|the garden centre|the shoe repair place|the bike shop|the optician|the fishmonger|the charity shop".split("|")
WEATHER = "Fog all morning.|Hailstones the size of peas just now.|It is boiling in here.|Windy enough to lose a hat.|Frost on the windscreen.|Lovely evening.|Grey, grey, grey.|Drizzle again.|A thunderstorm on its way.|Clear sky for once.".split("|")
HINTS = ["people who tried it say the first month is the worst", "the expensive version is mostly a nicer box", "it comes down to habit more than to equipment", "the official advice was changed twice and is now rather vague",
         "you notice the difference only after a year or so", "one half of it is true and the other half is marketing", "it saves a bit of money, though less than the adverts promise", "small amounts are fine and large amounts are pointless",
         "the simplest version was good enough for most testers", "it was invented for something else entirely", "it is slower than people expect, and then suddenly it is done", "the main mistake is to begin in a hurry",
         "nearly every guide copies the same wrong picture", "there is a waiting list in most cities", "it depends more on the season than on the price"]
WORDS_FOR = [("cheerful", "Sunny, or upbeat."), ("tired", "Weary. Or 'worn out', if it's informal."), ("expensive", "Pricey, or costly."), ("angry", "Cross, for something mild. Furious, for something that isn't."), ("strange", "Odd. 'Peculiar' if you want it old-fashioned."),
             ("important", "Crucial, or simply 'big'."), ("difficult", "Tricky."), ("beautiful", "Lovely, striking or handsome, depending on what it is."), ("rude", "Blunt, if you want to be kind about it."), ("boring", "Dull, or tedious.")]
FOREIGN = [("butterfly", "papillon", "French"), ("spoon", "Löffel", "German"), ("rain", "lluvia", "Spanish"), ("bridge", "ponte", "Italian"), ("snow", "śnieg", "Polish"), ("window", "janela", "Portuguese"), ("bread", "leipä", "Finnish"), ("candle", "ljus", "Swedish"), ("apple", "alma", "Hungarian")]


def speak(c, text):
    """The words of the owner, the way this owner writes. A case sets `voice`."""
    kind = getattr(c, "voice", "plain")
    if kind == "terse":
        text = re.sub(r"\b(Could you|Can you|Would you|please|Please),? ?", "", text)
        text = text[:1].lower() + text[1:]
        return re.sub(r"(?<=[.!?] )[A-Z](?=[a-z ])", lambda m: m.group().lower(), text).replace("'", "").rstrip(".").strip()
    if kind == "typos":
        def slip(m):
            w = m.group()
            if not c.chance(0.09):
                return w
            i = c.n(1, len(w) - 3)
            return c.pick([w[:i] + w[i + 1] + w[i] + w[i + 2:], w[:i] + w[i + 1:], w[:i] + w[i] + w[i:]])
        return re.sub(r"\b[a-z]{5,}\b", slip, text).replace("'", "" if c.chance(0.6) else "'")
    if kind == "foreign":
        text = re.sub(r"\b(the|a|an) ", lambda m: "" if c.chance(0.45) else m.group(), text)
        return text.replace("Could you", "Can you please").replace(" going to ", " go to ").replace("I'm ", c.pick(["I am ", "I'm "])).replace("it's", "it is")
    if kind == "chatty":
        return c.pick(["", "", "Oh, ", "Right, so. ", "Okay so ", "Hiya! ", "Me again. "]) + text + c.pick(["", "", " Honestly.", " Ha!", " Anyway!", " Don't ask.", " You know how it is.", " xx"])
    if kind == "formal":
        return c.pick(["", "", "Good day. ", "If I may: ", "A small matter. "]) + text.replace("Can you", "Would you kindly").replace("can't", "cannot").replace("I'm", "I am")
    return text


def line(c):
    """One thing that happened, of no use to anybody."""
    p, q = c.some(PEOPLE, 2)
    return c.pick([
        lambda: f"{p} lost {c.pick(['a glove', 'a contact lens', 'the train ticket', 'an earring', 'a library card'])} {c.pick(SPOTS)} and found it {c.pick(SPOTS)}.",
        lambda: f"The {c.pick(STUFF)} gave up after {c.n(2, 19)} years, so {p} is looking for another one.",
        lambda: f"{q} swears that {c.pick(SUBJECTS)} will be the big thing next year.",
        lambda: f"We watched {c.pick(SHOWS)} last night and {p} fell asleep in the middle.",
        lambda: f"{c.pick(PETS).capitalize()} was sick {c.pick(SPOTS)}, but is eating again.",
        lambda: f"{p} spent {c.n(4, 90)} minutes in the queue at {c.pick(SHOPS)} for one {c.pick(['screw', 'stamp', 'lemon', 'light bulb', 'pair of laces'])}.",
        lambda: f"There's a rumour that {c.pick(SHOPS)} is closing, though {q} says that's nonsense.",
        lambda: f"{p}'s flight to {c.pick(TOWNS)} was cancelled and the next one is full.",
        lambda: f"I tried to make {c.pick(DISHES)} and it came out {c.pick(['grey', 'surprisingly good', 'burnt at the edges', 'like soup', 'better than in the restaurant'])}.",
        lambda: f"{p} and {q} aren't speaking since the thing with the {c.pick(STUFF)}.",
        lambda: f"My knees say it will rain. {q}'s app says it won't." if c.chance(0.2) else f"The forecast was wrong again, {q} got soaked on the way to {c.pick(SHOPS)}.",
        lambda: f"{q} is learning {c.pick(['the ukulele', 'Welsh', 'to juggle', 'to swim', 'bookbinding', 'the tango'])} and talks of nothing else.",
        lambda: f"Somebody parked across the entrance for {c.n(2, 9)} hours, nobody knows whose car it was.",
        lambda: f"I read half an article on {c.pick(SUBJECTS)} and gave up at the third advert.",
        lambda: f"{p} won {c.n(5, 60)} on a scratch card and spent it on {c.pick(['cake', 'more scratch cards', 'a plant', 'socks'])} within the hour.",
        lambda: f"Bumped into {p} {c.pick(SPOTS)}, who is doing fine and asked after everyone.",
        lambda: f"The lift was stuck for {c.n(5, 50)} minutes with {q} in it, who took it rather well.",
        lambda: f"There were {c.n(3, 30)} people at {p}'s birthday and one {c.pick(['guitar', 'enormous dog', 'very loud uncle', 'power cut'])}.",
        lambda: f"{c.pick(WEATHER)}",
        lambda: f"{q} gave me a {c.pick(STUFF)} that nobody asked for.",
        lambda: f"In {c.pick(TOWNS)} they have {c.n(2, 14)} of those, says {p}, and nobody uses them.",
    ])()


def ramble(c, n):
    """A long message in the owner's own way of writing."""
    return speak(c, " ".join(line(c) for _ in range(n)))


def chat(c, at):
    p, q = c.some(PEOPLE, 2)
    a, b, km = c.n(13, 940), c.n(3, 60), c.n(3, 420)
    dish, subject, day = c.pick(DISHES), c.pick(SUBJECTS), datetime.datetime.fromtimestamp(at / 1000, datetime.timezone.utc).date() + datetime.timedelta(days=c.n(20, 200))
    word, other = c.pick(WORDS_FOR)
    thing, foreign, language = c.pick(FOREIGN)
    warm = c.n(40, 100)
    ask, answer = c.pick([
        lambda: (f"What's {a} times {b}?", f"{a * b}."),
        lambda: (f"If I split {a} between {b % 7 + 2} people, how much is that each?", f"{a / (b % 7 + 2):.2f}."),
        lambda: (f"How many miles is {km} kilometres?", f"About {km * 0.6214:.0f} miles."),
        lambda: (f"An American recipe says {warm * 5} Fahrenheit. What's that for my oven?", f"Around {round((warm * 5 - 32) / 1.8 / 5) * 5} Celsius."),
        lambda: (f"Which weekday is {day.day} {MONTHS[day.month - 1]}?", f"{WEEKDAYS[day.weekday()]}."),
        lambda: (f"What goes well with {dish}?", f"{c.pick(['Something sour, like pickled cucumber.', 'A plain green salad.', 'Rice, and not much else.', 'Good bread and butter.', 'Yoghurt with a little salt and garlic.'])}"),
        lambda: (f"I have {b} eggs and no plan. Ideas?", f"{c.pick(DISHES).capitalize()} would use up a few. The rest keep for weeks in the cold."),
        lambda: (f"Is there a nicer word for '{word}'?", other),
        lambda: (f"How do you say {thing} in {language}?", f"'{foreign}'."),
        lambda: (f"{p} wants to know if there's any truth in what they say about {subject}.", f"Partly: {c.pick(HINTS)}."),
        lambda: (f"Explain {subject} to me in one sentence, I don't have the patience for two.", f"Roughly, {c.pick(HINTS)}."),
        lambda: (f"Could you write a birthday line for {p}? Nothing soppy.", c.pick([f"Happy birthday, {p}! Another year and still the best company in the room.", f"{p}, many happy returns. There had better be cake.", f"Happy birthday {p}! You don't look a day older, and I've checked."])),
        lambda: (f"Can you turn this into something I can send to {q}? {line(c)} {line(c)}", f"Hello {q}, a bit of news from here. {line(c)} More when I see you."),
        lambda: (f"What should I bring when I visit {p} in hospital?", c.pick(["A magazine, a phone charger with a long cable and no flowers, many wards don't allow them.", "Fruit that needs no knife, and news from outside.", "Slippers. Everybody forgets slippers."])),
        lambda: (f"I can't decide between {c.pick(TOWNS)} and {c.pick(TOWNS)} for a weekend.", c.pick(["The first is easier to walk, the second has better food.", "Whichever has the shorter journey. Two days are gone quickly.", "Look at the weather on Thursday and let that decide."])),
        lambda: (f"{line(c)} {line(c)}", c.pick(["Oh dear.", "That sounds about right.", "Ha, of course.", "Could have been worse, then.", f"Give {p} my best.", "I'm glad I wasn't there."])),
        lambda: (f"{c.pick(WEATHER)} {line(c)} {line(c)} {line(c)}", c.pick(["You've had quite a day.", "Nothing for me to do with that, I think, but thank you for telling me.", "One of those weeks.", "I'd have gone home."])),
        lambda: (f"Tell me a joke, a short one.", c.pick(["I would tell you one about paper, but it's tearable.", "What do you call a sleeping bull? A bulldozer.", "I used to hate facial hair, and then it grew on me.", "Parallel lines have so much in common. It's a shame they'll never meet."])),
        lambda: (f"What was the name of the actor in {c.pick(SHOWS)}? The tall one.", "I can't tell from that. If you know one other film with the same person, I can narrow it down."),
        lambda: (f"How long do I boil {c.pick(['an egg', 'potatoes', 'beetroot', 'lentils', 'corn on the cob'])}?", c.pick(["Longer than you think. Test with a fork.", "Start looking after ten minutes.", "It depends on the size. Try one before you drain the lot."])),
        lambda: (f"Round {a}.{b} to the nearest ten for me.", f"{int((a + b / 10 ** len(str(b))) / 10 + 0.5) * 10}."),
        lambda: (f"Is it worth repairing a {c.pick(STUFF)} that cost {b + 20}?", c.pick(["If the part costs less than a third of it, yes.", "Only if you enjoy it. A new one is about the same.", "Try a repair café first, they do it for a coffee."])),
    ])()
    out = [(0, {"who": "owner", "text": speak(c, ask)}), (c.n(6, 28), {"who": "agent", "text": answer})]
    if c.chance(0.35):
        out.append((c.n(25, 110), {"who": "owner", "text": speak(c, c.pick(["Thank you.", "Great.", "Ah, of course.", "Hmm. Fine.", "Good to know.", "I'll think about it.", "Not sure I agree, but all right.", "Lovely, thanks.", "Never mind then."]))}))
        if c.chance(0.5):
            out.append((c.n(4, 9), {"who": "agent", "text": c.pick(["Sure.", "Happy to.", "No trouble.", "Good luck with it.", "Here if you need more."])}))
    return out


def small_note(c, at):
    p, q = c.some(PEOPLE, 2)
    thing, spot, subject, shop, n = c.pick(STUFF), c.pick(SPOTS), c.pick(SUBJECTS), c.pick(SHOPS), c.n(2, 60)
    said, key, text = c.pick([
        (f"I lent the {thing} to {p}.", f"lent-{thing.split()[-1]}", f"{p} has the {thing}"),
        (f"{p} doesn't eat {c.pick(['peanuts', 'pork', 'mushrooms', 'shellfish', 'coriander'])}, good to know when they visit.", f"{p.lower()}-food", f"{p}: there is something they don't eat"),
        (f"The {thing} is {spot} for now.", f"{thing.split()[-1]}-place", f"The {thing} is {spot}"),
        (f"{shop.capitalize()} is closed for stocktaking until the {c.n(2, 28)}th.", f"{shop.split()[-1]}-closed", f"{shop} is closed for a while"),
        (f"{q} has started a course on {subject}.", f"{q.lower()}-course", f"{q} takes a course on {subject}"),
        (f"I owe {q} {n} for the {c.pick(['tickets', 'taxi', 'pizza', 'present'])}.", f"owe-{q.lower()}", f"Owe {q} {n}"),
        (f"{p} paid me back, so that's settled.", f"owe-{p.lower()}", f"{p} has paid"),
        (f"{q}'s new address is in {c.pick(TOWNS)}, I'll get you the street later.", f"{q.lower()}-moved", f"{q} moved"),
    ])
    return [(0, {"who": "owner", "text": speak(c, said)}), (8, {"who": "agent", "tool": "remember", "args": {"key": key, "text": text}, "result": "Noted."}), (4, {"who": "agent", "text": c.pick(["Saved.", "Good, I have it.", "OK.", "Written down.", "Will keep it in mind."])})]


def nudge(c, at):
    """A reminder for within the hour, that rings and is over."""
    minutes, thing = c.pick([10, 15, 20, 25, 40]), c.pick(["take the washing out", "turn the oven off", "ring the garage", "move the car", "water the tomatoes", "let the dog in", "take the bread out of the freezer", "join the call"])
    when = f"{datetime.datetime.fromtimestamp(at / 1000 + minutes * 60, datetime.timezone.utc):%Y-%m-%d %H:%M}"
    key = thing.split()[-1] + "-" + when[5:10] + when[11:13]
    return [(0, {"who": "owner", "text": speak(c, f"Tell me in {minutes} minutes to {thing}.")}), (6, {"who": "agent", "tool": "remind", "args": {"key": key, "text": thing.capitalize(), "at": when}, "result": f"Set for {when}."}),
            (3, {"who": "agent", "text": f"I'll call you in {minutes}."}), (minutes * 60 - 9, {"who": "your schedule", "text": thing.capitalize()}), (4, {"who": "agent", "text": f"Time to {thing}."})]


def group(c, at):
    """People talking with each other. Some of it hangs together."""
    ps = c.some(PEOPLE, c.n(2, 4))
    thing, spot, dish, show = c.pick(STUFF), c.pick(SPOTS), c.pick(DISHES), c.pick(SHOWS)
    script = c.pick([
        [f"anyone need a {thing}? going free", "ooh what colour", "beige i think", "pass then", "ill have it if nobody else wants it"],
        [f"did anyone watch {show}", "no spoilers!!", "fell asleep tbh", "the ending was daft"],
        [f"who left a {thing} {spot}", "not me", f"think its {c.pick(PEOPLE)}s", "well its in the way", "ill shift it"],
        [f"running {c.n(5, 25)} mins late sorry", "no worries", "again lol", "get me a coffee then"],
        [f"what's everyone having for tea", f"{dish}", "beans", "whatever's in the fridge", f"{c.pick(DISHES)} if I can be bothered"],
        [f"{c.pick(WEATHER).lower()}", "same here", "not a drop over here", "typical"],
        [f"anyone got a spare ticket for {c.pick(TOWNS)}?", "when", "next month sometime", "ask me closer to the time"],
        [f"happy birthday {c.pick(PEOPLE)}!!", "happy birthday!", "many happy returns", "cake?"],
        ["did we ever find out who that was", "nope", "a mystery for the ages"],
        [f"is {c.pick(SHOPS)} open on bank holidays?", "till noon i think", "it says closed online", "thanks anyway"],
    ]) if c.chance(0.55) else [line(c) if c.chance(0.6) else c.pick(["ha", "morning all", "yep", "nah", "fair enough", "same", "see you in a bit", "what?", "sorry wrong chat", "will do", "good one", "ok ta", "no idea", "back in 5"]) for _ in range(c.n(2, 8))]
    return [(c.n(15, 140), {"who": ps[i % len(ps)] if c.chance(0.8) else c.pick(ps), "text": t}) for i, t in enumerate(script)]


def used(c, name, args, result, ask, answers):
    return [(0, {"who": "owner", "text": speak(c, ask)}), (7, {"who": "agent", "tool": name, "args": args, "result": result}), (c.n(9, 35), {"who": "agent", "text": c.pick(answers)})]


def article(c, at):
    subject = c.pick(SUBJECTS)
    parts = []
    for _ in range(c.n(3, 10)):
        parts.append(f"## {c.pick(['What people say', 'The numbers', 'A word of warning', 'How it began', 'In practice', 'From our readers', 'Costs', 'What comes next', 'Myths'])}\n\n" + " ".join(
            c.pick([f"It is often said that {c.pick(HINTS)}.", f"In {c.pick(TOWNS)}, {c.n(4, 95)} percent of those we asked had an opinion on {subject}.", f"\"{c.pick(HINTS).capitalize()}\", says {c.pick(PEOPLE)} from {c.pick(TOWNS)}.", line(c),
                    f"A study from {c.n(1988, 2022)} with {c.n(20, 4000)} people found that {c.pick(HINTS)}."]) for _ in range(c.n(4, 9))))
    return used(c, "read_page", {"url": f"https://example.com/read/{subject.replace(' ', '-')}-{c.n(1000, 9999)}"}, f"# {subject.capitalize()}, explained\n\n" + "\n\n".join(parts), f"{c.pick(PEOPLE)} sent me this about {subject}. Worth my time?",
                [f"Not really. The gist is that {c.pick(HINTS)}.", "It's long and says little. You can skip it.", f"The middle part is all right: {c.pick(HINTS)}."])


def mailbox(c, at):
    rows = []
    for i in range(c.n(8, 40)):
        rows.append(f"{i + 1:3}  {c.pick(PEOPLE)} {c.pick('ABCDEFGHKLMNPRSTVW')}.  {c.pick(['Invitation', 'Your order', 'Question', 'Receipt', 'Newsletter', 'Holiday photos', 'Survey', 'Lost property', 'Minutes', 'Voucher'])}: {c.pick(SUBJECTS)}  {c.n(0, 23):02}:{c.n(0, 59):02}")
    return used(c, "list_mail", {"folder": c.pick(["inbox", "newsletters", "unread"])}, "\n".join(rows), "Did anything come in that I have to look at?", ["No. A few invitations and a lot of advertising.", f"{len(rows)} new ones and none is urgent.", "Only the usual. I'd clear out the newsletters some day."])


def bank_list(c, at):
    t = datetime.datetime.fromtimestamp(at / 1000, datetime.timezone.utc)
    rows = ["date;name;what;amount"] + [f"{t - datetime.timedelta(days=i // 2):%d.%m.%y};{c.pick(['Kiosk', 'Tramways', 'Greengrocer', 'Cinema', 'Water company', 'Phone', 'Bookshop', 'Parking', 'Swimming pool', 'Chemist'])} {c.pick(TOWNS)};card {c.n(1000, 9999)};-{c.n(1, 140)},{c.n(0, 99):02}" for i in range(c.n(20, 110))]
    return used(c, "look", {"path": f"money/statement-{t:%Y-%m}-{c.n(1, 9)}.csv"}, "\n".join(rows), "Anything weird on this statement?", ["No, all of it looks like you.", "Nothing stands out. A lot of parking.", "Two that look alike, but on different days. I think it's fine."])


def sensor_dump(c, at):
    t, rows = datetime.datetime.fromtimestamp(at / 1000, datetime.timezone.utc) - datetime.timedelta(hours=6), ["time,probe,value,battery"]
    for _ in range(c.n(40, 170)):
        t += datetime.timedelta(seconds=c.n(20, 200))
        rows.append(f"{t:%m-%d %H:%M:%S},{c.pick(['north', 'south', 'roof', 'pump', 'spare'])},{c.n(2, 38)}.{c.n(0, 9)},{c.n(28, 41) / 10}V")
    return used(c, "run", {"program": "tail", "args": ["-n", str(len(rows)), f"probe-{c.n(1, 60)}.csv"]}, "\n".join(rows), "Show me the last readings, is one of them stuck?", ["All of them move. The battery of one is a bit low.", "None is stuck.", "They look healthy to me."])


def service_log(c, at):
    t, rows = datetime.datetime.fromtimestamp(at / 1000, datetime.timezone.utc) - datetime.timedelta(minutes=50), []
    name = c.pick(["mailer", "thumbs", "sitemap", "cron", "proxy", "indexer", "sessions"])
    for _ in range(c.n(35, 150)):
        t += datetime.timedelta(milliseconds=c.n(300, 41000))
        rows.append(f"{t:%b %d %H:%M:%S} box{c.n(1, 4)} {name}[{c.n(700, 32000)}]: " + c.pick([f"job {c.n(10**5, 10**6 - 1):x} finished in {c.n(3, 900)} ms", f"kept {c.n(1, 60)} of {c.n(61, 90)} entries", "heartbeat", f"worker {c.n(1, 8)} idle", f"retrying {c.n(1, 3)}/3", f"cache {c.pick(['hit', 'miss'])} for /{c.pick(['a', 'b', 'k', 'q'])}{c.n(10, 999)}", "config unchanged"]))
    return used(c, "run", {"program": "journalctl", "args": ["-u", name, "--since", "-50min"]}, "\n".join(rows), f"Is {name} behaving?", ["Yes. A couple of retries that all went through.", "It looks normal, nothing over a second.", "Quiet. It does its work."])


def source(c, at):
    kind = c.pick(["go", "c", "sql"])
    nouns, verbs = c.some("invoice route ticket basket sensor player shelf booking lesson parcel".split(), 5), c.some("count trim apply sort pack match flush label".split(), 5)
    if kind == "go":
        out = ["package " + nouns[0], "", "import (", '\t"errors"', '\t"time"', ")", ""]
        for v, n in zip(verbs, nouns):
            N = n.capitalize()
            out += [f"// {v.capitalize()}{N} goes over every {n} and stops at the first bad one.", f"func {v.capitalize()}{N}(xs []{N}, limit int) (int, error) {{", "\tn := 0", "\tfor _, x := range xs {", f"\t\tif x.{c.pick(['Weight', 'Age', 'Price', 'Rank'])} > {c.n(3, 900)} {{", f'\t\t\treturn n, errors.New("{n} {c.pick(["too heavy", "too old", "out of range"])}")', "\t\t}", f"\t\tn += {c.n(1, 9)}", "\t}", "\treturn n, nil", "}", ""]
    elif kind == "c":
        out = ["#include <stdint.h>", '#include "board.h"', ""]
        for v, n in zip(verbs, nouns):
            out += [f"static uint16_t {n}_{v}(const uint16_t *buf, uint8_t len)", "{", "    uint32_t sum = 0;", f"    for (uint8_t i = 0; i < len; i += {c.n(1, 4)}) {{", f"        sum += buf[i] >> {c.n(1, 6)};", "    }", f"    return (uint16_t)(sum & 0x{c.n(255, 65535):X});", "}", ""]
    else:
        out = []
        for v, n in zip(verbs, nouns):
            out += [f"-- {v} the {n} table", f"CREATE TABLE IF NOT EXISTS {n}_{c.n(1, 99)} (", "    id INTEGER PRIMARY KEY,", f"    {c.pick(['label', 'title', 'colour'])} TEXT NOT NULL,", f"    amount INTEGER DEFAULT {c.n(0, 50)},", "    created_at TEXT", ");", f"CREATE INDEX idx_{n}_{c.n(100, 999)} ON {n} (created_at);", ""]
    return used(c, "look", {"path": f"{kind}/{verbs[0]}_{nouns[0]}{c.n(1, 70)}.{kind}"}, "\n".join(f"{i + 1:4}  {l}" for i, l in enumerate(out)), f"What's in the {verbs[0]} {nouns[0]} file, in a sentence?",
                ["Five small pieces that look alike. You could fold them into one.", f"It goes through every {nouns[0]} and stops when one is off.", "Nothing exciting, and nothing that calls the network."])


def build(c, at):
    rows, total = [], c.n(40, 120)
    for i in range(total):
        rows.append(f"[{i + 1:3}/{total}] {c.pick(['compile', 'compile', 'compile', 'link', 'copy', 'check'])} {c.pick(['core', 'ui', 'net', 'util', 'vendor', 'assets'])}/{c.pick('abcdefghkmnpqrstw')}{c.n(10, 99)}.{c.pick(['o', 'js', 'css', 'so'])} ({c.n(2, 2400)} ms)")
    return used(c, "run", {"program": "make", "args": ["-j", str(c.n(2, 8))]}, "\n".join(rows) + f"\nfinished in {c.n(20, 190)} s, {c.n(0, 9)} warnings", "Build it once more, will you?", ["It builds.", "Done, a few warnings and no errors.", "Clean build."])


def blend(*parts):
    """A filler that picks among these, by weight."""
    table = [f for w, f in parts for _ in range(w)]
    return lambda c, at: c.pick(table)(c, at)


HOME = blend((9, chat), (2, small_note), (1, nudge), (1, article), (1, mailbox), (1, bank_list))
TALK = blend((4, chat), (7, group), (1, small_note), (1, article), (1, nudge))
WORK = blend((4, chat), (1, small_note), (2, service_log), (2, source), (2, build), (1, article), (1, sensor_dump))
TRADE = blend((6, chat), (2, mailbox), (1, bank_list), (1, small_note), (1, nudge), (1, article))
FIELD = blend((5, chat), (3, sensor_dump), (1, source), (1, small_note), (1, article), (1, mailbox), (1, nudge))


def menu(c):
    return ", ".join(c.some(DISHES, 3))
