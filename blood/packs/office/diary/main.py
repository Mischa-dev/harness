"""Your calendar, read and changed over CalDAV, or at Google or Microsoft. ../setup.py writes `place.json` beside this file:

    {"url": "https://caldav.example.com/calendars/me/home/", "zone": "Europe/Amsterdam", "me": "me@example.com"}
    {"kind": "google", "url": "https://www.googleapis.com", "calendar": "me@example.com", "key": "google", "zone": "Europe/Amsterdam", "me": "me@example.com"}

The harness's broker has the password or the key. This file never sees it."""
import datetime as dt, hashlib, importlib, json, os, re
import ical
from ical import DAY, WEEK, When, line
from harness_part import part, tool, serve, Failed

try: PLACE = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "place.json"), encoding="utf-8"))
except OSError: PLACE = {"url": "https://calendar.invalid/", "zone": "UTC", "me": ""}
URL, ZONE, ME = PLACE["url"].rstrip("/") + "/", PLACE["zone"], PLACE.get("me", "").lower()
HOME = ical.zone(ZONE) or ical.zone("UTC")
# How it is done there: on_dav.py says what each of them has to know.
service = importlib.import_module({"google": "on_google", "microsoft": "on_graph"}.get(PLACE.get("kind"), "on_dav"))
part(about="Your calendar: looks into it, and changes it after your yes", needs={"reach": ["talk " + service.begin(PLACE, HOME)], "secrets": [service.KEY]})

DAYS = ["Monday ", "Tuesday ", "Wednesday ", "Thursday ", "Friday ", "Saturday ", "Sunday "]
MONTHS = ["January ", "February ", "March ", "April ", "May ", "June ", "July ", "August ", "September ", "October ", "November ", "December "]

# What goes wrong after looking into the calendar has to be a sentence that stands here. With a word of somebody else in it,
# or a number, it would have to go to a reader first, and might come out as something else.


# What is there, and which is meant.

class Found:
    def __init__(self, href, version, calendar, time):
        # `own`: how many of its repeats were changed on their own, where that isn't in the calendar itself. `fixed`: why all can't be moved at once.
        self.href, self.version, self.calendar, self.time, self.own, self.fixed = href, version, calendar, time, 0, ""
        # It stands for this very version. When anybody changes something, it stands for nothing any more.
        self.number = int(hashlib.sha256(f"{href}\n{version}\n{time.key.value() if time.key else ''}\n{time.start}\n{time.end}\n{time.event.text('SUMMARY')}".encode()).hexdigest()[:14], 16) % 9_000_000_000 + 1_000_000_000

# What goes wrong with one event that somebody wrote never takes the others along.
ODD = (ical.Odd, AttributeError, ArithmeticError, LookupError, TypeError, ValueError)

def found(host, since, until):
    """All between two moments, and how many couldn't be understood."""
    out, odd = [], 0
    for href, version, text in service.between(host, since, until):
        try: c = ical.Calendar(text, HOME); out += [Found(href, version, c, t) for t in c.times(since, until)]
        except ODD: odd += 1
    return sorted(out, key=lambda f: f.time.start), odd

def day(text):
    try: return dt.datetime.strptime(text, "%Y-%m-%d")
    except ValueError: raise Failed("a day looks like 2026-05-31")

def the_one(host, input):
    since = HOME.utc(day(input["on"])); fits = [f for f in found(host, since, HOME.utc(day(input["on"]) + DAY))[0] if f.number == input["event"]]
    if len(fits) != 1: raise Failed("That event isn't there like this any more. Somebody may have changed it since you looked, or it is on another day. Nothing was changed. Look again.")
    if input.get("all") and fits[0].time.key: service.whole(host, fits[0])
    return fits[0]

def attendee(event): return next((l for l in event.all("ATTENDEE") if ME and l.value.lower().removeprefix("mailto:") == ME), None)
def theirs(event): o = event.one("ORGANIZER"); return bool(o) and o.value.lower().removeprefix("mailto:") != ME
def others(event): return sum(1 for l in event.all("ATTENDEE") if l.value.lower().removeprefix("mailto:") != ME)


