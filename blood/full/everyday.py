"""What an owner counts on day after day: reminders that come, that can be paused and seen, a harness that is there after a
restart of the machine, and a backup. Real programs and a pretend model, as in e2e.py, which runs these."""
import datetime, glob, json, os, re, shutil, stat, subprocess, sys, time, zoneinfo
from pretend import *

def soon(seconds=0):
    """A minute that begins at least so many seconds from now, in UTC, as `remind` wants it, and when that is."""
    at = (int(time.time() + seconds) // 60 + 1) * 60
    return datetime.datetime.fromtimestamp(at, datetime.timezone.utc).strftime("%Y-%m-%d %H:%M"), at

def show(h, **ask):
    out = h.run("line", json.dumps(ask)); assert out.returncode == 0, out
    return json.loads(out.stdout.splitlines()[0])

def planned(h, name="ada"): return {d["key"]: d for d in show(h, show="reminders", of=name)["due"]}

def once_there(what, seconds=20):
    """Waits for something that happens by itself."""
    end = time.time() + seconds
    while time.time() < end:
        seen = what()
        if seen: return seen
        time.sleep(0.1)
    raise TimeoutError("it never came")

def last_words(asked):
    for m in reversed(asked.messages):
        if m["role"] == "user": return text(m)
    return ""

def test_reminders_come_after_a_kill_and_after_their_time_has_passed_and_the_owner_sees_how_they_went():
    # One is due while it runs, one after a kill, and one while nothing runs at all.
    first, at = soon(8); second, at2 = soon(68)
    plans = [dict(key="tea", text="make tea", at=first), dict(key="gas", text="turn off the gas", at=second), dict(key="gone", text="look at the sky", at=second, tell="owner"),
             dict(key="rent", text="send the rent", repeat="0 9 1 * *"), dict(key="club", text="the club meets", repeat="0 19 * * mon#1")]
    def brain(a):
        if "remember all" in last_words(a) and a.messages[-1]["role"] == "user": return {"calls": [("remind", p) for p in plans]}
        for word in ("make tea", "turn off the gas"):
            if word in last_words(a) and a.messages[-1]["role"] == "user": return call("say", to="owner", text=f"It is time: {word}")
        return say("ok")
    h = Home(brain)
    try:
        c = h.start(); c.ask("remember all"); before = planned(h)
        assert before["tea"]["at"] == at * 1000 and "ran" not in before["tea"]
        assert before["rent"]["again"].startswith("by the cron line 0 9 1") and before["club"]["at"] // 1000 > time.time(), before
        day = datetime.datetime.fromtimestamp(before["club"]["at"] / 1000, datetime.timezone.utc); assert day.weekday() == 0 and day.day < 8 and day.hour == 19, day
        assert datetime.datetime.fromtimestamp(before["rent"]["at"] / 1000, datetime.timezone.utc).day == 1
        # Killed before it is due, and there again in time.
        c.close(); h.kill(); assert time.time() < at, "too slow for this test"
        c = h.start(); c.s.settimeout(90); c.send(to="ada"); c.until("said", "It is time: make tea"); assert time.time() >= at
        once_there(lambda: [g for g in show(h, show="reminders", of="ada")["gone"] if g["key"] == "tea" and g["how"] == "done" and g["ran"] >= at * 1000])
        # Killed again, and its time passes while nobody is there.
        c.close(); h.kill(); time.sleep(max(0, at2 - time.time()) + 1); seen = len(h.provider.asked)
        c = h.start(); c.send(to="ada")
        while not all(any(w in str(l.get("said")) for l in c.seen) for w in ("turn off the gas", "look at the sky")): c.until("said")
        gone = once_there(lambda: (lambda g: g if len(g) == 3 and all(x["ended"] for x in g.values()) else None)({g["key"]: g for g in show(h, show="reminders", of="ada")["gone"]}))
        assert gone["gone"]["how"] == "sent" and gone["gas"]["how"] == "done", gone
        c.close(); h.kill(); c = h.start(); time.sleep(1); log = h.run("log", "ada").stdout
        assert log.count("It is time: turn off the gas") == log.count("It is time: make tea") == 1 and log.count("it was time for gone") == 1 and len(h.provider.asked) > seen, log
        told = h.run("reminders", "ada").stdout
        assert "tea: last came" in told and ", done" in told and "gone: last came" in told and ", sent" in told and "by the cron line 0 9 1 * *" in told and "hasn't come yet" in told, told
    finally: h.close()

def test_the_owner_pauses_a_reminder_and_brings_it_back():
    due, at = soon(6)
    def brain(a):
        if a.messages[-1]["role"] == "user" and "plan them" in last_words(a): return {"calls": [("remind", dict(key="water", text="water the plants", at=due, repeat="daily")), ("remind", dict(key="once", text="call Kim", at=due))]}
        return say("ok")
    h = Home(brain)
    try:
        c = h.start(); c.ask("plan them")
        for key in ("water", "once"): out = h.run("reminders", "ada", "pause", key); assert out.returncode == 0 and "Paused." in out.stdout, out
        assert time.time() < at, "too slow for this test"
        assert all(d["paused"] for d in planned(h).values()) and "water: paused" in h.run("reminders").stdout and "paused" in h.run("memory", "ada").stdout
        asked = len(h.provider.asked); c.close(); h.kill(); c = h.start(); time.sleep(max(0, at - time.time()) + 2)
        assert len(h.provider.asked) == asked, "it came although it was paused"
        assert h.run("reminders", "ada", "resume", "water").returncode == 0
        d = planned(h)["water"]; assert not d["paused"] and d["at"] == at * 1000 + 86_400_000, d
        # Its time has passed, and it was never done.
        c.send(to="ada"); assert h.run("reminders", "ada", "resume", "once").returncode == 0
        once_there(lambda: any("call Kim" in last_words(a) for a in h.provider.asked[asked:])); assert "ran" not in planned(h)["water"]
        for words in (["pause", "nothing"], ["resume", "water"], ["pause"], ["sleep", "water"]): out = h.run("reminders", "ada", *words); assert out.returncode == 1 and out.stderr, out
        # By hand, without a model.
        asked = len(h.provider.asked); out = h.run("reminders", "ada", "add", "rent", "0 9 1 * *", "send the rent"); assert "09:00, by the cron line 0 9 1 * *" in out.stdout, out
        assert h.run("reminders", "ada", "add", "rent", "0 9 30 2 *", "never").returncode == 1 and planned(h)["rent"]["text"] == "send the rent"
        assert h.run("reminders", "ada", "drop", "rent").returncode == 0 and "rent" not in planned(h) and len(h.provider.asked) == asked
    finally: h.close()

def test_routines_from_another_program_come_paused_and_at_their_time():
    h = Home(lambda a: say("ok"))
    try:
        old = os.path.dirname(h.path) + "/old"; os.makedirs(old + "/cron"); open(old + "/SOUL.md", "w").write("You are Hal.")
        jobs = [{"prompt": "Send the rent", "schedule_display": "0 9 1 * *", "enabled": True}, {"prompt": "never", "enabled": False}, {"payload": {"message": "Look at\nthe mail"}, "schedule": {"kind": "every", "everyMs": 1800000}},
                {"prompt": "In June", "schedule": {"kind": "at", "at": "2036-06-01T09:00:00Z"}}, {"prompt": "News", "schedule": {"kind": "cron", "expr": "30 7 * * 1-5", "tz": "Europe/Oslo"}}]
        open(old + "/cron/jobs.json", "w").write(json.dumps({"jobs": jobs}))
        out = h.run("import", old, "hal", stdin="yes\n"); assert out.returncode == 0 and "4 things by the clock" in out.stdout and "In June" in out.stdout.split("has no line here")[1], out
        found = planned(h, "hal"); assert sorted(found) == ["routine 1", "routine 2", "routine 4"] and all(d["paused"] for d in found.values()), found
        assert found["routine 1"]["again"] == "by the cron line 0 9 1 * *" and found["routine 2"]["again"] == "every 30 minutes" and found["routine 2"]["text"] == "Look at\nthe mail", found
        assert "zone Europe/Oslo" in open(h.path + "/agents/hal/settings").read().splitlines() and "1 routine stays behind" in out.stdout, out
        news = datetime.datetime.fromtimestamp(found["routine 4"]["at"] / 1000, zoneinfo.ZoneInfo("Europe/Oslo")); assert (news.hour, news.minute) == (7, 30) and news.weekday() < 5, news
        assert h.run("reminders", "hal", "resume", "routine 4").returncode == 0 and not planned(h, "hal")["routine 4"]["paused"]
        assert not h.provider.asked, "an import costs nothing"
    finally: h.run("stop"); h.close()
