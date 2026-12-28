#!/usr/bin/env python3
"""The mail server for agents alone, without a harness: test_mail.py [WORDS]. It talks to the pretend servers of
standins.py, and to a real one where OFFICE_REAL says where that is (see real.py)."""
import json, os, re, socket, subprocess, sys, tempfile, shutil, traceback
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import standins
from standins import USER, PASSWORD
SERVER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../servers/mail.py")

class Agent:
    """Someone who uses the server as a harness does."""
    def __init__(self, settings, kind): self.p = subprocess.Popen([sys.executable, "-B", SERVER, settings, kind], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env={"PATH": os.environ["PATH"]}); self.n = 0; self.ask("initialize", protocolVersion="2025-06-18")
    def ask(self, method, **params):
        self.n += 1; self.p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params}) + "\n"); self.p.stdin.flush()
        r = json.loads(self.p.stdout.readline()); assert r["id"] == self.n; return r["result"]
    def use(self, tool, **args):
        r = self.ask("tools/call", name=tool, arguments=args); c = r["content"][0]
        return ("NO: " if r.get("isError") else "") + c["text"] if c["type"] == "text" else c
    def close(self): self.p.stdin.close(); self.p.wait(); self.p.stdout.close()

class Desk:
    """A mailbox with both servers before it, and an agent at each."""
    def __init__(self, tls=False, keeps=False, more=""):
        self.path = tempfile.mkdtemp(prefix="office-"); self.box = standins.Mailbox(); c = None
        if tls: c, ca = standins.certificate(self.path); more += f"ca_file {ca}\n"
        self.imap, self.smtp = standins.Server(standins.Imap, self.box, c), standins.smtp(self.box, c, keeps); host = "localhost" if tls else "127.0.0.1"
        open(self.path + "/password", "w").write(PASSWORD + "\n"); os.chmod(self.path + "/password", 0o600)
        self.settings = self.path + "/mail"
        open(self.settings, "w").write(f"user {USER}\nname Zoë Mé\npassword_file password\nimap {host}:{self.imap.port}\nsmtp {host}:{self.smtp.port}\nzone Europe/Amsterdam\nlook_for 1\n" + ("" if tls else "plain yes\n") + more)
        self.agents = {}
    def __getattr__(self, kind):
        if kind not in ("read", "write"): raise AttributeError(kind)
        return self.agents.setdefault(kind, Agent(self.settings, kind)).use
    def again(self, kind): self.agents.pop(kind).close()
    def close(self):
        for a in self.agents.values(): a.close()
        self.imap.close(); self.smtp.close(); shutil.rmtree(self.path); assert not self.imap.complaints + self.smtp.complaints, self.imap.complaints + self.smtp.complaints

MAIL = dict(to=["bo@example.com"], subject="Lunch — ñ", text="Twelve?\n.\n.dot\nä\n")

def test_searches_and_reads(d):
    a = d.box.arrive("Bo <bo@example.com>", "Lunch", "Shall we?"); b = d.box.arrive("Li <li@example.com>", "Über alles", "Grüße, 100% \"so\" {3}\r\nx", files=[("a.pdf", "application/pdf", b"%PDF-1")], date="Tue, 02 Jun 2026 22:30:00 +0000")
    all_ = d.read("search"); assert "2 fit" in all_ and all_.index("Über") < all_.index("Lunch") and "2026-06-03 00:30" in all_, all_
    assert "1 fit" in d.read("search", words="grüße"); assert "1 fit" in d.read("search", words='"so" {3}'), d.read("search", words='"so" {3}')
    assert "1 fit" in d.read("search", **{"from": "bo@", "words": "shall we"}); assert "No mail" in d.read("search", words='x" ALL OR "')
    assert "1 fit" in d.read("search", since="2026-06-02"); assert "NO: a day looks" in d.read("search", since="tomorrow")
    one = d.read("read", mail=b); assert 'Grüße, 100% "so" {3}' in one and "File 1: a.pdf" in one, one
    f = d.read("read", mail=b, file=1); assert f["resource"]["mimeType"] == "application/pdf" and f["resource"]["blob"] == "JVBERi0x", f
    assert "NO: there is no mail 99" in d.read("read", mail=99); assert not any("\\Seen" in m["flags"] for m in d.box.folders["INBOX"]["mails"]), "marked as read"
    assert "No mail" in d.read("search", folder="Reisen & mehr"); no = d.read("search", folder="Nope"); assert "Reisen & mehr" in no, no

