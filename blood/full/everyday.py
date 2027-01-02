"""What an owner counts on day after day: reminders that come, that can be paused and seen, a harness that is there after a
restart of the machine, and a backup. Real programs and a pretend model, as in e2e.py, which runs these."""
import datetime, glob, json, os, re, shutil, socket, stat, subprocess, sys, time, zoneinfo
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
    raise TimeoutError(f"it never came: {what()!r}")

def last_words(asked):
    for m in reversed(asked.messages):
        if m["role"] == "user": return text(m)
    return ""

def test_reminders_come_after_a_kill_and_after_their_time_has_passed_and_the_owner_sees_how_they_went():
    # One is due while it runs, one after a kill, and one while nothing runs at all.
    first, at = soon(8); second, at2 = soon(68)
    plans = [dict(key="tea", text="make tea", at=first), dict(key="gas", text="turn off the gas", at=second), dict(key="gone", text="look at the sky", at=second, to="owner"),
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
        # On a busy machine it may be said before anybody listens, so the log is asked.
        c = h.start(); c.send(to="ada"); once_there(lambda: "It is time: make tea" in h.run("log", "ada").stdout, 90); assert time.time() >= at
        once_there(lambda: [g for g in show(h, show="reminders", of="ada")["gone"] if g["key"] == "tea" and g["how"] == "done" and g["ran"] >= at * 1000])
        # Killed again, and its time passes while nobody is there.
        c.close(); h.kill(); time.sleep(max(0, at2 - time.time()) + 1); seen = len(h.provider.asked)
        c = h.start(); c.send(to="ada")
        # What was due may be said before anybody listens, so the log is asked.
        once_there(lambda: all(w in h.run("log", "ada").stdout for w in ("It is time: turn off the gas", "it was time for gone")))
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
                {"prompt": "Nine times", "schedule": {"kind": "every", "everyMs": 3600000}, "repeat": {"times": 9}}, {"prompt": "News", "schedule": {"kind": "cron", "expr": "30 7 * * 1-5", "tz": "Europe/Oslo"}}]
        open(old + "/cron/jobs.json", "w").write(json.dumps({"jobs": jobs}))
        out = h.run("import", old, "hal", stdin="yes\n"); assert out.returncode == 0 and "4 things by the clock. 1 of them can't come along" in out.stdout and "Nine times (stays behind)" in out.stdout and "Nine times" in out.stdout.split("has no line here")[1], out
        found = planned(h, "hal"); assert sorted(found) == ["routine 1", "routine 2", "routine 4"] and all(d["paused"] for d in found.values()), found
        assert found["routine 1"]["again"] == "by the cron line 0 9 1 * *" and found["routine 2"]["again"] == "every 30 minutes" and found["routine 2"]["text"] == "Look at\nthe mail", found
        assert "zone Europe/Oslo" in open(h.path + "/agents/hal/settings").read().splitlines() and "1 routine stays behind" in out.stdout, out
        news = datetime.datetime.fromtimestamp(found["routine 4"]["at"] / 1000, zoneinfo.ZoneInfo("Europe/Oslo")); assert (news.hour, news.minute) == (7, 30) and news.weekday() < 5, news
        assert h.run("reminders", "hal", "resume", "routine 4").returncode == 0 and not planned(h, "hal")["routine 4"]["paused"]
        assert not h.provider.asked, "an import costs nothing"
    finally: h.run("stop"); h.close()

def tree(path):
    """Every file with its rights and bytes."""
    return {os.path.relpath(os.path.join(at, f), path): (stat.S_IMODE(os.lstat(os.path.join(at, f)).st_mode), open(os.path.join(at, f), "rb").read()) for at, _, files in os.walk(path) for f in files if not stat.S_ISSOCK(os.lstat(os.path.join(at, f)).st_mode)}

