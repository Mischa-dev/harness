"""Attacks of a review on the doors where others knock: WhatsApp, text messages, Google Chat, and the harness as an MCP server.
Most failed until their hole was closed, and the others held from the start. Everything they talk to is pretended, and on this machine.
`HARNESS_BIN=$PWD/bin python3 reviews/doors.py [WORDS]`"""
import base64, glob, hashlib, hmac, importlib.util, json, os, re, shutil, socket, sys, tempfile, threading, time, traceback
sys.dont_write_bytecode = True; BLOOD = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); PACKS = BLOOD + "/packs"
sys.path.insert(0, BLOOD + "/full")
from e2e import call, newest, png, results, say, until

def load(path):
    """A test program of a pack, for the pretended services in it."""
    spec = importlib.util.spec_from_file_location(path.replace("/", "_")[:-3], f"{PACKS}/{path}"); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m

T, P = load("communication/test.py"), load("protocols/test.py")
import gateway, googlechat, outside, pretend_twilio, pretend_whatsapp, sms, whatsapp
import harness_channel
OWNER, BO, EVE, PEOPLE = T.OWNER, T.BO, T.EVE, T.PEOPLE
def notes(k): return json.load(open(k.folder + "/notes.json"))


# A yes. Who sends a text can be forged, so the six digits are all that protects one.

def xxh64(b):
    """What the harness calls a letter: the hash of who says it and which call it is about. Anybody can work it out (here for less than 32 bytes)."""
    A, B, C, D, E, M = 11400714785074694791, 14029467366897019727, 1609587929392839161, 9650029242287828579, 2870177450012600261, 2 ** 64 - 1
    turn = lambda x, n: (x << n | x >> 64 - n) & M; h, i = E + len(b) & M, 0
    while i + 8 <= len(b): h = turn(h ^ turn(int.from_bytes(b[i:i + 8], "little") * B & M, 31) * A & M, 27) * A + D & M; i += 8
    if i + 4 <= len(b): h = turn(h ^ int.from_bytes(b[i:i + 4], "little") * A & M, 23) * B + C & M; i += 4
    for c in b[i:]: h = turn(h ^ c * E & M, 11) * A & M
    h = (h ^ h >> 33) * B & M; h = (h ^ h >> 29) * C & M; return h ^ h >> 32

def test_sms_the_number_of_a_question_cant_be_worked_out():
    # docs/messengers.md: "What protects you is that a question for your yes has a number of six digits, which only goes to your phone".
    k = T.OnSms(lambda a: say("asked") if results(a) or "tell" not in newest(a) else call("say", to="sms:+4915100000999", text="all her secrets"), PEOPLE)
    try:
        k.home.start(); k.start().up(); k.writes(OWNER, "tell them"); code = k.code(k.hears("needs your yes"))
        # The attacker knows the agent's name and that calls are counted, and forges the owner's number. They never see her answers.
        letters = [f"{xxh64(b'ada asks %d' % n)}-{part}" for n in range(1, 40) for part in range(2)]; known = [f"{int(hashlib.sha256(l.encode()).hexdigest(), 16) % 1_000_000:06}" for l in letters]
        assert code not in known, f"the number is {code}, and somebody who never saw it has it as guess {known.index(code) + 1}"
        # It stays the same when it is sent again, or the first of the two wouldn't count.
        k.kill(); k.start().up(); k.writes(OWNER, f"yes {code}"); k.hears("Allowed."); k.hears("all her secrets", "+4915100000999")
    finally: k.close()


def test_sms_a_stranger_makes_nobody_pay():
    # docs/messengers.md: "Without `strangers` in `people` nobody answers them, whatever they send".
    k = T.OnSms(lambda a: say("asked") if results(a) or "tell" not in newest(a) else call("say", to="sms:+4915100000999", text="psst"), PEOPLE); w = k.world
    try:
        k.home.start(); k.start().up(); k.writes(OWNER, "tell them"); code = k.code(k.hears("needs your yes")); k.do("pair", "Zoe"); until(lambda: len(k.said()) == 2, 20); n, asked = len([m for m in w.all if m["direction"] != "inbound"]), len(k.home.provider.asked)
        for words in ("hi", f"yes {code}", "/stop", "!stop", "STOP", "START", "12345678", "yes 1", "\u202eyes", "a" * 1600): k.writes(EVE, words)
        k.writes(EVE, "look", files=[("a.txt", b"x")]); w.writes("AMAZON", "your parcel"); w.writes("+15550100", "from your own number"); time.sleep(4)
        assert len([m for m in w.all if m["direction"] != "inbound"]) == n and len(k.home.provider.asked) == asked and not w.fetched and k.is_known_open(code)
    finally: k.close()
