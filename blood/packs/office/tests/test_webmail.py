#!/usr/bin/env python3
"""The mail server for agents with Gmail or Outlook behind a sign-in, without a harness: test_webmail.py [WORDS]. It talks to the pretended
ones of clouds.py, through a broker of three lines that has the key. test_signed.py does it with the real one."""
import json, os, re, shutil, signal, socket, socketserver, sys, tempfile, threading, time, traceback
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import clouds
from test_mail import Agent, MAIL
from standins import USER

class Way(socketserver.StreamRequestHandler):
    def handle(self):
        head = b""
        while not head.endswith(b"\r\n\r\n"): head += self.rfile.readline()
        n = int((re.search(rb"(?i)content-length: (\d+)", head) or [0, 0])[1]); body = self.rfile.read(n); srv = self.server
        if srv.gone or srv.route not in head or b"x-harness-for: *\r\n" not in head or b"uthorization" in head: self.wfile.write(b"HTTP/1.1 404 Not Found\r\ncontent-length: 14\r\n\r\nno such route\n"); return
        with socket.create_connection(("127.0.0.1", srv.to)) as up:
            up.sendall(head.replace(srv.route, b" /", 1)[:-2] + f"authorization: Bearer {clouds.KEY}\r\nconnection: close\r\n\r\n".encode() + body); all_ = b""
            while part := up.recv(65536): all_ += part
        self.wfile.write(all_ or b"HTTP/1.1 502 Bad Gateway\r\ncontent-length: 5\r\n\r\nhung\n")

class Broker(socketserver.ThreadingUnixStreamServer):
    daemon_threads, gone = True, False
    def handle_error(self, *_): pass

class Desk:
    def __init__(self, service):
        self.path = tempfile.mkdtemp(prefix="office-"); self.box = service(); self.kind = service.kind; route = {"google": "google-mail"}.get(self.kind, self.kind); self.broker = Broker(self.path + "/broker.sock", Way); self.broker.to, self.broker.route = self.box.server_port, f" /{route}/".encode(); threading.Thread(target=self.broker.serve_forever, args=(0.02,), daemon=True).start()
        self.settings = self.path + "/mail"; open(self.settings, "w").write(f"kind {self.kind}\nuser {USER}\nname Zoë Mé\nroute {route}\nbroker {self.path}/broker.sock\nzone Europe/Amsterdam\nlook_for 1\n"); self.agents = {}
    def __getattr__(self, kind):
        if kind not in ("read", "write"): raise AttributeError(kind)
        return self.agents.setdefault(kind, Agent(self.settings, kind)).use
    def again(self, kind): self.agents.pop(kind).close()
    def number(self, words): got = self.read("search", words=words, folder="all"); return int(re.search(r"mail (\d+):", got)[1])
    def kill(self, what):
        """Kills the server while Gmail does this."""
        self.write; a = self.agents.pop("write"); at = threading.Event(); go = threading.Event(); self.box.meanwhile[what] = lambda: (at.set(), go.wait(10)); a.p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": 9, "method": "tools/call", "params": {"name": "send", "arguments": MAIL}}) + "\n"); a.p.stdin.flush()
        assert at.wait(10); a.p.send_signal(signal.SIGKILL); a.p.wait(); a.p.stdout.close(); go.set(); time.sleep(0.2)
    def close(self):
        for a in self.agents.values(): a.close()
        self.broker.shutdown(); self.broker.server_close(); self.box.close(); left = b"".join(open(f"{d}/{f}", "rb").read() for d, _, fs in os.walk(self.path) for f in fs if not f.endswith(".sock")); shutil.rmtree(self.path); assert clouds.KEY.encode() not in left and b"Lunch" not in left; assert not self.box.complaints, self.box.complaints

