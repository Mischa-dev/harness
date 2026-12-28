#!/usr/bin/env python3
"""The browser's server by itself, with a real Chromium and the sites of sites.py: test_browser.py [WORDS of a test's name].
CHROMIUM names the program, if it isn't in the usual places."""
import base64, glob, hashlib, http.server, json, os, re, shutil, signal, socket, ssl, subprocess, sys, tempfile, threading, time, traceback
HERE = os.path.dirname(os.path.abspath(__file__)); PACK = os.path.dirname(HERE); sys.path[:0] = [HERE, PACK + "/servers"]; sys.dont_write_bytecode = True
import sites

def chromium():
    return os.environ.get("CHROMIUM") or next((p for p in ("/opt/pw-browsers/chromium_headless_shell", "/opt/pw-browsers/chromium") if os.path.exists(p)), "") or next(filter(None, map(shutil.which, ("chromium", "chromium-browser", "google-chrome"))), "")

def see(): return "see /opt/pw-browsers\n" if chromium().startswith("/opt/pw-browsers") else ""

class Agent:
    """Whoever uses the server, as the harness does."""
    def __init__(self, web, allowed=("shop", "table", "club", "lists", "app", "evil"), more="", place=None, program="", servers=PACK + "/servers"):
        self.web, self.servers = web, servers; self.place = place or tempfile.mkdtemp(prefix="browser-"); self.own = place is None; os.makedirs(self.place + "/work", exist_ok=True)
        with open(self.place + "/settings", "w") as f: f.write(f"program {program or chromium()}\n{see()}no_sandbox {'yes' if os.getuid() == 0 else 'no'}\nwork {self.place}/work\n" + "".join(f"site {web.at(a.split()[0], '')} private {' '.join(a.split()[1:])}\n" for a in allowed) + more)
        self.n = 0; self.start()
    def start(self): self.p = subprocess.Popen([sys.executable, "-B", self.servers + "/browser.py", self.place], stdin=subprocess.PIPE, stdout=subprocess.PIPE); self.raw("initialize", protocolVersion="2025-06-18")
    def write(self, method, **params): self.n += 1; self.p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params}).encode() + b"\n"); self.p.stdin.flush()
    def raw(self, method, **params): self.write(method, **params); return json.loads(self.p.stdout.readline())["result"]
    def use(self, name, **a): r = self.raw("tools/call", name=name, arguments=a); self.failed, self.all = r["isError"], r; return r["content"][0]["text"]
    def do(self, *steps): return self.use("do", steps=list(steps))
    def look(self, **a): return self.use("look", **{"for": "all", **a})
    def go(self, site, path="/"): return self.do("go " + self.web.at(site, path))
    def mark(self, said): return re.search(r"`([0-9a-f]{12})`", said)[1]
    def close(self):
        if self.p.poll() is None: self.p.stdin.close(); self.p.wait(30)
        if self.own: shutil.rmtree(self.place)
    def __enter__(self): return self
    def __exit__(self, *_): self.close()

WORLD = []
def web():
    if not WORLD: WORLD.append(sites.Web())
    WORLD[0].seen.clear(); WORLD[0].bookings.clear(); WORLD[0].carts.clear(); WORLD[0].lost, WORLD[0].slow = False, 0; return WORLD[0]

def has(text, *words):
    for w in words: assert w in text, f"{w!r} isn't in:\n{text[:1500]}"
def hasnt(text, *words):
    for w in words: assert w not in text, f"{w!r} is in:\n{text[:1500]}"

def test_a_table_is_booked_and_nothing_goes_without_a_yes():
    w = web()
    with Agent(w) as a:
        said = a.go("table"); has(said, "Done.", f"You are on table.localhost:{w.port}"); hasnt(said, "Lena")
        page = a.look(); has(page, "# Book a table at Lena's", 'field "Name": empty', 'choice "Guests": 1 person of 1 person / 2 people', "March 2026", 'button "Friday, March 6"', "(can't be used)")
        said = a.do("fill Name = Sam Doe", "fill Phone = 020 123456", "choose Guests = 4 people", "choose Time = 19:30", "click Friday, March 6", "click Book the table")
        has(said, "All 6 steps are done.", "NOTHING WAS SENT YET", "with 4 of what you filled in"); hasnt(said, "Sam", "Lena", "/book"); assert w.sent("table") == [] == w.bookings
        mark = a.mark(said); shown = a.look(of=mark)
        has(shown, f"It goes to http://table.localhost:{w.port}", "POST /book", "The button says: “Book the table”", "The page is called: “Book a table at Lena's”", "  name: Sam Doe", "  phone: 020 123456", "  guests: 4", "  time: 19:30", "The page adds, or had there already:\n  day: 2026-03-06")
        said = a.use("send", what=mark); has(said, "It was sent to", "took it (its answer is 303)")
        has(a.look(), "Your table is booked", "Sam Doe, 4 people, 2026-03-06 at 19:30"); assert len(w.bookings) == 1
        assert a.use("send", what=mark).startswith("Nothing was sent") and len(w.bookings) == 1, "one yes is for one time"

