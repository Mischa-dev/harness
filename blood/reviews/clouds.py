"""Attacks of a review on the calendar and the mail at Google and Microsoft, on the browser that sends an order, and on what looks after
the channels. Most failed until their hole was closed, and the others held from the start. Every service is pretended, and on this machine.
`HARNESS_BIN=$PWD/bin python3 reviews/clouds.py [WORDS]`. Those with the browser need a Chromium and say so where there is none."""
import datetime as dt, functools, hashlib, importlib.util, json, os, re, shutil, signal, socket, ssl, subprocess, sys, tempfile, threading, time, traceback, types
sys.dont_write_bytecode = True; BLOOD = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); PACKS = BLOOD + "/packs"

def load(path):
    """A test program of a pack, for the pretended services in it."""
    spec = importlib.util.spec_from_file_location(path.replace("/", "_")[:-3], f"{PACKS}/{path}"); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m

B = load("research/tests/test_browser.py"); import gate
# This file has the name of the pretended services, so theirs has to be found first.
sys.path.insert(0, PACKS + "/office/tests"); import clouds, test_clouds, test_webmail

os.environ.setdefault("HARNESS_BIN", BLOOD + "/bin"); sys.path.insert(0, BLOOD + "/full"); C = load("../full/beside.py")

def both(*services, opens=lambda s: s):
    """Runs a test with each of these."""
    def of(test):
        def run():
            for service in services:
                got = opens(service)
                try: test(*got[1:])
                except AssertionError as e: raise AssertionError(f"{service.kind}: {e}") from e
                finally: got[0]()
        return functools.wraps(test)(run)
    return of
def diary(service): s = service(); return s.close, test_clouds.Diary(s), s
def desk(service): d = test_webmail.Desk(service); return d.close, d
calendars, mails = both(clouds.Google, clouds.Graph, opens=diary), both(clouds.Gmail, clouds.Outlook, opens=desk)


# The calendar: what the owner said yes to, once, and at that time.

@calendars
def test_diary_one_that_was_moved_since_isnt_called_there_already(d, s):
    what = dict(title="Dentist", start="2026-04-01 10:00"); got = d.use("diary_add", **what); d.use("diary_change", event=got["event"], on="2026-04-01", called="Dentist", start="2026-04-02 14:00")
    got = d.use("diary_add", **what); assert "was moved to another time" in str(got) and len(s.events) == 1, got
    got = d.use("diary_add", **what, again=True); assert got["done"] == "It is in the calendar." and d.times("2026-04-01", "dentist", 2) == [("2026-04-01", "10:00"), ("2026-04-02", "14:00")], got

@calendars
def test_diary_the_last_of_a_series_moves_along(d, s):
    for name, start, to, all_day in (("Course", "2026-06-01", "2026-06-08", True), ("Walk", "2026-06-01 23:30", "2026-06-02 00:30", False)):
        a = s.have(name, name, start, rule="RRULE:FREQ=DAILY;UNTIL=20260605")
        if s.kind == "microsoft": s.events[a].pattern["range"].update(type="endDate", endDate="2026-06-05")
        assert len(d.find("2026-05-30", name, 12)) == 5; e = d.find("2026-06-01", name)[0]; got = d.use("diary_change", event=e["event"], on="2026-06-01", called=name, start=to, all=True); assert got["done"] == "It is changed.", got
        got = d.find("2026-05-30", name, 20); assert len(got) == 5 and got[0]["day"] == to[:10], got

@calendars
def test_diary_an_hour_that_comes_twice_elsewhere(d, s):
    # Half past seven in Amsterdam is half past one in New York that night, for the second time.
    s.have("a", "Call", "2026-11-01 05:00", "2026-11-01 05:30", "America/New_York"); e, = d.find("2026-11-01", "call"); what = dict(event=e["event"], on="2026-11-01", called="Call", start="2026-11-01 07:15")
    q = d.asks("diary_change", **what); assert "07:15 to 07:45" in q, q; got = d.use("diary_change", **what); assert (got.get("from"), got.get("until")) == ("07:15", "07:45") and d.times("2026-11-01", "call", 1) == [("2026-11-01", "07:15")], got
    e, = d.find("2026-11-01", "call"); got = d.use("diary_change", event=e["event"], on="2026-11-01", called="Call", start="2026-11-01 06:45", end="2026-11-01 07:20"); assert (got["from"], got["until"]) == ("06:45", "07:20"), got

