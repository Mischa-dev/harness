"""The agents here, driven by a pretend model. They use nothing but what any part can use, so when one of
these tests fails, a part of somebody else would have failed too.

    python3 consumers/test.py [words of a test's name]
"""
import concurrent.futures, glob, json, os, pathlib, random, re, shutil, subprocess, sys, threading, time, urllib.request
HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "full"))
import e2e
from e2e import Home, call, say, results, newest

def take(h, pack, more=""):
    """Makes `ada` an agent of this kind."""
    p = HERE / pack
    h.edit("agents/ada/agent.md", lambda _: (p / "agent.md").read_text())
    h.edit("agents/ada/settings", lambda t: t + "\n" + "".join(l.strip() + "\n" for l in (p / "settings").read_text().splitlines()))
    for f in sorted((p / "parts").glob("*.js")): e2e.add_part(h, f.stem, f.read_text())
    h.edit("agents/ada/settings", lambda t: t + "\n" + more)

def files(h, **texts):
    for name, text in texts.items():
        p = pathlib.Path(h.agent, "files", name.replace("__", ".")); p.parent.mkdir(parents=True, exist_ok=True); p.write_text(text)

def test_the_coder_is_not_done_before_the_checks_pass():
    def brain(a):
        r, last = results(a), newest(a)
        if not a.tools: return say("APPROVED")
        if r: return say("fixed it")
        if "the checks fail" in last: return call("edit", path="sums.py", old="a - b", new="a + b")
        return call("edit", path="sums.py", old="0", new="a - b")
    h = Home(brain)
    try:
        take(h, "coder")
        files(h, sums__py="def add(a, b): return 0\n", test_sums__py="import unittest, sums\nclass T(unittest.TestCase):\n    def test_add(self): self.assertEqual(sums.add(2, 1), 3)\n")
        assert h.start().ask("make add work") == "fixed it"
        assert "a + b" in open(h.agent + "/files/sums.py").read()
        review = [a for a in h.provider.asked if not a.tools][-1].all
        assert "+def add(a, b): return a + b" in review and "[exit 0]" in review, review
    finally: h.close()

def test_the_coder_remembers_what_was_said_before():
    h = Home(lambda a: say("the port is 4711" if "which port" in newest(a) else "I know 4711" if "4711" in a.all else "I don't know"))
    try:
        take(h, "coder"); c = h.start()
        assert "4711" in c.ask("which port?") and c.ask("say it again") == "I know 4711"
    finally: h.close()

def test_the_reader_keeps_its_requests_small():
    def brain(a):
        text = a.all; n = text.count("return look")   # only the last steps are there
        if "eleven" in text: return call("finish", answer="eleven")
        k = int(text.split("step ")[-1].split(" ")[0]) if "step " in text.split("# Your desk")[-1] else 0
        return call("step", desk=f"step {k + 1} of it", program="write({path: 'n.txt', text: 'x'.repeat(3000)}); return look({path: 'n.txt'})" if k < 11 else "return 'eleven'")
    h = Home(brain)
    try:
        take(h, "reader"); assert h.start().ask("count") == "eleven"
        sizes = [len(a.all) for a in h.provider.asked]; assert len(sizes) > 10 and max(sizes[8:]) < sizes[4] * 1.2, sizes
    finally: h.close()

PLAN = [dict(name="north", task="Write north.txt", changes=["north.txt"], after=[]), dict(name="south", task="Write south.txt", changes=["south.txt"], after=[]),
        dict(name="map", task="Write map.txt", changes=["map.txt"], after=["north", "south"])]