# Times, in words.

def wall(at): return HOME.wall(at)

def spell(t):
    """When it is, on the owner's clock, in pieces that nobody has to read first."""
    if t.whole: a, b = t.when.at, wall(t.end) - DAY; return date(a) + ([" to "] + date(b) if b.date() > a.date() else []) + [", all day"]
    a, b = wall(t.start), wall(t.end)
    return date(a) + [a.strftime(", %H:%M")] + ([" to "] + (date(b) + [", "] if b.date() != a.date() else []) + [b.strftime("%H:%M")] if b > a else []) + [" on the clock of ", ZONE]

def date(at): return [DAYS[at.weekday()], f"{at.day:02} ", MONTHS[at.month - 1], str(at.year)]

def moment(text, zone):
    """`2026-05-31 14:00`, or a day alone. Not every time is there on every day."""
    m = re.fullmatch(r"(\d{4}-\d\d-\d\d)(?:[ T](\d\d?):(\d\d))?", text.strip())
    if not m: raise Failed("a time looks like 2026-05-31 14:00, and a day like 2026-05-31")
    at = day(m[1])
    if m[2] is None: return at, True
    if int(m[2]) > 23 or int(m[3]) > 59: raise Failed("a time looks like 2026-05-31 14:00, and a day like 2026-05-31")
    at = at.replace(hour=int(m[2]), minute=int(m[3]))
    if zone.wall(zone.utc(at)) != at: raise Failed("that time isn't there on that day: the clocks go forward and leave it out. Take another")
    return at, False

def span(input, zone):
    """Start, and end or nothing, as the clock shows them, and whether it is whole days."""
    start, whole = moment(input["start"], zone)
    if not input.get("end"): return start, None, whole
    end, w = moment(input["end"], zone)
    if w != whole: raise Failed("`start` and `end` both have a time, or neither has")
    if whole: end += DAY
    if zone.utc(end) <= zone.utc(start): raise Failed("it ends before it starts")
    return start, end, whole


@tool("diary", "Look into your owner's calendar. Each event has a number, which `diary_change` needs. With `find` you only get the times and numbers of those with these words in their title, and with `free` when nothing is on, exact and at once.",
      {"from?": "string a day such as 2026-05-31, today if you don't say", "days?": "integer 7 if you don't say, at most 62", "find?": "string", "free?": "integer only the gaps of at least so many minutes, from 7:00 to 22:00"}, reads=True)