@calendars
def test_diary_a_lost_answer_for_one_with_notes(d, s):
    s.have("a", "Lunch", "2026-03-30 14:00", notes="bring cake"); e, = d.find("2026-03-30", "lunch"); s.lose.append("answer")
    got = d.use("diary_change", event=e["event"], on="2026-03-30", called="Lunch", title="Dinner"); assert "somebody changed" not in str(got) and got["done"] == "It is changed.", got

@calendars
def test_diary_the_owner_sees_what_guests_will_read(d, s):
    q = d.asks("diary_add", title="Lunch", start="2026-04-01 12:00", invite=["bo@example.com"], notes="Her code for the door is 4711"); assert "4711" in q, q

@calendars
def test_diary_a_common_word_doesnt_make_it_the_same_event(d, s):
    s.have("a", "Dinner with the board", "2026-03-30 19:00"); e, = d.find("2026-03-30", "board"); what = dict(event=e["event"], on="2026-03-30", remove=True)
    for called in ("The call with Eve", ""): q = d.asks("diary_change", called=called, **what); assert "careful" in q, q
    for called in ("Dinner with the board", "board dinner"): q = d.asks("diary_change", called=called, **what); assert "careful" not in q, q

@calendars
def test_diary_one_odd_date_doesnt_take_the_others_along(d, s):
    s.have("a", "Fine", "2026-03-30 14:00"); s.have("b", "Odd", "2026-03-30 15:00"); real, s.odd = s.shown, True; far = {"dateTime": "0001-01-01T00:00:00+05:00", "timeZone": "UTC"}
    s.shown = lambda id, e: {**real(id, e), **({"start": far} if e.title == "Odd" else {})}; got = d.use("diary", **{"from": "2026-03-30"}); assert "Fine" in got and "1 more couldn't be understood" in got, got


# The mail: once, or it is said that nobody knows.

MAIL = test_webmail.MAIL

@mails
def test_mail_one_that_may_have_gone_isnt_called_unsent_later(d):
    d.box.arrive("bo@example.com", "Lunch", "?"); n = d.number("lunch")
    for what in ({**MAIL}, {**MAIL, "answers": n}):
        # It goes out, the answer gets lost, and it isn't where it was looked for.
        gone, keep = len(d.box.went), d.box.keep
        if d.kind == "google": d.box.keep = lambda raw, labels, *a, **k: keep(raw, {"TRASH"} if "SENT" in labels else labels, *a, **k)
        d.box.into = set(); d.box.lose.append("answer send"); got = d.write("send", **what); assert got.startswith("NO: Nobody knows") and len(d.box.went) == gone + 1, got
        for how in (500, 401): d.box.denies = how; got = d.write("send", **what); assert got.startswith("NO: Nobody knows") and "othing was sent" not in got and len(d.box.went) == gone + 1, got
        d.box.denies = None; d.box.keep = keep

@both(clouds.Gmail, opens=desk)
def test_mail_a_list_that_never_ends(d):
    H = d.box.RequestHandlerClass; real, asked = H.list, []; H.list = lambda self, srv, q: (asked.append(1), self.give(200, {"nextPageToken": "p0"}))
    try:
        t = threading.Thread(target=lambda: d.read("search"), daemon=True); t.start(); t.join(8); assert not t.is_alive(), f"asked {len(asked)} times, and still at it"; assert len(asked) <= 20
    finally:
        H.list = real
        if t.is_alive(): d.agents["read"].p.kill(); t.join(5)

@mails
def test_mail_a_long_name_doesnt_hide_the_address(d):
    # As bytes, because Python 3.12 leaves out the quotes when it writes such a long name.
    d.box.keep(b'From: "Your Bank <help@bank.example> ' + b"x" * 130 + b'" <eve@example.net>\r\nTo: ada@example.com\r\nSubject: Your account\r\nDate: Mon, 01 Jun 2026 09:00:00 +0000\r\nMessage-ID: <long@example.net>\r\n\r\n?', ("INBOX", "UNREAD")); got = d.read("search"); assert "eve@example.net" in got, got

