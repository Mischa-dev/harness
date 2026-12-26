"""Your calendar, read and changed over CalDAV (RFC 4791). ../setup.py writes `place.json` beside this file:

    {"url": "https://caldav.example.com/calendars/me/home/", "zone": "Europe/Amsterdam", "me": "me@example.com"}

The harness's broker has the password, under `route diary`. This file never sees it."""
import datetime as dt, hashlib, json, os, re, urllib.parse, xml.etree.ElementTree as xml
import ical
from ical import DAY, WEEK, When, line
from harness_part import part, tool, serve, Failed

try: PLACE = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "place.json"), encoding="utf-8"))
except OSError: PLACE = {"url": "https://calendar.invalid/", "zone": "UTC", "me": ""}
URL, ZONE, ME = PLACE["url"].rstrip("/") + "/", PLACE["zone"], PLACE.get("me", "").lower()
HOME = ical.zone(ZONE) or ical.zone("UTC")
HOST = re.match(r"(?:https://|(?=http://))([^/]*(?://[^/]*)?)", URL)[1]
part(about="Your calendar: looks into it, and changes it after your yes", needs={"reach": ["talk " + HOST], "secrets": ["diary"]})

DAYS = ["Monday ", "Tuesday ", "Wednesday ", "Thursday ", "Friday ", "Saturday ", "Sunday "]
MONTHS = ["January ", "February ", "March ", "April ", "May ", "June ", "July ", "August ", "September ", "October ", "November ", "December "]
D = "{DAV:}"; C = "{urn:ietf:params:xml:ns:caldav}"

# What goes wrong after looking into the calendar has to be a sentence that stands here. With a word of somebody else in it,
# or a number, it would have to go to a reader first, and might come out as something else.


# Talking to the server.

def report(host, body):
    """One REPORT: `[(address, version, calendar)]`."""
    try: r = host.fetch(URL, method="REPORT", secret="diary", body='<?xml version="1.0" encoding="utf-8"?>' + body, headers={"Depth": "1", "Content-Type": "application/xml; charset=utf-8"})
    except Failed: raise Failed("The calendar can't be reached. Try again later.")
    if r["status"] in (401, 403): raise Failed("The calendar doesn't let us in. The password may have been withdrawn, or the account is gone.")
    if r["status"] in (404, 410): raise Failed("There is no such calendar any more.")
    if r["status"] != 207: raise Failed("The calendar gave no answer that makes sense. Try again later.")
    if "<!DOCTYPE" in r["text"] or "<!ENTITY" in r["text"]: raise Failed("The calendar gave no answer that makes sense. Try again later.")
    try: top = xml.fromstring(r["text"])
    except xml.ParseError: raise Failed("The calendar gave no answer that makes sense. Try again later.")
    out = []
    for one in top.iter(D + "response"):
        for p in one.iter(D + "propstat"):
            data = p.find(f"{D}prop/{C}calendar-data")
            if " 200" in (p.findtext(D + "status") or "") and data is not None and data.text: out.append((one.findtext(D + "href").strip(), (p.findtext(f"{D}prop/{D}getetag") or "").strip(), data.text))
    return out

ASKED = '<D:prop><D:getetag/><C:calendar-data/></D:prop>'

def between(host, since, until):
    s = "%Y%m%dT%H%M%SZ"
    return report(host, f'<C:calendar-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">{ASKED}<C:filter><C:comp-filter name="VCALENDAR"><C:comp-filter name="VEVENT">'
        f'<C:time-range start="{since.strftime(s)}" end="{until.strftime(s)}"/></C:comp-filter></C:comp-filter></C:filter></C:calendar-query>')

def one(host, href):
    got = report(host, f'<C:calendar-multiget xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">{ASKED}<D:href>{href.replace("&", "&amp;").replace("<", "&lt;")}</D:href></C:calendar-multiget>')
    return got[0] if got else None

# What the broker lets nobody escape: an end of the path, a way up, a query, a second escape, or nothing that one can see.
MARKS = r"(?i)%(?![0-9a-f]{2})|%([01][0-9a-f]|7f|2e|2f|5c|3b|3f|23|25[0-9a-f%])"

def address(href):
    """The whole address. The broker takes no escape that stands for a mark, so those that needn't be there are taken out."""
    url = urllib.parse.urljoin(URL, re.sub(r"%([0-9A-Fa-f]{2})", lambda m: chr(int(m[1], 16)) if re.match(r"[A-Za-z0-9@._~:!$&'()*+,=-]", chr(int(m[1], 16))) else m[0], href))
    if re.search(MARKS, url) or not re.fullmatch(r"[!-~]+", url): raise Failed("This one has a name on the server that can't be used here. Your owner has to change it themselves.")
    return url