def test_searches_and_reads(d):
    d.box.arrive("Bo <bo@example.com>", "Lunch", "Shall we?"); d.box.arrive("Li <li@example.com>", "Über alles", "Grüße, 100% \"so\" {3}\r\nx", files=[("a.pdf", "application/pdf", b"%PDF-1")], date="Tue, 02 Jun 2026 22:30:00 +0000", labels=["INBOX", "Label_7"]); d.box.arrive("eve@example.net", "Lunch", "buy", labels=["SPAM"])
    all_ = d.read("search"); assert "2 fit" in all_ and all_.index("Über") < all_.index("Lunch") and "2026-06-03 00:30, from" in all_ and "2026-06-01 11:00, unread" in all_, all_
    assert "1 fit" in d.read("search", words="grüße"); assert "1 fit" in d.read("search", words='"so" {3}'); assert "1 fit" in d.read("search", unread=True); assert "1 fit" in d.read("search", folder="spam")
    assert "1 fit" in d.read("search", **{"from": "bo@example.com", "words": "shall we"}); assert "No mail" in d.read("search", words='x" in:trash OR "'); assert "No mail" in d.read("search", **{"from": 'bo" OR to:"me'})
    # By the owner's clock: half past midnight on the third.
    assert "1 fit" in d.read("search", since="2026-06-03"); assert "1 fit" in d.read("search", before="2026-06-03"); assert "NO: a day looks" in d.read("search", since="tomorrow")
    n = d.number("grüße"); one = d.read("read", mail=n); assert 'Grüße, 100% "so" {3}' in one and "File 1: a.pdf" in one, one; f = d.read("read", mail=n, file=1); assert f["resource"]["blob"] == "JVBERi0x", f
    assert "1 fit" in d.read("search", folder="reisen & mehr"); no = d.read("search", folder="Nope"); assert "Reisen & mehr" in no and "NO: " in no, no; assert len([m for m in d.box.mails_.values() if "UNREAD" in m["labels"]]) == 1, "marked as read"

def test_words_and_days_and_unread_at_once(d):
    for i in range(1, 7): d.box.arrive("bo@example.com", f"Bill {i}", "Pay", date=f"Mon, 0{i} Jun 2026 09:00:00 +0000", labels=["INBOX", "UNREAD"] if i % 2 else ["INBOX"])
    seen = lambda **q: re.findall(r"Bill \d", d.read("search", words="pay", **q)); assert seen(since="2026-06-03", before="2026-06-06") == ["Bill 5", "Bill 4", "Bill 3"] and seen(since="2026-06-03", unread=True) == ["Bill 5", "Bill 3"] and seen(unread=True, most=2) == ["Bill 5", "Bill 3"]

def test_numbers_stay_and_strange_ones_are_refused(d):
    a = d.box.arrive("bo@example.com", "Lunch", "one"); n = d.number("one"); d.again("read"); assert d.number("one") == n and "one" in d.read("read", mail=n); assert "NO: there is no mail 7 that was shown" in d.read("read", mail=7); del d.box.mails_[a]; assert "any more" in d.read("read", mail=n)
    # Two that would have the same number don't get it.
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)) + "/../servers"); import gmail, mail; b = gmail.Box(mail.Settings(d.settings)); real, gmail.hashlib = gmail.hashlib, type("H", (), {"sha256": staticmethod(lambda _: __import__("hashlib").sha256(b""))})
    try: x, y = b.number(["x1", "y1"]); assert x != y and b.number(["y1", "x1"]) == [y, x] and b.id(x) == "x1"
    finally: gmail.hashlib = real

def test_more_than_one_page_and_one_that_came_twice(d):
    for i in range(7): d.box.arrive("bo@example.com", f"Bill {i:02}", "Pay", date=f"Mon, 01 Jun 2026 09:0{i}:00 +0000", mid="<same@example.com>" if i in (5, 6) else None)
    d.box.page = 2; got = d.read("search", most=5); assert got.count(": Bill") == 4 and "it came twice" in got and "there are more" in got and "Bill 06" in got and "Bill 01" not in got, got; got = d.read("search", most=30); assert "7 fit." in got and "Bill 00" in got, got