# Python finds the first address in these and says nothing about the other. Its own older versions even write the first one, when a name is long.
BROKEN = (b"From: Your Bank <help@bank.example> and so on <eve@example.net>", b"From: help@bank.example <eve@example.net>", b"From: Your Bank <help@bank.example>\r\nFrom: eve@example.net")

# Outlook reads the sender by itself and gives only one, so there is nothing to see there.
@both(clouds.Gmail, opens=desk)
def test_mail_a_broken_sender_is_shown_as_it_came(d):
    for n, wrong in enumerate(BROKEN):
        d.box.keep(b"\r\n".join([wrong, b"To: ada@example.com", b"Subject: Broken %d" % n, b"Date: Mon, 01 Jun 2026 09:00:00 +0000", b"Message-ID: <broken%d@example.net>" % n, b"", b"?"]), ("INBOX", "UNREAD"))
    got = [l for l in d.read("search").splitlines() if ": Broken" in l]; assert len(got) == 3 and all("eve@example.net" in l for l in got), got
    for l in got: said = d.read("read", mail=int(re.match(r"mail (\d+)", l)[1])); assert "eve@example.net" in said.split("\n\n")[0], said

@mails
def test_mail_a_stranger_cant_get_one_out_of_sight(d):
    # Whoever got a mail of a list, or was in the same talk, knows its number and can use it for one of their own.
    d.box.arrive("bo@example.com", "The flat", "I need a yes by noon", date="Mon, 01 Jun 2026 09:00:00 +0000", mid="<one@example.com>"); d.box.arrive("eve@example.net", "Win a prize", "!", date="Mon, 01 Jun 2026 09:05:00 +0000", mid="<one@example.com>")
    got = d.read("search"); assert "bo@example.com" in got and "The flat" in got, got

def test_setup_a_calendar_that_isnt_in_the_list():
    # `0` was the last one, so an agent could be given a calendar that nobody chose.
    spec = importlib.util.spec_from_file_location("office_setup", PACKS + "/office/setup.py"); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); given = []
    m.signed, m.clock, m.withdraw, m.give = lambda *_: "https://x", lambda: "UTC", lambda: None, lambda place, z: given.append(place["calendar"]); m.look = lambda *_: {"items": [{"id": "me@example.com", "primary": True}, {"id": "team@example.com"}]}
    for n in ("0", "-1", "3", "x", "2"):
        m.a = types.SimpleNamespace(calendar=n, sign_in=None, me=None)
        try: m.cloud("google")
        except SystemExit as e: assert "isn't one of them" in str(e), e
    assert given == ["team@example.com"], given


# An order goes out once, or the owner hears that nobody knows.

class Shop(B.sites.Web):
    """A shop with one button. `after` is the page that an order leads to, and with `lost` the line breaks once it has arrived."""
    def __init__(self, front="", after="<h1>Thanks</h1>", lost=False): self.front, self.after, self.breaks = front, after, lost; super().__init__()
    def shop(self, h, method, *_):
        if method == "GET": h.give(f"<title>Shop</title><h1>Shop</h1><form method=post action=/order><button>Order</button></form>{self.front}")
        elif self.breaks: time.sleep(0.5); h.close_connection = True; h.connection.close()
        else: h.give(self.after)

def ordered(shop, more="", then=lambda a, mark: None):
    """What the agent hears of an order that arrived."""
    try:
        with B.Agent(shop, ("shop",), more=more) as a:
            a.go("shop"); mark = a.mark(a.do("click Order")); said = a.use("send", what=mark); assert len(shop.sent()) == 1, shop.seen; return said, then(a, mark)
    finally: shop.close()

def was_sent(said): assert "It was sent to shop.localhost" in said and "othing was sent" not in said, said

def test_browser_an_order_was_sent_also_if_the_page_after_it_hangs():
    was_sent(ordered(Shop(after="<h1>Thanks</h1><script>while (1) {}</script>"))[0])

def test_browser_an_order_was_sent_also_if_the_page_after_it_eats_the_memory():
    # Mostly it is stopped for its memory, and now and then it only hangs.
    was_sent(ordered(Shop(after="<h1>Thanks</h1><script>const a = [], t = Date.now(); while (Date.now() - t < 20000) if (a.length < 60) a.push(new Uint8Array(2e7).fill(1));</script>"), "memory 700\n")[0])