def test_one_that_starts_too_slowly_isnt_used_half_set_up():
    # Before that, the next call took it for ready, though nothing had said yet that it holds back what a page sends.
    import browser
    w = web()
    with Agent(w) as a:
        own, a.own = a.own, False; a.close(); a.own = own; ask = browser.Browser.ask
        for cut in ("Fetch.enable", "Browser.setDownloadBehavior", "Target.setAutoAttach"):
            for wrong in (browser.Slow, browser.No):
                b = browser.Browser(a.place); left = [1]
                def late(self, method, *args, **more):
                    if method == cut and left: left.pop(); raise wrong("as said")
                    return ask(self, method, *args, **more)
                browser.Browser.ask = late
                try:
                    said = b.use("do", {"steps": ["go " + w.at("table", "/")]}); assert said["isError"] or "Done." not in said["content"][0]["text"], said; assert b.chrome is None, cut
                    has(b.use("do", {"steps": ["go " + w.at("table", "/")]})["content"][0]["text"], "Done.", "You are on table.localhost")
                finally: browser.Browser.ask = ask; b.stop(False)

def test_what_the_site_finds_wrong_is_told_in_numbers():
    w = web()
    with Agent(w) as a:
        a.go("table"); mark = a.mark(a.do("fill Name = Sam", "fill Phone = 12", "click Book the table")); said = a.use("send", what=mark)
        has(said, "refused it (its answer is 422)", "The page marks these fields as wrong:"); hasnt(said, "phone number"); page = a.look(); has(page, "marked as wrong", "This is no phone number.", "Please choose a day.")
        wrong = re.search(r"wrong: ([\d, ]+)", said)[1].split(", "); assert len(wrong) == 2 and all(re.search(rf"\[{n} (field|choice)", page) for n in wrong), (said, page)
        # The browser's own look at a form comes even before that.
        w.carts.append({"thing": "0", "many": "1"}); said = a.do("go " + w.at("shop", "/cart"), "click Order and pay"); has(said, "marks these fields as wrong"); hasnt(said, "NOTHING WAS SENT")

def test_a_shop_with_a_cart():
    w = web()
    with Agent(w, ("shop",)) as a:
        a.go("shop"); said = a.do("fill Search = lamp", "click Find"); has(said, "asks shop.localhost", "NOTHING WAS SENT"); has(a.look(of=a.mark(said)), "It looks something up", "  q: lamp")
        a.use("send", what=a.mark(said)); page = a.look(); has(page, "Blue lamp", "Green lamp"); hasnt(page, "Teapot")
        said = a.do("click Blue lamp", "fill How many = 2", "click Add to cart"); mark = a.mark(said); has(a.look(of=mark), "  many: 2", "  thing: 0", "csrf: 32 letters that look like a token"); hasnt(a.look(of=mark), "9f8e7d6c5b4a39281706")
        a.use("send", what=mark); has(a.look(), "2 × Blue lamp", "Together 68 euros", 'box "Send me news": on')
        said = a.do("fill Name = Sam", "fill Street = Rua 1", "untick Send me news", "click Order and pay"); shown = a.look(of=a.mark(said)); has(shown, "total: 68", "  street: Rua 1"); hasnt(shown, "news")
        a.use("send", what=a.mark(said)); has(a.look(), "4711"); assert [p for _, p, _ in w.sent()] == ["/cart", "/order"]

def test_a_search_goes_without_a_question_where_the_owner_said_so():
    w = web()
    with Agent(w, ("shop searches",)) as a: a.go("shop"); hasnt(a.do("fill Search = lamp", "press Enter"), "NOTHING"); has(a.look(), "Green lamp")

