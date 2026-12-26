"""Google's calendar, over its Calendar API v3 (https://www.googleapis.com/discovery/v1/apis/calendar/v3/rest, revision 20261216),
with the key that `harness sign in google --change` left with the broker, on the route `google`. on_dav.py says what each function here is for.

Google works out the repeats itself, and each has an address of its own. So one of them is changed at its address, and all of them at
the one they come from."""
import datetime as dt, hashlib, urllib.parse
import ical, web
from ical import DAY, Box, When, line
from web import SEEN, ask, plain, query
from harness_part import Failed

APART, PAGES = True, 20
FIELDS = "id,etag,status,iCalUID,summary,location,start,end,transparency,recurringEventId,originalStartTime,organizer(email,displayName,self),attendees(email,displayName,self,responseStatus),attendeesOmitted"

def begin(place, home):
    global EVENTS, HOME, ZONE, ME, KEY
    KEY = place.get("key") or "google"; root = place["url"].rstrip("/"); HOME, ZONE, ME = home, place["zone"], place["me"]
    EVENTS = f"{root}/calendar/v3/calendars/{plain(place.get('calendar') or 'primary')}/events"
    return root.removeprefix("https://")

def heard(got, changing=False):
    """The answer, if it is one. Of what Google writes when something is wrong only words for machines are looked at, and none is passed on."""
    if got is None:
        if changing: return None
        raise Failed("The calendar can't be reached. Try again later.")
    status, said = got; why = web.reasons(said)
    if status in (200, 201, 204, 404, 409, 410, 412): return got
    if status == 401: raise Failed("Google doesn't let us in: the sign-in there is over, or was taken back. Your owner has to type `harness sign in google --change`, and then `harness restart`.")
    if why & {"insufficientPermissions", "ACCESS_TOKEN_SCOPE_INSUFFICIENT"}: raise Failed("The sign-in at Google doesn't allow this. Your owner has to type `harness sign in google --change`, and leave the tick at the calendar when Google asks.")
    if why & {"accessNotConfigured", "SERVICE_DISABLED"}: raise Failed("The Google Calendar API isn't switched on in the project of your owner's client at Google. They have to do that there.")
    if status == 403: raise Failed("The calendar refused it. It may be one that you can only read.")
    if status >= 500 and changing: return None
    if changing: raise Failed("The calendar refused it. Nothing was changed.")
    raise Failed("The calendar gave no answer that makes sense. Try again later.")

def listed(host, **more):
    out, page = [], {}
    for _ in range(PAGES):
        status, got = heard(ask(host, EVENTS + query(maxResults=250, fields=f"nextPageToken,items({FIELDS})", **more, **page), KEY))
        if status in (404, 410): raise Failed("There is no such calendar any more.")
        if status != 200: raise Failed("The calendar gave no answer that makes sense. Try again later.")
        out += [e for e in got.get("items") or () if isinstance(e, dict) and e.get("id")]
        if not got.get("nextPageToken"): return out
        page = {"pageToken": got["nextPageToken"]}
    raise Failed("There is too much in the calendar in that time. Look at fewer days.")

def between(host, since, until):
    SEEN.clear()
    # Days without a time go by the calendar's own zone at Google, so it is asked for a day more on each side. main.py leaves out what doesn't fit.
    return [known(e) for e in listed(host, singleEvents="true", orderBy="startTime", timeMin=web.stamp(since - DAY), timeMax=web.stamp(until + DAY))]

def one(host, href):
    status, e = heard(ask(host, f"{EVENTS}/{plain(href)}", KEY))
    return known(e) if status == 200 and e.get("status") != "cancelled" else None

def known(e):
    SEEN[e["id"]] = e
    # One that can't be understood is one that can't be read, and main.py counts those.
    try: text = web.calendar(as_event(e))
    except (ical.Odd, AttributeError, LookupError, TypeError, ValueError): text = ""
    return e["id"], e.get("etag") or "", text

def as_event(e):
    b = Box("VEVENT"); b.lines = [line("UID", web.re.sub(r"\s", "", e.get("iCalUID") or e["id"])), when(e["start"]).line("DTSTART"), when(e["end"]).line("DTEND")]
    if e.get("recurringEventId"): b.lines.append(when(e["originalStartTime"]).line("RECURRENCE-ID"))
    for key, prop in (("summary", "SUMMARY"), ("location", "LOCATION"), ("description", "DESCRIPTION")):
        if e.get(key): b.lines.append(line(prop, ical.escaped(e[key])))
    b.lines += [line("STATUS", (e.get("status") or "confirmed").upper()), line("TRANSP", (e.get("transparency") or "opaque").upper())]
    # Whose calendar this is goes by Google's own word, since it may know them by another address.
    if o := e.get("organizer"): b.lines.append(web.somebody("ORGANIZER", ME if o.get("self") else o.get("email") or "somebody", o.get("displayName")))
    for a in e.get("attendees") or (): b.lines.append(web.somebody("ATTENDEE", ME if a.get("self") else a.get("email") or "somebody", a.get("displayName"), PARTSTAT=ANSWERS.get(a.get("responseStatus"), "NEEDS-ACTION")))
    b.lines += [ical.Line(l) for l in e.get("recurrence") or ()]; return b

