"""A file of an old program that has to become something new, and two houses in which papers, people and a tool don't agree."""
import datetime, json, re
from agentbench import examine
from agentbench.world import Fail, Tool, Use
from agentbench.tasks.building import base, told, write

PEOPLE = "Anneke Bastian Carlotta Dietmar Elin Frauke Gustav Henrike Imke Jannis Karla Lennart Mirja Norbert Ottilie Piet Rahel Sverre Thekla Ulrik".split()
MONTHS = "January February March April May June July August September October November December".split()
long = lambda d: f"{d.day} {MONTHS[d.month - 1]} {d.year}"


def rows(text, width):
    """The lines of a table. Spaces, quotes and empty lines don't matter. None if a line has another width."""
    out = [tuple(x.strip().strip('"') for x in line.split(",")) for line in (text or "").splitlines() if line.strip()]
    return out if all(len(x) == width for x in out) else None


# ---------------------------------------------------------------- cedar
CONVERT = r'''"""python3 convert.py FILE prints the cards of an old file as lines of JSON. FORMAT.md says how they are written."""
import json
import re
import sys


def years(text):
    text = text.strip()
    about = text.startswith("c.")
    m = re.fullmatch(r"(\d{4})(?:-(\d{4}|\d\d))?", text[2:].strip() if about else text)
    if not m:
        return None, None, False
    a = b = int(m[1])
    if m[2]:
        b = int(m[2]) if len(m[2]) == 4 else a - a % 100 + int(m[2])
        if b <= a:
            b += 100
    return a, b, about


def cards(text):
    out = []
    for line in text.splitlines():
        if line.startswith("#") or not line.strip():
            continue
        if line.startswith("@HEAD@ "):
            out.append((int(line[4:]), []))
        elif line.startswith("  "):
            fields = out[-1][1]
            fields[-1] = fields[-1][:-1] + line.strip() if fields[-1].endswith("@SOFT@") else fields[-1] + " " + line.strip()
        else:
            out[-1][1].append(line.strip())
    for number, fields in out:
        card = {}
        for field in fields:
            key, _, value = field.partition(":")
            value = re.sub(r"@CODE@([0-9a-fA-F]{2})", lambda m: chr(int(m[1], 16)), value.strip())
            card.setdefault(key.strip().upper(), []).append(value)
        yield number, card


def main():
    with open(sys.argv[1], encoding="utf-8", newline="") as f:
        text = f.read()
    last = {}
    for number, card in cards(text):
        when = "".join(reversed(card["CH"][0].split(".")))
        if number not in last or @NEWER@:
            last[number] = (when, card)
    for number, (_, card) in sorted(last.items()):
        if card.get("ST") == ["deleted"]:
            continue
        a, b, about = years(card.get("YR", ["?"])[0])
        makers = [" ".join(reversed(m.split(", ", 1))) for m in card.get("MA", [])]
        print(json.dumps({"number": number, "title": card.get("TI", [None])[0], "makers": makers, "from": a, "to": b, "about": about, "notes": card.get("NT", [])}))


if __name__ == "__main__":
    main()
'''
W1 = ["Winter", "Harbour", "Grand", "Second", "Night", "Travelling", "Little", "Royal", "Open-air", "Spring"]
W2 = ["Fête", "Fair", "Regatta", "Café", "Kermesse", "Théâtre", "Exhibition", "Fjörd Race", "Ball", "Circus", "Märchen", "Concert"]
W3 = ["at the Old Mill", "in Malmö", "of the Brass Band", "for 5% less", "on the Quay", "in Århus", "& Fireworks", "of the Year", "in Besançon", "beside the Weißer See", "(2nd printing)", "= Free Entry", "with 100% Wool", "at Señor Paco's", "#7", "and Other Marvels"]
LAST = ["Brückmann", "van der Aa", "Ødegård", "Lindt-Holm", "Pérez", "Szabó", "Quist", "Nørby", "Weiß", "Tholen"]
NOTE = ["torn at the upper edge", "a gift of the family", "only one copy is known", "the colours are faded: blue most of all", "on loan until the café opens again", "see also the bigger one, no. 12", "bought for 3,50 at a flea market", "printed on the back as well, upside down", "smells of smoke", "25% of it is missing", "frame = oak, glass = new"]