def test_a_backup_brings_everyone_back_and_nothing_happens_twice():
    from e2e import with_server
    due, at = soon(12)
    plans = [dict(key="water", text="water the plants", at=due, repeat="daily"), dict(key="kim", text="call Kim", at=due), dict(key="off", text="feed the cat", at=due, repeat="daily")]
    def brain(a):
        if a.messages[-1]["role"] == "tool": return say("ok: " + text(a.messages[-1]))
        n = last_words(a)
        if "plan them" in n: return {"calls": [("remind", p) for p in plans] + [("remember", dict(key="color", text="likes blue"))]}
        if "pay it" in n and "brought back" not in n: return call("bank__pay", bill="rent")
        return say("fine")
    h = Home(brain)
    try:
        paid = with_server(h, {"pay": "ask"}); file = os.path.dirname(h.path) + "/all.tar"; secret = "hunter2-hunter2"
        h.edit("servers", lambda t: json.dumps((lambda s: (s["servers"][0].update(env={"BANK_KEY": secret, "HOME": ""}), s)[1])(json.loads(t))))
        os.makedirs(h.agent + "/files", exist_ok=True); open(h.agent + "/files/big.txt", "w").write("WORKFILE"); os.makedirs(h.path + "/proof/evidence/ada/look"); open(h.path + "/proof/evidence/ada/look/a.png", "w").write("WORKFILE")
        c = h.start(); c.ask("plan them"); assert h.run("reminders", "ada", "pause", "off").returncode == 0
        c.send(to="ada", say="pay it"); need = c.until("needs_yes")["needs_yes"]
        # It is made while everyone goes on, and nobody notices.
        out = h.run("backup", file); assert out.returncode == 0 and "1 agent in" in out.stdout, out
        assert time.time() < at, "too slow for this test"
        for words in ("keys/main", "`env` of the server bank", "1 file that ada works with", "work that was checked", h.path + "/paid"): assert words in out.stdout, (words, out.stdout)
        raw = open(file, "rb").read(); assert stat.S_IMODE(os.stat(file).st_mode) == 0o600
        assert KEY.strip().encode() not in raw and secret.encode() not in raw and b"WORKFILE" not in raw and b"BANK_KEY" in raw and b"likes blue" in raw
        listed = subprocess.run(["tar", "tf", file], capture_output=True, text=True); assert listed.returncode == 0 and "home/agents/ada/agent.md" in listed.stdout and "keys" not in listed.stdout, listed
        assert not glob.glob(file + ".part*") and h.run("backup", file).returncode == 0, "one of today can take the place of one of yesterday"
        other = os.path.dirname(h.path) + "/letter"; open(other, "w").write("Dear Kim"); assert h.run("backup", other).returncode == 1 and open(other).read() == "Dear Kim"
        # Life goes on after it.
        c.send(to="ada", answer=need, yes=True); c.until("called", "bank__pay"); assert paid() == ["rent"]
        c.ask("remember nothing of this"); time.sleep(max(0, at - time.time())); once_there(lambda: any(g["key"] == "kim" and g["ended"] for g in show(h, show="reminders", of="ada")["gone"]))
        assert h.run("restore", file).returncode == 1 and "is running" in h.run("restore", file, "--replace").stderr
        c.close(); h.stop(); before = tree(h.path)
        out = h.run("restore", file); assert out.returncode == 1 and "--replace" in out.stderr and tree(h.path) == before
        # Damage is seen before anything is touched, wherever it is.
        whole = open(file, "rb").read()
        for n in [0, 300, 700, len(whole) // 3, len(whole) // 2, len(whole) - 2000]:
            for bad in (whole[:n], whole[:n] + bytes([whole[n] ^ 4]) + whole[n + 1:]):
                open(file + ".bad", "wb").write(bad); out = h.run("restore", file + ".bad", "--replace")
                assert out.returncode == 1 and "Nothing was changed" in out.stderr and tree(h.path) == before and not glob.glob(h.path + ".*"), (n, out)
        out = h.run("restore", file, "--replace"); assert out.returncode == 0, out
        for words in ("ada doesn't go on by itself", "`bank__pay`", "call Kim [kim]", "keys/main", "`env` of the server bank"): assert words in out.stdout, (words, out.stdout)
        aside = glob.glob(h.path + ".before-*"); assert len(aside) == 1 and tree(aside[0]) == before, "what was there isn't lost"
        assert stat.S_IMODE(os.stat(h.path).st_mode) == 0o700 and not os.path.exists(h.path + "/keys/main")
        for name in ("paid", "server.py"): shutil.copy(f"{aside[0]}/{name}", h.path)
        shutil.copytree(aside[0] + "/keys", h.path + "/keys", dirs_exist_ok=True)
        # It is there again, and nothing it had begun and nothing that came due goes on by itself.
        asked = len(h.provider.asked); c = h.start(); c.send(to="ada"); time.sleep(3); assert len(h.provider.asked) == asked, last_words(h.provider.asked[-1])
        now = planned(h); assert not now["water"]["paused"] and now["water"]["at"] == at * 1000 + 86_400_000 and now["kim"]["paused"] and now["off"]["paused"], now
        assert "likes blue" in h.run("memory", "ada").stdout and "plan them" in h.run("log", "ada").stdout
        c.send(to="ada", answer=need, yes=True); time.sleep(0.5); assert paid() == ["rent"], "the old yes counts no more"
        got = c.ask("how are you?"); assert got == "fine", c.seen[-8:]; told = h.provider.asked[-1].all
        assert "brought back on" in told and "Ask your owner before" in told and "bank__pay" in told and "likes blue" in told and paid() == ["rent"]
        c.close(); h.kill(); c = h.start(); c.send(to="ada"); assert c.ask("still there?") == "fine" and paid() == ["rent"]
    finally: h.close()

def test_somebody_who_was_renamed_comes_back_by_the_new_name():
    from e2e import with_server
    h = Home(lambda a: call("bank__pay", bill="rent") if "pay it" in last_words(a) and "who are you" not in last_words(a) else say("I am " + ("old" if "I am here" in a.all else "new")))
    try:
        with_server(h, {"pay": "ask"}); c = h.start(); c.ask("I am here"); out = h.run("rename", "ada", "bea"); assert out.returncode == 0, out
        assert h.run("new", "ada").returncode == 0; c.send(to="bea", say="pay it"); c.until("needs_yes"); c.send(to="ada", say="hello"); c.until("said", "I am new")
        file = os.path.dirname(h.path) + "/all.tar"; assert h.run("backup", file).returncode == 0; c.close(); h.stop()
        out = h.run("restore", file, "--replace"); assert out.returncode == 0 and "bea doesn't go on" in out.stdout and "ada doesn't" not in out.stdout, out
        os.makedirs(h.path + "/keys", exist_ok=True); shutil.copy(glob.glob(h.path + ".before-*")[0] + "/keys/main", h.path + "/keys/main")
        c = h.start(); c.send(to="bea", say="who are you?"); c.until("said", "I am old"); c.send(to="ada", say="who are you?"); c.until("said", "I am new"); c.close()
    finally: h.close()

def test_a_backup_with_keys_and_files_is_a_whole_home_somewhere_else():
    h = Home(lambda a: say("I am " + ("old" if "I am here" in a.all else "new")))
    try:
        os.makedirs(h.agent + "/files/deep", exist_ok=True); open(h.agent + "/files/deep/a", "w").write("A"); os.chmod(h.agent + "/files/deep/a", 0o755); os.symlink("/etc/passwd", h.agent + "/files/link"); os.makedirs(h.path + "/proof/evidence/ada/look"); open(h.path + "/proof/evidence/ada/look/a.png", "w").write("PNG")
        # What packs and profiles keep to undo what they did comes along.
        for pack in ("assistant/ada", "profile"): os.makedirs(f"{h.path}/{pack}"); open(f"{h.path}/{pack}/before.json", "w").write("{}")
        assert subprocess.run([BIN + "/webhook", "new", "http://127.0.0.1:9/hooks"], env=h.env, capture_output=True).returncode == 0
        c = h.start(); c.ask("I am here"); file = os.path.dirname(h.path) + "/all.tar"
        out = h.run("backup", file, "--with-keys", "--with-files"); assert out.returncode == 0 and "The keys are in it" in out.stdout and "The link" in out.stdout and "as they are keys" not in out.stdout, out
        c.close(); h.stop(); old = h.path; h.path += "2"; h.env["HARNESS_HOME"] = h.path
        out = h.run("restore", file); assert out.returncode == 0 and "weren't in it" not in out.stdout and "doesn't go on" not in out.stdout, out
        was, now = tree(old), tree(h.path)
        for name in was:
            if not name.startswith(("store/", "harness.", "keys/", "channels/")) and not name.endswith(("link", ".log", ".lock")): assert now[name] == was[name], name
        channel = now["channels/webhook/settings"][1].decode(); assert f"secret_file {h.path}/channels/webhook/secret" in channel and old + "/" not in channel + now["channels/webhook/broker.settings"][1].decode() and now["channels/webhook/secret"] == was["channels/webhook/secret"], channel
        assert now["keys/main"] == was["keys/main"] and now["keys/main"][0] == 0o600 and now["agents/ada/files/deep/a"] == (0o755, b"A")
        assert now["assistant/ada/before.json"] == was["assistant/ada/before.json"] and now["profile/before.json"] == was["profile/before.json"]
        assert h.run("doctor").returncode == 0; c = h.start(); assert c.ask("who are you?") == "I am old"
        for words in (["backup"], ["backup", "a", "b"], ["restore"], ["restore", "/nowhere"], ["backup", "/nowhere/x"]): assert h.run(*words).returncode == 1, words
    finally: h.close()

SYSTEMCTL = '''#!%s
# Does with the units in the folder what systemd would do with these few words, and writes down what it was asked.
import json, os, re, shlex, signal, subprocess, sys, time
here = os.path.dirname(os.path.abspath(__file__)); folder = os.environ["XDG_CONFIG_HOME"] + "/systemd/user/"
args = sys.argv[1:]; open(here + "/asked", "a").write(" ".join(args) + "\\n"); assert args.pop(0) == "--user"
if os.path.exists(here + "/broken"): sys.exit("Failed to connect to bus: No medium found")
def state(change=None):
    s = json.load(open(here + "/state")) if os.path.exists(here + "/state") else {"on": [], "runs": {}, "read": {}}
    if change: change(s); json.dump(s, open(here + "/state", "w"))
    return s
def lives(pid):
    try: return open("/proc/%%d/stat" %% pid).read().split(")")[1].split()[0] != "Z"
    except OSError: return False
def words(text, key): return [shlex.split(l[len(key) + 1:].replace("%%%%", "%%")) for l in text.splitlines() if l.startswith(key + "=")]
def start(u):
    text = state()["read"][u]; env = {"HOME": os.environ["HOME"], **dict(w[0].split("=", 1) for w in words(text, "Environment"))}
    p = subprocess.Popen(words(text, "ExecStart")[0], env=env, stdin=subprocess.DEVNULL, stdout=open(here + "/said", "a"), stderr=subprocess.STDOUT, start_new_session=True)
    state(lambda s: s["runs"].update({u: p.pid}))
def stop(u):
    pid = state()["runs"].get(u)
    if pid and lives(pid):
        text = state()["read"][u]
        for w in words(text, "ExecStop"): subprocess.run(w, env=dict(x[0].split("=", 1) for x in words(text, "Environment")), stdout=subprocess.DEVNULL)
        if lives(pid): os.kill(pid, signal.SIGTERM)
        while lives(pid): time.sleep(0.01)
    state(lambda s: s["runs"].pop(u, None))
what = args.pop(0); units = [a for a in args if not a.startswith("--")]
if what == "daemon-reload": state(lambda s: s.update(read={f: open(folder + f).read() for f in os.listdir(folder)}))
for u in units:
    if what in ("is-enabled", "is-active"): s = state(); sys.exit(0 if (u in s["on"] if what == "is-enabled" else lives(s["runs"].get(u, 0))) else 1)
    if not what.startswith("disable") and u not in state()["read"]: sys.exit("Unit " + u + " could not be found.")
    if what == "enable": state(lambda s: s["on"].append(u))
    if what == "disable": state(lambda s: s["on"].remove(u)); stop(u)
    if what == "start": start(u)
    if what == "restart": stop(u); start(u)
'''

def test_it_comes_back_after_the_machine_was_off():
    h = Home(lambda a: say("here")); at = os.path.dirname(h.path); fake = at + "/fake bin"; os.makedirs(fake)
    try:
        for name, text in (("systemctl", SYSTEMCTL % sys.executable), ("loginctl", "#!/bin/sh\ncat '%s/linger' 2>/dev/null || echo no\n" % fake)): open(f"{fake}/{name}", "w").write(text); os.chmod(f"{fake}/{name}", 0o755)
        h.env.update(HOME=at, XDG_CONFIG_HOME=at + "/config", PATH=fake + ":" + os.environ["PATH"], USER="ann", SOME_TOKEN="t0ken-in-the-environment")
        folder = at + "/config/systemd/user"; asked = lambda: open(fake + "/asked").read().splitlines() if os.path.exists(fake + "/asked") else []
        changes = lambda: [a for a in asked() if " is-" not in a and "show-environment" not in a]
        assert h.run("service", "status").returncode == 1
        # Without a yes nothing happens, and what would is shown.
        out = h.run("service", "install", stdin="no\n"); assert out.returncode == 1 and not os.path.exists(folder) and not changes() and f"{folder}/harness.service" in out.stdout, out
        shown = "\n".join(l[4:] for l in out.stdout.splitlines() if l.startswith("    ")).strip() + "\n"
        # The one that `harness up` started makes room for it.
        assert h.run("up").returncode == 0; out = h.run("service", "install", stdin="yes\n"); assert out.returncode == 0 and "loginctl enable-linger" in out.stdout, out
        text = open(folder + "/harness.service").read(); assert text == shown, "it wrote something else than it showed"
        assert KEY.strip() not in text and "t0ken" not in text and changes() == ["--user daemon-reload", "--user enable harness.service", "--user start harness.service"], changes()
        if shutil.which("systemd-analyze"):
            out = subprocess.run(["systemd-analyze", "--user", "verify", folder + "/harness.service"], capture_output=True, text=True); assert "harness.service" not in out.stderr, out.stderr
        assert h.run("ask", "are you there?").stdout.strip() == "here" and h.run("service", "status").returncode == 0
        # Once more changes nothing, and doesn't ask.
        n = len(changes()); before = os.stat(folder + "/harness.service").st_mtime_ns; out = h.run("service", "install"); assert out.returncode == 0 and "as before" in out.stdout and len(changes()) == n and os.stat(folder + "/harness.service").st_mtime_ns == before, out
        # The machine goes off, and on again: systemd starts what is on.
        pid = json.load(open(fake + "/state"))["runs"]["harness.service"]; os.kill(pid, 9); once_there(lambda: not is_there(pid))
        assert "not running" in h.run("service", "status").stdout
        for u in json.load(open(fake + "/state"))["on"]: subprocess.run([fake + "/systemctl", "--user", "start", u], env=h.env, check=True)
        once_there(lambda: h.run("service", "status").returncode == 0); assert "are you there?" in h.run("log", "ada").stdout
        # `harness restart` leaves it with systemd.
        assert h.run("restart").returncode == 0 and changes()[-1] == "--user restart harness.service" and h.run("service", "status").returncode == 0
        # A channel that was set up since gets a unit beside it, and only that one is shown.
        assert subprocess.run([BIN + "/webhook", "new", "http://127.0.0.1:9/hooks"], env=h.env, capture_output=True).returncode == 0
        with socket.socket() as s: s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]
        file = h.path + "/channels/webhook/settings"; text = open(file).read(); open(file, "w").write(text.replace("listen 8792", f"listen {port}"))
        assert h.run("service", "status").returncode == 1; out = h.run("service", "install", stdin="yes\n"); assert out.returncode == 0 and out.stdout.count("New: ") == 1 and "Changed" not in out.stdout, out
        def listens():
            try: socket.create_connection(("127.0.0.1", port), 1).close(); return True
            except OSError: return False
        once_there(listens); assert h.run("service", "status").returncode == 0
        unit = open(folder + "/harness-webhook.service").read(); secret = open(h.path + "/channels/webhook/secret").read().strip(); assert secret not in unit and secret not in out.stdout
        if shutil.which("systemd-analyze"):
            out = subprocess.run(["systemd-analyze", "--user", "verify", folder + "/harness-webhook.service"], capture_output=True, text=True, env={**os.environ, "SYSTEMD_UNIT_PATH": folder + ":"}); assert "harness" not in out.stderr, out.stderr
        # Somebody else's unit stays as it is.
        os.rename(folder + "/harness.service", at + "/kept"); open(folder + "/harness.service", "w").write("[Unit]\n"); out = h.run("service", "install", stdin="yes\n"); assert out.returncode == 1 and open(folder + "/harness.service").read() == "[Unit]\n", out
        os.rename(at + "/kept", folder + "/harness.service"); open(fake + "/linger", "w").write("yes\n"); assert "linger" not in h.run("service", "status").stdout
        out = h.run("service", "remove", stdin="no\n"); assert out.returncode == 1 and len(os.listdir(folder)) == 2
        out = h.run("service", "remove", stdin="yes\n"); assert out.returncode == 0 and os.listdir(folder) == [] and not listens(), out
        assert h.run("stop").returncode == 1 and h.run("service", "remove").returncode == 0 and h.run("service").returncode == 1
        # Without systemd it says what to do instead, and writes nothing.
        open(fake + "/broken", "w"); out = h.run("service", "install", stdin="yes\n"); assert out.returncode == 1 and "@reboot" in out.stderr and os.listdir(folder) == [], out
    finally:
        if os.path.exists(fake + "/state"):
            for pid in json.load(open(fake + "/state"))["runs"].values():
                try: os.kill(pid, 9)
                except OSError: pass
        h.run("stop"); h.close()

