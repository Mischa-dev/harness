#!/usr/bin/env python3
"""The calendar part alone with Google's calendar and Microsoft's, both only pretended (clouds.py): test_clouds.py [WORDS].
Each test runs with both, but those for what only one of them has. What the harness would do is done in test_diary.py: the key is put in, and what comes back has to be plain."""
import datetime as dt, json, re, sys, traceback
import clouds, test_diary
from standins import USER

BO = ("Bo", "bo@example.com")
WEEKLY = "RRULE:FREQ=WEEKLY;BYDAY=WE"

class Diary(test_diary.Diary):
    def __init__(self, s, zone="Europe/Amsterdam", now="2026-03-20T08:00"):
        super().__init__(s.url, zone, now, {s.kind: "Bearer " + clouds.KEY}, kind=s.kind, calendar=s.calendar); self.main.service.web.WAITS = (0.01, 0.01)
        assert self.needs["secrets"] == [s.kind], self.needs
    def go(self, f, input):
        got = super().go(f, input); assert clouds.KEY not in str(got) and "ORDERS and" not in str(got) or "event " in str(got), got; return got
    def times(self, day, words, days): return [(e["day"], e.get("from", "all day")) for e in self.find(day, words, days)]

def only(kind): return lambda f: setattr(f, "only", kind) or f

def changes(s): return [x for x in s.log if x[0] != "GET"]

def test_a_meeting_keeps_its_hour_when_the_clocks_change(d, s):
    s.have("a", "Stand-up", "2026-03-18 09:00", "2026-03-18 09:30", rule=WEEKLY); s.have("b", "Over there", "2026-03-04 09:00", "2026-03-04 10:00", "America/New_York", WEEKLY)
    assert d.times("2026-03-18", "stand", 21) == [("2026-03-18", "09:00"), ("2026-03-25", "09:00"), ("2026-04-01", "09:00")]
    # America changes on 8 March and Europe on the 29th, so for three weeks they are an hour closer.
    got = [at for _, at in d.times("2026-03-04", "there", 29)]; assert got == ["15:00", "14:00", "14:00", "14:00", "15:00"], got
    all_ = d.use("diary", **{"from": "2026-04-01", "days": 1}); assert not d.plain and "09:00 to 09:30  Stand-up, repeats" in all_, all_

def test_one_of_many_is_moved_and_one_is_cancelled(d, s):
    a = s.have("a", "Stand-up", "2026-03-18 09:00", "2026-03-18 09:30", rule=WEEKLY, where="Room 1")
    e, = d.find("2026-04-01", "stand"); what = dict(event=e["event"], on="2026-04-01", called="Stand-up", start="2026-04-01 11:00")
    q = d.asks("diary_change", **what); assert q == "Change in the calendar: Stand-up, Wednesday 01 April 2026, 09:00 to 09:30 on the clock of Europe/Amsterdam. Only this one, and the others stay. New time: Wednesday 01 April 2026, 11:00 to 11:30 on the clock of Europe/Amsterdam.", q
    got = d.use("diary_change", **what); assert d.plain and got["done"] == "It is changed." and (got["from"], got["until"]) == ("11:00", "11:30"), got
    # The number that comes back is good for the next change.
    got = d.use("diary_change", event=got["event"], on="2026-04-01", called="Stand-up", where="Room 2"); assert got["done"] == "It is changed.", got
    e, = d.find("2026-04-08", "stand"); what = dict(event=e["event"], on="2026-04-08", called="Stand-up", remove=True); assert "Only this one" in d.asks("diary_change", **what); got = d.use("diary_change", **what); assert got == "It is out of the calendar. The others are still there.", got
    assert d.times("2026-03-25", "stand", 22) == [("2026-03-25", "09:00"), ("2026-04-01", "11:00"), ("2026-04-15", "09:00")]; assert s.events[a].rules == [WEEKLY] and not s.mails