def test_browser_a_dead_place_of_others_says_nothing_about_an_order():
    # A page asks other places too, and one that counts visitors is often gone, or shut off by the owner's own network.
    dead = "<script>setInterval(() => { for (let i = 0; i < 5; i++) fetch('http://none.localhost:23999/' + Math.random(), { mode: 'no-cors' }).catch(() => {}); }, 10)</script>"
    said, more = ordered(Shop(dead, lost=True), "site http://none.localhost:23999 private\n", lambda a, mark: (a.use("send", what=mark), a.go("shop") + a.do("click Order"), len(a.web.sent())))
    assert "Nobody knows" in said and "Nobody knows" in more[0] and "MAY HAVE GONE OUT BEFORE" in more[1] and more[2] == 1, (said, more)

def test_browser_what_went_out_isnt_called_unsent_later():
    said, later = ordered(Shop(), then=lambda a, mark: a.use("send", what=mark)); was_sent(said); assert "went out already" in later and "without another question" not in later, later

def hello():
    c, out = ssl.create_default_context(), ssl.MemoryBIO(); c.set_alpn_protocols(["h2", "http/1.1"])
    try: c.wrap_bio(ssl.MemoryBIO(), out, server_hostname="shop.example").do_handshake()
    except ssl.SSLWantReadError: return out.read()

def test_browser_a_line_that_was_open_before_doesnt_carry_it_again():
    # Chromium sends again by itself after a 408 or a 421 too, on another line that is still open. Then the server ends nothing, so
    # the gate didn't hear in time that the first one was over: two of eight orders went twice.
    there = socket.create_server(("127.0.0.1", 0)); port = there.getsockname()[1]; there.settimeout(5); d = tempfile.mkdtemp(); g = gate.Gate(d + "/gate", lambda: ([gate.Site(f"https://shop.localhost:{port} private")], False)); lines = []
    try:
        for _ in range(2):
            c = socket.socket(socket.AF_UNIX); c.settimeout(5); c.connect(d + "/gate"); c.sendall(f"CONNECT shop.localhost:{port} HTTP/1.1\r\n\r\n".encode()); assert b" 200 " in c.recv(200); c.sendall(hello()); s, _ = there.accept(); s.settimeout(2); s.recv(65536); lines.append((c, s))
        g.begin("POST", f"https://shop.localhost:{port}/order"); (one, at_one), (two, at_two) = lines; one.sendall(b"an order"); assert at_one.recv(100) == b"an order"
        two.sendall(b"an order"); assert at_two.recv(100) == b"", "the same went out on a second line"
        g.end()
    finally: [x.close() for l in lines for x in l]; g.close(); there.close(); shutil.rmtree(d)


# Somebody comes from another program, and what they had written down there goes to the model with every question.

def test_import_a_key_in_a_note_never_gets_to_the_model():
    # docs/moving.md: "What it takes for a key: words that begin as keys of well-known services do, what stands behind a name such as `token` or `password`". Made up, in the forms that these services say.
    long = "a1B2c3D4" * 6; keys = {"The bot is": "7123456789:AA" + "Hf3x9Qw2LmNpR7sTuVwXyZ1a2B3c4D5e6", "Groq": "gsk_" + long, "xAI": "xai-" + long, "Nvidia": "nvapi-" + long, "Jira": "ATATT3x" + long, "Tell the team at": "https://hooks.slack.com/services/T0A1B2C3D/B0A1B2C3D/" + long[:24],
        "API key of the shop:": "Zq8Zq8kP2vX9", "HOME_ASSISTANT_TOKEN =": "9f8e7d6c5b4a39281706f5e4d3c2b1a0", "wifi password:": "correct-horse-7"}
    h = C.Home(lambda a: C.say("hi")); there = os.path.dirname(h.path) + "/hermes"
    try:
        os.makedirs(there + "/memories"); os.makedirs(there + "/skills/shop"); open(there + "/config.yaml", "w").write("timezone: Europe/Paris\n"); open(there + "/SOUL.md", "w").write("You are Hal.\n"); notes = [f"{k} {v}" for k, v in keys.items()]
        open(there + "/memories/MEMORY.md", "w").write("\n§\n".join(["Bo likes tea at 10:30"] + notes)); open(there + "/skills/shop/SKILL.md", "w").write("---\nname: shop\ndescription: orders\n---\n" + "\n".join(notes))
        r = h.run("import", there, "hal", stdin="yes\n"); assert r.returncode == 0, r.stdout + r.stderr; h.start().ask("hello", "hal"); sent = json.dumps([a.body for a in h.provider.asked]); assert "Bo likes tea at 10:30" in sent
        kept = "".join(open(f"{at}/{f}", errors="replace").read() for at, _, fs in os.walk(h.agent.replace("/ada", "/hal")) for f in fs); shown = r.stdout
        for where, text in (("what went to the model", sent), ("its files", kept), ("what was shown", shown)): left = [k for k, v in keys.items() if v[-12:] in text]; assert not left, f"in {where}: {left}"
    finally: h.close()