def second_model(h, name):
    """Another model of the same provider, which has this name there as well."""
    main = open(h.path + "/settings").read(); block = main[main.index("model "):]
    h.edit("settings", lambda t: t.rstrip("\n") + "\n" + block.replace("model " + block.split()[1], "model " + name, 1).replace("id pretend", "id " + name, 1))

def test_the_helper_is_the_one_that_reads_and_sorts():
    def brain(a):
        if a.tools: return say("I heard: backup failed") if "failed" in last_words(a) else say("?")
        return say("the backup of last night failed") if "BACKUP" in a.all else say("WAKE")
    h = Home(brain)
    try:
        second_model(h, "small"); c = h.start(); c.send(to="ada")
        tell = lambda: (h.run("tell", "ada", "cron", stdin="BACKUP EXIT 1"), c.until("words", "I heard"), c.until("resting"))
        tell(); assert {a.body["model"] for a in h.provider.asked} == {"pretend"}, "without a helper its own model does it"
        n = len(h.provider.asked); assert h.run("set", "helper", "small").returncode == 0; tell(); after = h.provider.asked[n:]
        assert after and all(a.body["model"] == ("pretend" if a.tools else "small") for a in after) and any(a.body["model"] == "small" and "BACKUP" in a.all for a in after), [(a.body["model"], bool(a.tools)) for a in after]
        used = {r["model"]: r for r in show(h, show="usage", of="ada")["rows"]}; assert "helper" in used and "pretend" in used, used
    finally: h.close()

