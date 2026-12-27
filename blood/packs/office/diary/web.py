"""What on_google.py and on_graph.py share: events as JSON, asked for with a key that comes by a sign-in and that only the broker sees.
Inside, an event is iCalendar as everywhere here, so all that main.py knows about times and repeats holds for them too."""
import datetime as dt, json, re, time, urllib.parse
import ical
from ical import Box, When, line
from harness_part import Failed

# How long it waits before it asks once more, when a service says that this is too much at once.
WAITS = (1, 4)
SOME_APART = "Some of its repeats were changed or taken out on their own, and nobody knows what this calendar makes of those when all are moved. Your owner has to move them there themselves."
# The events that were looked at, by address, as the service has them.
SEEN = {}

def ask(host, url, key, method="GET", body=None, **headers):
    """`(status, what it says)`, or None if there was no answer. A service that wants us to slow down did nothing, so that is asked again."""
    more = {"headers": headers, **({} if body is None else {"body": json.dumps(body), "headers": {**headers, "Content-Type": "application/json"}})}
    for wait in (*WAITS, None):
        try: r = host.fetch(url, method=method, secret=key, **more)
        except Failed as e:
            # Signed out, so the broker didn't even ask.
            if "the broker has no key" in str(e): return 401, {}
            return None
        try: got = json.loads(r["text"]) if r["text"].strip() else {}
        except ValueError: got = {}
        if not isinstance(got, dict): got = {}
        if not slow(r["status"], got): return r["status"], got
        if wait is None: raise Failed("The calendar says that this was too much at once, so it did nothing. Try again in some minutes.")
        time.sleep(wait)

def reasons(got):
    """The words of a machine in an error, and none of the text beside them."""
    e = got.get("error"); e = e if isinstance(e, dict) else {}
    return {str(x.get("reason")) for k in ("errors", "details") for x in e.get(k) or () if isinstance(x, dict)} | {str(e.get("status")), str(e.get("code"))}

def slow(status, got): return status == 429 or status == 403 and bool(reasons(got) & {"rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded", "RATE_LIMIT_EXCEEDED"})

def plain(name):
    """A piece of an address. The broker lets through only what can't lead anywhere else."""
    if not re.fullmatch(r"[A-Za-z0-9_@.=+-]+", name) or name.startswith("."): raise Failed("This one has a name on the server that can't be used here. Your owner has to change it themselves.")
    return name

def query(**more): return "?" + urllib.parse.urlencode(more, quote_via=urllib.parse.quote)
def stamp(at): return at.strftime("%Y-%m-%dT%H:%M:%SZ")

def at_zone(utc, name):
    """A moment on the clock of a zone, or as it is where that zone isn't known, or its clock shows that hour twice."""
    z = ical.zone(name) if name and name != "UTC" else None
    return When(utc, ical.Flat(), name="Z") if z is None or z.utc(z.wall(utc).replace(fold=0)) != utc else When(z.wall(utc), z, name=name)

def moment(text):
    """RFC 3339, as `(time, whether it says its zone)`: in UTC then, and otherwise as it stands there."""
    at = dt.datetime.fromisoformat(re.sub(r"(\.\d{1,6})\d*", r"\1", text)).replace(microsecond=0)
    return (at.astimezone(dt.timezone.utc).replace(tzinfo=None), True) if at.tzinfo else (at, False)

def somebody(prop, address, name="", **more):
    """A person. What they call themselves is theirs, so nothing in it may end the line or its quotes."""
    clean = lambda s: re.sub(r'["\x00-\x1f\x7f]', " ", str(s))
    return line(prop, "mailto:" + clean(address).replace(" ", ""), **({"CN": clean(name)} if name else {}), **more)

def calendar(event): c = Box("VCALENDAR"); c.lines, c.boxes = [line("VERSION", "2.0"), line("PRODID", "-//harness//office//EN")], [event]; return ical.write(c)

def differs(old, new, home):
    """What was changed in an event: names of lines, and for a time what it is now."""
    a, b = ical.Calendar(old, home), ical.Calendar(new, home); x, y = a.events[0], b.events[0]; out = {}
    for name in ("SUMMARY", "LOCATION", "DESCRIPTION"):
        if x.text(name) != y.text(name): out[name] = y.text(name)
    moved = [n for n in ("DTSTART", "DTEND") if (x.one(n) and a.when(x.one(n)).utc()) != b.when(y.one(n)).utc()]
    if moved: out["time"] = b.when(y.one("DTSTART")), b.when(y.one("DTEND"))
    rules = lambda e: sorted(l.raw for l in e.lines if l.name in ("RRULE", "RDATE", "EXDATE", "EXRULE"))
    if rules(x) != rules(y): out["rules"] = [l for l in y.lines if l.name in ("RRULE", "RDATE", "EXDATE", "EXRULE")]
    for l, m in zip(x.all("ATTENDEE"), y.all("ATTENDEE")):
        if l.more.get("PARTSTAT") != m.more.get("PARTSTAT"): out["answer"] = m.more["PARTSTAT"]
    return out

def settled(left, sent):
    """Whether nothing is left to change. Notes that nobody sent don't count: a list of events doesn't have them, so they weren't known."""
    new, answer = left
    if not ical.read(sent).boxes[0].one("DESCRIPTION"): new = {k: v for k, v in new.items() if k not in ("description", "body")}
    return not new and not answer