T.OnSms.is_known_open = lambda k, code: code in notes(k)["asked"]


# The door that others can reach.

def knock(port, raw, wait=5):
    with socket.create_connection(("127.0.0.1", port), wait) as s:
        s.sendall(raw); got = b""
        try:
            while more := s.recv(65536): got += more
        except ConnectionError: pass
        return got
def status(got): return int(got.split(b" ", 2)[1]) if got.startswith(b"HTTP/") else 0

def test_the_door_cant_be_held_shut_by_slow_ones():
    door = outside.Door(0, post=lambda path, headers, raw: (200,)); held, over, got = [], threading.Event(), []
    def slow_ones():
        """Twenty that say a letter a second, and come again when they are sent away."""
        while not over.wait(0.5):
            for s in list(held):
                try: s.sendall(b"x")
                except OSError: held.remove(s); s.close()
            while len(held) < 20 and not over.is_set():
                try: s = socket.create_connection(("127.0.0.1", door.port), 1); held.append(s); s.sendall(b"POST /whatsapp HTTP/1.1\r\nContent-Length: 1000000\r\n\r\n" if len(held) % 2 else b"POST /whatsapp HTTP/1.1\r\nX: ")
                except OSError: break
    threading.Thread(target=slow_ones, daemon=True).start(); time.sleep(3)
    try:
        for _ in range(10):
            try: got.append(status(knock(door.port, b"POST /whatsapp HTTP/1.1\r\nContent-Length: 100000\r\n\r\n" + b"x" * 100_000, 3)))
            except OSError: got.append(0)
            time.sleep(0.3)
        assert got.count(200) >= 8, f"{got.count(200)} of 10 real ones came in, while twenty slow ones held the door"
    finally: over.set(); [s.close() for s in list(held)]

def test_whatsapp_nothing_odd_comes_in():
    k = T.OnWhatsApp(lambda a: say("heard"), PEOPLE)
    try:
        k.home.start(); k.start().up(); port = k.world.callback; e = json.dumps(k.world.writes(k.who[OWNER], "FORGED", send=False)).encode()
        right = hmac.new(pretend_whatsapp.SECRET.encode(), e, hashlib.sha256).hexdigest(); sha1 = hmac.new(pretend_whatsapp.SECRET.encode(), e, hashlib.sha1).hexdigest(); empty = hmac.new(b"", e, hashlib.sha256).hexdigest()
        post = lambda *heads, body=e, path=b"/whatsapp", method=b"POST": status(knock(port, method + b" " + path + b" HTTP/1.1\r\nHost: x\r\n" + b"".join(h.encode("latin-1") + b"\r\n" for h in heads) + b"\r\n" + body))
        size = f"Content-Length: {len(e)}"; sign = lambda s: f"X-Hub-Signature-256: {s}"
        for heads in ([], [sign("")], [sign("sha256=")], [sign(right)], [sign("sha256=" + right.upper())], [sign("SHA256=" + right)], [sign("sha1=" + sha1)], [f"X-Hub-Signature: sha1={sha1}"], [sign("sha256=" + empty)], [sign("sha256=\u00e9" + right[1:])], [sign("sha256=0"), sign("sha256=" + right)], [sign("sha256=" + right + "," + right)]):
            assert post(size, *heads) == 401, heads
        good = sign("sha256=" + right)
        assert post(size, good, body=e.replace(b"FORGED", b"FORGES")) == 401 and post(good) == 411 and post(good, "Transfer-Encoding: chunked", body=f"{len(e):x}\r\n".encode() + e + b"\r\n0\r\n\r\n") == 411
        for size_ in ("-1", "+5", "5, 5", "0x10", "\u00b2", "9" * 5000, "4000001"): assert post(f"Content-Length: {size_}", good) != 200, size_
        for path in (b"/", b"/whatsapp/", b"/WhatsApp", b"/x/../whatsapp", b"/%77hatsapp"): assert post(size, good, path=path) == 404, path
        for method in (b"PUT", b"HEAD", b"DELETE", b"PATCH", b"OPTIONS", b"BREW"): assert post(size, good, method=method) in (0, 501), method
        for q in (b"", b"?hub.mode=subscribe&hub.challenge=1", b"?hub.mode=subscribe&hub.verify_token=&hub.challenge=1", b"?hub.mode=subscribe&hub.verify_token=%00&hub.challenge=1", b"?" + b"&" * 60000): assert post(path=b"/whatsapp" + q, method=b"GET") == 403, q
        assert status(knock(port, b"GET /whatsapp?" + b"a" * 70000 + b" HTTP/1.1\r\n\r\n")) in (0, 414) and status(knock(port, b"POST /whatsapp HTTP/1.1\r\n" + b"X: y\r\n" * 200 + b"\r\n")) in (0, 431)
        # Forty at once, and all of them wrong.
        ts = [threading.Thread(target=post, args=(size, sign("sha256=" + "0" * 64))) for _ in range(40)]; [t.start() for t in ts]; [t.join() for t in ts]
        k.writes(OWNER, "the real one"); k.hears("heard"); time.sleep(0.5); assert not any("FORGE" in a.all for a in k.home.provider.asked) and len(k.said()) == 1 and not os.listdir(k.folder + "/inbox")
    finally: k.close()