def test_another_model_takes_over_in_the_middle_of_a_conversation():
    def brain(a):
        if a.messages[-1]["role"] == "user" and "look" in last_words(a): time.sleep(1); return call("look", path=".")
        return say(f"{a.body['model']} here, and {'I know the word' if 'swordfish' in a.all else 'who are you?'}")
    h = Home(brain)
    try:
        second_model(h, "big"); c = h.start(); assert c.ask("the word is swordfish").startswith("pretend here")
        # It is changed while the first one still thinks. That turn ends with the model that it began with.
        n = len(h.provider.asked); c.send(to="ada", say="look around"); once_there(lambda: len(h.provider.asked) > n)
        assert h.run("model", "use", "big").returncode == 0; c.until("said", "here, and"); c.until("resting")
        assert c.ask("and now?") == "big here, and I know the word"; assert h.provider.asked[-1].body["model"] == "big"; c.until("resting")
        c.close(); h.kill(); c = h.start(); assert c.ask("still?") == "big here, and I know the word"; c.until("resting")
        # And back, from a face this time.
        first = re.search(r"(?m)^model (\S+)", open(h.path + "/settings").read())[1]; c.send(change="model", of="ada", to=first); c.until("changed"); got = c.ask("and you?"); assert got == "pretend here, and I know the word", c.seen[-14:]
    finally: h.close()