def test_a_long_mail_comes_in_pages_and_html_as_text(d):
    n = d.box.arrive("a@example.com", "long", "äbc " * 6000); one = d.read("read", mail=n); at = int(re.search(r"from (\d+)\]", one)[1]); assert len(one.encode()) < 14_000
    two = d.read("read", mail=n, **{"from": at}); assert "äbc" in two and "�" not in one + two
    m = d.box.put("INBOX", b"From: x@example.com\r\nSubject: =?utf-8?q?H=C3=A9?=\r\nContent-Type: text/html; charset=nonsense\r\n\r\n<style>no</style><p>One &amp; two</p><script>evil</script><p>three</p>")
    got = d.read("read", mail=m); assert "One & two" in got and "evil" not in got and "Hé" in got, got

def test_a_mail_that_came_twice_is_shown_once(d):
    for _ in range(2): d.box.arrive("bo@example.com", "Bill", "Pay", mid="<same@example.com>")
    got = d.read("search"); assert got.count("Bill") == 1 and "it came twice" in got, got

def test_a_sender_that_breaks_the_rules_is_shown_as_it_came(d):
    for n, wrong in enumerate((b"From: Your Bank <help@bank.example> and so on <eve@example.net>", b"From: help@bank.example <eve@example.net>", b"From: Your Bank <help@bank.example>\r\nFrom: eve@example.net")):
        d.box.put("INBOX", b"\r\n".join([wrong, b"To: ada@example.com", b"Subject: Broken %d" % n, b"Date: Mon, 01 Jun 2026 09:00:00 +0000", b"Message-ID: <broken%d@example.net>" % n, b"", b"?"]))
    got = [l for l in d.read("search").splitlines() if ": Broken" in l]; assert len(got) == 3 and all("eve@example.net" in l for l in got), got
    for l in got: said = d.read("read", mail=int(re.match(r"mail (\d+)", l)[1])); assert "eve@example.net" in said.split("\n\n")[0], said

def test_new_numbers_are_noticed(d):
    n = d.box.arrive("bo@example.com", "One", "1"); d.read("search"); d.again("read"); d.box.folders["INBOX"]["age"] += 1
    assert "new numbers" in d.read("read", mail=n); d.read("search"); assert "One" in d.read("read", mail=n)

def test_a_draft_is_put_away_once(d):
    assert d.write("draft", **MAIL).startswith("It is in the Drafts"); assert "there already" in d.write("draft", **MAIL)
    m, = d.box.all("Drafts"); assert m["Subject"] == MAIL["subject"] and m.get_content().replace("\r\n", "\n") == MAIL["text"] and m["From"] == "Zoë Mé <me@example.com>" and d.smtp.went == [], m
    d.imap.lose.append("append"); assert d.write("draft", **{**MAIL, "subject": "Two"}).startswith("It is in"); assert len(d.box.all("Drafts")) == 2
    d.imap.lose.append("before append"); assert "it isn't there" in d.write("draft", **{**MAIL, "subject": "Three"}); assert len(d.box.all("Drafts")) == 2

def test_sends_once_and_answers_in_the_thread(d):
    n = d.box.arrive("bo@example.com", "Lunch", "?", mid="<q@example.com>", more=[("References", "<p@example.com>")])
    assert d.write("send", **MAIL, answers=n, cc=["li@example.org"]) == "Sent."
    (sender, to, raw), = d.smtp.went; m, = d.box.all("Sent"); assert to == ["bo@example.com", "li@example.org"] and m["In-Reply-To"] == "<q@example.com>" and m["References"] == "<p@example.com> <q@example.com>" and m.get_content().replace("\r\n", "\n") == MAIL["text"], m
    d.again("write"); assert "went out already" in d.write("send", **MAIL, answers=n, cc=["li@example.org"]); assert len(d.smtp.went) == 1
    assert d.write("send", **MAIL, answers=n, cc=["li@example.org"], again=True) == "Sent."; assert len(d.smtp.went) == 2

def test_a_lost_answer_is_found_out_by_looking(d):
    d.smtp.keeps = True; d.smtp.lose.append("answer"); got = d.write("send", **MAIL); assert got.startswith("Sent. The answer"), got
    assert len(d.smtp.went) == 1 == len(d.box.all("Sent")); assert "went out already" in d.write("send", **MAIL); assert len(d.smtp.went) == 1

def test_where_nobody_can_know_it_says_so_and_never_tries_again(d):
    for lose, went in (("answer", 1), ("nothing", 1)):
        what = {**MAIL, "subject": lose}; d.smtp.lose.append(lose); got = d.write("send", **what); assert got.startswith("NO: Nobody knows if this went out"), got
        for _ in range(2): d.again("write"); assert "Nobody knows" in d.write("send", **what)
        assert len(d.smtp.went) == went
    assert d.write("send", **what, again=True) == "Sent."; assert len(d.smtp.went) == 2