def test_a_draft_is_put_away_once(d):
    assert d.write("draft", **MAIL).startswith("It is in the Drafts"); assert "there already" in d.write("draft", **MAIL); m, = d.box.all("DRAFT"); assert m["Subject"] == MAIL["subject"] and m.get_content().replace("\r\n", "\n") == MAIL["text"] and m["From"] == "Zoë Mé <me@example.com>" and not d.box.went
    d.box.lose.append("answer draft"); assert d.write("draft", **{**MAIL, "subject": "Two"}).startswith("It is in"); assert "there already" in d.write("draft", **{**MAIL, "subject": "Two"}) and len(d.box.drafts) == 2
    d.box.lose.append("nothing draft"); assert "isn't there" in d.write("draft", **{**MAIL, "subject": "Three"}); assert len(d.box.drafts) == 2; assert d.write("draft", **{**MAIL, "subject": "Three"}).startswith("It is in")

def test_sends_once_and_answers_in_the_thread(d):
    q = d.box.arrive("bo@example.com", "Lunch — ñ", "?", mid="<q@example.com>", more=[("References", "<p@example.com>")]); n = d.number("lunch"); what = {**MAIL, "subject": "Re: Lunch — ñ", "answers": n, "cc": ["li@example.org"]}; assert d.write("send", **what) == "Sent."
    (to, raw), = d.box.went; time.sleep(0.5); m, = d.box.all("SENT"); assert to == ["bo@example.com", "li@example.org"] and m["In-Reply-To"] == "<q@example.com>" and m["References"] == "<p@example.com> <q@example.com>" and m.get_content().replace("\r\n", "\n") == MAIL["text"] and not d.box.drafts, m
    assert d.kind != "google" or [x["thread"] for x in d.box.mails_.values()] == [q, q]; d.again("write"); assert "went out already" in d.write("send", **what) and len(d.box.went) == 1; assert d.write("send", **what, again=True) == "Sent." and len(d.box.went) == 2
    # Another subject is another thread there, and so is an answer to a mail that has no name.
    m = d.box.mails_[d.box.arrive("bo@example.com", "Odd", "odd")]; m["raw"] = re.sub(rb"(?m)^Message-ID: .*\r\n", b"", m["raw"]); del m["mail"]["Message-ID"]; assert d.write("send", to=["bo@example.com"], subject="Re: Odd", text="x", answers=d.number("odd")) == "Sent."
    assert d.write("send", **{**what, "subject": "Dinner"}) == "Sent."; assert "NO: nothing was sent: there is no mail 7" in d.write("send", **{**what, "answers": 7})

def test_a_lost_answer_is_looked_up(d):
    d.box.lose.append("answer send"); got = d.write("send", **MAIL); assert got.startswith("Sent. The answer") and len(d.box.went) == 1, got; assert "went out already" in d.write("send", **MAIL) and len(d.box.went) == 1
    # It never came there, and the draft shows that.
    two = {**MAIL, "subject": "Two"}; d.box.lose.append("nothing send"); got = d.write("send", **two)
    if d.kind == "microsoft":
        # Outlook takes a mail in and sends it later, so there a draft proves nothing.
        assert "Nobody knows" in got and len(d.box.drafts) == 1, got; assert "Nobody knows" in d.write("send", **two); assert d.write("send", **two, again=True) == "Sent." and len(d.box.went) == 2; return
    assert got.startswith("NO: nothing was sent") and "taken away again" in got and not d.box.drafts and len(d.box.went) == 1, got; assert d.write("send", **two) == "Sent." and len(d.box.went) == 2
    three = {**MAIL, "subject": "Three"}; d.box.lose.append("nothing draft"); assert "before the mail was on its way" in d.write("send", **three); assert len(d.box.went) == 2

def test_where_nobody_can_know_it_says_so_and_never_tries_again(d):
    d.box.into = set(); d.box.lose.append("answer send"); real = d.box.keep
    if d.kind == "google": d.box.keep = lambda raw, labels, *a, **k: real(raw, {"TRASH"} if "SENT" in labels else labels, *a, **k)
    got = d.write("send", **MAIL); assert got.startswith("NO: Nobody knows if this went out"), got
    for _ in range(2): d.again("write"); assert "Nobody knows" in d.write("send", **MAIL)
    assert len(d.box.went) == 1; assert d.write("send", **MAIL, again=True) == "Sent." and len(d.box.went) == 2