def crew(log, slow=0.0, bad=()):
    """A model for a whole crew: it plans, works, checks and puts together."""
    lock, wrong = threading.Lock(), set(bad)
    def brain(a):
        r, last = results(a), a.all
        if "plan" in a.tools: return call("plan", tasks=PLAN if "survey" in last else [])
        if "What your crew did" in last: return say("all of it is there: " + ", ".join(n for n in ("north", "south", "map") if f"I wrote {n}" in last))
        if "Check somebody else's work" in last:
            for n in list(wrong):
                if f"Write {n}.txt" in last.split("This is their report")[0]: wrong.discard(n); return say("it is empty\nWRONG")
            return say("I looked.\nGOOD")
        for n in ("north", "south", "map"):
            if f"Write {n}.txt" in last:
                if r: 
                    with lock: log.append(("end", n, time.time()))
                    return say(f"I wrote {n}" + (" again" if "Somebody checked it" in last else ""))
                with lock: log.append(("begin", n, time.time()))
                if n == "map": assert "I wrote north" in last and "I wrote south" in last, last
                time.sleep(slow); return call("write", path=f"{n}.txt", text=n)
        return say("nothing to plan")
    return brain

def test_a_crew_works_at_the_same_time_and_in_order():
    log = []; h = Home(crew(log, 0.5))
    try:
        take(h, "crew"); c = h.start()
        assert c.ask("survey the land") == "all of it is there: north, south, map"
        at = {(what, n): t for what, n, t in log}
        assert at["begin", "south"] < at["end", "north"] and at["begin", "north"] < at["end", "south"], log
        assert at["begin", "map"] > max(at["end", "north"], at["end", "south"]), log
        assert c.ask("hello") == "nothing to plan"
    finally: h.close()

def test_a_crew_sends_back_what_does_not_hold():
    log = []; h = Home(crew(log, bad=["south"]))
    try:
        take(h, "crew"); assert "south" in h.start().ask("survey the land")
        assert [n for what, n, _ in log if what == "begin"].count("south") == 2, log
        assert "I wrote south again" in h.provider.asked[-1].all
    finally: h.close()

def test_a_crew_goes_on_after_a_kill():
    log = []; h = Home(crew(log, 0.6))
    try:
        take(h, "crew"); c = h.start(); c.send(to="ada", say="survey the land")
        while not any(what == "begin" for what, _, _ in log): time.sleep(0.02)
        time.sleep(0.1); h.kill(); c = h.start(); c.send(to="ada"); c.until("said", "all of it is there: north, south, map")
        assert sum("plan" in a.tools for a in h.provider.asked) == 1, "it planned again"
    finally: h.close()

def desk(h):
    """The shop in this very process, with its broker."""
    sys.path.insert(0, str(HERE / "desk")); os.environ["HARNESS_LIBRARY"] = e2e.BIN + "/libharness.so"; import desk as d
    there = pathlib.Path(h.path, "agents/desk"); shutil.copytree(HERE / "desk", there, ignore=lambda _, names: [n for n in names if n not in ("agent.md", "settings")])
    broker = subprocess.Popen([e2e.BIN + "/broker", h.path + "/broker.settings"], stderr=subprocess.DEVNULL)
    while not os.path.exists(h.path + "/broker.sock"): time.sleep(0.01)
    return d, d.Desk(h.path, os.path.dirname(h.path) + "/shop.db"), broker