ANSWERS = {"needsAction": "NEEDS-ACTION", "accepted": "ACCEPTED", "declined": "DECLINED", "tentative": "TENTATIVE"}

def when(t):
    if t.get("date"): return When(dt.datetime.strptime(t["date"], "%Y-%m-%d"), HOME, True)
    name = t.get("timeZone") or ZONE; at, sure = web.moment(t["dateTime"])
    return web.at_zone(at if sure else (ical.zone(name) or HOME).utc(at), name)

def written(w):
    """With the zone, which repeats need, and with how far it is from UTC, so that an hour that comes twice is one of the two."""
    if w.whole: return {"date": w.at.strftime("%Y-%m-%d")}
    off = int((w.at - w.utc()).total_seconds()) // 60
    return {"dateTime": w.at.strftime("%Y-%m-%dT%H:%M:%S") + f"{'-' if off < 0 else '+'}{abs(off) // 60:02}:{abs(off) % 60:02}", "timeZone": "UTC" if w.name in (None, "Z") else w.name}

def patch(old, new):
    d = web.differs(old, new, HOME); out = {k: d[p] for p, k in (("SUMMARY", "summary"), ("LOCATION", "location"), ("DESCRIPTION", "description")) if p in d}
    if "time" in d: out["start"], out["end"] = map(written, d["time"])
    if "rules" in d: out["recurrence"] = [l.raw for l in d["rules"]]
    return out, d.get("answer")

def told(e, answer=None):
    """Whom Google writes to. Without a word on it, it writes to those outside of it, so each change says it."""
    return query(sendUpdates="all" if answer or e.get("attendeesOmitted") or any(not a.get("self") for a in e.get("attendees") or ()) else "none")

def send(host, method, href, version, body=None):
    e = SEEN[href]; url = f"{EVENTS}/{plain(href)}"
    if method == "DELETE": got = ask(host, url + told(e), KEY, "DELETE", **{"If-Match": version})
    else:
        new, answer = patch(web.calendar(as_event(e)), body)
        if answer:
            # A list of guests takes the place of the one that is there. With `attendeesOmitted` it is about this one alone.
            new |= {"attendeesOmitted": True, "attendees": [{"email": next(a["email"] for a in e["attendees"] if a.get("self")), "responseStatus": next(k for k, v in ANSWERS.items() if v == answer)}]}
        if not new: return True
        got = ask(host, url + told(e, answer), KEY, "PATCH", new, **{"If-Match": version})
    got = heard(got, True); return got and got[0] in (200, 204)

def add(host, uid, body):
    """The number of an event is ours to choose, so the same one can't be there twice. One that was erased keeps its number for ever, and then the next is taken."""
    new, _ = patch(EMPTY, body); guests = [l.value.removeprefix("mailto:") for l in ical.Calendar(body, HOME).events[0].all("ATTENDEE")]
    for n in range(20):
        id = uid if n == 0 else hashlib.sha256(f"{uid} {n}".encode()).hexdigest()[:40]
        # Google says itself that it may not see at once that a number is taken. So it is looked for first.
        status, e = heard(ask(host, f"{EVENTS}/{id}", KEY))
        if status == 200 and e.get("status") == "cancelled": continue
        if status == 200: return False, lambda: known(e)
        got = heard(ask(host, EVENTS + query(sendUpdates="all" if guests else "none"), KEY, "POST", {"id": id, **new, **({"attendees": [{"email": g} for g in guests]} if guests else {})}), True)
        return got and got[0] in (200, 201), lambda: one(host, id)
    raise Failed("The very same was added and erased too many times. Your owner has to add it themselves.")

EMPTY = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nEND:VEVENT\nEND:VCALENDAR"

def whole(host, f):
    """All repeats of it, with the version that they have together."""
    series = SEEN[f.href].get("recurringEventId"); top = series and one(host, series)
    if not top or not top[2]: raise Failed("Only some dates of this one are in the calendar, so each has to be changed on its own.")
    # Those that were changed on their own, and with `showDeleted` also those that were taken out.
    apart = [e for e in listed(host, iCalUID=SEEN[series]["iCalUID"], showDeleted="true") if e.get("recurringEventId") == series]
    f.href, f.version, f.calendar, f.own = series, top[1], ical.Calendar(top[2], HOME), sum(e.get("status") != "cancelled" for e in apart)
    if apart: f.fixed = web.SOME_APART

def times(host, there, since, until):
    return [there] if not SEEN[there[0]].get("recurrence") else [x for x in between(host, since, until) if SEEN[x[0]].get("recurringEventId") == there[0]]

def takes(new): """Google takes every rule of iCalendar."""

def settled(there, sent): return patch(there, sent) == ({}, None)