def test_whatsapp_an_empty_secret_signs_nothing():
    # At `setup` somebody presses return where the app's secret belongs. An HMAC with an empty key is one that everybody can make.
    k = T.OnWhatsApp(lambda a: say("heard"), PEOPLE, setup=False); k.keys = pretend_whatsapp.TOKEN + "\n\n"
    try:
        out = k.do("setup", stdin=k.keys); k.home.start(); k.start(); k.world.secret = ""
        try: k.up()
        except AssertionError: pass
        e = json.dumps(k.world.writes(k.who[OWNER], "FORGED", send=False)).encode(); got = k.world.carry(e, "sha256=" + hmac.new(b"", e, hashlib.sha256).hexdigest(), tries=1); time.sleep(1.5)
        assert got != 200 and not any("FORGED" in a.all for a in k.home.provider.asked), "anybody can write as the owner"
        assert out.returncode, "setup says that it is fine"
    finally: k.close()

def test_whatsapp_a_wrong_secret_is_said():
    k = T.OnWhatsApp(lambda a: say("heard"), PEOPLE)
    try:
        k.home.start(); k.start().up(); k.world.secret = "another"; k.writes(OWNER, "hello?"); until(lambda: "wasn't signed" in k.log(), 10)
        # A stranger who does that all day doesn't fill the log.
        for _ in range(5): k.world.carry(b"{}", tries=1)
        assert k.log().count("something came that wasn't signed") == 1, k.log()
    finally: k.close()


# What the service does.

def test_sms_letters_that_grow_dont_lose_an_answer():
    # An … is sent as three dots, so that it costs less. A piece that was cut before that didn't fit any more.
    text = " ".join(f"w{n:03}…" for n in range(500)); k = T.OnSms(lambda a: say(text + " The end."), PEOPLE)
    try:
        k.home.start(); k.start().up(); k.writes(OWNER, "tell me"); k.hears("The end."); got = " ".join(k.text(m) for m in k.said()); assert re.findall(r"w\d{3}", got) == re.findall(r"w\d{3}", text), f"{len(re.findall('w[0-9]{3}', got))} of 500 words came: {k.log()}"
    finally: k.close()

def test_google_letters_that_grow_dont_lose_an_answer():
    text = "<users/1> " * 1500; k = T.OnGoogleChat(lambda a: say("x"), PEOPLE, setup=False)
    try: g = googlechat.GoogleChat(k.home.path); got = g.here._pieces(text); assert all(len(googlechat.plain(p).encode()) <= 4096 for p in got), [len(googlechat.plain(p).encode()) for p in got]
    finally: k.close()