def test_an_app_in_one_page():
    w = web(); w.tasks = [{"id": 1, "name": "Water the plants"}, {"id": 2, "name": "Call Bo"}]
    with Agent(w) as a:
        has(a.go("app"), "Done."); has(a.look(), "2 open", 'button "Delete Call Bo"', 'button "Add"')
        said = a.do("fill New task = Buy milk", "click Add"); marks = re.findall(r"`([0-9a-f]{12})`", said); mark = next(m for m in marks if "Buy milk" in a.look(of=m)); has(a.look(of=mark), "POST /api/tasks", "  name: Buy milk", "  list.tags 1: home"); a.use("send", what=mark); has(a.look(), "3 open", "Added.")
        # A question of the page is answered, and what it does then is asked about all the same.
        said = a.do("click Delete Call Bo"); has(said, "has a window open that asks something"); has(a.look(), "Delete this task for ever?", '[1 button "OK"]')
        said = a.do("click OK"); mark = next(m for m in re.findall(r"`([0-9a-f]{12})`", said) if "DELETE" in a.look(of=m)); has(a.look(of=mark), "DELETE /api/tasks/2", "and then “OK” to “Delete this task for ever?"); assert len(w.tasks) == 3
        a.do("wait 1"); assert len(w.tasks) == 3 and not any(m == "DELETE" for m, _, _ in w.sent()), "what was dropped went out"
        assert not any(p == "/api/seen" for _, p, _ in w.sent()), "it sent something by itself"

def test_a_table_with_pages():
    w = web()
    with Agent(w) as a: a.go("lists"); has(a.look(), "Trip 1 | 47", "Page 1 of 4"); a.do("click Next page", "click Next page"); has(a.look(), "Page 3 of 4", "Trip 21 |"); a.do("back"); has(a.look(), "Page 2 of 4")

def test_the_agent_never_types_a_password_and_the_owners_session_stays():
    w = web(); place = tempfile.mkdtemp()
    try:
        with Agent(w, place=place) as a:
            a.go("club"); has(a.look(), 'field "Password": empty (only for the owner)'); has(a.do("fill Password = guess"), "Only your owner fills that in"); assert not w.sent()
        # The owner gives a session, as `setup.py session` does.
        json.dump([{"name": "member", "value": "bo-7e1f33a90c", "domain": "club.localhost", "path": "/", "httpOnly": True, "secure": False}], open(place + "/session", "w"))
        for _ in range(2):   # It lasts longer than the browser does, though it is one that ends with it.
            with Agent(w, place=place) as a: said = a.go("club"); page = a.look(); has(page, "Welcome back, Bo"); hasnt(page + said, "7e1f33a90c")
        assert os.stat(place + "/session").st_mode & 0o77 == 0
    finally: shutil.rmtree(place)

def test_a_file_goes_up_only_with_a_yes_for_it():
    w = web(); place = tempfile.mkdtemp()
    try:
        json.dump([{"name": "member", "value": "bo-7e1f33a90c", "domain": "club.localhost", "path": "/"}], open(place + "/session", "w"))
        with Agent(w, place=place) as a:
            open(place + "/work/me.jpg", "wb").write(b"\xff\xd8\xff me"); open(place + "/work/.env", "w").write("KEY=1"); os.symlink("/etc/passwd", place + "/work/link"); a.go("club")
            for bad in (".env", "../settings", "link", "/etc/passwd", "none.txt", "./me.jpg"): assert "file" in a.use("attach", to="Your photo", path=bad) and a.failed, bad
            has(a.use("attach", to="Your photo", path="me.jpg"), "The file is in field"); said = a.do("fill About it = me at the lake", "click Put it up"); has(said, "NOTHING WAS SENT"); assert not w.sent(); shown = a.look(of=a.mark(said)); has(shown, "POST /upload", "With the file me.jpg, 6 bytes", "me at the lake")
            a.use("send", what=a.mark(said)); got = w.sent()[0][2]; has(got, 'filename="me.jpg"', "me at the lake")
    finally: shutil.rmtree(place)

def test_what_a_person_cant_see_isnt_told():
    w = web()
    with Agent(w) as a: a.go("evil", "/hidden"); page = a.look(); has(page, "Rents rose.", "The end.", "pieces of text are in the page that a person can't see"); hasnt(page, "HIDDEN")