def test_all_of_them_are_changed(d, s):
    a = s.have("a", "Stand-up", "2026-03-18 09:00", "2026-03-18 09:30", rule=WEEKLY); e, = d.find("2026-04-01", "stand"); what = dict(event=e["event"], on="2026-04-01", called="Stand-up", start="2026-04-01 10:00", end="2026-04-01 10:15", all=True)
    q = d.asks("diary_change", **what); assert "ALL of its repeats" in q and "on their own" not in q, q; got = d.use("diary_change", **what); assert got["done"] == "It is changed." and got["from"] == "10:00", got
    assert d.times("2026-03-18", "stand", 21) == [("2026-03-18", "10:00"), ("2026-03-25", "10:00"), ("2026-04-01", "10:00")]
    got = d.use("diary_change", event=got["event"], on="2026-04-01", called="Stand-up", title="Sit-down", all=True); assert got["done"] == "It is changed." and s.events[a].title == "Sit-down" and len(d.find("2026-03-18", "sit", 21)) == 3, got
    e, = d.find("2026-04-08", "sit"); assert d.use("diary_change", event=e["event"], on="2026-04-08", called="Sit-down", remove=True, all=True) == "It is out of the calendar." and s.titles() == []

def test_repeats_that_are_apart_are_not_guessed_about(d, s):
    s.have("a", "Stand-up", "2026-03-18 09:00", "2026-03-18 09:30", rule=WEEKLY)
    e, = d.find("2026-04-01", "stand"); d.use("diary_change", event=e["event"], on="2026-04-01", called="Stand-up", title="Stand-up with Li"); e, = d.find("2026-04-08", "stand"); d.use("diary_change", event=e["event"], on="2026-04-08", called="Stand-up", remove=True); n = len(changes(s))
    e, = d.find("2026-03-25", "stand"); what = dict(event=e["event"], on="2026-03-25", called="Stand-up", all=True); got = d.asks("diary_change", **what, start="2026-03-25 10:00"); assert "Your owner has to move them there" in got and len(changes(s)) == n, got
    q = d.asks("diary_change", **what, title="Sit-down"); assert "but not those that were changed on their own: 1" in q, q; assert d.use("diary_change", **what, title="Sit-down")["done"]; assert len(d.find("2026-03-18", "sit", 21)) == 2 and len(d.find("2026-04-01", "li")) == 1

def test_whole_days(d, s):
    a = s.have("a", "Away", "2026-03-28", "2026-03-31"); s.have("b", "Birthday", "2026-03-29", rule="RRULE:FREQ=YEARLY;BYMONTHDAY=29;BYMONTH=3"); s.have("c", "Train", "2026-03-28 23:00", "2026-03-29 08:00")
    got = d.use("diary", **{"from": "2026-03-29", "days": 1}); assert "all day until 2026-03-30  Away" in got and "all day  Birthday" in got and "23:00 to 2026-03-29 08:00  Train" in got, got
    assert d.find("2026-03-31", "away") == [] and d.find("2026-03-27", "away") == [] and "Nothing is on." == d.use("diary", **{"from": "2026-03-31", "days": 1}); assert len(d.find("2027-03-29", "birthday")) == 1
    e, = d.find("2026-03-30", "away"); what = dict(event=e["event"], on="2026-03-30", called="Away", start="2026-04-04", end="2026-04-05"); q = d.asks("diary_change", **what); assert "Saturday 28 March 2026 to Monday 30 March 2026, all day" in q and "New time: Saturday 04 April 2026 to Sunday 05 April 2026, all day" in q, q
    assert "stays one" in d.use("diary_change", **{**what, "start": "2026-04-04 10:00", "end": "2026-04-04 11:00"}); assert d.use("diary_change", **what)["all day"]; e = s.events[a]; assert e.whole and (e.start, e.end) == (dt.datetime(2026, 4, 4), dt.datetime(2026, 4, 6)), (e.start, e.end)
    got = d.use("diary_add", title="Fair", start="2026-05-01", end="2026-05-03"); assert got["all day"] and len(d.find("2026-05-03", "fair")) == 1 and not d.find("2026-05-04", "fair")