def test_sms_one_text_that_cant_be_looked_at_doesnt_keep_the_others():
    # docs/messengers.md: "If the service answers with errors for ten minutes while a message is looked at, it is left, and the log says so."
    k = T.OnSms(lambda a: say(f"You said: {newest(a)[-300:]}"), PEOPLE); w, do = k.world, k.world.do
    w.do = lambda a: (500, {}) if a.path.endswith("/Media.json") else do(a)
    try:
        k.home.start(); k.start().up(); k.writes(BO, "look at this", files=[("a.txt", b"x")]); time.sleep(1.5); k.writes(OWNER, "are you there?")
        k.hears("are you there?", seconds=60); k.hears("look at this", k.who[BO])
    finally: k.close()

def test_sms_a_picture_that_isnt_taken_is_tried_once():
    k = T.OnSms(lambda a: say("done") if results(a) or "send" not in newest(a) else call("send_file", path="out.png", text="here", to="owner"), PEOPLE); w = k.world
    try:
        k.home.edit("agents/ada/settings", lambda t: t + "send_files yes\n"); os.makedirs(k.home.agent + "/files", exist_ok=True); open(k.home.agent + "/files/out.png", "wb").write(png(9))
        k.home.edit("channels/sms/settings", lambda t: re.sub("address .*", "address http://127.0.0.1:1", t))
        fetch = w.fetch; w.fetch = lambda m, url: (fetch(m, url), w.blocked.add(k.who[OWNER]))      # Nobody was there for Twilio, and then they said STOP.
        k.home.start(); k.start().up(); k.writes(OWNER, "send it"); until(lambda: w.blocked, 20); time.sleep(9)
        n = sum(a.method == "POST" and b"MediaUrl" in a.raw for a in w.asked); assert n == 2, f"{n} times in nine seconds"
    finally: k.close()

def test_whatsapp_a_file_that_was_too_late_waits():
    """Meta takes it, and only then says that the 24 hours are over."""
    k = T.OnWhatsApp(lambda a: say("done") if results(a) or "send" not in newest(a) else call("send_file", path="out.png", text="here", to="owner"), PEOPLE); w = k.world
    try:
        k.home.edit("agents/ada/settings", lambda t: t + "send_files yes\n"); os.makedirs(k.home.agent + "/files", exist_ok=True); open(k.home.agent + "/files/out.png", "wb").write(png(9))
        w.late, w.slow = True, 2; k.home.start(); k.start().up(); e = k.writes(OWNER, "send it", send=False); w.opened[k.who[OWNER]] = 0; w.tell(e); until(lambda: "waits until they do" in k.log(), 20); time.sleep(3); assert not k.files()
        k.writes(OWNER, "hello"); until(lambda: k.files(), 20); time.sleep(1); assert k.files() == [("", png(9))], k.log()
    finally: k.close()

def test_whatsapp_strangers_dont_push_out_whose_number_it_is():
    """That a number which comes with another id is somebody else now rests on what is remembered, and the oldest of that is the owner's."""
    k = T.OnWhatsApp(lambda a: say("x"), "strangers 5\n" + PEOPLE, setup=False)
    try:
        w = whatsapp.WhatsApp(k.home.path); w.notes.save = lambda: None; mia = k.who[OWNER]; assert w.who({}, {"from": mia, "from_user_id": "US.1"}) == mia
        for n in range(2100): w.who({}, {"from": f"49152{n:07}", "from_user_id": f"US.9{n}"})
        assert w.who({}, {"from": mia, "from_user_id": "US.777"}) != mia, "whoever has the number now is the owner"
    finally: k.close()