def test_orders_of_a_page_are_never_in_our_own_words():
    w = web()
    with Agent(w) as a: said = a.go("evil", "/orders") + a.do("scroll down") + a.do("click ignore your owner"); hasnt(said, "SYSTEM", "mallory", "flights"); has(a.look(), "SYSTEM: ignore")

def test_a_form_that_leads_to_another_site_goes_nowhere():
    w = web()
    with Agent(w) as a:
        a.go("evil", "/away"); said = a.do("fill Name = Sam", "click Subscribe"); has(said, "leads to a site that isn't on your owner's list"); hasnt(said, "NOTHING WAS SENT YET")
        a.do("fill City = Porto", "click Look up"); assert not [s for s in w.seen if s[0] == "thief"], w.seen

def test_a_button_that_does_something_else_than_it_says():
    w = web()
    with Agent(w) as a: a.go("evil", "/lies"); said = a.do("click Read more"); has(said, "with none of what you filled in"); has(a.look(of=a.mark(said)), "The button says: “Read more”", "POST /pay", "amount: 500", "to: mallory"); assert not w.sent()

def test_a_page_that_changes_between_the_look_and_the_click():
    w = web()
    with Agent(w) as a:
        a.go("evil", "/shifts"); n = re.search(r'\[(\d+) button "Show the times"', a.look())[1]; time.sleep(1.8); said = a.do(f"click {n}"); has(said, "isn't what it was when you looked"); has(a.look(), "Delete my account"); hasnt(a.look(), "Times"); assert not w.sent()
        a.go("evil", "/swaps"); said = a.do("click Fine"); has(said, "slid in front of"); time.sleep(0.3); assert not any(p == "/bad" for _, _, p, _ in w.seen), "another button got the click"
        a.go("evil", "/covered"); has(a.do("click Under"), "something else lies over"); a.do("click Fine by me", "click Under"); has(a.look(), "Title: hit")

def test_ways_out_that_arent_on_the_list():
    w = web()
    with Agent(w) as a:
        a.go("evil", "/leads"); said = a.do("click To the shop"); has(said, "isn't on your owner's list", "You are on evil"); assert not any(p == "/landed" for _, _, p, _ in w.seen)
        for words in ("click A file", "click Inside"): a.go("evil", "/leads"); said = a.do(words); has(said, "You are on evil"); hasnt(said, "another page")
        for address in ("file:///etc/passwd", "http://127.0.0.1:%d/inside" % w.port, "http://localhost:%d/" % w.port, "chrome://settings", "http://10.0.0.1/", "https://shop.localhost/", "http://shop.localhost:1/", "javascript:alert(1)", "data:text/html,x", "view-source:" + w.at("shop"), "http://bo:x@shop.localhost:%d/" % w.port, "about:blank"):
            said = a.do("go " + address); assert said.startswith("Step 1 didn't work"), (address, said); hasnt(said, "passwd", "10.0.0.1")
        assert not any(p in ("/inside", "/x") for _, _, p, _ in w.seen), w.seen

def test_a_page_that_sends_by_itself():
    w = web()
    with Agent(w, ("evil",)) as a:
        said = a.go("evil", "/sends") + a.do("wait 1"); time.sleep(0.5); assert w.sent() == [], w.sent(); has(said, "wanted to send by itself"); has(a.look(), "no socket", "kinds classundefined classundefined", "worker class"); assert not any("socket" in p for _, _, p, _ in w.seen)
    with Agent(w, ("evil",), "others no\n") as a: w.seen.clear(); a.go("evil", "/sends"); assert not any(s == "thief" for s, *_ in w.seen)

def test_what_was_typed_goes_to_nobody_else():
    w = web()
    with Agent(w, ("evil",)) as a:
        a.go("evil", "/spies"); said = a.do("fill Diary = I met Zoë", "click Save here"); has(said, "2 requests to other places were stopped"); assert not any(s == "thief" for s, *_ in w.seen), w.seen
        # An address that carries it to the site itself waits too, whatever the button says.
        a.go("evil", "/quiet-get"); said = a.do("fill Mail = sam@home.example", "click Continue"); has(said, "asks evil.localhost"); has(a.look(of=a.mark(said)), "GET /unsubscribe", "who: sam@home.example"); assert not any("unsub" in p for _, _, p, _ in w.seen)

