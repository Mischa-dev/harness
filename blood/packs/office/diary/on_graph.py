"""The calendar of Outlook and Microsoft 365, over Microsoft Graph v1.0, with the key that `harness sign in microsoft --change` left with
the broker, on the route `microsoft`. on_dav.py says what each function here is for.

What it goes by was read on 26 December 2026 in github.com/microsoftgraph/microsoft-graph-docs-contrib, api-reference/v1.0, and
github.com/microsoftgraph/msgraph-metadata, openapi/v1.0. As at Google each repeat has an address of its own. Otherwise than there, nobody
can say whether guests are written to: Outlook always does."""
import hashlib, re, time, urllib.parse, uuid
import ical, web, zones
from ical import DAY, WEEK, Box, When, line
from web import SEEN, ask, plain
from harness_part import Failed

APART, PAGES = True, 40
FIELDS = "id,iCalUId,subject,start,end,isAllDay,isCancelled,isOrganizer,isOnlineMeeting,location,organizer,attendees,responseStatus,showAs,type,seriesMasterId,originalStart,originalStartTimeZone,transactionId"
# In UTC, whatever the owner's Outlook is set to.
HOW = {"Prefer": 'outlook.timezone="UTC", outlook.body-content-type="text"'}
# An occurrence that is changed on its own may get another address by that.
NOW = {}

def begin(place, home):
    global ROOT, CALENDAR, HOME, ZONE, ME, KEY
    root = place["url"].rstrip("/"); HOME, ZONE, ME, KEY = home, place["zone"], place["me"], place.get("key") or "microsoft"
    ROOT = root + "/v1.0/me"; CALENDAR = f"{ROOT}/calendars/{plain(place['calendar'])}" if place.get("calendar") else ROOT + "/calendar"
    return root.removeprefix("https://")

def heard(got, changing=False):
    """The answer, if it is one. None of what Microsoft writes when something is wrong is passed on."""
    if got is None:
        if changing: return None
        raise Failed("The calendar can't be reached. Try again later.")
    status, said = got; why = web.reasons(said)
    if status in (200, 201, 202, 204, 404, 409, 410, 412): return got
    if status == 401: raise Failed("Microsoft doesn't let us in: the sign-in there is over, or was taken back. Your owner has to type `harness sign in microsoft --change`, and then `harness restart`.")
    if status == 403: raise Failed("Microsoft refused it. Either the sign-in is only good for reading, and then your owner has to type `harness sign in microsoft --change`, or it is a calendar that they can only read.")
    if "ErrorOccurrenceCrossingBoundary" in why: raise Failed("Outlook doesn't let one of many be moved to the day of the one before or after it, or past that. Nothing was changed.")
    if status >= 500 and changing: return None
    if changing: raise Failed("The calendar refused it. Nothing was changed.")
    raise Failed("The calendar gave no answer that makes sense. Try again later.")

def query(**more): return "?" + "&".join(f"{'$' if k in ('select', 'expand', 'top') else ''}{k}={urllib.parse.quote(str(v), safe=',:')}" for k, v in more.items())

def viewed(host, since, until):
    out, more = [], query(startDateTime=web.stamp(since), endDateTime=web.stamp(until), select=FIELDS, top=100)
    for _ in range(PAGES):
        status, got = heard(ask(host, CALENDAR + "/calendarView" + more, KEY, **HOW))
        if status in (404, 410): raise Failed("There is no such calendar any more.")
        if status != 200: raise Failed("The calendar gave no answer that makes sense. Try again later.")
        out += [e for e in got.get("value") or () if isinstance(e, dict) and e.get("id")]
        if not got.get("@odata.nextLink"): return out
        # Only what it asks for next is taken from there, and never where to.
        more = "?" + str(got["@odata.nextLink"]).partition("?")[2]
        if not re.fullmatch(r"\?[!-~]+", more) or "#" in more: break
    raise Failed("There is too much in the calendar in that time. Look at fewer days.")

# Whole days have no zone there, so it is asked for a day more on each side. main.py leaves out what doesn't fit.
def between(host, since, until):
    SEEN.clear(); NOW.clear(); return [known(e) for e in viewed(host, since - DAY, until + DAY)]

def fetched(host, href, **more):
    status, e = heard(ask(host, f"{ROOT}/events/{plain(NOW.get(href, href))}" + query(select=FIELDS + ",recurrence,body" + more.pop("also", ""), **more), KEY, **HOW))
    return e if status == 200 else None