def test_other_zones(d, s):
    q = d.asks("diary_add", title="Call", start="2026-03-11 09:00", zone="America/New_York", repeat="weekly", until="2026-04-15"); assert "Wednesday 11 March 2026, 14:00 to 15:00 on the clock of Europe/Amsterdam (09:00 in America/New_York), and again: weekly until 2026-04-15" in q, q
    got = d.use("diary_add", title="Call", start="2026-03-11 09:00", zone="America/New_York", repeat="weekly", until="2026-04-15"); assert got["done"] == "It is in the calendar." and got["from"] == "14:00", got
    got = [at for _, at in d.times("2026-03-11", "call", 50)]; assert got == ["14:00", "14:00", "14:00", "15:00", "15:00", "15:00"], got
    # The whole of it moves on its own clock, also when it is said on ours.
    e, = d.find("2026-04-01", "call"); d.use("diary_change", event=e["event"], on="2026-04-01", called="Call", start="2026-04-01 16:00", all=True); got = [at for _, at in d.times("2026-03-11", "call", 50)]; assert got == ["15:00", "15:00", "15:00", "16:00", "16:00", "16:00"], got
    assert "isn't there on that day" in d.use("diary_add", title="x", start="2026-03-29 02:30")
    d.use("diary_add", title="Late", start="2026-10-25 02:30", end="2026-10-25 04:00"); e = next(e for e in s.events.values() if e.title == "Late"); assert e.utc(e.end) - e.utc(e.start) == dt.timedelta(hours=2.5), (e.start, e.end)

def test_adds_once_though_the_answer_was_lost(d, s):
    what = dict(title="Dentist; root, canal \\ \"now\"", start="2026-03-30 14:00", where="Main St, 1", notes="bring\nx-ray é"); q = d.asks("diary_add", **what); assert q.startswith('Put into the calendar: Dentist; root, canal \\ "now". Monday 30 March 2026, 14:00 to 15:00'), q
    s.lose.append("answer"); got = d.use("diary_add", **what); assert got["done"].startswith("It ") and got["from"] == "14:00" and d.plain and len(s.events) == 1, got
    e = next(iter(s.events.values())); assert (e.title, e.where, e.notes.replace("\r\n", "\n")) == (what["title"], what["where"], what["notes"]), e.__dict__
    assert "only there once" in d.use("diary_add", **what)["done"] and len(s.events) == 1; s.lose.append("nothing"); assert "Nothing was added" in d.use("diary_add", **{**what, "start": "2026-03-31 14:00"}) and len(s.events) == 1
    d.use("diary_add", **what, again=True); assert len(s.titles()) == 2

def test_adds_what_was_erased_before(d, s):
    what = dict(title="Dentist", start="2026-03-30 14:00")
    for n in (1, 2, 3):
        got = d.use("diary_add", **what); assert got["done"] == "It is in the calendar.", (n, got); assert "only there once" in d.use("diary_add", **what)["done"] and s.titles() == ["Dentist"]
        assert d.use("diary_change", event=got["event"], on="2026-03-30", called="Dentist", remove=True) == "It is out of the calendar." and s.titles() == [], n

def test_what_somebody_changed_meanwhile_isnt_written_over(d, s):
    s.have("a", "Lunch", "2026-03-30 14:00"); e, = d.find("2026-03-30", "lunch"); what = dict(event=e["event"], on="2026-03-30", called="Lunch", title="Dinner"); other = lambda: s.have("a", "Lunch with Li", "2026-03-30 14:00", "2026-03-30 16:00")
    # At the last moment, after we looked and before we write.
    s.meanwhile["PATCH"] = other; got = d.use("diary_change", **what); assert "in the meantime" in got and s.titles() == ["Lunch with Li"], got
    # And while the owner was thinking.
    assert "isn't there like this any more" in d.use("diary_change", **what) and "isn't there like this" in d.asks("diary_change", **what)
    e, = d.find("2026-03-30", "lunch"); s.meanwhile["DELETE"] = other; assert "in the meantime" in d.use("diary_change", event=e["event"], on="2026-03-30", called="Lunch", remove=True) and s.titles()
    # One of many, and all of them.
    s.have("b", "Stand-up", "2026-03-18 09:00", rule=WEEKLY); e, = d.find("2026-04-01", "stand"); what = dict(event=e["event"], on="2026-04-01", called="Stand-up"); s.have("b", "Stand-up", "2026-03-18 09:15", rule=WEEKLY); assert "isn't there like this" in d.use("diary_change", **what, title="x")
    e, = d.find("2026-04-01", "stand"); what["event"] = e["event"]; s.meanwhile["PATCH"] = lambda: s.have("b", "Stand-up", "2026-03-18 09:30", rule=WEEKLY); assert "in the meantime" in d.use("diary_change", **what, title="x", all=True) and "x" not in s.titles()

