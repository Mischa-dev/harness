"""Calendars as RFC 5545 has them: read, repeat, change and write. What isn't understood is kept as it was.

Times are kept as the clock on the wall and the zone it hangs in, because that is what repeats: a meeting at
nine stays at nine when the clocks change."""
import datetime as dt, re, zoneinfo
DAY, UTC = dt.timedelta(days=1), dt.timezone.utc
# A stranger's invitation may repeat a million times. Nobody's does that who wants to meet, so it counts as one that can't be understood.
MOST_STEPS, MOST_TIMES, MOST_PARTS = 20_000, 2_000, 300
WEEK = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]


class Odd(Exception):
    """Something here can't be understood, and to guess would be worse."""


# Lines and what holds them.

class Line:
    def __init__(self, raw):
        m = re.match(r'([A-Za-z0-9-]+)((?:;[A-Za-z0-9-]+=(?:"[^"]*"|[^";:,]*)(?:,(?:"[^"]*"|[^";:,]*))*)*):(.*)$', raw, re.S)
        if not m: raise Odd
        self.raw, self.name, self.value = raw, m[1].upper(), m[3]
        self.more = {k.upper(): v.strip('"') for k, v in re.findall(r';([A-Za-z0-9-]+)=("[^"]*"|[^;:]*)', m[2])}


def line(name, value, **more):
    raw = name + "".join(f';{k}="{v}"' if re.search("[:;,]", v) else f";{k}={v}" for k, v in more.items()) + ":" + value
    # What stands after a break would be a line of its own, such as one more guest.
    if re.search(r"[\r\n]", raw): raise Odd
    return Line(raw)


class Box:
    """A VCALENDAR, a VEVENT and the like."""
    def __init__(self, name): self.name, self.lines, self.boxes = name, [], []
    def all(self, name): return [l for l in self.lines if l.name == name]
    def one(self, name): return next(iter(self.all(name)), None)
    def text(self, name): l = self.one(name); return "" if l is None else re.sub(r"\\([nN,;\\])", lambda m: "\n" if m[1] in "nN" else m[1], l.value)
    def drop(self, *names): self.lines = [l for l in self.lines if l.name not in names]
    def put(self, new):
        """In the place of the one that is there."""
        for i, l in enumerate(self.lines):
            if l.name == new.name: self.lines[i] = new; return
        self.lines.append(new)
    def copy(self): b = Box(self.name); b.lines, b.boxes = list(self.lines), [x.copy() for x in self.boxes]; return b
    def write(self):
        out = [f"BEGIN:{self.name}"] + [l.raw for l in self.lines]
        for b in self.boxes: out += b.write()
        return out + [f"END:{self.name}"]


def escaped(text): return text.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\r\n", "\n").replace("\r", "\n").replace("\n", "\\n")

def read(text):
    open_, top = [], None
    for raw in re.sub(r"\r?\n[ \t]", "", text).replace("\r", "").split("\n"):
        if not raw.strip(): continue
        l = Line(raw)
        if l.name == "BEGIN":
            b = Box(l.value.strip().upper()); (open_[-1].boxes if open_ else []).append(b); open_.append(b); top = top or b
        elif l.name == "END":
            if not open_ or open_.pop().name != l.value.strip().upper(): raise Odd
        elif open_: open_[-1].lines.append(l)
    if top is None or open_ or top.name != "VCALENDAR": raise Odd
    return top

def write(box):
    """Lines of at most 75 bytes (3.1), and never cut inside of a letter."""
    out = []
    for l in box.write():
        while len(l.encode()) > 75:
            n = len(l.encode()[:75 if l[0] != " " else 74].decode("utf-8", "ignore")); out.append(l[:n]); l = " " + l[n:]
        out.append(l)
    return "\r\n".join(out) + "\r\n"


# Zones.