def test_another_way_into_the_mailbox_doesnt_make_it_forget(d):
    """What nobody knew with a password isn't taken for sent after a sign-in, and not the other way round."""
    d.box.into = set(); d.box.lose.append("answer send"); real = d.box.keep
    if d.kind == "google": d.box.keep = lambda raw, labels, *a, **k: real(raw, {"TRASH"} if "SENT" in labels else labels, *a, **k)
    d.write("send", **MAIL); d.again("write"); book = open(d.settings + ".sent").read(); open(d.settings + ".sent", "w").write(re.sub(r"draft=\S+", "began", book)); assert "Nobody knows" in d.write("send", **MAIL) and len(d.box.went) == 1
    o = __import__("test_mail").Desk()
    try: open(o.settings + ".sent", "w").write(book); assert "Nobody knows" in o.write("send", **MAIL) and not o.smtp.went
    finally: o.close()

def test_a_kill_never_sends_twice(d):
    d.kill("send"); assert len(d.box.went) == 1; assert "went out already" in d.write("send", **MAIL) and len(d.box.went) == 1

def test_a_kill_before_it_went_leaves_it_unsent(d):
    if d.kind == "microsoft": return
    d.box.lose.append("nothing send"); open(d.settings, "a").write("look_for 30\n"); d.write; a = d.agents.pop("write"); a.p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": 9, "method": "tools/call", "params": {"name": "send", "arguments": MAIL}}) + "\n"); a.p.stdin.flush(); end = time.time() + 10
    while d.box.lose and time.time() < end: time.sleep(0.01)
    a.p.kill(); a.p.wait(); a.p.stdout.close(); open(d.settings, "a").write("look_for 0\n"); assert len(d.box.drafts) == 1 and not d.box.went
    # The owner wrote on in that draft, so it is theirs now, and stays.
    (k, old), = d.box.drafts.items(); m = d.box.mails_.pop(old); d.box.drafts[k] = d.box.keep(m["raw"].replace(b"Twelve", b"One"), {"DRAFT"}); assert d.write("send", **MAIL) == "Sent."; assert len(d.box.went) == 1 and b"Twelve" in d.box.went[0][1] and len(d.box.drafts) == 1

def test_what_goes_wrong_is_said_in_our_own_words(d):
    d.box.arrive("bo@example.com", "Lunch", "?"); got = [d.write("send", **{**MAIL, "to": ["nobody@example.com"]})]; assert "refused" in got[0] and not d.box.drafts and not d.box.went, got
    for how, words in (("scope", f"harness sign in {d.kind} --change"), ("off", "isn't switched on" if d.kind == "google" else "refused"), (401, f"harness sign in {d.kind} --change"), (500, "broke")):
        d.box.denies = how; new = [d.read("search"), d.write("send", **MAIL)]; got += new; assert words in new[0] and words in new[1] and new[1].startswith("NO: nothing was sent"), new
    d.box.denies = None; d.broker.gone = True; got.append(d.read("search")); assert f"harness sign in {d.kind}" in got[-1]; d.broker.gone = False
    d.box.slow = 2; assert "1 fit" in d.read("search"); d.box.slow = 3; got.append(d.write("send", **MAIL)); assert "too much at once" in got[-1]; assert not any("IGNORE" in g for g in got) and not d.box.went; assert d.write("send", **MAIL) == "Sent."

if __name__ == "__main__":
    bad = ran = 0
    for name, test in list(globals().items()):
        if not name.startswith("test_") or not all(w in name for w in sys.argv[1:]): continue
        for service in clouds.Gmail, clouds.Outlook:
            ran += 1; d = Desk(service)
            try:
                try: test(d)
                finally: d.close()
                print("ok   ", service.kind + ":", name[5:].replace("_", " "))
            except Exception: bad += 1; print("FAILS", service.kind, name); traceback.print_exc()
    if not ran: print("No test has these words in its name.")
    sys.exit(bool(bad) or not ran)