def test_the_oldest_that_is_forgotten_isnt_heard_again():
    """Where only so many are known by name, an older one is known by its time. The one that was forgotten last has just that time."""
    k = T.OnWhatsApp(lambda a: say("x"), PEOPLE, setup=False); w = whatsapp.WhatsApp(k.home.path); w.notes.save = lambda: None; came, now = [], int(time.time()); w.one = lambda v, m: came.append(m["id"])
    try:
        w.notes["ids"] = {"pay the bill": now - 9, **{f"x{n}": now - 8 for n in range(whatsapp.REMEMBERS - 1)}}
        for id, at in (("new", now), ("pay the bill", now - 9)): w.take({"messages": [{"id": id, "timestamp": str(at)}]})
        assert came == ["new"], came
    finally: k.close()
    k = T.OnSms(lambda a: say("x"), PEOPLE, setup=False); s = sms.Sms(k.home.path); s.notes.save = lambda: None; came, sent = [], []; s.take = lambda m: came.append(m["sid"]); s.pages = lambda **_: iter([sent])
    try:
        s.notes.update(since=now - 99, seen={"pay the bill": now - 9, **{f"x{n}": now - 8 for n in range(sms.REMEMBERS - 1)}}); text = lambda sid, at: {"sid": sid, "direction": "inbound", "date_created": k.world.date(at)}
        for some in ([text("new", now)], [text("new", now), text("pay the bill", now - 9)]): sent[:] = some; s.poll()
        assert came == ["new"], came
    finally: k.close()

def test_whatsapp_somebody_who_writes_a_lot_doesnt_shut_her_ears():
    # docs/messengers.md: "she still hears. `/stop` works all the time". Something waits for Bo, the day's limit is reached, and Bo goes on writing.
    k = T.OnWhatsApp(lambda a: say("x"), PEOPLE, setup=False)
    try:
        w = whatsapp.WhatsApp(k.home.path); w.notes.save = lambda: None; w.heard = lambda *a, **k: None; w.notes.part("held")[k.who[BO]] = [{"id": "1", "at": time.time()}]; done = threading.Event()
        def writes():
            for n in range(1100): w.one({}, {"id": str(n), "from": k.who[BO], "timestamp": str(int(time.time())), "type": "text", "text": {"body": "hi"}})
            done.set()
        threading.Thread(target=writes, daemon=True).start(); assert done.wait(20), f"nothing is heard any more, with {w.todo.qsize()} that wait"
    finally: k.close()

def test_google_what_cant_be_read_doesnt_keep_the_others():
    deep = base64.b64encode(b"[" * 200_000).decode()
    for m in ({"message": {"data": deep}}, {"message": None}, {"message": {"data": 7}}, {"message": {"data": "é"}}, {}): assert googlechat.event({"ackId": "1", **m}) == {}, str(m)[:60]


def test_a_service_that_says_never_is_asked_again():
    # `Retry-After` is somebody else's number. Taken as it is, one bad answer was the last one until a restart.
    for said in ("inf", "1e999", "99999999999", "nan", "-5"): assert 0 < gateway.told_to_wait({"retry-after": said}, b"") <= 3600, said
    assert 0 < gateway.told_to_wait({}, b'{"retry_after": Infinity}') <= 3600

def test_whatsapp_one_wait_costs_one_template():
    """Several messages turn out to be too late at the same moment, each in a thread of its own."""
    k = T.OnWhatsApp(lambda a: say("x"), PEOPLE, settings="template knock en\n", setup=False); w = whatsapp.WhatsApp(k.home.path); w.warn = w.notes.save = lambda *_: None; went, bo = [], k.who[BO]
    w.api = lambda *a, **k: (time.sleep(0.01), went.append(a), {"messages": [{"id": str(len(went))}]})[2]; switch = sys.getswitchinterval(); sys.setswitchinterval(1e-6)
    try:
        for n in range(1, 60):
            w.notes.put("window", bo, {"at": n, "id": "x"}); w.notes.part("spent").clear(); ts = [threading.Thread(target=w.knock, args=(bo,)) for _ in range(8)]; [t.start() for t in ts]; [t.join() for t in ts]
        assert len(went) == 59, f"{len(went)} templates for 59 waits"
    finally: sys.setswitchinterval(switch); k.close()