def one(host, href): e = fetched(host, href); return e and known(e)

def known(e):
    SEEN[e["id"]] = e
    try: text = web.calendar(as_event(e))
    except (ical.Odd, AttributeError, LookupError, TypeError, ValueError): text = ""
    return e["id"], e.get("@odata.etag") or "", text

ANSWERS = {"accepted": "ACCEPTED", "declined": "DECLINED", "tentativelyAccepted": "TENTATIVE"}

def as_event(e):
    b = Box("VEVENT"); name = named(e.get("originalStartTimeZone")); whole = bool(e.get("isAllDay"))
    b.lines = [line("UID", re.sub(r"\s", "", e.get("iCalUId") or e["id"])), when(e["start"], name, whole).line("DTSTART"), when(e["end"], name, whole).line("DTEND")]
    if e.get("seriesMasterId"): b.lines.append(web.at_zone(web.moment(e["originalStart"])[0], None).line("RECURRENCE-ID") if e.get("originalStart") else when(e["start"], None, whole).line("RECURRENCE-ID"))
    for text, prop in ((e.get("subject"), "SUMMARY"), ((e.get("location") or {}).get("displayName"), "LOCATION"), ((e.get("body") or {}).get("content"), "DESCRIPTION")):
        if text: b.lines.append(line(prop, ical.escaped(text)))
    b.lines += [line("STATUS", "CANCELLED" if e.get("isCancelled") else "CONFIRMED"), line("TRANSP", "TRANSPARENT" if e.get("showAs") in ("free", "workingElsewhere") else "OPAQUE")]
    # Whose it is and what they answered goes by Outlook's own word, since it may know them by another address.
    who = lambda x: ((x or {}).get("emailAddress") or {}).get("address") or "somebody"; o = e.get("organizer") or {}; mine = e.get("isOrganizer", True)
    b.lines.append(web.somebody("ORGANIZER", ME if mine else who(o), (o.get("emailAddress") or {}).get("name")))
    b.lines += [web.somebody("ATTENDEE", who(a), a["emailAddress"].get("name"), PARTSTAT=ANSWERS.get((a.get("status") or {}).get("response"), "NEEDS-ACTION")) for a in e.get("attendees") or () if who(a).lower() != ME.lower()]
    if not mine: b.lines.append(web.somebody("ATTENDEE", ME, PARTSTAT=ANSWERS.get((e.get("responseStatus") or {}).get("response"), "NEEDS-ACTION")))
    if e.get("recurrence"): b.lines.append(line("RRULE", as_rule(e["recurrence"])))
    return b


# Times. Outlook has its own names for zones.

def named(name):
    """The name that everybody else has for a zone: the owner's own if it goes by the same clock."""
    all_ = zones.WINDOWS.get(name or "", ()) if name != "UTC" else ("UTC",); return ZONE if ZONE in all_ else all_[0] if all_ else name if name and ical.zone(name) else None

def when(t, name, whole=False):
    at, sure = web.moment(t["dateTime"]); theirs = t.get("timeZone") or "UTC"; z = None if sure or theirs == "UTC" else ical.zone(named(theirs) or fail())
    if whole:
        # Midnight, in whichever zone.
        if at.hour or at.minute: raise ical.Odd
        return When(at, HOME, True)
    return web.at_zone(z.utc(at) if z else at, name)

def fail(): raise ical.Odd

def written(w): return {"dateTime": w.at.strftime("%Y-%m-%dT%H:%M:%S"), "timeZone": zones.OF.get(ZONE, ZONE) if w.whole else "UTC" if w.name in (None, "Z") else zones.OF.get(w.name, w.name)}


# Repeats. Outlook knows six kinds, and what isn't one of them can't be put there.

NAMES = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]; WHICH = {"1": "first", "2": "second", "3": "third", "4": "fourth", "-1": "last"}