class Own:
    """A zone that a calendar describes itself (3.6.5), as those do whose names only their program knows."""
    def __init__(self, box):
        self.rules, self.years = [], {}
        if len(box.boxes) > MOST_PARTS: raise Odd
        for b in box.boxes:
            start = clock(b.one("DTSTART").value); rule = b.one("RRULE"); dates = [clock(v) for l in b.all("RDATE") for v in l.value.split(",")]
            self.rules.append((start, rule and Rule(rule.value), dates, offset(b.one("TZOFFSETFROM").value), offset(b.one("TZOFFSETTO").value)))
        # No clocks change by the month. A rule that says so would only take our time.
        if not self.rules or sum(len(r[2]) for r in self.rules) > MOST_PARTS or any(r[1] and r[1].r["FREQ"] != "YEARLY" for r in self.rules): raise Odd
    def changes(self, year):
        """All that matter for a moment in that year."""
        if year not in self.years:
            since, until = dt.datetime(max(1, year - 3), 1, 1), dt.datetime(year, 12, 31, 23, 59) + min(2 * DAY, dt.datetime.max - dt.datetime(year, 12, 31, 23, 59))
            self.years[year] = [(d, before, after) for start, rule, dates, before, after in self.rules for d in [start, *dates, *(rule.days(start, since, until) if rule else ())] if not (rule and rule.until and not rule.fits(d, d - before))]
            if len(self.years[year]) > MOST_PARTS: raise Odd
        return self.years[year]
    def last(self, at, of):
        """The last change up to a moment, whichever clock that is on."""
        best = max((c for c in self.changes(at.year) if of(c[0], c[1]) <= at), key=lambda c: c[0], default=None)
        first = min(self.rules, key=lambda r: r[0]); return best or (first[0], first[3], first[3])
    def utc(self, at):
        # In the hour that comes twice this is the first, and in the one that isn't there it goes by what was before (3.3.5).
        d, before, after = self.last(at, lambda d, _: d)
        return at - (before if at < d + (after - before) else after)
    def wall(self, at): return at + self.last(at, lambda d, before: d - before)[2]

class Known:
    def __init__(self, zone): self.zone = zone
    def utc(self, at): return self.turned(at, self.zone, UTC)
    def wall(self, at): return self.turned(at, UTC, self.zone)
    def turned(self, at, one, other):
        # "For ever" is often written as the last day that there is, and a few hours more would be past it.
        try: return at.replace(tzinfo=one).astimezone(other).replace(tzinfo=None)
        except OverflowError: return at

class Flat:
    def utc(self, at): return at
    wall = utc

def offset(text):
    m = re.fullmatch(r"([+-])(\d\d)(\d\d)(\d\d)?", text.strip())
    if not m: raise Odd
    d = dt.timedelta(hours=int(m[2]), minutes=int(m[3]), seconds=int(m[4] or 0)); return -d if m[1] == "-" else d

def zone(name):
    try: return Known(zoneinfo.ZoneInfo(name))
    except Exception: return None

def clock(text):
    m = re.fullmatch(r"(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)Z?)?", text.strip())
    if not m: raise Odd
    try: return dt.datetime(*(int(x or 0) for x in m.groups()[:5]), min(int(m[6] or 0), 59))
    except ValueError: raise Odd


class When:
    """A moment as a calendar has it: the clock, its zone, and how that was written."""
    def __init__(self, at, zone, whole=False, name=None): self.at, self.zone, self.whole, self.name = at, zone, whole, name
    def utc(self, at=None): return self.zone.utc(self.at if at is None else at)
    def like(self, at): return When(at, self.zone, self.whole, self.name)
    def value(self): return self.at.strftime("%Y%m%d" if self.whole else "%Y%m%dT%H%M%S" + ("Z" if self.name == "Z" else ""))
    def line(self, prop): return line(prop, self.value(), **({"VALUE": "DATE"} if self.whole else {"TZID": self.name} if self.name not in (None, "Z") else {}))