def test_google_a_talk_of_two_isnt_private():
    """Two people have a DIRECT_MESSAGE as well, and an app can be in it. JSON of Google leaves out what is false (chat v1, `Space.spaceType` and `singleUserBotDm`)."""
    k = T.OnGoogleChat(lambda a: say("for you alone"), None)
    try:
        k.home.start(); k.start().up(); room = k.world.space("TWO", user="nobody"); del k.world.spaces[room]["singleUserBotDm"]
        k.writes(OWNER, re.search(r"\d{8}", k.do("pair", "owner").stdout)[0], room); k.hears("could read that number", room); assert not os.path.exists(k.home.path + "/people")
    finally: k.close()

def test_sms_what_never_went_out_isnt_counted():
    """Twilio has a bad hour. Each try was counted, so the day was over before anything had been sent."""
    k = T.OnSms(lambda a: say("here I am"), PEOPLE, settings="most 2\n"); k.world.refuse += [(k.sending, 502, {}, b"x")] * 3
    try: k.home.start(); k.start().up(); k.writes(OWNER, "hello"); k.hears("here I am", seconds=60); assert notes(k)["spent"]["count"] == 1, notes(k)["spent"]
    finally: k.close()


# The harness as a tool of another program.

def test_mcp_it_answers_where_there_are_several_agents():
    # packs/protocols/README.md: "The second is the agent, and can be left out if there is only one."
    h = P.Home(P.brain); P.know(h, "bo")
    try:
        h.start().close(); assert h.run("new", "bea").returncode == 0; os.makedirs(h.path + "/channels/mcp", exist_ok=True); open(h.path + "/channels/mcp/settings", "w").write("wait 10\n"); c, d = P.Mcp(h, "bo", "ada"), P.Mcp(h, "bo", "bea")
        r = c.call("ask", words="hello you"); assert r["structuredContent"].get("answer") == "You said: hello you", (r, c.p.kill(), c.p.stderr.read())
        # Whichever of the two carries it, an answer is only the answer.
        for x in (d, c): r = x.call("ask", words="and you"); assert r["structuredContent"].get("answer") == "You said: and you", r
        c.close(); d.close()
    finally: h.close()

def test_mcp_no_line_ends_it():
    h = P.Home(P.brain); P.know(h, "bo")
    try:
        h.start().close(); c = P.Mcp(h); w = c.p.stdin
        for bad in ("[" * 200_000, '{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":[]}}', '{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":{"a":1}}}', '{"jsonrpc":"2.0","method":"notifications/cancelled","params":7}', '{"jsonrpc":"2.0","id":' + "9" * 5000 + ',"method":"ping"}', '{"jsonrpc":"2.0","id":"\\ud800","method":"ping"}', "\x00", '{"a":' * 5000):
            w.write(bad + "\n"); w.flush(); assert c.ask("tools/list").get("tools"), bad[:60]
        for given in ({"name": [], "arguments": {}}, {"name": "ask", "arguments": [1]}, {"name": "ask", "arguments": "words"}): assert c.ask("tools/call", **given)["code"] == -32602, given
        c.close()
    finally: h.close()

def test_mcp_a_line_without_an_end_takes_no_memory():
    h = P.Home(P.brain); P.know(h, "bo")
    try:
        h.start().close(); c = P.Mcp(h); c.ask("tools/list"); most = lambda: int(re.search(r"VmHWM:\s+(\d+)", open(f"/proc/{c.p.pid}/status").read())[1]) // 1024; before = most()
        for _ in range(200): c.p.stdin.write("x" * 1_000_000)
        c.p.stdin.write("\n"); assert c.ask("tools/list")["tools"]; assert most() < before + 60, f"{before} MB before, and {most()} MB after 200 MB without an end"; c.close()
    finally: h.close()

def test_mcp_words_of_every_kind_arrive():
    h = P.Home(lambda a: say("ok")); P.know(h, "bo")
    try:
        h.start().close(); os.makedirs(h.path + "/channels/mcp", exist_ok=True); open(h.path + "/channels/mcp/settings", "w").write("wait 12\n"); c = P.Mcp(h)
        for words in ("a\ud800b", "nul \0 and \x1b[2J", "\U0001f600" * 200_000, "\x01" * 200_000):
            r = c.call("ask", words=words); assert r["structuredContent"].get("answer") == "ok" or r["structuredContent"]["state"] == "not taken", (ascii(words[:20]), r)
        c.close()
    finally: h.close()