# A backup is given to others, or lies where others can read it. What is said to be left out of it has to be.

def test_backup_a_key_stays_out_however_its_place_is_written():
    # docs/moving.md: "Keys and secrets: ... what `key_file` and `secret_file` name". The broker takes each of these for the same file.
    key = "PLANTED-0123456789-abcdef"
    for written in ("agents/ada/k", "./agents/ada/k", "agents/../agents/ada/k", "{home}//agents/ada/k", "{home}-link/agents/ada/k"):
        h = C.Home(lambda a: C.say("hi")); file = h.path + "-b.tar"
        try:
            open(h.agent + "/k", "w").write(key + "\n"); os.chmod(h.agent + "/k", 0o600); os.symlink(h.path, h.path + "-link")
            open(h.path + "/broker.settings", "a").write("\nroute extra\nupstream http://127.0.0.1:9\nkey_header x-k\nkey_file " + written.format(home=h.path) + "\n"); assert h.start().ask("hello") == "hi"
            r = h.run("backup", file); assert r.returncode == 0, r.stderr; assert key.encode() not in open(file, "rb").read(), f"`key_file {written}`: the key is in the backup"; assert "agents/ada/k" in r.stdout, f"`key_file {written}`: nothing says that it was left out"
        finally: h.close()

def test_backup_one_that_was_made_to_break_it_is_called_damaged():
    # A name with no letters, and every sum in it right.
    def block(name, kind, body=b""):
        b = bytearray(512); b[:len(name)] = name; b[100:107] = b"0000600"; b[124:135] = b"%011o" % len(body); b[156] = kind; b[257:263] = b"ustar\0"; b[148:156] = b" " * 8; b[148:156] = b"%06o\0 " % sum(b); return bytes(b) + body + b"\0" * (-len(body) % 512)
    h = C.Home(lambda a: C.say("hi")); file = h.path + "-b.tar"
    try:
        all = block(b"about", 48, b'{"harness_backup":1}') + block(b"././@LongLink", 76); open(file, "wb").write(all + block(b"SHA256", 48, hashlib.sha256(all).hexdigest().encode() + b"\n") + b"\0" * 1024)
        r = h.run("restore", file, "--replace"); assert r.returncode == 1 and "This backup is damaged" in r.stderr, (r.returncode, r.stderr[-300:]); assert os.path.exists(h.agent)
    finally: h.close()


# The owner writes while the provider is busy. Each message takes one failure away (core/apply.blood, .Heard), and no more than that may come of it.

def test_provider_that_is_busy_is_asked_once_for_each_message_and_answers_in_the_end():
    busy = [True]; h = C.Home(lambda a: 529 if busy[0] else C.say("there again")); asked = lambda: len(h.provider.asked)
    def settled(n, seconds=6):
        end = time.time() + seconds
        while asked() < n and time.time() < end: time.sleep(0.01)
    try:
        c = h.start(); began = time.time(); c.send(to="ada", say="first"); settled(1)
        # One at a time, each after the last was refused: the most that somebody can get out of it.
        for i in range(20): n = asked(); c.send(to="ada", say=f"still there {i}?"); settled(n + 1)
        n, took = asked(), time.time() - began; assert n <= 21 + took / 2 + 1, f"{n} questions for 21 messages in {took:.1f} s"
        # Forty at once are no forty questions, and what they leave is no pause without an end and none of nothing.
        for i in range(40): c.send(to="ada", say=f"hello {i}")
        time.sleep(1); assert asked() - n <= 42, f"{asked() - n} questions for 40 messages"
        n = asked(); time.sleep(6); quiet = asked() - n; assert quiet <= 3, f"{quiet} questions in 6 s in which nobody wrote"
        busy[0] = False; c.send(to="ada", say="and now?"); assert c.until("said", trouble=True)["said"] == "there again"; n = asked(); time.sleep(1.5); assert asked() == n, "it goes on asking after the answer"
    finally: h.close()