class Calendar:
    """One file: an event, all its repeats, and those that are otherwise. `home` is the zone of times that name none."""
    def __init__(self, text, home):
        self.box, self.home, self.own = read(text), home, {}
        self.events = [b for b in self.box.boxes if b.name == "VEVENT"]
        self.master = next((e for e in self.events if not e.one("RECURRENCE-ID")), None)
    def when(self, l, value=None):
        value = l.value.strip() if value is None else value.strip()
        if l.more.get("VALUE") == "PERIOD" or "/" in value: raise Odd
        if l.more.get("VALUE") == "DATE" or len(value) == 8: return When(clock(value), self.home, True)
        if value.endswith("Z"): return When(clock(value), Flat(), name="Z")
        name = l.more.get("TZID")
        return When(clock(value), self.home if name is None else self.named(name), name=name)
    def named(self, name):
        if name not in self.own:
            box = next((b for b in self.box.boxes if b.name == "VTIMEZONE" and b.text("TZID") == name), None)
            self.own[name] = zone(name) or (Own(box) if box else None)
            if self.own[name] is None: raise Odd
        return self.own[name]
    def long(self, e, start):
        """How long it is, as a function of when it starts: a day has 23 hours sometimes, and "P1D" means a day (3.8.5.3)."""
        if l := e.one("DTEND"):
            end = self.when(l)
            if start.whole: d = end.at - start.at; return lambda s: start.utc(s + d)
            exact = end.utc() - start.utc(); return lambda s: start.utc(s) + exact
        if l := e.one("DURATION"):
            m = re.fullmatch(r"\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?", l.value.strip())
            if not m: raise Odd
            w, d, h, n, s_ = (int(x or 0) for x in m.groups()); whole, rest = dt.timedelta(days=7 * w + d), dt.timedelta(hours=h, minutes=n, seconds=s_)
            return lambda s: start.utc(s + whole) + rest
        return lambda s: start.utc(s + DAY) if start.whole else start.utc(s)
    def times(self, since, until):
        """What falls between two moments, each as it is that time."""
        out, moved = [], {}
        for e in self.events:
            if l := e.one("RECURRENCE-ID"):
                if l.more.get("RANGE"): raise Odd
                moved[self.when(l).utc()] = e
        def add(e, start, at, key):
            a, b = start.utc(at), self.long(e, start)(at)
            if a < until and (b > since or a == b >= since): out.append(Time(self, e, start.like(at), a, b, key))
        if m := self.master:
            start = self.when(m.one("DTSTART") or fail()); rule = m.one("RRULE"); longest = self.long(m, start)(start.at) - start.utc()
            if len(m.all("RRULE")) > 1 or m.one("EXRULE"): raise Odd
            series = bool(rule or m.one("RDATE")); not_ = {self.when(l, v).utc() for l in m.all("EXDATE") for v in l.value.split(",")}
            days = {start.at} | {self.when(l, v).at for l in m.all("RDATE") for v in l.value.split(",")}
            if rule: days |= set(Rule(rule.value).times(start, since - longest - 2 * DAY, until + 2 * DAY))
            if len(days) > MOST_TIMES: raise Odd
            for at in sorted(days):
                u = start.utc(at)
                if u not in not_ and u not in moved: add(m, start, at, start.like(at) if series else None)
        for e in moved.values():
            start = self.when(e.one("DTSTART") or fail()); add(e, start, start.at, self.when(e.one("RECURRENCE-ID")))
        return sorted(out, key=lambda t: t.start)

def fail(): raise Odd


class Time:
    def __init__(self, calendar, event, when, start, end, key): self.calendar, self.event, self.when, self.start, self.end, self.key = calendar, event, when, start, end, key
    whole = property(lambda s: s.when.whole)
    gone = property(lambda s: s.event.text("STATUS").upper() == "CANCELLED")