def diary(input, host):
    first = day(input["from"]) if input.get("from") else wall(dt.datetime.fromtimestamp(host.now() / 1000, dt.timezone.utc).replace(tzinfo=None)).replace(hour=0, minute=0, second=0, microsecond=0)
    until = first + max(1, min(int(input.get("days") or 7), 62)) * DAY
    all_, odd = found(host, HOME.utc(first), HOME.utc(until))
    if words := (input.get("find") or "").lower().split():
        fits = [f for f in all_ if not f.time.gone and all(w in f.time.event.text("SUMMARY").lower() for w in words)]
        def short(f):
            a, b = f.time.when.at if f.time.whole else wall(f.time.start), wall(f.time.end)
            return {"event": f.number, "day": a.strftime("%Y-%m-%d"), **({"all day": True} if f.time.whole else {"from": a.strftime("%H:%M"), "until": b.strftime("%H:%M")}), **({"repeats": True} if f.time.key else {})}
        return {"found": [short(f) for f in fits[:8]], **({"more": len(fits) - 8} if len(fits) > 8 else {}), **({"could not be understood": odd} if odd else {})}
    if input.get("free"): return gaps(all_, odd, first, until, int(input["free"]), dt.datetime.fromtimestamp(host.now() / 1000, dt.timezone.utc).replace(tzinfo=None))
    out, name = [], ""
    for f in all_:
        t, e = f.time, f.time.event; a = t.when.at if t.whole else wall(t.start); shown = max(a, first)
        if (n := f"{DAYS[shown.weekday()]}{shown.date()}") != name: name = n; out.append(n)
        b = wall(t.end); at = ("all day" + (f" until {(b - DAY).date()}" if b - DAY > a else "")) if t.whole else a.strftime("%H:%M") + ("" if t.end == t.start else b.strftime(" to %H:%M") if b.date() == a.date() else b.strftime(" to %Y-%m-%d %H:%M"))
        more = [", at " + e.text("LOCATION")[:120]] if e.text("LOCATION") else []
        if t.when.name not in (None, "Z", ZONE) and not t.whole: more.append(f" ({t.when.at:%H:%M} in {t.when.name})")
        if t.key: more.append(", repeats")
        if t.gone: more.append(", CANCELLED")
        if theirs(e): more.append(", invited by " + (e.one("ORGANIZER").more.get("CN") or e.one("ORGANIZER").value)[:80])
        if a_ := attendee(e): more.append({"NEEDS-ACTION": ", your owner hasn't answered", "ACCEPTED": ", accepted", "DECLINED": ", declined", "TENTATIVE": ", maybe"}.get(a_.more.get("PARTSTAT", "NEEDS-ACTION").upper(), ""))
        out.append(f"  event {f.number}: {at}  {e.text('SUMMARY')[:200] or '(no title)'}{''.join(more)}")
    if not out and not odd: return "Nothing is on."
    if odd: out.append(f"{odd} more couldn't be understood, so they aren't here. Your owner should look for themselves.")
    return f"All times are on the clock of {ZONE}. The number of an event is needed to change it.\n" + "\n".join(out)


def gaps(all_, odd, first, until, least, now):
    """When nothing is on. What is cancelled, was declined or says that it takes no time isn't in the way."""
    busy = [f.time for f in all_ if not f.time.gone and f.time.event.text("TRANSP").upper() != "TRANSPARENT" and not ((a := attendee(f.time.event)) and a.more.get("PARTSTAT", "").upper() == "DECLINED")]; out = []
    while first < until:
        # Never what is past already, and from a full five minutes on.
        at, end = max(HOME.utc(first.replace(hour=7)), now + (dt.datetime.min - now) % dt.timedelta(minutes=5)), HOME.utc(first.replace(hour=22))
        for a, b in [*((t.start, t.end) for t in busy), (end, end)]:
            if min(a, end) - at >= max(least, 1) * dt.timedelta(minutes=1): out.append({"day": str(first.date()), "from": wall(at).strftime("%H:%M"), "until": wall(min(a, end)).strftime("%H:%M")})
            at = max(at, b)
        first += DAY
    return {"free": out[:12], **({"more": len(out) - 12} if len(out) > 12 else {}), **({"could not be understood": odd} if odd else {})}


def understood(run):
    def safe(input, host):
        try: return run(input, host)
        except ODD: raise Failed("That event is written in a way that can't be understood here, so nothing was changed. Your owner has to change it themselves.")
    return safe


# Adding.

