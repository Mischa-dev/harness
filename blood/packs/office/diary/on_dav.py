"""The calendar over CalDAV (RFC 4791), with a password that the broker has under `route diary`.

This and its neighbours `on_google.py` and `on_graph.py` do the same for main.py, each with its own service: `between` and `one`
give `(address, version, calendar)`, where the calendar is always iCalendar, `send` and `add` say whether it was taken, and
`takes`, `whole`, `times` and `settled` say what a service sees otherwise than a file does."""
import re, urllib.parse, xml.etree.ElementTree as xml
import ical
from harness_part import Failed

KEY = "diary"; D = "{DAV:}"; C = "{urn:ietf:params:xml:ns:caldav}"
# Whether each repeat has an address of its own.
APART = False

def begin(place, home):
    """Takes what is in place.json, and says with which host it talks."""
    global URL, HOME
    URL, HOME = place["url"].rstrip("/") + "/", home
    return re.match(r"(?:https://|(?=http://))([^/]*(?://[^/]*)?)", URL)[1]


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


def add(host, uid, body):
    href = urllib.parse.urlsplit(URL).path + uid + ".ics"
    return send(host, "PUT", href, "", body), lambda: one(host, href)

def whole(host, f): """All repeats of it. They are in the same file already."""
def takes(new): """Whether it can be put there at all is seen by the server."""
def times(host, there, since, until): return [there]

def settled(there, sent):
    """Whether what is there is what was sent. A server may add to it, and put it into another order."""
    facts = lambda text: sorted(sorted((l.name, l.value) for l in e.lines if l.name in ("DTSTART", "DTEND", "SUMMARY", "LOCATION", "DESCRIPTION", "RRULE", "EXDATE", "RECURRENCE-ID", "DTSTAMP")) for e in ical.Calendar(text, HOME).events)
    return facts(there) == facts(sent)