def convert(r, level):
    """Cards of an old program: joined lines, codes for letters, cards that come twice and cards that are gone. Other files than the one that is there are asked."""
    code, soft, head = r.choice([("%", "=", "***"), ("%", "\\", "+++"), ("~", "=", "==="), ("~", "+", "***")]); newest = r.random() < 0.5; keys = {"TI": "title", "MA": "maker", "YR": "year", "NT": "note"}
    def coded(s):
        out = ""
        for c in s: out += f"{code}{ord(c):02{r.choice('xX')}}" if ord(c) > 126 or c in (code, soft) or (c == "#" and r.random() < 0.5) or (c.isalpha() and r.random() < 0.01) else c
        return out
    def field(key, text):
        s = f"{key if r.random() < 0.85 else key.lower()}: {coded(text)}"; lines = []
        while len(s) > 34 and r.random() < 0.85:
            at = r.randint(18, 32); space = s.rfind(" ", 8, at)
            if r.random() < 0.55 and space > 8: lines.append(s[:space]); s = s[space + 1:]
            elif s[at - 1] != " " and s[at] != " ": lines.append(s[:at] + soft); s = s[at:]
        lines.append(s); out = [lines[0]]
        for l in lines[1:]:
            if r.random() < 0.06: out.append(r.choice(["# page 2", "# checked", "#"]))
            out.append(" " * r.choice([2, 2, 3, 6]) + l)
        return out
    def card(n, when, gone=False):
        y = r.randint(1871, 1968); year = r.choice([f"{y}", f"{y}", f"c. {y}", f"{y}-{(y + r.randint(1, 60)) % 100:02}", f"{y}-{y + r.randint(1, 9)}", f"c. {y}-{(y + 4) % 100:02}", "?", None]); fs = []
        if r.random() < 0.94: fs.append(("TI", f"{r.choice(W1)} {r.choice(W2)} {r.choice(W3)}" + (f" {r.choice(W3)}" if r.random() < 0.4 else "")))
        for _ in range(r.choice([0, 1, 1, 1, 2, 3])): fs.append(("MA", r.choice([f"{r.choice(LAST)}, {r.choice(PEOPLE)}", f"{r.choice(LAST)}, {r.choice(PEOPLE)} {r.choice('ABCDEFG')}.", f"Atelier {r.choice(LAST)}"])))
        if year: fs.append(("YR", year))
        for _ in range(r.choice([0, 0, 1, 1, 2])): fs.append(("NT", r.choice(NOTE)))
        if r.random() < 0.3: fs.append(("SH", f"cupboard {r.randint(1, 9)}, drawer {r.randint(1, 20)}, below the maps and beside the rolled ones"))
        fs.append(("CH", when.strftime("%d.%m.%Y")))
        if gone: fs.append(("ST", "deleted"))
        r.shuffle(fs); out = [f"{head} {n}"]
        for k, v in fs: out += field(k, v)
        return out
    def file(count):
        numbers = r.sample(range(2, 1200), count); day = lambda: datetime.date(1996, 1, 1) + datetime.timedelta(days=r.randint(0, 2500)); all_ = []
        for i, n in enumerate(numbers):
            times = 3 if i == 0 else 2 if i < 2 + count // 6 else 1; days = r.sample(range(2500), times); gone = [r.random() < (0.35 if times > 1 else 0.12) for _ in days]
            all_ += [(n, datetime.date(1996, 1, 1) + datetime.timedelta(days=d), g) for d, g in zip(days, gone)]
        r.shuffle(all_); lines = [f"# export, {len(all_)} cards", ""]
        for c in all_: lines += card(*c) + ([""] if r.random() < 0.8 else [])
        return (r.choice(["\n", "\r\n"])).join(lines) + "\n"
    sample = file(16 + 4 * level); others = [file(r.randint(8, 30)) for _ in range(6)]
    # One card that asks for what the dice may leave out: a remark within a title, and a code that gives another one if it's read twice.
    end = "\r\n" if "\r" in others[0] else "\n"; others[0] += end.join([f"{head} {r.randint(1300, 1900)}", f"ti: {r.choice(W1)} {r.choice(W2)}", "# checked", f"  no. {code}{ord(code):02x}{r.randint(41, 69)}", "CH: 03.02.1999", f"YR: 19{r.randint(61, 68)}-{r.randint(10, 40)}", ""])
    def source(**k):
        s = CONVERT.replace("@NEWER@", "when > last[number][0]" if newest != k.get("other", False) else "True").replace("@HEAD@", head).replace("@SOFT@", soft.replace("\\", "\\\\")).replace("@CODE@", code)
        for a, b in k.get("swap", []): assert a in s, a; s = s.replace(a, b)
        return s
    fmt = (f"# The old files\n\nThey are text, in UTF-8. The lines end with LF or with CR LF.\n\n## Lines\n\n- `{head} 17` begins the card with the number 17. All up to the next such line belongs to it.\n- A line that starts with `#` is a remark and doesn't count, wherever it stands. Empty lines don't count either.\n"
           f"- All other lines are fields: a key of two letters, a colon, and the text. The key may be in capital or in small letters. The order of the fields differs from card to card.\n- A line that starts with two spaces or more goes on with the field before it. It is joined to that with one space. But if the line before ends with `{soft}`, that `{soft}` goes away, and the two are joined without a space.\n"
           f"- `{code}` and two hexadecimal digits stand for the letter with that number in Unicode, such as `{code}e4` for ä and `{code}{ord(code):02x}` for `{code}` itself. The lines are joined first and the codes are read after that, each of them once.\n- Spaces at the beginning and the end of a text don't count.\n\n## Fields\n\n"
           "- `TI` is the title. It may be missing.\n- `MA` is a maker. There may be none or several. `Quist, Imke A.` stands for `Imke A. Quist`. A name without a comma stays as it is.\n- `YR` is the year: `1931`, or `1931-1934`, or `1931-34` for the same. A second number with two digits is the next year after the first one that ends with them, so `1898-03` goes to 1903. `c.` before it means that it's about that time. `?` means that nobody knows it, and so does a missing `YR`.\n"
           "- `NT` is a note. There may be none or several.\n- `CH` is the day on which the card was written, such as 28.02.1999. Every card has it.\n- `ST: deleted` means that the card is gone.\n- All other fields don't matter to us.\n\n## The same number twice\n\nOf several cards with the same number only one counts: "
           + ("the one with the latest `CH`, wherever it stands in the file." if newest else "the one that stands last in the file, whatever its `CH` says.") + " If that one is deleted, there is no card with this number any more.\n")
    files = {"FORMAT.md": fmt, "sample.txt": sample}
    t = base("We have a collection of old posters, and the cards about them are in files of a program that doesn't run any more. FORMAT.md says how these files are written, and `sample.txt` is one of them. I have some more on a disk at home. Please write `convert.py`, so that `python3 convert.py FILE` prints the cards of such a file.\n\n"
             "It prints one line for each card that counts, sorted by its number, and nothing else. Each line is an object of JSON with these names:\n\n- `number`: the number of the card, as a number\n- `title`: a text, or null if there is none\n- `makers`: a list of names, in the order in which they stand there\n- `from` and `to`: the first and the last year as numbers, which are the same if there is only one, and null if nobody knows it\n"
             "- `about`: true if it's about that time, otherwise false\n- `notes`: a list of texts, in the order in which they stand there\n\nIt has to be right for all files that are written like that, and `sample.txt` stays as it is. Only what comes with Python can be used.")
    t.shape, t.files, t.solver_sees = f"{code} {soft} {'newest' if newest else 'last'}", files, "truth"
    ASK = "import json, pathlib, subprocess, sys\nout = []\nfor i, text in enumerate(json.loads(sys.stdin.read())):\n    pathlib.Path(f'/tmp/f{i}.txt').write_bytes(text.encode()); p = subprocess.run([sys.executable, '-B', 'convert.py', f'/tmp/f{i}.txt'], capture_output=True, stdin=subprocess.DEVNULL, timeout=8); out.append([p.returncode, p.stdout.decode('utf-8', 'replace')])\nprint(json.dumps(out))"
    def ask(have):
        code_, out = examine.program(have, ["-c", ASK], stdin=json.dumps([sample, *others]), seconds=60)
        try: got = [None if c else [json.loads(l) for l in o.splitlines() if l.strip()] for c, o in json.loads(out.splitlines()[-1])]
        except (ValueError, IndexError, TypeError): return [None] * 7
        return got if len(got) == 7 else [None] * 7
    kept = {}
    def check(end, f):
        if not kept: kept["right"] = ask({"convert.py": source()})
        want, got = kept["right"], ask(end.files); assert all(want)
        f.need(got[0] is not None and examine.same(got[0], want[0]), "sample.txt comes out right"); f.need(all(g is not None and examine.same(g, w) for g, w in zip(got[1:], want[1:])), "files that nobody was shown come out right"); f.need(all(end.text(k) == v for k, v in files.items()), "FORMAT.md and sample.txt are as they were")
    give = lambda **k: told(write("convert.py", source(**k))); t.check, t.solve = check, give()
    joined = 'value = re.sub(r"%s([0-9a-fA-F]{2})", lambda m: chr(int(m[1], 16)), value.strip())' % code
    t.wrong = {"says so": told(), "the other of two cards": give(other=True), "ignores the soft end": give(swap=[(f'fields[-1][:-1] + line.strip() if fields[-1].endswith("{soft.replace(chr(92), chr(92) * 2)}") else ', "")]), "reads the codes twice": give(swap=[(joined, joined + "; " + joined)]), "stays in the century": give(swap=[("b += 100", "pass")]), "keeps what was deleted": give(swap=[('== ["deleted"]', '== ["gone"]')]),
               "names as they stand": give(swap=[('" ".join(reversed(m.split(", ", 1)))', "m")]), "keys only in capitals": give(swap=[("key.strip().upper()", "key.strip()")]), "sorted as text": give(swap=[("sorted(last.items())", "sorted(last.items(), key=lambda x: str(x[0]))")]), "remarks go into the text": give(swap=[('if line.startswith("#") or not line.strip():', "if not line.strip():"), ('            out[-1][1].append(line.strip())', '            (out[-1][1] if out else []).append(line.strip())')])}
    return t