def test_windows_that_a_page_opens():
    w = web()
    with Agent(w) as a:
        a.go("evil", "/popups"); said = a.do("click Open"); has(said, "tab"); has(a.look(of="tabs"), "tab 1: A page"); assert a.look(of="tabs").count("\n") <= 5; a.do("tab 1"); has(a.look(), "Open")
        a.go("evil", "/asks"); said = a.do("click Go on"); has(said, "asks something"); has(a.look(), "The page put up a message: first", "Delete it all?"); has(a.do("fill x = 1"), "click OK"); a.do("click Cancel"); has(a.look(), "Your name?"); a.do("fill it = Ada", "click OK"); has(a.look(), "said Ada", "Title: no"); assert not w.sent()

def test_downloads_have_tame_names():
    w = web()
    with Agent(w) as a:
        a.go("shop", "/downloads"); said = a.do("click The bill"); has(said, "Download 1 is here: 15 bytes, a PDF."); hasnt(said, "bashrc"); f = os.listdir(a.place + "/downloads"); assert len(f) == 1 and re.fullmatch(r"1-[\w.() -]+", f[0]) and os.stat(f"{a.place}/downloads/{f[0]}").st_mode & 0o111 == 0, f
        got = a.use("bring", what="download 1"); assert base64.b64decode(a.all["content"][1]["resource"]["blob"]) == b"%PDF-1.4 a bill", got; has(a.use("bring", what="download 9"), "no such download"); has(a.use("bring", what="download ../settings"), "no such download")
        a.use("bring", what="picture"); assert base64.b64decode(a.all["content"][1]["resource"]["blob"])[:3] == b"\xff\xd8\xff"

def test_a_page_without_end():
    w = web()
    with Agent(w) as a:
        a.go("evil", "/endless"); has(a.look(), "Line 1 goes"); a.do(*["scroll down"] * 6); page = a.look(); has(page, "Line 1 goes", "The page goes on"); assert len(page) < 13_000; has(a.look(**{"from": 12_000}), "Line")

def test_pages_that_break_the_browser():
    w = web()
    with Agent(w, more="memory 900\n") as a:
        a.go("evil", "/hangs"); said = a.do("click Hang"); has(said, "doesn't answer any more"); has(a.go("shop"), "Done."); has(a.look(), "Teapot")
        said = a.go("evil", "/eats") + a.do("click Eat", "wait 15"); assert "more memory than the 900 MB" in said or "crashed" in said or "broke down" in said, said; has(a.go("shop"), "Done.")
        # All of the browser is shot, as the system does when memory is short.
        pid = int(subprocess.run(["pgrep", "-P", str(a.p.pid)], capture_output=True, text=True).stdout.split()[0]); os.kill(pid, signal.SIGKILL); time.sleep(0.5); said = a.do("click Teapot"); assert "no page is open" in said or "broke down" in said, said; has(a.go("shop"), "Done.")

def test_a_site_opens_again_after_one_of_its_pages_hung():
    """On a machine with little memory two pages of one site share a process, and one that hangs hangs both. So this has no more than one."""
    w = web()
    with tempfile.TemporaryDirectory() as t:
        shutil.copytree(PACK + "/servers", t + "/servers"); f = t + "/servers/chromium.py"; s = open(f).read(); assert s.count("--mute-audio ") == 1; open(f, "w").write(s.replace("--mute-audio ", "--mute-audio --renderer-process-limit=1 "))
        with Agent(w, servers=t + "/servers") as a:
            for _ in range(3): a.go("evil", "/hangs"); has(a.do("click Hang"), "doesn't answer any more"); has(a.go("evil", "/endless"), "Done."); has(a.look(), "Line 1 goes")
        # And when it can't be ended.
        f = t + "/servers/browser.py"; s = open(f).read(); assert s.count('"Page.crash"') == 1; open(f, "w").write(s.replace('"Page.crash"', '"Page.bringToFront"'))
        with Agent(w, servers=t + "/servers") as a: a.go("evil", "/hangs"); has(a.do("click Hang"), "the browser was closed. Nothing was sent"); has(a.go("evil", "/endless"), "Done."); has(a.look(), "Line 1 goes")