def test_it_looks_around_by_itself_once_in_a_while():
    h = Home(lambda a: say("all is well"), agent="look_every 1\n")
    try:
        c = h.start(); c.s.settimeout(100); c.ask("hello"); began = time.time(); n = len(h.provider.asked); c.until("resting")
        once_there(lambda: len(h.provider.asked) > n, 90); assert 55 < time.time() - began < 80, time.time() - began
        a = h.provider.asked[n]; assert "hello" in a.all and last_words(a) != "", a.all[-400:]
        time.sleep(3); assert len(h.provider.asked) == n + 1, "once, and then not before the next minute has passed"
    finally: h.close()

def test_the_night_is_quiet_in_the_zone_of_the_owner():
    # In a zone 45 minutes away from everybody else's, it is the end of the night in a moment.
    zone = zoneinfo.ZoneInfo("Asia/Kathmandu"); _, at = soon(15)
    ends = datetime.datetime.fromtimestamp(at, zone); begins = ends - datetime.timedelta(hours=2)
    def brain(a):
        if not a.tools: return say("the disk is full" if "DISK" in a.all else "WAKE")
        if a.messages[-1]["role"] == "tool": return say("noted")
        if "disk is full" in last_words(a): return call("say", to="owner", text="The disk is full.")
        return say("yes, I am awake")
    h = Home(brain, agent=f"zone Asia/Kathmandu\nquiet {begins:%H:%M}-{ends:%H:%M}\nunasked_per_day 1\n")
    try:
        c = h.start(); assert c.ask("hello") == "yes, I am awake", "whoever asks gets an answer at night"
        h.run("tell", "ada", "cron", stdin="DISK 100%"); once_there(lambda: any(a.tools and "disk is full" in last_words(a) and a.messages[-1]["role"] == "tool" for a in h.provider.asked))
        assert time.time() < at, "too slow for this test"; assert not any("The disk is full." in str(l.get("said")) for l in c.seen)
        # It waits over a kill as well, and comes when the night is over.
        c.close(); h.kill(); c = h.start(); c.s.settimeout(90); c.send(to="ada"); c.until("said", "The disk is full."); assert time.time() >= at, at - time.time()
        time.sleep(1); assert h.run("log", "ada").stdout.count("The disk is full.") == 1
        # One a day was allowed, so the next one waits for another morning, and an answer never does.
        heard = lambda: len([a for a in h.provider.asked if a.tools and a.messages[-1]["role"] == "tool" and "disk is full" in last_words(a)])
        n, before = len(c.seen), heard(); h.run("tell", "ada", "cron", stdin="DISK 100% again"); once_there(lambda: heard() > before); time.sleep(0.5)
        assert c.ask("are you awake?") == "yes, I am awake" and not any("The disk is full." in str(l.get("said")) for l in c.seen[n:]), c.seen[n:]
    finally: h.close()

def test_the_exam_can_replay_a_real_life():
    def brain(a): return say("ok") if a.messages[-1]["role"] == "tool" else {"calls": [("remember", dict(key="color", text="likes blue")), ("remind", dict(key="rent", text="pay", repeat="0 9 1 * *"))]} if "blue" in last_words(a) else say("hi")
    h = Home(brain)
    try:
        c = h.start(); c.ask("hello"); c.ask("I like blue"); c.close(); h.kill(); c = h.start(); c.ask("still there?"); assert h.run("reminders", "ada", "pause", "rent").returncode == 0
        c.close(); h.stop()
        run = lambda: subprocess.run([BIN + "/exam", "replay", h.path + "/store", "ada"], capture_output=True, text=True); out = run()
        assert out.returncode == 0 and "I like blue" in out.stdout and "rent" in out.stdout, out
        # It only looks, so it says the same again, and she goes on.
        assert run().stdout == out.stdout; c = h.start(); assert c.ask("hello again") == "hi"
    finally: h.close()

if __name__ == "__main__": raise SystemExit("This runs nothing by itself: python3 full/e2e.py WORDS")