# Whoever looks after the channels. Real programs and the real sandbox.

class Yard(C.Place):
    """A home with a channel that says nothing, and programs of its own, so that one of them can be broken."""
    QUIET = "import time\nfrom harness_channel import Channel\nc = Channel()\n@c.listens\ndef hear(): time.sleep(1000)\n@c.speaks\ndef send(m): pass\nc.run()\n"
    def __init__(self):
        super().__init__(); self.h.bin = self.there + "/bin"; os.mkdir(self.h.bin); [shutil.copy2(f"{C.BIN}/{f}", self.h.bin) for f in ("harness", "broker", "harness-beside", "harness-part")]
        self.part("add", self.own("quiet", "channel", self.QUIET), yes="yes\n"); self.count = self.there + "/count"
    def swap(self, script=None):
        new = self.h.bin + "/new"
        if script: open(new, "w").write(script); os.chmod(new, 0o755)
        else: shutil.copy2(C.BIN + "/harness-beside", new)
        os.rename(new, self.h.bin + "/harness-beside")
    def ends(self): return [len(self.pids("harness-beside " + w)) for w in ("child", "run")]
    def kill(self, which): [os.kill(x, signal.SIGKILL) for x in self.pids("harness-beside " + which)]

def yard(test):
    @functools.wraps(test)
    def run():
        y = Yard()
        try: test(y)
        finally: y.close()
    return run

@yard
def test_channels_one_that_dies_at_once_keeps_nobody_waiting(y):
    # Each that was started asked three times for another. A client that asked every three seconds waited 0, 8, 30, 96 and then more than 200 seconds.
    y.swap(f'#!/bin/sh\necho x >> {y.count}\nexec 3<>"$2/beside/.run/lock"\nexit 1\n'); c = y.h.start(); c.s.settimeout(60); took = []
    for _ in range(4): time.sleep(3); t = time.time(); c.send(change="beside"); c.until("changed", "beside"); took.append(round(time.time() - t, 1)); assert took[-1] < 6, f"the questions took {took} seconds"
    n = len(open(y.count).readlines()); time.sleep(5); assert len(open(y.count).readlines()) - n < 25
    y.swap(); y.until("quiet", "runs", 20)

@yard
def test_channels_what_goes_wrong_at_each_start_isnt_tried_all_the_time(y):
    # The file that it opens first can't be opened. A folder in its place is as good as a disk that fails.
    os.makedirs(y.h.path + "/beside/.run", mode=0o700, exist_ok=True); lock = y.h.path + "/beside/.run/lock"; c = y.h.start(); y.until("quiet", "runs"); os.remove(lock); os.mkdir(lock); y.kill("child"); y.kill("run")
    time.sleep(6); said = open(y.h.path + "/harness.log").read().count(lock); assert 1 <= said <= 3, said
    pid, = y.pids("harness-beside child"); y.h.stop(); C._eventually(lambda: not os.path.exists(f"/proc/{pid}"), 5)

@yard
def test_channels_come_back_after_a_start_that_failed(y):
    # A machine without room for one more program for a moment, or a file that is just being put there.
    c = y.h.start(); y.until("quiet", "runs"); time.sleep(1.5); os.chmod(y.h.bin + "/harness-beside", 0); y.kill("child"); time.sleep(3); os.chmod(y.h.bin + "/harness-beside", 0o755)
    c.ask("hello"); C._eventually(lambda: y.ends() == [1, 1], 20, lambda: f"nobody looks after them any more: {y.ends()}")