class Rule:
    """RRULE (3.3.10), without what goes by hours, by the number of a week or by the day of a year."""
    def __init__(self, text):
        if not re.fullmatch(r"[A-Za-z0-9=;,+-]{1,400}", text.strip()): raise Odd
        self.r = r = dict(p.upper().split("=", 1) for p in text.strip().split(";") if "=" in p)
        if r.get("FREQ") not in ("DAILY", "WEEKLY", "MONTHLY", "YEARLY") or set(r) - {"FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS", "WKST"}: raise Odd
        try:
            nums = lambda k: [int(x) for x in r[k].split(",")] if k in r else []
            self.n, self.count, self.months, self.dates, self.pos = max(1, int(r.get("INTERVAL", 1))), int(r.get("COUNT", 0)), nums("BYMONTH"), nums("BYMONTHDAY"), nums("BYSETPOS")
            self.days_ = [(int(d[:-2] or 0), WEEK.index(d[-2:])) for d in r["BYDAY"].split(",")] if "BYDAY" in r else []; self.first = WEEK.index(r.get("WKST", "MO"))
        except ValueError: raise Odd
        self.until = r.get("UNTIL"); self.until and clock(self.until)
        if r["FREQ"] in ("DAILY", "WEEKLY") and any(n for n, _ in self.days_): raise Odd
    def fits(self, at, utc): u = clock(self.until); return at <= u.replace(hour=23, minute=59, second=59) if len(self.until) == 8 else (utc if self.until.endswith("Z") else at) <= u
    def times(self, start, since, until):
        """All that begin up to `until`, and at least those since `since`. `start` counts as the first."""
        count, n = self.count, 1; out = [start.at]
        for at in self.days(start.at, None if count else since, until):
            if at == start.at: continue
            if self.until and not self.fits(at, start.utc(at)): break
            if count and n >= count: break
            n += 1
            if at >= since: out.append(at)
            if n > MOST_STEPS or len(out) > MOST_TIMES: raise Odd
        return out
    def days(self, start, since, until):
        k = 0
        if since and since > start:
            gap = (since - start).days; k = max(0, {"DAILY": gap, "WEEKLY": gap // 7, "MONTHLY": gap // 31, "YEARLY": gap // 366}[self.r["FREQ"]] // self.n - 1)
        empty, end = 0, k + MOST_STEPS
        while empty < 1500:
            if k > end: raise Odd
            got, begins = self.period(start, k * self.n); k += 1
            if begins is None or begins > until: return
            got = sorted({d for d in got})
            if self.pos: got = sorted({got[p - 1 if p > 0 else p] for p in self.pos if p and abs(p) <= len(got)})
            empty = 0 if got else empty + 1
            for d in got:
                at = dt.datetime.combine(d, start.time())
                if at >= start: yield at
    def period(self, start, step):
        """The days of the day, week, month or year that is so many after the first."""
        day, freq = start.date(), self.r["FREQ"]
        try:
            if freq == "DAILY":
                d = day + step * DAY; ok = (not self.dates or in_month(d, self.dates)) and (not self.days_ or d.weekday() in [w for _, w in self.days_])
                return [d] if ok and (not self.months or d.month in self.months) else [], dt.datetime.combine(d, dt.time())
            if freq == "WEEKLY":
                begins = day - ((day.weekday() - self.first) % 7) * DAY + 7 * step * DAY
                return [d for d in (begins + i * DAY for i in range(7)) if d.weekday() in ([w for _, w in self.days_] or [day.weekday()]) and (not self.months or d.month in self.months)], dt.datetime.combine(begins, dt.time())
            if freq == "MONTHLY":
                y, m = divmod(day.year * 12 + day.month - 1 + step, 12); begins = dt.date(y, m + 1, 1)
                return self.month(begins, day) if not self.months or m + 1 in self.months else [], dt.datetime.combine(begins, dt.time())
            begins = dt.date(day.year + step, 1, 1); months = self.months or (range(1, 13) if self.dates else [])
            if months: got = [d for m in months for d in self.month(dt.date(begins.year, m, 1), day)]
            elif self.days_: got = nth(begins, dt.date(begins.year, 12, 31), self.days_)
            else: got = [dt.date(begins.year, day.month, day.day)] if (day.month, day.day) != (2, 29) or begins.year % 4 == 0 and (begins.year % 100 or begins.year % 400 == 0) else []
            return got, dt.datetime.combine(begins, dt.time())
        except (ValueError, OverflowError): return [], None
    def month(self, first, day):
        last = (first + 31 * DAY).replace(day=1) - DAY; all_ = [first + i * DAY for i in range(last.day)]
        if self.dates: all_ = [d for d in all_ if in_month(d, self.dates)]
        if self.days_: got = set(nth(first, last, self.days_)); all_ = [d for d in all_ if d in got]
        return all_ if self.dates or self.days_ else [d for d in all_ if d.day == day.day]

def in_month(d, dates): last = ((d.replace(day=1) + 31 * DAY).replace(day=1) - DAY).day; return any((n if n > 0 else last + 1 + n) == d.day for n in dates)

def nth(first, last, days):
    """`2TU` is the second Tuesday from the front, `-1FR` the last Friday, `MO` every Monday."""
    out = []
    for n, w in days:
        all_ = [first + i * DAY for i in range((w - first.weekday()) % 7, (last - first).days + 1, 7)]
        out += all_ if not n else [all_[n - 1 if n > 0 else n]] if abs(n) <= len(all_) else []
    return out


def describe(name, year):
    """A VTIMEZONE for a zone of this machine. One that is used has to be in the file (3.2.19)."""
    z, box = zoneinfo.ZoneInfo(name), Box("VTIMEZONE"); box.lines.append(line("TZID", name))
    off = lambda u: u.replace(tzinfo=UTC).astimezone(z).utcoffset()
    text = lambda d: ("-" if d < dt.timedelta() else "+") + "{:02}{:02}".format(*divmod(abs(int(d.total_seconds())) // 60, 60))
    def changes(y):
        out = []
        for i in range(366):
            a = dt.datetime(y, 1, 1) + i * DAY; lo, hi = 0, 1440
            if off(a) == off(a + DAY): continue
            while hi - lo > 1:
                mid = (lo + hi) // 2
                if off(a + dt.timedelta(minutes=mid)) == off(a): lo = mid
                else: hi = mid
            out.append((a + dt.timedelta(minutes=hi), off(a), off(a + DAY)))
        return out
    def add(kind, at, before, after, rule=None, dates=()):
        b = Box(kind); b.lines = [line("DTSTART", at.strftime("%Y%m%dT%H%M%S")), line("TZOFFSETFROM", text(before)), line("TZOFFSETTO", text(after))]
        if rule: b.lines.append(line("RRULE", rule))
        if dates: b.lines.append(line("RDATE", ",".join(d.strftime("%Y%m%dT%H%M%S") for d in dates)))
        box.boxes.append(b)
    now = changes(year)
    if not now: o = off(dt.datetime(year, 1, 1)); add("STANDARD", dt.datetime(1970, 1, 1), o, o); return box
    for u, before, after in now:
        at = u + before; d = at.date(); last = (d + 7 * DAY).month != d.month
        rule = f"FREQ=YEARLY;BYMONTH={d.month};BYDAY={-1 if last else (d.day + 6) // 7}{WEEK[d.weekday()]}"
        later = [(v + b, b, a) for y in range(year, year + 10) for v, b, a in changes(y) if (b, a) == (before, after)]
        same = [t for t, _, _ in later] == list(Rule(rule).days(at, None, later[-1][0]))
        # Where the clocks change by no such rule, the next ten years are listed.
        add("DAYLIGHT" if after > before else "STANDARD", at, before, after, rule if same else None, () if same else [t for t, _, _ in later][1:])
    return box