EVERY = {"daily": "FREQ=DAILY", "weekly": "FREQ=WEEKLY", "weekdays": "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "every two weeks": "FREQ=WEEKLY;INTERVAL=2", "monthly": "FREQ=MONTHLY", "yearly": "FREQ=YEARLY"}
ADDRESS = re.compile(r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9.-]+\.[A-Za-z0-9-]{2,}")

def new(input):
    """The event that is wanted, and in which zone."""
    name = input.get("zone") or ZONE; zone = ical.zone(name)
    if zone is None: raise Failed("there is no such zone. They look like Europe/Paris")
    start, end, whole = span(input, zone); end = end or start + (DAY if whole else dt.timedelta(hours=1))
    if not input["title"].strip(): raise Failed("it needs a title")
    every = (input.get("repeat") or "").strip(); rule = EVERY.get(every.lower(), every.upper().removeprefix("RRULE:"))
    if rule:
        if input.get("until"): rule += ";UNTIL=" + (day(input["until"]).strftime("%Y%m%d") if whole else zone.utc(day(input["until"]) + DAY - dt.timedelta(seconds=1)).strftime("%Y%m%dT%H%M%SZ"))
        try: ical.Rule(rule)
        except ical.Odd: raise Failed("`repeat` is daily, weekly, weekdays, every two weeks, monthly, yearly, or a line such as FREQ=MONTHLY;BYDAY=2TU")
        if start not in ical.Rule(rule.split(";COUNT")[0].split(";UNTIL")[0]).days(start, None, start): raise Failed("the first day isn't one of those on which it repeats")
    elif input.get("until"): raise Failed("`until` is for one that repeats")
    guests = list(dict.fromkeys(input.get("invite") or []))
    if guests and not ME: raise Failed("to invite somebody, your owner's own address has to be in place.json as `me`")
    for g in guests:
        if not ADDRESS.fullmatch(g): raise Failed("`invite` takes addresses such as bo@example.com")
    e = ical.Box("VEVENT"); a = When(start, zone, whole, None if whole else "Z" if name == "UTC" else name)
    # The same words at the same time are the same event, so it isn't there twice when an answer got lost.
    uid = hashlib.sha256(json.dumps([URL, input["title"], start.isoformat(), end.isoformat(), name, whole, rule, input.get("where") or "", input.get("notes") or "", guests, bool(input.get("again"))]).encode()).hexdigest()[:40]
    e.lines = [line("UID", uid), a.line("DTSTART"), a.like(end).line("DTEND"), line("SUMMARY", ical.escaped(input["title"].strip()))]
    for key, prop in (("where", "LOCATION"), ("notes", "DESCRIPTION")):
        if input.get(key): e.lines.append(line(prop, ical.escaped(input[key])))
    if rule: e.lines.append(line("RRULE", rule))
    if guests: e.lines += [line("ORGANIZER", "mailto:" + ME)] + [line("ATTENDEE", "mailto:" + g, PARTSTAT="NEEDS-ACTION", RSVP="TRUE") for g in guests]
    c = ical.Box("VCALENDAR"); c.lines = [line("VERSION", "2.0"), line("PRODID", "-//harness//office//EN")]
    if a.name not in (None, "Z"): c.boxes.append(ical.describe(name, start.year))
    c.boxes.append(e); return c, e, a, end, uid, guests

def asks_add(input, host):
    c, e, a, end, _, guests = new(input); service.takes(ical.write(c)); t = ical.Time(None, e, a, a.utc(), a.utc(end), None)
    out = ["Put into the calendar: ", input["title"], ". ", *spell(t)]
    if a.name not in (None, "Z", ZONE): out += [f" ({a.at:%H:%M} in {a.name})"]
    elif not t.whole and a.zone.wall(a.utc() + dt.timedelta(hours=1)) == a.at: out.append(" (the clocks go back that night, and this is the first of the two)")
    if e.one("RRULE"): out += [", and again: ", input["repeat"], *([" until ", input["until"]] if input.get("until") else [])]
    if input.get("where"): out += [", at ", input["where"]]
    if input.get("notes"): out += [". Notes: ", input["notes"]]
    if guests: out += [". The calendar will most likely send an invitation to ", ", ".join(guests)]
    return "".join(out) + "."

@tool("diary_add", "Put an event into your owner's calendar. They are asked first. Times are on your owner's clock, unless you name a zone.", {
    "title": "string", "start": "string 2026-05-31 14:00, or a day alone if it is all day", "end?": "string the same, or its last day. One hour or one day if you don't say", "zone?": "string such as America/New_York",
    "where?": "string", "notes?": "string", "repeat?": "string daily, weekly, weekdays, every two weeks, monthly, yearly, or an RRULE of iCalendar", "until?": "string the last day on which it repeats",
    "invite?": "string[] addresses", "again?": "boolean there is one just like it, and a second is wanted"}, ask=asks_add)
def add(input, host):
    c, e, a, end, uid, _ = new(input); stamp(e, host, 0)
    went, look = service.add(host, uid, ical.write(c)); there = seen(look, went)
    if not there: raise Failed("The answer of the calendar got lost, and the event isn't there. Nothing was added. You can try again." if went is None else "The calendar took it, and doesn't show it. Tell your owner to look.")
    if went is False and moved(there[2], a.utc()): raise Failed("This very one was added before, and was moved to another time since. So nothing was added now. Look where it is. If your owner wants it at this time too, say `again`.")
    return said(host, there, "It was there already, and is only there once." if went is False else "It is in the calendar.", lambda t: t.start == a.utc() or bool(e.one("RRULE")), a.utc())

def moved(text, start):
    """Whether what is there begins at another time than what was asked for."""
    try: c = ical.Calendar(text, HOME); return c.when((c.master or c.events[0]).one("DTSTART")).utc() != start
    except ODD: return False

def stamp(e, host, step):
    now = dt.datetime.fromtimestamp(host.now() / 1000, dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    e.put(line("DTSTAMP", now)); e.put(line("LAST-MODIFIED", now))
    try: e.put(line("SEQUENCE", str(int(e.text("SEQUENCE") or 0) + step)))
    except ValueError: raise Failed("That event can't be understood, so it can't be changed here.")

def seen(look, went):
    """Looks at what became of it. If that can't be done, nobody may think that nothing happened."""
    try: return look()
    except Failed: raise Failed("The calendar took it, but can't be looked at now. Don't do it again. Look later." if went else "Nobody knows if anything was changed: the calendar can't be looked at now. Look later, before you try again.")

def said(host, there, words, fits, around):
    """What is there now, seen by looking, with nothing in it that has to be read first."""
    try: all_ = [Found(href, version, c, t) for href, version, text in service.times(host, there, around - DAY, around + 2 * DAY) for c in [ical.Calendar(text, HOME)] for t in c.times(around - DAY, around + 2 * DAY)]
    except Failed: all_ = []
    for f in sorted(all_, key=lambda f: f.time.start):
        if fits(f.time) and f.time.start >= around: 
            a = f.time.when.at if f.time.whole else wall(f.time.start)
            return {"done": words, "event": f.number, "day": a.strftime("%Y-%m-%d"), **({"all day": True} if f.time.whole else {"from": a.strftime("%H:%M"), "until": wall(f.time.end).strftime("%H:%M")})}
    return {"done": words}


# Changing.

CHANGES = ("title", "start", "end", "where", "notes", "remove", "answer")

def changed(f, input, host):
    """The calendar as it will be, or nothing if the file goes as a whole, and when it is then."""
    if not any(input.get(k) for k in CHANGES): raise Failed("say what should change: title, start, end, where, notes, answer or remove")
    c, t, e = f.calendar, f.time, f.time.event; series, every = t.key is not None, bool(input.get("all"))
    if theirs(e) and any(input.get(k) for k in ("title", "start", "end", "where", "notes")): raise Failed("Somebody else invited to this, so only they can change it. You can answer it, or remove it.")
    if input.get("answer") and not attendee(e): raise Failed("Your owner isn't among those who were invited, so there is nothing to answer.")
    if input.get("end") and not input.get("start"): raise Failed("with a new `end`, say `start` too")
    if input.get("remove"):
        if every or not series: return None, t
        if e is not c.master: c.box.boxes.remove(e)
        # Whoever is invited to some dates of a series has only those, all of them in one file.
        if c.master is None: return (c if any(b.name == "VEVENT" for b in c.box.boxes) else None), t
        c.master.lines.append(t.key.line("EXDATE")); stamp(c.master, host, 0 if theirs(c.master) else 1); return c, t
    if every and series and c.master is None and not input.get("answer"): raise Failed("Only some dates of this one are in the calendar, so each has to be changed on its own.")
    if f.fixed and input.get("start"): raise Failed(f.fixed)
    if every and series: e = c.master or e
    if series and not every and e is c.master:
        # From now on this one is otherwise than the rest (3.8.4.4).
        e = c.master.copy(); e.drop("RRULE", "RDATE", "EXDATE"); e.put(t.key.line("RECURRENCE-ID")); c.box.boxes.append(e)
        length = t.end - t.start; e.put(t.when.line("DTSTART")); e.drop("DTEND", "DURATION"); e.put(until(t.when, t.start + length))
    after = t
    if input.get("start"):
        zone = HOME; start, end, whole = span(input, zone); was = c.when(e.one("DTSTART"))
        if whole != was.whole: raise Failed("An event with a time stays one with a time, and one of whole days stays one of whole days. Remove it and add another.")
        if whole: new_ = start; stop = end or start + (wall(t.end) - t.when.at)
        else: new_ = was.zone.wall(zone.utc(start)); stop = zone.utc(end) if end else zone.utc(start) + (t.end - t.start)
        # An hour that comes twice can't be told apart on that clock.
        twice = not whole and was.zone.utc(new_.replace(fold=0)) != zone.utc(start)
        if every and series:
            if twice: raise Failed("On the clock of this event that hour comes twice, because the clocks go back. So all of them can't be moved there.")
            # All of it moves by as much as this one does. What stands for one of them goes along.
            by = new_ - t.when.at if t.when.name == was.name else None
            if by is None: raise Failed("This one is in another zone than the rest, so all of them can't be moved by it.")
            r = e.one("RRULE")
            if r and (t.when.at + by).date() != t.when.at.date() and re.search("BY", r.value.replace("BYSETPOS", "BY")): raise Failed("All of them can't be moved to another day here. Remove them all, and add them anew.")
            for box in c.events: shift(c, box, by)
            new_ = was.at + by; first = was.like(new_); e.put(first.line("DTSTART")); e.drop("DTEND", "DURATION"); e.put(first.like(new_ + (stop - start)).line("DTEND") if whole else until(first, first.utc() + (stop - zone.utc(start))))
            after = ical.Time(c, e, t.when.like(t.when.at + by), HOME.utc(start), stop if not whole else HOME.utc(stop), t.key)
        else:
            w = When(zone.utc(start), ical.Flat(), name="Z") if twice else was.like(new_); e.put(w.line("DTSTART")); e.drop("DTEND", "DURATION"); e.put(w.like(stop).line("DTEND") if whole else until(w, stop)); after = ical.Time(c, e, w, HOME.utc(start), HOME.utc(stop) if whole else stop, t.key)
    for key, prop in (("title", "SUMMARY"), ("where", "LOCATION"), ("notes", "DESCRIPTION")):
        if input.get(key): e.put(line(prop, ical.escaped(input[key])))
    if input.get("answer"):
        boxes = c.events if every else [e]
        for box in boxes:
            for i, l in enumerate(box.lines):
                if l is attendee(box) or l.name == "ATTENDEE" and l.value.lower().removeprefix("mailto:") == ME:
                    box.lines[i] = line("ATTENDEE", l.value, **{k: v for k, v in l.more.items() if k not in ("PARTSTAT", "RSVP")}, PARTSTAT={"yes": "ACCEPTED", "no": "DECLINED", "maybe": "TENTATIVE"}[input["answer"]])
        stamp(e, host, 0)
    else: stamp(e, host, 1)
    return c, after

def until(start, end):
    """DTEND, on the same clock as the start, unless that shows this hour twice."""
    at = start.like(start.zone.wall(end).replace(fold=0)); return (at if at.utc() == end else When(end, ical.Flat(), name="Z")).line("DTEND")

def shift(c, box, by):
    first = c.when(box.one("DTSTART")).at
    for i, l in enumerate(box.lines):
        if l.name in ("RECURRENCE-ID", "EXDATE", "RDATE"): box.lines[i] = line(l.name, ",".join((w := c.when(l, v)).like(w.at + by).value() for v in l.value.split(",")), **l.more)
        if l.name == "RRULE" and (m := re.search(r"UNTIL=(\d{8}T\d{6})(Z?)", l.value)): box.lines[i] = line("RRULE", l.value.replace(m[0], "UNTIL=" + (ical.clock(m[1]) + by).strftime("%Y%m%dT%H%M%S") + m[2]))
        # A last day alone: the last one is on that day at its own hour, and moves from there.
        elif l.name == "RRULE" and (m := re.search(r"UNTIL=(\d{8})(?!\d|T)", l.value)): box.lines[i] = line("RRULE", l.value.replace(m[0], "UNTIL=" + (dt.datetime.combine(ical.clock(m[1]), first.time()) + by).strftime("%Y%m%d")))

def given(text):
    """What the agent wrote, just as it stands in what it wrote. So it is known not to be from anybody else."""
    return json.dumps(text, ensure_ascii=False)[1:-1]

@understood
def asks_change(input, host):
    f = the_one(host, input); t, e = f.time, f.time.event; title = e.text("SUMMARY").lower(); _, after = changed(f, input, host)
    series = t.key is not None; every = series and input.get("all"); called = input["called"]
    out = ["Take out of the calendar: " if input.get("remove") else "Answer the invitation to " if input.get("answer") else "Change in the calendar: ", given(called)]
    if not called.split() or set(called.lower().split()) - set(title.split()): out.append(" (careful: there it is called something else)")
    out += [", ", *spell(t)]
    if series: out.append(". ALL of its repeats, those before too" if every else ". Only this one, and the others stay")
    if f.own and not input.get("remove"): out += [", but not those that were changed on their own: ", f.own]
    if input.get("start"): out += [". New time: ", *spell(after)]
    for key, words in (("title", ". New title: "), ("where", ". New place: "), ("notes", ". New notes: ")):
        if input.get(key): out += [words, given(input[key])]
    if input.get("answer"): out += [". The answer is: ", input["answer"]]
    if theirs(e): out.append(". Whoever invited may be told by the calendar")
    elif n := others(e): out += [". Others are invited, and the calendar may tell them: ", n]
    return out + ["."]

@tool("diary_change", "Change, move, remove or answer one event of your owner's calendar. They are asked first. If somebody changed it since you looked, nothing happens and you have to look again.", {
    "event": "integer its number from `diary`", "on": "string the day it is on now", "called": "string its title now, so that your owner knows which one you mean", "title?": "string a new title", "start?": "string a new time, 2026-05-31 14:00 on your owner's clock", "end?": "string",
    "where?": "string", "notes?": "string", "remove?": "boolean", "answer?": ["yes", "no", "maybe"], "all?": "boolean all of its repeats, and not only this one"}, ask=asks_change)
@understood
def change(input, host):
    f = the_one(host, input); c, after = changed(f, input, host); body = c and ical.write(c.box)
    went = service.send(host, "DELETE" if c is None else "PUT", f.href, f.version or fail(), body)
    if went is False: raise Failed("Somebody changed it in the meantime, so nothing was changed. Look again.")
    there = seen(lambda: service.one(host, f.href), went)
    if c is None:
        if there: raise Failed("The answer of the calendar got lost, and the event is still there. Nothing was removed. You can try again." if went is None else "The calendar took it, and still shows the event. Tell your owner to look.")
        return "It is out of the calendar. The others are still there." if service.APART and f.time.key and not input.get("all") else "It is out of the calendar."
    if not there and went and input.get("answer") == "no": return "It is declined, and out of the calendar."
    if not there: raise Failed("The event isn't there any more. Tell your owner to look.")
    as_sent = service.settled(there[2], body)
    if there[1] == f.version and not as_sent: raise Failed("The answer of the calendar got lost, and nothing was changed. You can try again." if went is None else "The calendar took it, and still shows what was there before. Tell your owner to look.")
    if went is None and not as_sent: raise Failed("The answer of the calendar got lost, and somebody changed the event since. Look again to see how it is now.")
    return said(host, there, "It is out of the calendar. The others are still there." if input.get("remove") else "It is changed.", lambda t: (t.key and t.key.utc()) == (after.key and after.key.utc()) or t.start == after.start, after.start)

def fail(): raise Failed("This server doesn't say which version it has, so a change could wipe out somebody else's. Nothing was changed.")

serve()