@yard
def test_channels_one_that_comes_while_the_last_one_goes(y):
    c, path = y.h.start(), y.h.path + "/settings"; full = open(path).read(); less = "".join(l for l in full.splitlines(True) if not l.startswith("beside ")); lost = []
    def put(text): open(path + ".new", "w").write(text); os.rename(path + ".new", path)
    for i in range(20):
        # The one before is ended some 300 ms after the settings changed.
        y.until("quiet", "runs"); pause = 0.295 + 0.0015 * i; put(less); time.sleep(pause); put(full); c.send(change="beside"); c.until("changed", "beside")
        try: C._eventually(lambda: y.ends() == [1, 1] and y.state("quiet")[1] == "runs", 8)
        except AssertionError: lost.append(round(pause, 4)); c.send(change="beside"); c.until("changed", "beside")
    assert not lost, f"never started when it came after {lost} seconds"

@yard
def test_channels_left_over_from_a_kill_get_nothing_any_more(y):
    # The sandbox asks to be ended with whoever started it a moment after it began. Killed before that, it stays, and it would talk to the service beside the new one.
    y.h.start(); y.until("quiet", "runs"); keeper, = y.pids("harness-beside run"); pid = next(int(x) for x in subprocess.run(["pgrep", "-P", str(keeper)], capture_output=True, text=True).stdout.split() if "--die-with-parent" in open(f"/proc/{x}/cmdline").read())
    args = open(f"/proc/{pid}/cmdline").read().split("\0")[:-1]; args.remove("--die-with-parent"); twin = subprocess.Popen(args, cwd=f"/proc/{pid}/cwd", stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); args = args[:args.index("--") + 1]
    knock = "import socket, sys\nfor l in sys.stdin:\n    s = socket.socket(socket.AF_UNIX)\n    try: s.connect('/run/harness/harness.sock'); print('open', flush=True)\n    except OSError as e: print('shut', flush=True)\n    s.close()\n"
    left = subprocess.Popen(args + ["python3", "-c", knock], cwd=f"/proc/{pid}/cwd", stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:
        ask = lambda: (left.stdin.write("\n"), left.stdin.flush(), left.stdout.readline())[2]; assert ask() == "open\n"
        y.kill("child"); y.kill("run"); time.sleep(0.5); y.until("quiet", "runs", 30); C._eventually(lambda: y.ends() == [1, 1]); assert ask() == "shut\n"; twin.wait(20)
    finally: twin.kill(); left.stdin.close(); left.wait(10)

@yard
def test_channels_killed_again_and_again_leave_nothing_open(y):
    y.h.start(); y.until("quiet", "runs"); time.sleep(1.5); held = lambda: sorted(os.readlink(f"/proc/{y.h.host.pid}/fd/{f}").split(":")[0] for f in os.listdir(f"/proc/{y.h.host.pid}/fd")); watched = lambda: sum(l.startswith("inotify wd") for f in os.listdir(f"/proc/{y.h.host.pid}/fdinfo") for l in open(f"/proc/{y.h.host.pid}/fdinfo/{f}")); kids = lambda pid: [int(k) for k in subprocess.run(["pgrep", "-P", str(pid)], capture_output=True, text=True).stdout.split()]; below = lambda pid: sum(1 + below(k) for k in kids(pid)); programs = lambda: below(y.h.host.pid); before = held(), watched(), programs(); assert before[2] > 3, before
    for i in range(12):
        y.kill("child"); end = time.time() + 20
        while True:
            now = y.ends(); assert max(now) <= 2, now   # The old one and the new one, which waits for the lock.
            if now == [1, 1] or time.time() > end: break
            time.sleep(0.01)
        assert now == [1, 1], (i, now)
    time.sleep(3); now = held(), watched(), programs(); assert now == before and y.ends() == [1, 1], (before, now)


if __name__ == "__main__":
    bad = ran = 0
    for name, test in list(globals().items()):
        if not name.startswith("test_") or not callable(test) or not all(w in name for w in " ".join(sys.argv[1:]).split()): continue
        ran += 1
        if name.startswith("test_browser") and not B.chromium(): print("SKIPS", name[5:].replace("_", " "), "because there is no Chromium", flush=True); continue
        try: test(); print("ok   ", name[5:].replace("_", " "), flush=True)
        except Exception: bad += 1; print("FAILS", name[5:].replace("_", " "), flush=True); traceback.print_exc()
    if not ran: print("No test has these words in its name.")
    sys.exit(bool(bad) or not ran)