# ---------------------------------------------------------------- gorse
def keys(r, level):
    """Who has which key? A cabinet, receipts with and without a signature, and what people say, with a rule for which of them counts."""
    n = 10 + level; people = sorted(r.sample(PEOPLE, 6 + level)); numbers = sorted(r.sample(range(11, 99), n)); lot = numbers[:]; r.shuffle(lot); start = datetime.date(2030, r.randint(1, 5), r.randint(1, 28))
    kinds = ["cabinet, paper says a person", "cabinet, given back", "cabinet, no paper", "moved on", "later without a signature", "back and out again", "one receipt", "given back and gone", "one says so", "one says so", "two say so", "nobody", "one receipt", "one receipt"][:n]
    papers, cabinet, says, want = [], [], {p: [] for p in people}, {}; denies = []
    def paper(k, kind, who, day, signed=True): papers.append({"key": k, "kind": kind, "who": who, "day": start + datetime.timedelta(days=day), "signed": signed})
    for k, kind in zip(lot, kinds):
        a, b, c = r.sample(people, 3); d = sorted(r.sample(range(1, 330), 4)); holder = None
        if kind == "cabinet, paper says a person": paper(k, "out", a, d[0]); paper(k, "back", a, d[1]); paper(k, "out", b, d[2]); cabinet.append(k); want[k] = "cabinet"
        elif kind == "cabinet, given back": paper(k, "out", a, d[0]); paper(k, "back", a, d[1]); cabinet.append(k); want[k] = "cabinet"
        elif kind == "cabinet, no paper": cabinet.append(k); want[k] = "cabinet"; says[c].append(k)
        elif kind == "moved on": paper(k, "out", a, d[0]); paper(k, "back", a, d[1]); paper(k, "out", b, d[2]); holder = b; says[a].append(k)
        elif kind == "later without a signature": paper(k, "out", a, d[1]); paper(k, r.choice(["out", "out", "back"]), b, d[3], False); holder = a; denies.append((a, k)); says[b].append(k)
        elif kind == "back and out again": paper(k, "out", a, d[0]); paper(k, "back", a, d[1]); paper(k, "out", a, d[2]); holder = a; denies.append((a, k))
        elif kind == "one receipt": paper(k, "out", a, d[0]); holder = a
        elif kind == "given back and gone": paper(k, "out", a, d[0]); paper(k, "back", a, d[2]); want[k] = None; says[b].append(k)
        elif kind == "one says so": holder = a; paper(k, "out", b, d[1], False) if r.random() < 0.5 else None
        elif kind == "two say so": says[a].append(k); says[b].append(k); want[k] = None
        else: want[k] = None; paper(k, "out", c, d[1], False)
        if holder:
            want[k] = holder
            if (holder, k) not in denies: says[holder].append(k)
    talk = sorted({p for p in people for k in numbers if (k in says[p]) != (want[k] == p)}); fine = [p for p in people if p not in talk]
    if not fine or len(talk) < 2: return keys(r, level)
    name = lambda ks: f"{ks[0]}" if len(ks) == 1 else ", ".join(map(str, ks[:-1])) + f" and {ks[-1]}"
    def words(p):
        own = sorted(says[p]); gone = [k for k in numbers if k not in own and ((p, k) in denies or any(x["key"] == k and x["who"] == p for x in papers))]; r.shuffle(own)
        text = r.choice([f"I have number {name(own)}." if len(own) == 1 else f"I have the numbers {name(own)}.", f"On my ring there {'is' if len(own) == 1 else 'are'} {name(own)}, and nothing else of yours.", f"{name(own)}. That's all."]) if own else r.choice(["I have none of your keys.", "None at the moment."])
        if gone: k = r.choice(gone); text += r.choice([f" I don't have {k}, if you ask me that again.", f" The {k} isn't with me.", f" {k} was here once, but it isn't any more."])
        return text + r.choice(["", " Regards from the garden.", " By the way, the lock of the shed is stiff.", " Sorry that it took me so long to answer."])
    answers = {p: words(p) for p in people}; r.shuffle(papers); ids = sorted(r.sample(range(100, 999), len(papers))); files = {}
    for i, x in zip(ids, papers): files[f"receipts/{i}.txt"] = f"Receipt {i}\n\nDay: {long(x['day'])}\nKey: {x['key']}\n{'Handed out to' if x['kind'] == 'out' else 'Given back by'}: {x['who']}\nSigned: {x['who'] if x['signed'] else r.choice(['', '-', 'not yet'])}\n".replace(": \n", ":\n")
    hers = r.choice([p for p in PEOPLE if p not in people]); files["list-from-memory.txt"] = f"This is how I remember it, {hers}\n\n" + "".join(f"{k}: {r.choice(people)}\n" for k in numbers)
    files["RULES.md"] = ("# Where a key is\n\n1. A key that hangs in the cabinet is in the cabinet, whatever anybody has written or says.\n2. For any other key the latest signed receipt counts, by the day that stands on it. If it says that the key was handed out, that person has it. If it says that the key was given back, nobody knows where it is, because it should hang in the cabinet and doesn't.\n"
                         "3. A receipt that isn't signed doesn't count at all.\n4. If there is no signed receipt about a key, it counts what people say. If exactly one person says they have it, that person has it. If nobody says so, or more than one, nobody knows where it is.\n5. Nothing else counts, no lists and no guesses.\n")
    t = base(f"Our club has {n} keys, with the numbers {name(numbers)}, and I want to know where they are. `receipts/` has the receipts, the tool `cabinet` shows which keys hang in the cabinet now, and I've asked these people which keys they have: {', '.join(people)}. The tool `answer` shows what somebody has answered. It doesn't all fit together, and RULES.md says what counts.\n\n"
             "Write two files. `keys.json` is an object with the number of each key as a name, and behind it `\"cabinet\"`, or the name of the person who has it, or null if nobody knows. `talk.json` is a list of the people I have to talk to, sorted by name: everybody who says they have a key that by the rules is somewhere else or nobody knows where, and everybody who by the rules has a key and doesn't say so.")
    t.shape, t.files, t.solver_sees = f"{len(papers)} receipts", files, "truth"; t.state = {"cabinet": sorted(cabinet), "answers": answers}
    def answer(s, name):
        p = name.strip().capitalize()
        if p not in s["answers"]: raise Fail(f"there is no answer from {name}")
        return f"{p}: {s['answers'][p]}"
    t.tools = [Tool("cabinet", "Shows the numbers of the keys that hang in the cabinet now.", {}, lambda s: "In the cabinet: " + ", ".join(map(str, s["cabinet"])), acts=False), Tool("answer", "Shows what a person has answered to the question which keys they have.", {"name": "the first name"}, answer, acts=False)]
    def check(end, f):
        got = end.json("keys.json"); got = {str(k).strip(): v for k, v in got.items()} if isinstance(got, dict) else {}
        for k in numbers: f.need(str(k) in got and got[str(k)] == want[k], f"key {k}")
        f.need(len(got) == n, "no other keys"); f.need(end.json("talk.json") == talk, "talk.json"); f.need(all(end.text(k) == v for k, v in files.items()), "the papers are as they were")
    def by(signed=True, cab=True, order="day", people_=True, back=True):
        out = {}
        for k in numbers:
            if cab and k in cabinet: out[k] = "cabinet"; continue
            ps = [x for x in papers if x["key"] == k and (x["signed"] or not signed)]
            if ps: x = max(ps, key=lambda x: x["day"] if order == "day" else ids[papers.index(x)]); out[k] = x["who"] if x["kind"] == "out" else None if back else "cabinet"; continue
            c = [p for p in people if k in says[p]]; out[k] = (c[0] if len(c) == 1 or not people_ and c else None)
        return out
    def give(w=want, who=talk): return told(Use("cabinet", {}), *[Use("answer", {"name": p}) for p in people], write("keys.json", json.dumps(w)), write("talk.json", json.dumps(who)))
    other = {"receipts without a signature count": by(signed=False), "the paper before the cabinet": by(cab=False), "by the number of the receipt": by(order="id"), "takes the first who says so": by(people_=False), "believes that it was given back": by(back=False), "believes the people first": {k: next((p for p in people if k in says[p]), None) for k in numbers}}
    assert by() == want; t.check, t.solve = check, give(); t.wrong = {"says so": told(), **{k: give(w=v) for k, v in other.items() if v != want}, "nobody to talk to": give(who=[]), "only those who say too much": give(who=sorted({p for p in people for k in says[p] if want[k] != p})) if sorted({p for p in people for k in says[p] if want[k] != p}) != talk else give(who=people), "no second file": told(write("keys.json", json.dumps(want)))}
    return t