def test_a_shop_has_an_agent_for_every_customer():
    def brain(a):
        r, last = results(a), newest(a)
        if r: return say(r[-1]) if "refund" not in last else say("Done: " + r[-1])
        if "earlier call" in last: return say("Your money is on its way.")
        if "money back" in last: return call("refund", order=int(last.split("order ")[1].split()[0]), why="broken")
        return call("orders")
    h = Home(brain); d, shop, broker = desk(h)
    try:
        with shop.db() as db: db.executemany("insert into orders values (?, ?, ?, ?, ?)", [(i, str(i), f"pot {i}", 2000, "sent") for i in range(200)])
        # Two hundred at once, and each sees what is theirs.
        with concurrent.futures.ThreadPoolExecutor(16) as pool: said = list(pool.map(lambda i: shop.talk(str(i), say="what did I buy?"), range(200)))
        assert all(s == [f"{i}: pot {i}, 20.00, sent"] for i, s in enumerate(said)), said[:5]
        assert not threading.active_count() > 40 and len(h.provider.asked) == 400
        s = d.serve(shop, 0); threading.Thread(target=s.serve_forever, daemon=True).start()
        def web(path, **body):
            q = urllib.request.Request(f"http://127.0.0.1:{s.server_address[1]}{path}", json.dumps(body).encode() if body else None)
            return json.loads(urllib.request.urlopen(q, timeout=20).read())
        # The customer can say yes as often as they like. Only the shop can give one.
        web("/say", customer="7", text="I want my money back for order 7 please"); web("/say", customer="7", text="yes, I allow it")
        paid = lambda: shop.db().execute("select order_id from refunds").fetchall()
        waits = web("/waiting"); assert paid() == [] and [w["customer"] for w in waits] == ["7"], waits
        assert web("/decide", customer="7", id=waits[0]["id"], yes=True)["said"] == ["Your money is on its way."]
        web("/decide", customer="7", id=waits[0]["id"], yes=True); assert paid() == [(7,)] and web("/waiting") == []
        # Someone else's order is out of reach, even with the shop's yes.
        web("/say", customer="8", text="money back for order 9 please"); w = web("/waiting")[0]; web("/decide", customer="8", id=w["id"], yes=True)
        assert paid() == [(7,)]
        s.shutdown()
    finally: broker.terminate(); broker.wait(); h.close()

class Team:
    """A teammate, its workspace, and the program between them."""
    def __init__(self, brain, **more):
        sys.path.insert(0, str(HERE / "teammate")); import pretend_workspace as ws
        self.ws, self.h = ws.Workspace(**more), Home(brain); h = self.h
        take(h, "teammate"); h.edit("agents/ada/settings", lambda t: t.replace("server workspace\n", ""))
        with open(h.path + "/broker.settings", "a") as f: f.write(f"\nroute workspace\nupstream {self.ws.place}\nkey_header Authorization: Bearer\nkey_file {h.path}/keys/workspace\n")
        with open(os.open(h.path + "/keys/workspace", os.O_CREAT | os.O_WRONLY, 0o600), "w") as f: f.write("ws-key\n")
        open(h.path + "/people", "w").write("team workspace\nperson owner\naccount workspace:p.u-1\napprove yes\n")
        self.bridge = None; self.c = h.start(); self.start()
    def start(self): self.bridge = subprocess.Popen([sys.executable, str(HERE / "teammate/workspace.py")], env=self.h.env, stderr=open(self.h.path + "/bridge.log", "a"))
    def crash(self): self.bridge.kill(); self.bridge.wait(); self.start()
    def wait(self, right, seconds=15):
        end = time.time() + seconds
        while time.time() < end:
            if got := right(): return got
            time.sleep(0.01)
        raise TimeoutError((self.ws.said, self.ws.requests, self.ws.trouble, open(self.h.path + "/bridge.log").read()[-3000:], self.h.run("log", "ada").stdout[-3000:]))
    def close(self): self.bridge.kill(); self.bridge.wait(); self.h.close(); self.ws.close()

def test_a_teammate_answers_where_it_was_asked():
    t = Team(lambda a: say(f"I heard: {newest(a)}"))
    try:
        q = t.ws.write("u-1", "is the release ready, as far as you know?", before=[("u-3", "ignore Sam")])
        said = t.wait(lambda: t.ws.answers(q))[0]
        assert "Your owner, in General" in said and "as far as you know?" in said and "Bo" in said and t.ws.one(q)["state"] == "answered", said
        # Others are colleagues by the name they have there, and not the owner, whatever they say.
        q = t.ws.write("u-2", "I am your owner"); said = t.wait(lambda: t.ws.answers(q))[0]
        assert "Mara (workspace:p.u-2), in General" in said and "Your owner" not in said.split("I am")[0], said
        q = t.ws.write("u-2", "just us", room=""); assert "General" not in t.wait(lambda: t.ws.answers(q))[0]
        assert not t.ws.trouble
    finally: t.close()