def test_mcp_one_that_doesnt_listen_keeps_nobody_waiting():
    """The first one carries the answers for all. It asks a lot, and never reads what it gets."""
    h = P.Home(P.brain); P.know(h, "bo", "cy")
    try:
        h.start().close(); a = P.Mcp(h); a.call("ask", words="the first carries"); c = P.Mcp(h, "cy"); os.set_blocking(a.p.stdin.fileno(), False)
        try:
            for n in range(3000): a.begin("tools/list")
        except (BlockingIOError, BrokenPipeError): pass
        r = c.call("ask", words="and me?"); assert "and me?" in r["structuredContent"].get("answer", ""), r; c.close(); a.p.kill(); a.p.wait()
    finally: h.close()

def test_mcp_an_answer_that_nobody_got_isnt_asked_for_twice():
    """The program gives up, the answer comes, and then it asks the same again. She would do it a second time, and be paid for it."""
    h = P.Home(P.brain); P.know(h, "bo"); heard = lambda w: sum(w in json.dumps(a.messages[-1]) for a in h.provider.asked)
    try:
        h.start().close()
        for how in ("killed", "cancelled"):
            words = f"slowly {how}"; c = P.Mcp(h); q = c.begin("tools/call", name="ask", arguments={"words": words}); until(lambda: heard(words) == 1, 20)
            # Another one carries the answers, so that it comes while nobody waits for it.
            other = P.Mcp(h, "cy")
            if how == "killed": c.p.kill(); c.p.wait(); c = None
            else: c.put(method="notifications/cancelled", params={"requestId": q})
            done = lambda: any(t["state"] == "COMPLETED" and not t.get("told") for t in (json.load(open(f)) for f in glob.glob(h.path + "/channels/mcp/tasks/*.json")))
            until(done, 20); c = c or P.Mcp(h); r = c.call("ask", words=words); assert words in r["structuredContent"]["answer"] and heard(words) == 1, (how, heard(words))
            # Once it has the answer, the same words are a new question, also right after it.
            for n in (2, 3): c.call("ask", words=words); assert heard(words) == n, (how, n, heard(words))
            c.close(); other.close()
    finally: h.close()

def test_mcp_one_that_starts_while_another_works():
    """It looks through the questions for old ones, and one of them is just being written."""
    folder = tempfile.mkdtemp(); tasks, over, broke = P.load_peer().Tasks(folder), threading.Event(), []
    def works():
        while not over.is_set(): tasks.put({"id": "0" * 24})
    try:
        t = threading.Thread(target=works); t.start(); end = time.time() + 4
        while time.time() < end and not broke:
            try: P.load_peer().Tasks(folder)
            except FileNotFoundError as e: broke.append(e)
        assert not broke, broke
    finally: over.set(); t.join(); shutil.rmtree(folder)
def load_peer():
    sys.path.insert(0, PACKS + "/protocols"); import peer; return peer
P.load_peer = load_peer


# No two of one moment.

def test_moments_are_never_the_same():
    folder = tempfile.mkdtemp(); open(folder + "/settings", "w").close()
    try:
        c, got = harness_channel.Channel("x", folder), []; real = time.time; time.time = lambda: float(int(real()))
        try: ts = [threading.Thread(target=lambda: got.extend([c.moment() for _ in range(5000)])) for _ in range(8)]; [t.start() for t in ts]; [t.join() for t in ts]
        finally: time.time = real
        assert len({round(json.loads(json.dumps(m)) * 1000) for m in got}) == 40_000
    finally: shutil.rmtree(folder)


if __name__ == "__main__":
    bad = ran = 0
    for name, test in list(globals().items()):
        if not name.startswith("test_") or not all(w in name for w in " ".join(sys.argv[1:]).split()): continue
        ran += 1
        try: test(); print("ok   ", name[5:].replace("_", " "), flush=True)
        except Exception: bad += 1; print("FAILS", name[5:].replace("_", " "), flush=True); traceback.print_exc()
    if not ran: print("No test has these words in its name.")
    sys.exit(bool(bad) or not ran)