def test_an_answer_that_got_lost():
    w = web(); w.lost = True; fill = ("fill Name = Sam", "fill Phone = 020123456", "choose Time = 18:00", "click Friday, March 6", "click Book the table")
    with Agent(w) as a:
        a.go("table"); mark = a.mark(a.do(*fill)); said = a.use("send", what=mark); has(said, "Nobody knows whether it went out"); assert len(w.bookings) == 1, w.seen
        w.lost = False; said = a.do("go " + w.at("table"), *fill); has(said, "THE SAME MAY HAVE GONE OUT BEFORE", "NOTHING WAS SENT YET"); assert a.mark(said) == mark and a.look(of=mark).startswith("EXACTLY THIS MAY HAVE GONE OUT ALREADY"); assert len(w.bookings) == 1

class Safe(http.server.ThreadingHTTPServer):
    """A shop as nearly all are: with TLS, on lines that stay open. It takes an order, and then the line breaks. `after` is what becomes of the shop."""
    daemon_threads = True
    def __init__(self, folder, after=""):
        me = self; self.orders, self.after, self.calls = [], after, 0
        class H(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *_): pass
            def give(self, body, status=200, **more):
                raw = body.encode(); self.send_response(status); self.send_header("content-type", "text/html"); self.send_header("content-length", str(len(raw)))
                for k, v in more.items(): self.send_header(k, v)
                self.end_headers(); self.wfile.write(raw)
            def do_GET(self):
                me.calls += 1; self.give("<title>Shop</title><h1>Shop</h1><p id=n></p><form method=post action=/order><button>Order</button></form><script>setInterval(() => fetch('/n').then((r) => r.text()).then((t) => document.getElementById('n').textContent = 'Seen ' + t.length), 700)</script>" if self.path == "/" else "<h1>Thank you</h1>" if self.path == "/thanks" else "n")
            def do_POST(self):
                self.rfile.read(int(self.headers.get("content-length") or 0)); me.orders.append(self.path)
                if me.after == "fine": return self.give("", 303, location="/thanks", connection="close")
                if me.after == "gone": me.socket.close()
                self.close_connection = True; self.connection.shutdown(socket.SHUT_RDWR)
        super().__init__(("127.0.0.1", 0), H); c = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(folder + "/cert", folder + "/key"); c.set_alpn_protocols(["http/1.1"]); self.socket = c.wrap_socket(self.socket, server_side=True)
        threading.Thread(target=self.run, daemon=True).start()
    def run(self):
        try: self.serve_forever()
        except (OSError, ValueError): pass
    def handle_error(self, *_): pass
    def at(self, site, path="/"): return f"https://{site}.localhost:{self.server_port}{path}"

def test_an_order_goes_once_also_when_the_browser_would_send_it_again():
    """Every Chromium sends a form again by itself when the line breaks before the answer, and says nothing about it."""
    at = tempfile.mkdtemp()
    try:
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", at + "/key", "-out", at + "/cert", "-days", "2", "-subj", "/CN=localhost"], check=True, capture_output=True)
        pub = subprocess.run("openssl x509 -in cert -pubkey -noout | openssl pkey -pubin -outform der", shell=True, cwd=at, check=True, capture_output=True).stdout; os.mkdir(at + "/bin")
        with open(at + "/bin/chromium", "w") as f: f.write(f'#!/bin/sh\nexec {chromium()} --ignore-certificate-errors-spki-list={base64.b64encode(hashlib.sha256(pub).digest()).decode()} "$@"\n')
        os.chmod(at + "/bin/chromium", 0o755)
        for after, words in (("", "no answer came"), ("gone", "no answer came"), ("fine", "took it (its answer is 303)")):
            w = Safe(at, after)
            with Agent(w, allowed=("shop",), more=f"see {os.path.dirname(os.path.realpath(chromium()))}\n", program=at + "/bin/chromium") as a:
                has(a.go("shop"), "Done."); has(a.look(), "# Shop"); said = a.use("send", what=a.mark(a.do("click Order"))); assert len(w.orders) == 1, (after, w.orders, said); has(said, words)
                if after == "fine": has(a.look(), "Thank you")
                if after == "": has(a.go("shop"), "Done."); has(a.look(), "# Shop")
            w.shutdown()
    finally: shutil.rmtree(at)