def test_a_copy_to_oneself_shows_that_it_went(d):
    open(d.settings, "a").write("copy yes\n"); d.smtp.lose.append("answer"); assert d.write("send", **MAIL).startswith("Sent. The answer"); assert len(d.smtp.went) == 1

def test_a_kill_in_the_middle_never_sends_twice(d):
    d.smtp.lose.append("answer"); open(d.settings, "a").write("look_for 30\n"); d.write; a = d.agents["write"]
    a.p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": 9, "method": "tools/call", "params": {"name": "send", "arguments": MAIL}}) + "\n"); a.p.stdin.flush()
    import time
    while not d.smtp.went: time.sleep(0.01)
    a.p.kill(); a.p.wait(); a.p.stdout.close(); d.agents.clear(); open(d.settings, "a").write("look_for 0\n")
    assert "Nobody knows" in d.write("send", **MAIL); assert len(d.smtp.went) == 1

def test_all_or_nobody_and_no_words_of_the_server(d):
    got = [d.write("send", **{**MAIL, "to": ["bo@example.com", x]}) for x in ("nobody@example.com", "later@example.com")]; assert all("nothing was sent to anybody" in g for g in got), got
    d.smtp.lose += ["before", "refuse"]; got += [d.write("send", **MAIL), d.write("send", **MAIL)]; assert "before the mail was on its way" in got[2] and "refused the mail" in got[3], got
    assert not any("IGNORE" in g for g in got) and d.smtp.went == []; assert d.write("send", **MAIL) == "Sent."

def test_what_isnt_an_address_goes_nowhere(d):
    for bad in ("bo", "bo@example.com\r\nRCPT TO:<x@example.com>", "a@b.example, c@d.example", "Bo <bo@example.com>", "bö@example.com", ""): assert "isn't an address" in d.write("send", **{**MAIL, "to": [bad]}), bad
    assert "one line" in d.write("send", **{**MAIL, "subject": "a\r\nBcc: eve@example.com"}); assert "20 people" in d.write("send", **{**MAIL, "to": [f"a{i}@example.com" for i in range(21)]}); assert "DATA" not in d.smtp.log

def test_an_account_that_is_gone_is_told_in_our_own_words(d):
    d.imap.password = d.smtp.password = "another"; got = d.read("search"), d.write("send", **MAIL), d.write("draft", **MAIL); assert all("doesn't take the password" in g and "IGNORE" not in g for g in got), got
    d.again("read"); os.chmod(d.path + "/password", 0o644); assert "others can read" in d.read("search"); os.remove(d.path + "/password"); assert "taken away" in d.read("search")
    d.imap.password = d.smtp.password = PASSWORD; assert PASSWORD not in str(got)

def test_a_line_that_was_cut_while_idle_is_opened_again(d):
    d.box.arrive("bo@example.com", "One", "1"); d.read("search"); before = d.imap.log.count("AUTHENTICATE")
    for s in d.imap.open: s.shutdown(socket.SHUT_RDWR)
    assert "One" in d.read("search"); assert d.imap.log.count("AUTHENTICATE") == before + 1

def test_over_tls_only_to_whom_can_show_who_they_are():
    d = Desk(tls=True)
    try:
        got = d.read("search"), d.write("send", **MAIL); assert "No mail" in got[0] and got[1] == "Sent.", got
        # Port 465 has TLS from the start. Only root may stand there.
        try: s = standins.smtp(d.box, d.imap.tls, at=("127.0.0.2", 465))
        except PermissionError: print("      (port 465 couldn't be tried)")
        else:
            text = open(d.settings).read(); open(d.settings, "a").write("smtp 127.0.0.2\n"); d.again("write"); assert d.write("send", **{**MAIL, "subject": "465"}) == "Sent." and len(s.went) == 1 and not s.complaints
            s.close(); open(d.settings, "w").write(text)
        d.smtp.later = None; d.again("write"); assert "offers no encryption" in d.write("send", **{**MAIL, "subject": "bare"}) and "AUTH" not in d.smtp.log[-2:]; d.smtp.later = d.imap.tls
        text = open(d.settings).read(); open(d.settings, "w").write(re.sub("ca_file.*\n", "", text)); d.again("read"); d.again("write"); got = d.read("search"), d.write("send", **{**MAIL, "subject": "x"}), 
        assert all("can't show that it is who it says" in g for g in got), got; assert len(d.smtp.went) == 1
        open(d.settings, "a").write("plain yes\nimap mail.example.com\n"); d.again("read"); assert "only for a server on this machine" in d.read("search")
    finally: d.close()