def as_rule(r):
    p, k = r["pattern"], r["range"]; kind = p["type"]; days = ",".join(WEEK[NAMES.index(d.lower())] for d in p.get("daysOfWeek") or ()); n = next((n for n, w in WHICH.items() if w == p.get("index", "first")), None)
    out = {"daily": "FREQ=DAILY", "weekly": f"FREQ=WEEKLY;BYDAY={days};WKST={WEEK[NAMES.index((p.get('firstDayOfWeek') or 'sunday').lower())]}", "absoluteMonthly": f"FREQ=MONTHLY;BYMONTHDAY={p.get('dayOfMonth')}", "relativeMonthly": f"FREQ=MONTHLY;BYDAY={days};BYSETPOS={n}",
           "absoluteYearly": f"FREQ=YEARLY;BYMONTH={p.get('month')};BYMONTHDAY={p.get('dayOfMonth')}", "relativeYearly": f"FREQ=YEARLY;BYMONTH={p.get('month')};BYDAY={days};BYSETPOS={n}"}[kind] + f";INTERVAL={int(p.get('interval') or 1)}"
    return out + {"noEnd": "", "endDate": f";UNTIL={str(k.get('endDate')).replace('-', '')}", "numbered": f";COUNT={k.get('numberOfOccurrences')}"}[k["type"]]

def as_pattern(rule, start):
    """What an RRULE is called there. `start` is when it begins."""
    r = ical.Rule(rule).r; day, pos, freq = r.get("BYDAY", ""), r.get("BYSETPOS"), r["FREQ"]; p = {"interval": int(r.get("INTERVAL", 1))}; known_ = {"FREQ", "INTERVAL", "COUNT", "UNTIL", "WKST"}
    m = re.fullmatch(r"(-?[1-5])([A-Z]{2})", day); names = [NAMES[WEEK.index(d)] for d in day.split(",")] if day and not re.search(r"\d", day) else []
    if m and not pos: pos, names = m[1], [NAMES[WEEK.index(m[2])]]
    if freq == "DAILY" and not set(r) - known_: p["type"] = "daily"
    elif freq == "WEEKLY" and not set(r) - known_ - {"BYDAY"} or freq == "DAILY" and names and p["interval"] == 1 and not set(r) - known_ - {"BYDAY"}: p |= {"type": "weekly", "daysOfWeek": names or [NAMES[start.at.weekday()]], "firstDayOfWeek": NAMES[WEEK.index(r.get("WKST", "MO"))]}
    elif freq in ("DAILY", "WEEKLY"): raise no_such()
    elif freq == "YEARLY" and r.get("BYMONTH", str(start.at.month)) != str(start.at.month) or freq == "MONTHLY" and "BYMONTH" in r: raise no_such()
    elif names and pos in WHICH and "BYMONTHDAY" not in r and (freq == "MONTHLY" or "BYMONTH" in r): p |= {"type": "relative" + freq.title(), "daysOfWeek": names, "index": WHICH[pos]}
    elif not day and not pos and r.get("BYMONTHDAY", str(start.at.day)) == str(start.at.day) and start.at.day < 29: p |= {"type": "absolute" + freq.title(), "dayOfMonth": start.at.day}
    else: raise no_such()
    if freq == "YEARLY": p["month"] = start.at.month
    k = {"type": "noEnd", "startDate": str(start.at.date())}
    if "COUNT" in r: k |= {"type": "numbered", "numberOfOccurrences": int(r["COUNT"])}
    elif "UNTIL" in r:
        end = ical.clock(r["UNTIL"]); end = start.zone.wall(end) if r["UNTIL"].endswith("Z") else end
        k |= {"type": "endDate", "endDate": str((end if len(r["UNTIL"]) == 8 or end.time() >= start.at.time() else end - DAY).date())}
    return {"pattern": p, "range": k}

def no_such(): return Failed("Outlook can't repeat something like this. It knows each day, some days of a week, one day of a month up to the 28th, one such as the second Tuesday, and the same once a year. Nothing was changed.")

def takes(new):
    c = ical.Calendar(new, HOME); e = c.events[0]
    if e.one("RRULE"): as_pattern(e.one("RRULE").value, c.when(e.one("DTSTART")))


# Changes.

def patch(old, new):
    d = web.differs(old, new, HOME); c = ical.Calendar(new, HOME).events[0]; out = {}
    if "SUMMARY" in d: out["subject"] = d["SUMMARY"]
    if "LOCATION" in d: out["location"] = {"displayName": d["LOCATION"]}
    if "DESCRIPTION" in d: out["body"] = {"contentType": "text", "content": d["DESCRIPTION"]}
    if "time" in d: out |= {"start": written(d["time"][0]), "end": written(d["time"][1]), "isAllDay": d["time"][0].whole}
    if ("rules" in d or "time" in d) and c.one("RRULE"): out["recurrence"] = as_pattern(c.one("RRULE").value, d["time"][0] if "time" in d else ical.Calendar(new, HOME).when(c.one("DTSTART")))
    return out, d.get("answer")