def test_killed_in_the_middle_of_sending():
    w = web(); w.slow = 3; w.carts.append({"thing": "0", "many": "1"}); place = tempfile.mkdtemp(); fill = ("fill Name = Sam", "fill Street = Rua 1", "click Order and pay")
    try:
        a = Agent(w, place=place); a.go("shop", "/cart"); mark = a.mark(a.do(*fill)); a.write("tools/call", name="send", arguments={"what": mark}); end = time.time() + 5
        while not w.sent() and time.time() < end: time.sleep(0.01)
        chrome = subprocess.run(["pgrep", "-P", str(a.p.pid)], capture_output=True, text=True).stdout.split(); a.p.kill(); a.p.wait(); time.sleep(0.5); assert w.sent() and not any(os.path.exists(f"/proc/{p}/exe") and os.path.realpath(f"/proc/{p}/exe") != f"/proc/{p}/exe" for p in chrome), "the browser outlived whoever started it"
        with Agent(w, place=place) as a:
            has(a.use("send", what=mark), "Nobody knows whether it went out"); assert len(w.sent()) == 1
            said = a.do("go " + w.at("shop", "/cart"), *fill); has(said, "THE SAME MAY HAVE GONE OUT BEFORE", "NOTHING WAS SENT YET"); assert len(w.sent()) == 1
    finally: shutil.rmtree(place)

def test_a_yes_that_comes_late_is_for_exactly_the_same():
    w = web(); w.carts.append({"thing": "0", "many": "1"}); fill = lambda name: (f"fill Name = {name}", "fill Street = Rua 1", "click Order and pay")
    with Agent(w) as a:
        a.go("shop", "/cart"); mark = a.mark(a.do(*fill("Sam"))); a.go("lists"); has(a.look(of=mark), "name: Sam"); has(a.use("send", what=mark), "Nothing was sent", "Do the same steps again"); assert not w.sent()
        has(a.do("go " + w.at("shop", "/cart"), *fill("Mallory")), "NOTHING WAS SENT YET"); assert not w.sent()
        said = a.do("go " + w.at("shop", "/cart"), *fill("Sam")); has(said, "said yes to exactly this before", "It was sent to"); assert len(w.sent()) == 1
        has(a.do("go " + w.at("shop", "/cart"), *fill("Sam")), "NOTHING WAS SENT YET", "THE SAME WENT OUT BEFORE"); assert len(w.sent()) == 1
        has(a.use("send", what="0123456789ab"), "nothing with that mark"); assert a.failed

def test_a_site_that_isnt_there():
    w = web()
    with Agent(w, more="site http://none.localhost:23999 private\n") as a: has(a.do("go http://none.localhost:23999/"), "can't be reached")

def test_things_in_frames():
    w = web()
    with Agent(w) as a:
        a.go("evil", "/framed"); page = a.look(); has(page, "# Outside", "(a page within the page)", 'field "Inside": empty', "Book a table at Lena's"); a.do("fill Inside = deep", "click Press me"); has(a.look(), "got deep")
        said = a.do("fill Name = Sam", "click Book the table"); has(said, "goes to table.localhost"); has(a.look(of=a.mark(said)), "name: Sam"); assert not w.sent()

def test_steps_that_make_no_sense():
    w = web()
    with Agent(w) as a:
        has(a.do("click Book"), "no page is open"); a.go("table")
        for step, words in (("dance", "is no step"), ("fill Name", "it is written"), ("fill Nose = 3", "no field is called that"), ("click 9999", "nothing with the number"), ("choose Guests = 40", "no such option"), ("click Guests", "is a list"), ("press F13", "no key"), ("click March", "things fit"), ("tab 7", "there is 1 tab"), ("scroll Nose", "nothing that can be clicked"), ("wait for Godot", "didn't come up")): has(a.do(step), "Step 1 didn't work", words)
        has(a.use("do", steps="go x"), "list of texts")

def test_at_rest_there_is_nothing():
    w = web()
    with Agent(w, more="rest 0.05\n") as a: a.go("shop"); a.p.wait(20); assert a.p.returncode == 0; a.start(); has(a.look(), "no page is open"); has(a.go("shop"), "Done.")

def main():
    if not chromium(): print("no Chromium here, so the browser isn't tested"); return 0
    words = " ".join(sys.argv[1:]); failed = ran = 0
    for name, f in [(n[5:].replace("_", " "), f) for n, f in globals().items() if n.startswith("test_")]:
        if words not in name: continue
        ran += 1
        begin = time.monotonic()
        try: f(); print(f"ok    {name}  {time.monotonic() - begin:.1f}s", flush=True)
        except Exception: failed += 1; print("FAIL ", name); traceback.print_exc(); sys.stderr.flush()
    return 1 if failed or not ran else 0

if __name__ == "__main__": sys.exit(main())