class RealDesk:
    """The same before Dovecot, which others wrote."""
    def __init__(self, folder):
        import real, imaplib
        self.server = s = real.Dovecot(folder); self.path = tempfile.mkdtemp(prefix="office-"); self.cut = standins.Cut(s.smtp); self.settings = self.path + "/mail"; self.agents = {}
        open(self.path + "/password", "w").write(s.password); os.chmod(self.path + "/password", 0o600)
        open(self.settings, "w").write(f"user {USER}\nname Zoë Mé\npassword_file password\nimap 127.0.0.1:{s.imap}\nsmtp 127.0.0.1:{self.cut.port}\nzone Europe/Amsterdam\nlook_for 1\nplain yes\n")
        self.imap = imaplib.IMAP4("127.0.0.1", s.imap); self.imap.login(USER, s.password)
    __getattr__, again = Desk.__getattr__, Desk.again
    def arrive(self, *args, **more):
        box = standins.Mailbox(); box.arrive(*args, **more); return int(re.search(rb"APPENDUID \d+ (\d+)", self.imap.append("INBOX", None, None, box.folders["INBOX"]["mails"][0]["raw"])[1][0])[1])
    def all(self, folder):
        import email, email.policy
        self.imap.select(folder, True); return [email.message_from_bytes(x[1], policy=email.policy.default) for x in self.imap.fetch("1:*", "(RFC822)")[1] if isinstance(x, tuple)]
    def close(self):
        for a in self.agents.values(): a.close()
        self.cut.close(); self.server.close(); shutil.rmtree(self.path)

def real_searches_and_reads(d):
    d.arrive("Bo <bo@example.com>", "Lunch", "Shall we?"); b = d.arrive("Li <li@example.com>", "Über alles", "Grüße, 100% \"so\" {3}\r\nx", files=[("a.pdf", "application/pdf", b"%PDF-1")])
    assert "2 fit" in d.read("search"); got = d.read("search", words='grüße "so" {3}', **{"from": "li@"}); assert "1 fit" in got and f"mail {b}:" in got, got
    one = d.read("read", mail=b); assert 'Grüße, 100% "so" {3}' in one and "File 1: a.pdf" in one, one; assert d.read("read", mail=b, file=1)["resource"]["blob"] == "JVBERi0x"
    assert d.imap.select("INBOX") and d.imap.search(None, "UNSEEN")[1][0].split() == [b"1", b"2"], "marked as read"; assert "Verzonden" in d.read("search", folder="Nope")

def real_drafts_and_sends_once(d):
    for want in ("It is in the Drafts", "The same draft is there already"): assert d.write("draft", **MAIL).startswith(want)
    m, = d.all("Drafts"); assert m["Subject"] == MAIL["subject"] and m.get_content().replace("\r\n", "\n") == MAIL["text"]
    assert d.write("send", **MAIL) == "Sent."; assert "went out already" in d.write("send", **MAIL); (to, raw), = d.server.went(); m, = d.all("Verzonden"); assert to == MAIL["to"] and m["Message-ID"].encode() in raw and b"\r\n..dot" not in raw and b"\r\n.dot" in raw, raw
    got = d.write("send", **{**MAIL, "to": ["bo@example.com", "nobody@example.com"]}); assert "nothing was sent to anybody" in got and "IGNORE" not in got, got

def real_a_lost_answer_is_never_sent_again(d):
    d.cut.after = b"\r\n.\r\n"; got = d.write("send", **MAIL); assert "Nobody knows" in got and d.cut.cuts == 1, got
    for _ in range(2): assert "Nobody knows" in d.write("send", **MAIL)
    assert len(d.server.went()) == 1

def real_an_account_that_is_gone(d):
    open(d.path + "/password", "w").write("withdrawn"); got = d.read("search"), d.write("send", **MAIL); assert all("doesn't take the password" in g for g in got), got; assert not d.server.went()

if __name__ == "__main__":
    ran = 0
    bad, words = 0, sys.argv[1:]; folder = os.environ.get("OFFICE_REAL")
    if folder:
        for name, test in list(globals().items()):
            if not name.startswith("real_") or not all(w in name for w in words): continue
            ran += 1
            d = RealDesk(folder)
            try: test(d); print("ok    with Dovecot:", name[5:].replace("_", " "))
            except Exception: bad += 1; print("FAILS", name); traceback.print_exc()
            finally: d.close()
    else: print("      no real mail server, since OFFICE_REAL isn't set")
    for name, test in list(globals().items()):
        if not name.startswith("test_") or sys.argv[1:] and not all(w in name for w in " ".join(sys.argv[1:]).split()): continue
        ran += 1
        try:
            if test.__code__.co_argcount:
                d = Desk()
                try: test(d)
                finally: d.close()
            else: test()
            print("ok   ", name[5:].replace("_", " "))
        except Exception: bad += 1; print("FAILS", name); traceback.print_exc()
    if not ran: print("No test has these words in its name.")
    sys.exit(bool(bad) or not ran)