def send(host, method, href, version, body=None):
    """Whether it was taken. `None` means that nobody knows, because the answer didn't come."""
    if version.startswith("W/"): raise Failed("This server doesn't say exactly which version it has, so a change could wipe out somebody else's. Nothing was changed.")
    how = {"If-Match": version} if version else {"If-None-Match": "*"}
    if body is not None: how["Content-Type"] = "text/calendar; charset=utf-8"
    url = address(href)
    try: r = host.fetch(url, method=method, secret="diary", headers=how, **({"body": body} if body is not None else {}))
    except Failed: return None
    if r["status"] in (200, 201, 204): return True
    if r["status"] == 412: return False
    if r["status"] == 401: raise Failed("The calendar doesn't let us in. The password may have been withdrawn, or the account is gone.")
    if r["status"] == 403: raise Failed("The calendar refused it. It may be one that you can only read.")
    if r["status"] >= 500: return None
    raise Failed("The calendar refused it. Nothing was changed.")


# What is there, and which is meant.

class Found:
    def __init__(self, href, version, calendar, time):
        self.href, self.version, self.calendar, self.time = href, version, calendar, time
        # It stands for this very version. When anybody changes something, it stands for nothing any more.
        self.number = int(hashlib.sha256(f"{href}\n{version}\n{time.key.value() if time.key else ''}".encode()).hexdigest()[:14], 16) % 9_000_000_000 + 1_000_000_000

# What goes wrong with one event that somebody wrote never takes the others along.
ODD = (ical.Odd, AttributeError, ArithmeticError, LookupError, TypeError, ValueError)

def found(host, since, until):
    """All between two moments, and how many couldn't be understood."""
    out, odd = [], 0
    for href, version, text in between(host, since, until):
        try: c = ical.Calendar(text, HOME); out += [Found(href, version, c, t) for t in c.times(since, until)]
        except ODD: odd += 1
    return sorted(out, key=lambda f: f.time.start), odd

def day(text):
    try: return dt.datetime.strptime(text, "%Y-%m-%d")
    except ValueError: raise Failed("a day looks like 2026-05-31")

def the_one(host, input):
    since = HOME.utc(day(input["on"])); fits = [f for f in found(host, since, HOME.utc(day(input["on"]) + DAY))[0] if f.number == input["event"]]
    if len(fits) != 1: raise Failed("That event isn't there like this any more. Somebody may have changed it since you looked, or it is on another day. Nothing was changed. Look again.")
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


@tool("diary", "Look into your owner's calendar. Each event has a number, which `diary_change` needs. With `find` you only get the times and numbers of those with these words in their title, exact and at once.",
      {"from?": "string a day such as 2026-05-31, today if you don't say", "days?": "integer 7 if you don't say, at most 62", "find?": "string"}, reads=True)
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
    c, e, a, end, _, guests = new(input); t = ical.Time(None, e, a, a.utc(), a.utc(end), None)
    out = ["Put into the calendar: ", input["title"], ". ", *spell(t)]
    if a.name not in (None, "Z", ZONE): out += [f" ({a.at:%H:%M} in {a.name})"]
    elif not t.whole and a.zone.wall(a.utc() + dt.timedelta(hours=1)) == a.at: out.append(" (the clocks go back that night, and this is the first of the two)")
    if e.one("RRULE"): out += [", and again: ", input["repeat"], *([" until ", input["until"]] if input.get("until") else [])]
    if input.get("where"): out += [", at ", input["where"]]
    if guests: out += [". The calendar will most likely send an invitation to ", ", ".join(guests)]
    return "".join(out) + "."

@tool("diary_add", "Put an event into your owner's calendar. They are asked first. Times are on your owner's clock, unless you name a zone.", {
    "title": "string", "start": "string 2026-05-31 14:00, or a day alone if it is all day", "end?": "string the same, or its last day. One hour or one day if you don't say", "zone?": "string such as America/New_York",
    "where?": "string", "notes?": "string", "repeat?": "string daily, weekly, weekdays, every two weeks, monthly, yearly, or an RRULE of iCalendar", "until?": "string the last day on which it repeats",
    "invite?": "string[] addresses", "again?": "boolean there is one just like it, and a second is wanted"}, ask=asks_add)
def add(input, host):
    c, e, a, end, uid, _ = new(input); stamp(e, host, 0)
    href = urllib.parse.urlsplit(URL).path + uid + ".ics"; went = send(host, "PUT", href, "", ical.write(c)); there = one(host, href)
    if not there: raise Failed("The answer of the calendar got lost, and the event isn't there. Nothing was added. You can try again." if went is None else "The calendar took it, and doesn't show it. Tell your owner to look.")
    return said(there, "It was there already, and is only there once." if went is False else "It is in the calendar.", lambda t: t.start == a.utc() or bool(e.one("RRULE")), a.utc())