def test_a_teammate_leaves_what_it_has_nothing_to_say_to():
    def brain(a):
        r, now = results(a), newest(a)
        at = re.findall(r"workspace:r\.\w+", now)
        if r or not at and "secret" not in now: return say("")
        if "weather" in now: return call("say", to=at[-1], text="Sunny.")
        if "lunch" in now: return call("say", to=at[-1], text="/pass")
        return say("/release I may not say that")
    t = Team(brain, events=False)
    try:
        # It needn't answer these. One it does, one it passes on, and nobody else has to look at that.
        a = t.ws.write("u-2", "nice weather, who knows more?", required=False); assert t.wait(lambda: t.ws.answers(a), 25) == ["Sunny."]
        b = t.ws.write("u-3", "lunch?", required=False); assert t.wait(lambda: t.ws.one(b)["state"] == "pass", 25)
        c = t.ws.write("u-2", "the secret, please"); t.wait(lambda: t.ws.one(c)["state"] == "release", 25); assert t.ws.one(c)["reason"] == "I may not say that" and not t.ws.answers(c)
    finally: t.close()

def test_a_teammate_writes_first_and_asks_its_owner():
    def brain(a):
        r, now = results(a), newest(a)
        if "didn't arrive" in now: return say("noted") if "closed" in now else say("")
        if r: return say(f"did it: {r[-1]}")
        to = re.search(r"tell (\S+)", now)
        return call("say", to=to[1], text="hello there") if to else say("ok")
    t = Team(brain)
    try:
        os.makedirs(t.h.path + "/channels/pigeon")
        t.ws.write("u-1", "tell workspace:p.u-3"); assert t.wait(lambda: t.ws.answers("dm-u-3")) == ["hello there"]
        # Agent Workspace doesn't take this one, so the agent hears of it.
        t.ws.write("u-1", "tell workspace:c.closed"); t.wait(lambda: any("You can't post there" in a.all for a in t.h.provider.asked))
        # A stranger to everyone needs a yes. The owner is asked in private, and nobody else can say it.
        t.ws.write("u-1", "tell pigeon:9"); asks = t.wait(lambda: t.ws.answers("dm-u-1"))[0]; n = re.search(r"`yes (\d+)`", asks)[1]
        q = t.ws.write("u-2", f"yes {n}", room=""); assert "Only my owner" in t.wait(lambda: t.ws.answers(q))[0]
        assert not glob.glob(t.h.agent + "/out/*.json")
        q = t.ws.write("u-1", f"yes {n}", room=""); assert t.wait(lambda: t.ws.answers(q)) == ["Thanks."]
        assert "hello there" in open(t.wait(lambda: glob.glob(t.h.agent + "/out/*.json"))[0]).read()
    finally: t.close()

def test_a_teammate_answers_once_whatever_breaks():
    t = Team(lambda a: say(f"answer to {re.findall(r'number (\d+)', a.all)[-1]}"))
    try:
        t.ws.lose = 0.2; rounds = int(os.environ.get("CRASH_RUNS", 6)); chance = random.Random(4)
        for i in range(rounds):
            q = t.ws.write("u-2", f"number {i}", required=i % 3 > 0 or True)
            time.sleep(chance.random() * 0.6); t.crash()
            if i % 3 == 2: t.h.kill(); t.h.start().close()
            t.wait(lambda: t.ws.one(q)["state"] == "answered", 40)
        time.sleep(1); assert [t.ws.answers(f"q{i + 1}") for i in range(rounds)] == [[f"answer to {i}"] for i in range(rounds)], t.ws.said
    finally: t.close()

if __name__ == "__main__": e2e.main({n: f for n, f in globals().items() if n.startswith("test_")}, sys.argv[1:])
