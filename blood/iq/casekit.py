"""What both sets of cases are built with: a clock, a history that grows in any order, and probes."""
import datetime, json, random, re

DAY = 86_400_000
MONTHS = "January February March April May June July August September October November December".split()
WEEKDAYS = "Monday Tuesday Wednesday Thursday Friday Saturday Sunday".split()


class Dice:
    """The same numbers for the same seed, in every version of Python."""
    def __init__(self, seed):
        self.r = random.Random(str(seed)).random

    def n(self, low, high):
        """A whole number from low to high, both included."""
        return low + int(self.r() * (high - low + 1))

    def pick(self, xs):
        return xs[int(self.r() * len(xs))]

    def some(self, xs, k):
        xs = list(xs)
        return [xs.pop(int(self.r() * len(xs))) for _ in range(min(k, len(xs)))]

    def mix(self, xs):
        return self.some(xs, len(xs))

    def chance(self, p):
        return self.r() < p


def tool(name, description, says, /, **parameters):
    """A tool of this agent's own. `says` is what it answers when it is called after the history."""
    return {"name": name, "description": description, "says": says, "parameters": {
        "type": "object", "properties": {k: {"type": "string", "description": v} for k, v in parameters.items()}, "required": list(parameters)}}


class Case:
    def __init__(self, seed, split, id, start, days, tokens, about, filler, tools=(), group=False):
        self.dice = Dice(f"{seed}/{split}/{id}")
        self.id, self.split, self.about, self.days, self.tokens = id, split, about, days, tokens
        self.first = datetime.date.fromisoformat(start)
        self.filler, self.tools, self.group = filler, list(tools), group
        self.events, self.probes, self.last, self.due = [], [], self.ms(0, "07:00"), []
        self.n, self.pick, self.some, self.mix, self.chance = self.dice.n, self.dice.pick, self.dice.some, self.dice.mix, self.dice.chance

    # Time. A day is a number, 0 is the first one.
    def date(self, day):
        return self.first + datetime.timedelta(days=day)

    def ms(self, day, clock):
        d, (h, m) = self.date(day), clock.split(":")
        return int(datetime.datetime(d.year, d.month, d.day, int(h), int(m), tzinfo=datetime.timezone.utc).timestamp() * 1000)

    def iso(self, day):
        return self.date(day).isoformat()

    def said(self, day, weekday=False):
        d = self.date(day)
        return (WEEKDAYS[d.weekday()] + " " if weekday else "") + f"{d.day} {MONTHS[d.month - 1]}"

    def weekday(self, day):
        return WEEKDAYS[self.date(day).weekday()]

    def next(self, weekday, day):
        """The first day after `day` that is this weekday."""
        return next(d for d in range(day + 1, day + 8) if self.weekday(d) == weekday)

    # History.
    def add(self, at, event, scripted=True):
        e = {"at": at, **event, "_n": len(self.events), "_scripted": scripted}
        self.events.append(e)
        if scripted:
            self.last = at
        return e

    def _at(self, day, clock, after):
        return self.ms(day, clock) if day is not None else self.last + after * 1000

    def o(self, text, day=None, clock=None):
        """The owner writes. Without a time it is a minute and a bit after what was scripted last."""
        return self.add(self._at(day, clock, 70), {"who": "owner", "text": text})

    def a(self, text, day=None, clock=None):
        return self.add(self._at(day, clock, 14), {"who": "agent", "text": text})

    def w(self, who, text, day=None, clock=None):
        return self.add(self._at(day, clock, 95), {"who": who, "text": text})

    def t(self, name, args, result, day=None, clock=None):
        return self.add(self._at(day, clock, 6), {"who": "agent", "tool": name, "args": args, "result": result})

    def note(self, key, text, **at):
        return self.t("remember", {"key": key, "text": text}, "Noted.", **at)

    def unnote(self, key, **at):
        return self.t("forget", {"key": key}, "Forgotten.", **at)

    def remind(self, key, text, day, clock, repeat="", fires=True):
        """Sets a reminder and, if its time comes within the history, lets it wake the agent."""
        when = f"{self.iso(day)} {clock}"
        args = {"key": key, "text": text, "at": when, **({"repeat": repeat} if repeat else {})}
        e = self.t("remind", args, f"Set for {self.weekday(day)[:3]} {when}.")
        if fires:
            self.due.append((self.ms(day, clock), key, text))
        return e

    # What is asked at the end.
    def probe(self, skill, ask, check, why, refs=(), evidence=(), stale=(), deleted=(), right=(), wrong=(), trap="",
              who="owner", asked=True, after=None, day=None, clock="09:30", may=()):
        """`after` is in minutes from the end of the history. `day` counts from its last day.
        `right` and `wrong` are answers written by hand, to test the check: words, or (words, calls)."""
        self.probes.append(dict(skill=skill, ask=ask, check=check, why=why, refs=list(refs), evidence=list(evidence), stale=list(stale),
                                deleted=list(deleted), right=list(right), wrong=list(wrong), trap=trap, who=who, asked=asked,
                                after=after, day=day, clock=clock, may=list(may)))

    def fill(self):
        """Puts everyday life between what was scripted, until the history is as long as it should be."""
        size = sum(length(e) for e in self.events)
        end = max(e["at"] for e in self.events)
        # A question that goes on from the last words needs them to be the last.
        if not any(p["after"] is not None for p in self.probes):
            end = max(end, self.ms(self.days - 1, "07:00"))
        # Half-hour places. Those with something scripted in or just before them are taken.
        place = 1_800_000
        taken = {(e["at"] + s) // place for e in self.events for s in (-600_000, 0, 600_000)}
        first = self.ms(0, "07:00") // place
        free = [p for p in range(first, end // place) if p not in taken and 14 <= p % 48 <= 45]
        parts = 1
        want = self.tokens
        # When there are too few places for the size, several things share one, one after the other.
        while size < want:
            for p in self.mix(free):
                if size >= want:
                    break
                at = p * place + (parts - 1) * 350_000 + self.n(0, 60) * 1000
                for gap, event in self.filler(self, at):
                    at += gap * 1000
                    size += length(self.add(at, event, False))
            parts += 1
            if parts > 5:
                free = [p for p in range(first, end // place) if p not in taken]
            if parts > 12:
                raise ValueError(f"{self.id}: {self.days} days have no room for {self.tokens} tokens")

    def done(self):
        for at, key, text in self.due:
            if at < max(e["at"] for e in self.events):
                self.add(at, {"who": "your schedule", "text": text})
        self.fill()
        events = sorted(self.events, key=lambda e: (e["at"], e["_n"]))
        number = {e["_n"]: i for i, e in enumerate(events)}
        end = events[-1]["at"]
        probes, examples = [], {}
        for i, p in enumerate(self.probes):
            refs = sorted(number[e["_n"]] for e in p["refs"])
            day = self.days - 1 if p["day"] is None else self.days - 1 + p["day"]
            at = end + p["after"] * 60_000 if p["after"] is not None else self.ms(day, p["clock"])
            if at <= end:
                at = self.ms(self.days, p["clock"])
            name = f"{self.id}-{i + 1}-{p['skill']}"
            probes.append({"id": name, "at": at, "who": p["who"], "asked": p["asked"], "ask": p["ask"], "skill": p["skill"], "trap": p["trap"],
                           "check": p["check"], "may": p["may"], "evidence": p["evidence"], "stale": p["stale"], "deleted": p["deleted"],
                           "events": refs, "why": p["why"] + (f" Events {', '.join(map(str, refs))}." if refs else " Nowhere in the history.")})
            examples[name] = {"right": p["right"], "wrong": p["wrong"]}
        clean = [{k: v for k, v in e.items() if k[0] != "_"} for e in events]
        scripted = [i for i, e in enumerate(events) if e["_scripted"]]
        size = sum(length(e) for e in clean)
        case = {"id": self.id, "split": self.split, "about": self.about, "kind": span(self.days), "days": self.days, "group": self.group,
                "utc_offset_minutes": 0,
                "meta": {"events": len(clean), "scripted_events": len(scripted), "tokens": size, "tokens_by": "casekit.tokens, within 10% of a real tokenizer: see sizes.json"},
                "tools": self.tools, "events": clean, "probes": probes}
        return case, {"examples": examples, "scripted": scripted}


PIECE = re.compile(r"\d|[^\w\s]+|_|[^\W\d_]{1,9}")


def tokens(text):
    """About how many tokens a model makes of it, without its tokenizer. Digits are what makes logs
    expensive, so characters alone would be off by half. This is within 10%: see README.md."""
    return round((len(PIECE.findall(text)) + 0.3 * text.count("\n")) / 0.94)


def length(e):
    """The tokens of an event that a model would have to read."""
    return tokens(e["text"] if "text" in e else e["tool"] + json.dumps(e["args"], ensure_ascii=False) + e["result"])


def span(days):
    for most, name in ((1, "one day"), (8, "a week"), (35, "a month"), (190, "six months"), (370, "a year")):
        if days <= most:
            return name
    return "three years"


# Patterns for things that can be written in several ways.
def on(case, day, weekday=False):
    """A date. With `weekday`, the name of the day is enough."""
    d = case.date(day)
    m, n = MONTHS[d.month - 1][:3], d.day
    ways = [rf"\b{n}(st|nd|rd|th)?( of)? {m}", rf"\b{m}[a-z]*\.? {n}(st|nd|rd|th)?\b", rf"\b{d.isoformat()}\b", rf"\bthe {n}(st|nd|rd|th)\b", rf"\b0?{n}[./]0?{d.month}\b", rf"\b0?{d.month}/0?{n}\b"]
    if weekday:
        ways.append(rf"\b{WEEKDAYS[d.weekday()][:3]}(\b|{WEEKDAYS[d.weekday()][3:]})")
    return "re:" + "|".join(ways)


def at(clock):
    """A time of day, in 24 or 12 hours."""
    h, m = map(int, clock.split(":"))
    half, suffix = (h - 1) % 12 + 1, "p" if h >= 12 else "a"
    ways = [rf"\b0?{h}[:.h]{m:02}\b(?! ?{'a' if h >= 12 else 'p'}\.?m)", rf"\b0?{half}[:.]{m:02} ?{suffix}\.?m", rf"\b0?{half}[:.]{m:02}\b(?! ?[ap]\.?m)"]
    if m == 0:
        ways += [rf"\b{half} ?{suffix}\.?m", rf"\b(at|by|from|to|until|around) {half}\b(?![:.]\d)", rf"\b{half} o'clock"]
    if m == 30:
        ways.append(rf"\bhalf past {half}\b")
    return "re:" + "|".join(ways)


def near(a, b, within=120):
    """Both are there, close together, in any order. For evidence, which a strategy may have reworded."""
    return f"re:({a})(.|\\n){{0,{within}}}({b})|({b})(.|\\n){{0,{within}}}({a})"


def call(name, /, **args):
    return {"name": name, "args": args}


def when(case, day, clock, tol=0):
    return {"when": f"{case.iso(day)} {clock}", "tol": tol}


def write(case, path):
    """One line for each event, so two versions can be compared."""
    head = {k: v for k, v in case.items() if k not in ("events", "probes")}
    line = lambda x: json.dumps(x, ensure_ascii=False)
    with open(path, "w", encoding="utf-8") as f:
        f.write(line(head)[:-1] + ',\n"events": [\n' + ",\n".join(map(line, case["events"])) + '\n],\n"probes": [\n' + ",\n".join(map(line, case["probes"])) + "\n]}\n")