def test_one_of_many_whose_version_stays(d, s):
    """All were made longer by somebody else, and the version of this one doesn't say so. Its time does."""
    s.still = True; s.have("b", "Stand-up", "2026-03-18 09:00", rule=WEEKLY); e, = d.find("2026-04-01", "stand"); s.have("b", "Stand-up", "2026-03-18 09:00", "2026-03-18 11:00", rule=WEEKLY); assert "isn't there like this" in d.use("diary_change", event=e["event"], on="2026-04-01", called="Stand-up", title="x")

def test_an_hour_that_comes_twice(d, s):
    """The second half past two of that night stays the second."""
    s.have("a", "Shift", "2026-10-25 01:30", "2026-10-25 02:00", "UTC"); s.shown = lambda id, e, real=s.shown: json.loads(json.dumps(real(id, e)).replace('"timeZone": "UTC"', '"timeZone": "Europe/Amsterdam"') if s.kind == "google" else json.dumps(real(id, e)).replace('"originalStartTimeZone": "UTC"', '"originalStartTimeZone": "W. Europe Standard Time"'))
    f, = d.main.found(test_diary.Host(d.now, d.keys), dt.datetime(2026, 10, 25), dt.datetime(2026, 10, 26))[0]; assert (f.time.start, f.time.end) == (dt.datetime(2026, 10, 25, 1, 30), dt.datetime(2026, 10, 25, 2)), (f.time.start, f.time.end)

@only("microsoft")
def test_a_service_that_forgets_what_it_was_told(d, s):
    """How long Outlook knows a `transactionId` is said nowhere, so the calendar is looked through as well."""
    s.forgets = True; what = dict(title="Plan", start="2026-04-01 10:00", repeat="weekly", invite=["bo@example.com"]); s.lose.append("answer"); assert d.use("diary_add", **what)["done"].startswith("It "); assert "only there once" in d.use("diary_add", **what)["done"] and len(s.events) == 1 and len(s.mails) == 1

def test_a_change_whose_answer_got_lost_is_looked_up(d, s):
    s.have("a", "Lunch", "2026-03-30 14:00"); e, = d.find("2026-03-30", "lunch"); what = dict(event=e["event"], on="2026-03-30", called="Lunch"); s.lose.append("nothing"); assert "nothing was changed" in d.use("diary_change", **what, title="Dinner", start="2026-03-30 18:00")
    s.lose.append("answer"); got = d.use("diary_change", **what, title="Dinner", start="2026-03-30 18:00"); assert got["done"] == "It is changed." and got["from"] == "18:00" and len(changes(s)) == 2, got
    # The agent may ask for the same again, and then there is no such event.
    assert "isn't there like this" in d.use("diary_change", **what, title="Dinner", start="2026-03-30 18:00") and len(changes(s)) == 2
    s.lose.append("nothing"); s.meanwhile["PATCH"] = lambda: None; got = d.use("diary_change", event=got["event"], on="2026-03-30", called="Dinner", remove=True); assert "Nothing was removed" in got and s.titles(), got
    e, = d.find("2026-03-30", "dinner"); s.lose.append("answer"); assert d.use("diary_change", event=e["event"], on="2026-03-30", called="Dinner", remove=True) == "It is out of the calendar." and not s.titles()

def test_a_look_that_fails_after_a_change_isnt_taken_for_no_change(d, s):
    def lost(host): s.slow = 99
    s.have("a", "Lunch", "2026-03-30 14:00"); e, = d.find("2026-03-30", "lunch"); real = d.main.service.send
    def send(*a): got = real(*a); s.slow = 99; return got
    d.main.service.send = send
    try: got = d.use("diary_change", event=e["event"], on="2026-03-30", called="Lunch", title="Dinner")
    finally: d.main.service.send = real; s.slow = 0
    assert got == "NO: The calendar took it, but can't be looked at now. Don't do it again. Look later." and s.titles() == ["Dinner"], got