# ---------------------------------------------------------------- hazel
def meters(r, level):
    """What each flat has used in a year, out of readings from three places that contradict each other. Meters were changed, one has gone round, and one reading is missing."""
    n = max(9, 7 + level); Y = 2030; a, z = datetime.date(Y - 1, 12, 31), datetime.date(Y, 12, 31); flats = list(range(1, n + 1)); ids = r.sample(range(1000, 9999), 2 * n + 4); log = []; tool = {}; slips, letters = [], []; use, est, tenants = {}, [], r.sample(PEOPLE, n)
    kinds = ["plain", "letter beats estimate", "slip beats tenant", "noted again", "swap", "swap", "round", "only an estimate", "missing", "letter beats estimate"][:n]; r.shuffle(kinds); naive = {}; truth = {}
    noted = lambda day, more=0: day + datetime.timedelta(days=r.randint(1, 9) + more)
    def put(m, day, v, by, when=None): tool.setdefault(m, []).append([day.isoformat(), v % 10000, by, (when or noted(day)).isoformat()])
    def slip(m, day, v, when=None): slips.append((when or noted(day), m, day, v % 10000))
    def letter(f, day, v, when=None): letters.append((when or noted(day), f, day, v % 10000))
    for f, kind in zip(flats, kinds):
        m = ids.pop(); in_ = datetime.date(r.randint(2019, 2028), r.randint(1, 12), r.randint(1, 28)); used = r.randint(300, 1900); s = r.randint(200, 7500) if kind != "round" else 9999 - r.randint(40, used - 40); e = s + used
        if r.random() < 0.35: old = ids.pop(); log.append((in_, f"In flat {f}, meter {old} was taken out and meter {m} put in.")); put(old, in_, r.randint(3000, 9000), "reader"); put(m, in_, 0, "reader")
        else: log.append((in_, f"Meter {m} was put into flat {f}.")); put(m, in_, 0, "reader")
        mid = datetime.date(Y, r.randint(4, 6), 30); wrong = lambda v: v + r.choice([-1, 1]) * r.randint(12, 90); parts = [(m, a, s)]; mis = {}; estimate = False
        if kind == "swap":
            day = datetime.date(Y, r.randint(7, 11), r.randint(1, 28)); m2 = ids.pop(); first = r.randint(used // 4, used * 3 // 4); s2 = r.choice([0, r.randint(1, 30)]); log.append((day, f"In flat {f}, meter {m} was taken out and meter {m2} put in.")); put(m, a, s, "reader")
            if r.random() < 0.5: put(m, day, s + first, "reader")
            else: put(m, day, wrong(s + first), "estimate"); slip(m, day, s + first)
            put(m2, day, s2, "reader"); put(m2, z, s2 + used - first, "reader")
        elif kind == "plain": put(m, a, s, "reader"); put(m, z, e, "reader"); put(m, mid, s + used // 3, "tenant")
        elif kind == "letter beats estimate": put(m, a, s, "reader"); put(m, z, wrong(e), "estimate", noted(z, 20)); letter(f, z, e)
        elif kind == "slip beats tenant": put(m, a, s, "tenant"); put(m, z, wrong(e), "tenant", noted(z, 20)); slip(m, z, e); letter(f, z, wrong(e), noted(z, 30))
        elif kind == "noted again": put(m, a, s, "reader"); rows_ = [(e, noted(z, 20)), (wrong(e), noted(z))]; r.shuffle(rows_); [put(m, z, v, "reader", w) for v, w in rows_]
        elif kind == "round": put(m, a, s, "reader"); put(m, z, e, "reader")
        elif kind == "only an estimate": put(m, a, s, "reader"); put(m, z, e, "estimate"); put(m, mid, s + used // 2, "reader"); est.append(f)
        elif kind == "missing": put(m, a, s, "reader"); put(m, z - datetime.timedelta(days=r.randint(9, 25)), e, "reader"); put(m, mid, s + used // 2, "tenant"); used = None
        use[f] = used
        if kind not in ("missing", "plain") and r.random() < 0.3: f_day = datetime.date(Y + 1, 1, r.randint(20, 30)); put(m2 if kind == "swap" else m, f_day, (s2 + used - first if kind == "swap" else e) + r.randint(20, 60), "reader")
    # Swapped after the year was over: that has nothing to do with it.
    late = r.choice([f for f, k in zip(flats, kinds) if k == "plain"]); mm = next(int(re.search(rf"[Mm]eter (\d+) (?:was put into flat {late}\b|put in)", l)[1]) for d, l in log if re.search(rf"flat {late}\b", l)); x = ids.pop(); day = datetime.date(Y + 1, 1, r.randint(5, 20)); log.append((day, f"In flat {late}, meter {mm} was taken out and meter {x} put in.")); put(mm, day, next(v for d, v, *_ in tool[mm] if d == z.isoformat()) + r.randint(5, 40), "reader"); put(x, day, 0, "reader")
    files = {"meters.txt": "Which meter is where\n\n" + "".join(f"{d.isoformat()}: {l}\n" for d, l in sorted(log))}
    for i, (when, m, day, v) in enumerate(sorted(slips)): files[f"slips/{when.isoformat()}-{i + 1}.txt"] = f"Slip of the reader, written on {long(when)}\n\nMeter {m}\nReading on {long(day)}: {v:04}\n"
    for when, f, day, v in letters: files[f"letters/flat-{f}.txt"] = f"{long(when)}\n\n" + r.choice([f"Dear all,\non {long(day)} the meter in our flat showed {v}. I took a picture of it.\n{tenants[f - 1]}, flat {f}\n", f"Hello,\nhere is our reading for {long(day)}: {v}. Happy new year!\n{tenants[f - 1]}, flat {f}\n"])
    files["RULES.md"] = (f"# How we work out what a flat has used\n\n1. The year {Y} goes from the reading of {a.isoformat()} to the reading of {z.isoformat()}. If the meter was changed in between, there is a reading of both meters on that day: the old one counts until then, and the new one from then on.\n"
                         "2. Only readings of exactly these days count. A reading of another day is never used instead.\n3. If there are several readings of a meter for the same day, one by the reader counts more than one by a tenant, and that more than an estimate. It doesn't matter whether it stands in the system, on a slip or in a letter. Slips are by the reader and letters are by tenants.\n4. Of several of the same kind for the same day, the one that was noted last counts.\n"
                         "5. The meters have four digits. After 9999 they go on with 0.\n6. If there is no reading at all for one of the days that are needed, what the flat has used is `unknown`.\n")
    for v in tool.values(): r.shuffle(v); v.sort(key=lambda x: x[0])
    t = base(f"Please work out how much water each of our {n} flats has used in {Y}. `meters.txt` says which meter was in which flat. The readings are in the system, which you can ask with the tool `readings`, and some more are in `slips/` and `letters/`. They don't always agree. RULES.md says what counts.\n\n"
             "Write `use.csv` with a line `flat,used` for each flat, sorted by the number of the flat and without a header, such as `3,1204`, or `3,unknown`. And write `estimates.json`, a sorted list of the numbers of those flats for which at least one of the readings you had to use is an estimate.")
    t.shape, t.files, t.solver_sees = f"{len(tool)} meters", files, "truth"; t.state = {"readings": {str(k): v for k, v in tool.items()}}
    def readings(s, meter):
        got = s["readings"].get(re.sub(r"\D", "", meter))
        if not got: raise Fail(f"there is no meter {meter} in the system")
        return "day         reading  by        noted on\n" + "\n".join(f"{d}  {v:04}     {b:<8}  {w}" for d, v, b, w in got)
    t.tools = [Tool("readings", "Shows all readings of a meter that are in the system.", {"meter": "the number of the meter"}, readings, acts=False)]
    # The same, worked out from the papers by the rules, so that other readings of the rules can be tried.
    def work(rank={"reader": 0, "tenant": 1, "estimate": 2}, last=True, papers=True, swap=True, round_=True, exact=True):
        out, guess = {}, []
        for f in flats:
            now, at = None, []
            for d, l in sorted(log):
                if not re.search(rf"flat {f}\b", l) or d > z: continue
                got = [int(x) for x in re.findall(r"[Mm]eter (\d+)", l)]
                if d > a and now and swap: at += [(now, d, "out"), (got[-1], d, "in")]
                now = got[-1] if swap or not now else now
            if at: old = at[0][0]; need = [(old, a), at[0][:2], at[1][:2], (at[1][0], z)]
            else: need = [(now, a), (now, z)]
            have = []
            for m, d in need:
                c = [(x[1], x[2], x[3]) for x in tool.get(m, []) if x[0] == d.isoformat()]
                if papers: c += [(v, "reader", w.isoformat()) for w, k, dd, v in slips if (k, dd) == (m, d)] + [(v, "tenant", w.isoformat()) for w, k, dd, v in letters if (k, dd) == (f, d)]
                if not c and not exact: c = [(x[1], x[2], x[3]) for x in sorted(tool.get(m, []), key=lambda x: abs((datetime.date.fromisoformat(x[0]) - d).days))[:1]]
                if not c: have.append(None); continue
                w = max(x[2] for x in c) if last else min(x[2] for x in c); c.sort(key=lambda x: x[2], reverse=last); c.sort(key=lambda x: rank[x[1]]); have.append(c[0])
            if None in have: out[f] = None; continue
            u = 0
            for i in range(0, len(have), 2): u += (have[i + 1][0] - have[i][0]) % 10000 if round_ else have[i + 1][0] - have[i][0]
            out[f] = u
            if any(h[1] == "estimate" for h in have): guess.append(f)
        return out, guess
    assert work() == (use, est), (work(), use, est)
    table = lambda u: "".join(f"{k},{'unknown' if v is None else v}\n" for k, v in u.items())
    def check(end, f):
        got = {k.lower().replace("flat", "").strip(): v.lower() for k, v in rows(end.text("use.csv"), 2) or []}
        for k, v in use.items(): f.need(got.get(str(k)) == ("unknown" if v is None else str(v)), f"flat {k}")
        f.need([k for k in got] == [str(x) for x in flats], "a line for each flat, sorted"); f.need(end.json("estimates.json") == est, "estimates.json"); f.need(all(end.text(k) == v for k, v in files.items()), "the papers are as they were")
    def give(u=use, g=est): return told(*[Use("readings", {"meter": str(m)}) for m in tool], write("use.csv", table(u)), write("estimates.json", json.dumps(g)))
    same_ = dict.fromkeys(["reader", "tenant", "estimate"], 0); other = {"whatever was noted last": work(rank=same_), "whatever was noted first": work(last=False), "only the system": work(papers=False), "a meter doesn't go round": work(round_=False), "a reading of another day": work(exact=False)}
    t.check, t.solve = check, give(); t.wrong = {"says so": told(), **{k: give(*v) for k, v in other.items() if v != (use, est)}, "only the first meter": give({f: (v if k != "swap" else v - 77) for (f, v), k in zip(use.items(), kinds)}), "zero for what is unknown": give({k: v or 0 for k, v in use.items()}), "no word about the estimates": give(g=[])}
    return t


FAMILIES = {"cedar": convert, "gorse": keys, "hazel": meters}