def send(host, method, href, version, body=None):
    e = SEEN[href]; url = f"{ROOT}/events/{plain(href)}"; held = {"If-Match": version}
    new, answer = ({}, None) if method == "DELETE" else patch(web.calendar(as_event(e)), body)
    if new and answer: raise Failed("Answer it and change it one after the other.")
    if "body" in new and e.get("isOnlineMeeting"): raise Failed("The way into its online meeting is in its notes, and new notes would take that out. Your owner has to change them themselves.")
    if method != "DELETE" and not new and not answer: return True
    # Only for DELETE does Microsoft say that it looks at If-Match. So for the others it is also looked at here, at the last moment.
    if method != "DELETE":
        there = fetched(host, href)
        if not there or there.get("@odata.etag") != version: return False
    if answer: got = ask(host, f"{url}/{ {'ACCEPTED': 'accept', 'DECLINED': 'decline', 'TENTATIVE': 'tentativelyAccept'}[answer]}", KEY, "POST", {"sendResponse": True})
    elif method == "DELETE": got = ask(host, url, KEY, "DELETE", **held)
    else: got = ask(host, url, KEY, "PATCH", new, **held, **HOW)
    got = heard(got, True)
    if got and got[0] == 200 and got[1].get("id"): NOW[href] = got[1]["id"]
    if got and got[0] == 202:
        # It was only taken in, and is done a moment later.
        for wait in web.WAITS:
            there = one(host, href)
            if not there or settled(there[2], body): break
            time.sleep(wait)
    return got and got[0] in (200, 202, 204)

def add(host, uid, body):
    """Outlook gives an event its number itself, and takes a `transactionId` of ours, by which it knows a second try. It doesn't say for how
    long, so the calendar is looked through for that before anything is added, and after an answer that got lost."""
    new, _ = patch(EMPTY, body); c = ical.Calendar(body, HOME); e = c.events[0]; guests = [l.value.removeprefix("mailto:") for l in e.all("ATTENDEE")]; start = c.when(e.one("DTSTART")).utc()
    for n in range(20):
        mark = str(uuid.UUID(hashlib.sha256(f"{uid} {n}".encode()).hexdigest()[:32]))
        if there := marked(host, start, mark): return False, lambda: there
        got = heard(ask(host, CALENDAR + "/events", KEY, "POST", {"transactionId": mark, **new, **({"attendees": [{"emailAddress": {"address": g}, "type": "required"} for g in guests]} if guests else {})}, **HOW), True)
        # It knows the number, and the event isn't there: that one was erased.
        if got and got[0] == 409 and not marked(host, start, mark): continue
        return got and got[0] in (200, 201), lambda: one(host, got[1]["id"]) if got and got[1].get("id") else marked(host, start, mark)
    raise Failed("The very same was added and erased too many times. Your owner has to add it themselves.")

EMPTY = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nEND:VEVENT\nEND:VCALENDAR"

def marked(host, start, mark):
    """The event with this number of ours. Of one that repeats, only the first is in the way."""
    for e in viewed(host, start - DAY, start + 2 * DAY):
        top = fetched(host, e["seriesMasterId"]) if e.get("seriesMasterId") and not e.get("transactionId") else e
        if top and top.get("transactionId") == mark: return one(host, top["id"])

def whole(host, f):
    series = SEEN[f.href].get("seriesMasterId"); top = series and fetched(host, series, also=",exceptionOccurrences,cancelledOccurrences", expand="exceptionOccurrences")
    text = top and known(top)[2]
    if not text: raise Failed("Only some dates of this one are in the calendar, so each has to be changed on its own.")
    f.own = len(top.get("exceptionOccurrences") or ()); f.href, f.version, f.calendar = series, top["@odata.etag"], ical.Calendar(text, HOME)
    if f.own or top.get("cancelledOccurrences"): f.fixed = web.SOME_APART
    elif not named(top.get("originalStartTimeZone")): f.fixed = "All of it goes by a clock that isn't known here, so it can't be moved here. Your owner has to do it themselves."

def times(host, there, since, until):
    return [there] if not SEEN[there[0]].get("recurrence") else [x for x in between(host, since, until) if SEEN[x[0]].get("seriesMasterId") == there[0]]

def settled(there, sent): return patch(there, sent) == ({}, None)