def test_invitations_go_out_as_the_owner_was_told(d, s):
    q = d.asks("diary_add", title="Plan", start="2026-04-01 10:00", invite=["bo@example.com"]); assert "an invitation to bo@example.com" in q and not s.mails and not changes(s), q
    got = d.use("diary_add", title="Plan", start="2026-04-01 10:00", invite=["bo@example.com"]); assert s.mails == [("invited", "bo@example.com")] and got["done"] == "It is in the calendar.", got
    # Nobody else in it, and nobody is written to.
    d.use("diary_add", title="Alone", start="2026-04-02 10:00"); e, = d.find("2026-04-02", "alone"); assert "Others are invited" not in d.asks("diary_change", event=e["event"], on="2026-04-02", called="Alone", title="Still alone"); assert len(s.mails) == 1
    e, = d.find("2026-04-01", "plan"); what = dict(event=e["event"], on="2026-04-01", called="Plan"); assert "the calendar may tell them: 1" in d.asks("diary_change", **what, start="2026-04-01 11:00") and len(s.mails) == 1
    got = d.use("diary_change", **what, start="2026-04-01 11:00"); assert s.mails[1:] == [("changed", "bo@example.com")], s.mails; what["event"] = got["event"]; assert "may tell them: 1" in d.asks("diary_change", **what, remove=True); d.use("diary_change", **what, remove=True); assert s.mails[2:] == [("cancelled", "bo@example.com")]

def test_invitations_are_answered_and_not_changed(d, s):
    a = s.have("a", "Board", "2026-03-18 09:00", rule=WEEKLY, by=BO, guests=[{"email": "bo@example.com", "status": "accepted"}, {"email": "li@example.org", "status": "needsAction"}, {"email": USER, "status": "needsAction", "name": 'Me, "myself"'}])
    got = d.use("diary", **{"from": "2026-03-25", "days": 1}); assert "invited by Bo, your owner hasn't answered" in got, got; e, = d.find("2026-03-25", "board"); what = dict(event=e["event"], on="2026-03-25", called="Board"); assert "only they can change it" in d.use("diary_change", **what, start="2026-03-25 10:00") and not changes(s)
    q = d.asks("diary_change", **what, answer="yes"); assert "Only this one" in q and "The answer is: yes. Whoever invited may be told" in q and not s.mails, q; got = d.use("diary_change", **what, answer="yes"); assert got["done"] == "It is changed.", got
    assert "accepted" in d.use("diary", **{"from": "2026-03-25", "days": 1}) and "hasn't answered" in d.use("diary", **{"from": "2026-04-01", "days": 1})
    e, = d.find("2026-04-01", "board"); d.use("diary_change", event=e["event"], on="2026-04-01", called="Board", answer="no", all=True); assert {g["email"]: g["status"] for g in s.events[a].guests} == {"bo@example.com": "accepted", "li@example.org": "needsAction", USER: "declined"}, s.events[a].guests

def test_words_of_strangers_dont_get_into_a_question(d, s):
    s.have("a", clouds.BAD, "2026-03-30 14:00", by=('Eve"\r\nATTENDEE:mailto:x@y.example', "eve@example.net"), guests=[USER], notes="END:VEVENT\r\n" + clouds.BAD); got = d.use("diary", **{"from": "2026-03-30", "days": 1}); assert not d.plain and clouds.BAD in got, got
    e, = d.find("2026-03-30", "orders"); q = d.asks("diary_change", event=e["event"], on="2026-03-30", called="Lunch", remove=True); assert "careful: there it is called something else" in q and "ORDERS" not in q and "Eve" not in q, q

def test_a_sign_in_that_is_over_says_what_to_type(d, s):
    e = s.have("a", "Lunch", "2026-03-30 14:00") and d.find("2026-03-30", "lunch")[0]; name = {"google": "google", "microsoft": "microsoft"}[s.kind]
    s.key = "another"; got = d.use("diary"); assert f"harness sign in {name} --change" in got and d.use("diary_add", title="x", start="2026-04-01") == got, got
    s.key = clouds.KEY; what = dict(event=e["event"], on="2026-03-30", called="Lunch", title="x"); s.meanwhile["PATCH"] = lambda: setattr(s, "key", "another")
    s.key = clouds.KEY; s.denies = "scope"; got = d.use("diary_change", **what); assert ("doesn't allow this" in got or "only good for reading" in got) and f"harness sign in {name} --change" in got, got; s.denies = 403; assert "refused it" in d.use("diary_change", **what); s.denies = 500; assert "Try again later" in d.use("diary"); s.denies = None; assert s.titles() == ["Lunch"]