def stamp(e, host, step):
    now = dt.datetime.fromtimestamp(host.now() / 1000, dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    e.put(line("DTSTAMP", now)); e.put(line("LAST-MODIFIED", now))
    try: e.put(line("SEQUENCE", str(int(e.text("SEQUENCE") or 0) + step)))
    except ValueError: raise Failed("That event can't be understood, so it can't be changed here.")

def said(there, words, fits, around):
    """What is there now, seen by looking, with nothing in it that has to be read first."""
    href, version, text = there
    for f in sorted((Found(href, version, c, t) for c in [ical.Calendar(text, HOME)] for t in c.times(around - DAY, around + 2 * DAY)), key=lambda f: f.time.start):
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
        if every and series:
            # All of it moves by as much as this one does. What stands for one of them goes along.
            by = new_ - t.when.at if t.when.name == was.name else None
            if by is None: raise Failed("This one is in another zone than the rest, so all of them can't be moved by it.")
            r = e.one("RRULE")
            if r and (t.when.at + by).date() != t.when.at.date() and re.search("BY", r.value.replace("BYSETPOS", "BY")): raise Failed("All of them can't be moved to another day here. Remove them all, and add them anew.")
            for box in c.events: shift(c, box, by)
            new_ = was.at + by; first = was.like(new_); e.put(first.line("DTSTART")); e.drop("DTEND", "DURATION"); e.put(first.like(new_ + (stop - start)).line("DTEND") if whole else until(first, first.utc() + (stop - zone.utc(start))))
            after = ical.Time(c, e, t.when.like(t.when.at + by), HOME.utc(start), stop if not whole else HOME.utc(stop), t.key)
        else:
            w = was.like(new_); e.put(w.line("DTSTART")); e.drop("DTEND", "DURATION"); e.put(w.like(stop).line("DTEND") if whole else until(w, stop)); after = ical.Time(c, e, w, HOME.utc(start), HOME.utc(stop) if whole else stop, t.key)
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
    """DTEND, on the same clock as the start."""
    return start.like(start.zone.wall(end)).line("DTEND")

def shift(c, box, by):
    for i, l in enumerate(box.lines):
        if l.name in ("RECURRENCE-ID", "EXDATE", "RDATE"): box.lines[i] = line(l.name, ",".join((w := c.when(l, v)).like(w.at + by).value() for v in l.value.split(",")), **l.more)
        if l.name == "RRULE" and (m := re.search(r"UNTIL=(\d{8}T\d{6})(Z?)", l.value)): box.lines[i] = line("RRULE", l.value.replace(m[0], "UNTIL=" + (ical.clock(m[1]) + by).strftime("%Y%m%dT%H%M%S") + m[2]))

def given(text):
    """What the agent wrote, just as it stands in what it wrote. So it is known not to be from anybody else."""
    return json.dumps(text, ensure_ascii=False)[1:-1]

@understood
def asks_change(input, host):
    f = the_one(host, input); t, e = f.time, f.time.event; title = e.text("SUMMARY").lower(); _, after = changed(f, input, host)
    series = t.key is not None; every = series and input.get("all"); called = input["called"]
    out = ["Take out of the calendar: " if input.get("remove") else "Answer the invitation to " if input.get("answer") else "Change in the calendar: ", given(called)]
    if not set(called.lower().split()) & set(title.split()) and called.lower() != title: out.append(" (careful: there it is called something else)")
    out += [", ", *spell(t)]
    if series: out.append(". ALL of its repeats, those before too" if every else ". Only this one, and the others stay")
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
    went = send(host, "DELETE" if c is None else "PUT", f.href, f.version or fail(), body)
    if went is False: raise Failed("Somebody changed it in the meantime, so nothing was changed. Look again.")
    there = one(host, f.href)
    if c is None:
        if there: raise Failed("The answer of the calendar got lost, and the event is still there. Nothing was removed. You can try again." if went is None else "The calendar took it, and still shows the event. Tell your owner to look.")
        return "It is out of the calendar."
    if not there: raise Failed("The event isn't there any more. Tell your owner to look.")
    if there[1] == f.version: raise Failed("The answer of the calendar got lost, and nothing was changed. You can try again." if went is None else "The calendar took it, and still shows what was there before. Tell your owner to look.")
    if went is None and not same(there[2], body): raise Failed("The answer of the calendar got lost, and somebody changed the event since. Look again to see how it is now.")
    return said(there, "It is out of the calendar. The others are still there." if input.get("remove") else "It is changed.", lambda t: (t.key and t.key.utc()) == (after.key and after.key.utc()) or t.start == after.start, after.start)

def fail(): raise Failed("This server doesn't say which version it has, so a change could wipe out somebody else's. Nothing was changed.")

def same(there, sent):
    """Whether what is there is what was sent. A server may add to it, and put it into another order."""
    facts = lambda text: sorted(sorted((l.name, l.value) for l in e.lines if l.name in ("DTSTART", "DTEND", "SUMMARY", "LOCATION", "DESCRIPTION", "RRULE", "EXDATE", "RECURRENCE-ID", "DTSTAMP")) for e in ical.Calendar(text, HOME).events)
    return facts(there) == facts(sent)

serve()