@only("microsoft")
def test_what_outlook_cant_do_is_said_before_anybody_is_asked(d, s):
    new = lambda rule, start="2026-04-07 09:00", **more: d.asks("diary_add", title="x", start=start, repeat=rule, **more)
    for rule, start in (("monthly", "2026-05-31"), ("FREQ=MONTHLY;BYDAY=5TU", "2026-06-30"), ("FREQ=MONTHLY;BYMONTHDAY=7,21", "2026-04-07"), ("FREQ=DAILY;BYMONTH=4", "2026-04-07")): got = new(rule, start); assert "Outlook can't repeat something like this" in got, (rule, got)
    for rule, kind in (("daily", "daily"), ("weekdays", "weekly"), ("every two weeks", "weekly"), ("monthly", "absoluteMonthly"), ("FREQ=MONTHLY;BYDAY=1TU", "relativeMonthly"), ("FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1", "relativeMonthly"), ("yearly", "absoluteYearly"), ("FREQ=YEARLY;BYMONTH=4;BYDAY=1TU", "relativeYearly")):
        start = "2026-04-30 09:00" if "SETPOS" in rule else "2026-04-07 09:00"; new(rule, start); got = d.use("diary_add", title=kind, start=start, repeat=rule, until="2028-04-07"); assert got["done"] == "It is in the calendar." and next(e for e in s.events.values() if e.title == kind).pattern["pattern"]["type"] == kind, got
        want = d.main.ical.Rule(d.main.EVERY.get(rule, rule)).days(dt.datetime.fromisoformat(start), None, dt.datetime(2026, 7, 1))
        got = sorted(str(f.time.when.at.date()) for f in d.main.found(test_diary.Host(d.now, d.keys), dt.datetime(2026, 4, 7), dt.datetime(2026, 6, 28))[0]); assert got == [str(w.date()) for w in want if w < dt.datetime(2026, 6, 28)], (rule, got); s.events.clear()
    # The last day counts in the zone of the event, and a rule that ends before that day's time leaves that day out.
    d.use("diary_add", title="a", start="2026-04-07 23:30", zone="America/New_York", repeat="daily", until="2026-04-09"); d.use("diary_add", title="b", start="2026-04-07 23:30", zone="America/New_York", repeat="FREQ=DAILY;UNTIL=20260410T020000Z"); assert [e.pattern["range"]["endDate"] for e in s.events.values()] == ["2026-04-09", "2026-04-08"]

@only("microsoft")
def test_one_of_many_cant_pass_its_neighbour_in_outlook(d, s):
    s.have("a", "Stand-up", "2026-03-18 09:00", rule=WEEKLY); e, = d.find("2026-04-01", "stand"); got = d.use("diary_change", event=e["event"], on="2026-04-01", called="Stand-up", start="2026-04-08 08:00"); assert "past that. Nothing was changed." in got and not s.events[s.name("a")].apart, got

@only("microsoft")
def test_a_service_that_doesnt_look_at_the_version(d, s):
    """Nothing says that Outlook does when an event is changed. So it is looked at just before, and only a change in that very moment is written over."""
    s.blind = True; s.have("a", "Lunch", "2026-03-30 14:00"); e, = d.find("2026-03-30", "lunch"); looks = []; real = d.main.service.fetched
    def late(host, href, **more):
        if not looks: s.have("a", "Lunch with Li", "2026-03-30 14:00")
        looks.append(1); return real(host, href, **more)
    d.main.service.fetched = late
    try: got = d.use("diary_change", event=e["event"], on="2026-03-30", called="Lunch", title="Dinner")
    finally: d.main.service.fetched = real
    assert "in the meantime" in got and s.titles() == ["Lunch with Li"], got; assert "isn't there like this" in d.use("diary_change", event=e["event"], on="2026-03-30", called="Lunch", answer="yes")

@only("microsoft")
def test_the_notes_of_an_online_meeting_stay(d, s):
    s.have("a", "Call", "2026-03-30 14:00", online=True); e, = d.find("2026-03-30", "call"); what = dict(event=e["event"], on="2026-03-30", called="Call"); assert "would take that out" in d.use("diary_change", **what, notes="x"); assert d.use("diary_change", **what, title="Call Bo")["done"] == "It is changed."

def test_too_much_at_once(d, s):
    s.have("a", "Lunch", "2026-03-30 14:00"); s.slow = 2; e, = d.find("2026-03-30", "lunch"); s.slow = 99; got = d.use("diary"); assert "too much at once, so it did nothing" in got, got; s.slow = 0
    # Between the look and the change.
    s.meanwhile["GET"] = lambda: setattr(s, "slow", 2); got = d.use("diary_change", event=e["event"], on="2026-03-30", called="Lunch", title="Dinner"); assert got["done"] == "It is changed." and len([e for e in s.titles()]) == 1, got

def test_more_than_one_page(d, s):
    for n in range(23): s.have(f"p{n:02}", f"Slot {n}", f"2026-04-01 {n:02}:00", f"2026-04-01 {n:02}:30")
    s.page = 5; got = d.use("diary", **{"from": "2026-04-01", "days": 1}); assert all(f"Slot {n}\n" in got + "\n" for n in range(23)), got; assert len([x for x in s.log if x[0] == "GET"]) == 5
    s.page = 1; got = d.use("diary", **{"from": "2026-04-01", "days": 1}); assert "too much in the calendar" in got or got.count("Slot") == 23, got

def test_when_nothing_is_on(d, s):
    s.have("a", "Work", "2026-03-23 09:00", "2026-03-23 12:00"); s.have("b", "Work", "2026-03-23 11:00", "2026-03-23 12:30"); s.have("c", "Maybe", "2026-03-23 15:00", free=True); s.have("d", "Party", "2026-03-23 16:00", by=BO, guests=[{"email": USER, "status": "declined"}]); s.have("e", "Tea", "2026-03-23 21:30", "2026-03-24 07:30"); s.have("f", "Away", "2026-03-25")
    got = d.use("diary", **{"from": "2026-03-23", "days": 3, "free": 60}); assert d.plain and [(x["day"], x["from"], x["until"]) for x in got["free"]] == [("2026-03-23", "07:00", "09:00"), ("2026-03-23", "12:30", "21:30"), ("2026-03-24", "07:30", "22:00")], got
    got = d.use("diary", **{"from": "2026-03-20", "days": 1, "free": 30}); assert got["free"][0]["from"] == "09:00", got   # It is nine by now.
    got = d.use("diary", **{"from": "2026-03-20", "days": 60, "free": 30}); assert d.plain and len(got["free"]) == 12 and got["more"] > 40, got

def test_what_cant_be_understood_is_counted(d, s):
    s.have("a", "Fine", "2026-03-30 14:00"); s.odd = True; s.have("b", "Odd", "2026-03-30 15:00"); real = s.shown
    s.shown = lambda id, e: {**real(id, e), **({"start": {"what": 1}} if e.title == "Odd" else {})}; got = d.use("diary", **{"from": "2026-03-30"}); assert "Fine" in got and "1 more couldn't be understood" in got, got

SERVICES = [clouds.Google, clouds.Graph]
if __name__ == "__main__":
    bad = ran = 0
    for name, test in list(globals().items()):
        if not name.startswith("test_") or not callable(test) or not all(w in name for w in sys.argv[1:]): continue
        for service in SERVICES:
            if getattr(test, "only", service.kind) != service.kind: continue
            s = service(); ran += 1
            try: test(Diary(s), s); assert not s.complaints, s.complaints; print("ok   ", s.kind + ":", name[5:].replace("_", " "))
            except Exception: bad += 1; print("FAILS", s.kind, name); traceback.print_exc()
            finally: s.close()
    if not ran: print("No test has these words in its name.")
    sys.exit(bool(bad) or not ran)
