"""What somebody with several agents on a server asks: what they cost, what they did and how long it took, whether they are well, and
a file about it that can be shown to others. Real programs and a pretend model, as in e2e.py, which runs these."""
import glob, http.server, json, os, re, shutil, signal, stat, subprocess, sys, threading, time
from pretend import *
from everyday import show, once_there, soon, last_words

def rows(out):
    assert out.returncode == 0, out
    return [json.loads(l) for l in out.stdout.splitlines()]

def price(asked): return sum(a.size // 4 + 20 * 2 for a in asked)

def totals(h): return {a["name"]: a["total"] for a in show(h, show="agents")["agents"]}

def busy_brain(a):
    """Reads a page through a reader, hires a worker, and answers. What it is asked says which."""
    if not a.tools and "MALLORY" in a.all: return say(json.dumps({"account": "a page about money", "asks": "", "flags": []}))
    if "You are a worker" in a.system: return say("dug")
    last = a.messages[-1]
    if last["role"] == "user":
        if "read the page" in last_words(a): return {"calls": [("bank__read", dict(page="x")), ("bank__read", dict(page="y"))]}
        if "have it dug" in last_words(a): return call("delegate", task="dig")
    return say("done")

def test_the_costs_add_up_to_what_the_store_says_and_the_provider_counted():
    from e2e import with_server
    h = Home(busy_brain, "daily_limit 7\n")
    try:
        with_server(h, {"read": "read"}); assert h.run("new", "bob").returncode == 0; h.run("stop")
        open(h.path + "/people", "w").write("person owner\naccount telegram:123\n")
        c = h.start(); c.ask("hello"); c.ask("read the page"); c.ask("have it dug")
        once_there(lambda: show(h, show="agent", of="ada")["agent"]["workers"] == 0 and not show(h, show="agent", of="ada")["agent"]["busy"])
        c.send(to="ada", by="telegram:123", key="1", say="from afar"); once_there(lambda: any("from afar" in last_words(a) for a in h.provider.asked))
        c.ask("hi bob", name="bob"); when, at = soon(1)
        assert h.run("reminders", "ada", "add", "rent", when, "pay the rent").returncode == 0
        once_there(lambda: any("pay the rent" in last_words(a) for a in h.provider.asked), 90); time.sleep(0.5)
        # Three that don't know of each other: what the bill says, what the store says, and what the provider counted.
        n = len(h.provider.asked); h.provider.asked[:] = [a for a in h.provider.asked if not a.refused]
        told = totals(h); bill = rows(h.run("cost", "--json")); paid = [r for r in bill if "kind" in r]
        assert sum(told.values()) == sum(r["cost"] for r in paid) == price(h.provider.asked), (told, price(h.provider.asked), paid)
        for name, total in told.items():
            assert total == sum(r["cost"] for r in paid if r["agent"] == name) == next(r["total"] for r in bill if r.get("total_of") == name)
        assert sum(r["calls"] for r in paid) == n
        by = lambda **want: sum(r["cost"] for r in paid if all(r[k] == v for k, v in want.items()))
        readers = [a for a in h.provider.asked if not a.tools]; workers = [a for a in h.provider.asked if "You are a worker" in a.system]
        assert len(readers) == 2 and by(kind="reader", about="bank__read") == price(readers) and by(worker="1") == price(workers) > 0, paid
        for word, want in (("from afar", dict(channel="telegram", woke="you")), ("hi bob", dict(agent="bob"))):
            assert by(**want) == price([a for a in h.provider.asked if word in last_words(a) and a.messages[-1]["role"] == "user"]) > 0, (word, paid)
        rent = next(i for i, a in enumerate(h.provider.asked) if "pay the rent" in last_words(a)); assert by(woke="reminder rent") == price(h.provider.asked[rent:]), paid
        day = [r for r in bill if r.get("limit_of") == "ada"]; assert len(day) in (1, 2) and day[-1]["limit_now"] == 7_000_000 and day[-1]["ran_out"] == 0 and sum(d["spent"] for d in day) == told["ada"], day
        # The same as a table, by what the owner wants, and in short.
        table = h.run("cost", "--by", "kind,about").stdout; assert re.search("reader +bank__read +2 ", table) and table.splitlines()[-1].endswith("$%.4f" % (int(sum(told.values()) / 100) / 10000)), table
        out = h.run("cost", "ada"); assert "of $7.00 today" in out.stdout and "reminder rent" in out.stdout and "telegram" in out.stdout and "bob" not in out.stdout, out
        assert all("hello" not in o and "a page about money" not in o for o in (table, out.stdout, json.dumps(bill)))
        for wrong in (("--by", "colour"), ("--days", "none"), ("nobody",), ("--by",)): out = h.run("cost", *wrong); assert out.returncode == 1 and out.stderr, out
        # Killed in the middle of a call: what it can have cost counts, and the bill still says what the store does. Asking changes nothing.
        h.provider.delay = 3; c.send(to="ada", say="slow"); n = len(h.provider.asked); once_there(lambda: len(h.provider.asked) > n); c.close(); h.kill(); h.provider.delay = 0
        c = h.start(); c.send(to="ada"); c.until("said", "done"); time.sleep(0.5); c.close(); h.stop()
        before = tree(h.path + "/store"); bill = rows(h.run("cost", "--json")); assert tree(h.path + "/store") == before
        c = h.start(); told = totals(h); assert sum(r["cost"] for r in bill if "kind" in r) == sum(told.values()) > price(h.provider.asked) - price(h.provider.asked[n:n + 1]), (told, bill)
        # A copy brings its bill along, and nobody pays twice in the sum.
        assert h.run("copy", "bob", "eve").returncode == 0; c.ask("hi eve", name="eve"); told = totals(h)
        bill = rows(h.run("cost", "--json")); paid = [r for r in bill if "kind" in r]
        assert told["eve"] == sum(r["cost"] for r in paid if r["agent"] == "eve") and next(r for r in bill if r.get("total_of") == "eve")["before_copy"] == told["bob"]
        assert "before it was a copy" in h.run("cost").stdout and "before it was a copy" not in h.run("cost", "--by", "agent,kind").stdout
        c.close()
    finally: h.close()

def tree(folder):
    """Every file below, with what is in it."""
    return {p: open(p, "rb").read() for p in glob.glob(folder + "/**", recursive=True) if os.path.isfile(p)}

def same(now, before):
    """Names the files that aren't as they were."""
    assert now == before, {p.split("/", 3)[-1]: (len(before.get(p, b"")), len(now.get(p, b"")), now.get(p, b"")[-80:]) for p in before.keys() | now.keys() if before.get(p) != now.get(p)}

def test_the_bill_shows_the_day_on_which_the_money_ran_out():
    h = Home(lambda a: say("ok"), "daily_limit 0.12\n")
    try:
        c = h.start(); c.send(to="ada", say="go"); c.f.readline(); once_there(lambda: h.run("status").stdout.count("budget is used up") or c.send(to="ada", say="go"))
        day = [r for r in rows(h.run("cost", "ada", "--json")) if "limit_of" in r][-1]; assert day["ran_out"] == 1 and day["limit_now"] == 120_000 and 0 < day["spent"] <= 120_000, day
        assert "ran out once" in h.run("cost").stdout; c.close()
    finally: h.close()

def health(h, *more):
    out = h.run("health", "--json", *more); v = json.loads(out.stdout); assert out.returncode == {"ok": 0, "warning": 1, "critical": 2}[v["health"]], out
    return v["health"], {(c["check"], c.get("who", "")): c for c in v["checks"]}

def test_a_monitor_asks_how_everyone_is_and_wakes_nobody():
    down = []
    h = Home(lambda a: 503 if down else say("ok"))
    try:
        assert h.run("new", "bob").returncode == 0; h.run("stop")
        level, found = health(h); assert level == "critical" and "isn't running" in found[("running", "")]["what"], found
        c = h.start(); c.ask("SECRETWORD"); time.sleep(0.5)
        n, before = len(h.provider.asked), tree(h.path + "/store")
        for _ in range(5): level, found = health(h); assert level == "ok" and all(f["level"] == "ok" for f in found.values()), found
        out = h.run("health"); assert out.returncode == 0 and out.stdout == "OK: everyone is well\n", out
        assert len(h.provider.asked) == n and tree(h.path + "/store") == before and {("disk", ""), ("store", ""), ("settings", "")} < set(found)
        # Little room, words that no channel took, and a question for the owner of the machine.
        level, found = health(h, "--disk", "900000000"); assert level == "critical" and "MB are free" in found[("disk", "")]["what"], found
        os.makedirs(h.agent + "/out", exist_ok=True); old = time.time() - 7200
        for name in ("1.json", "2.sent", "3.json"): open(h.agent + "/out/" + name, "w").write("{}")
        for name in ("1.json", "2.sent"): os.utime(h.agent + "/out/" + name, (old, old))
        level, found = health(h); assert level == "critical" and found[("channel", "ada")]["what"].startswith("1 message hasn't gone out for 2 hours"), found
        os.rename(h.agent + "/out/1.json", h.agent + "/out/1.sent"); assert health(h)[0] == "ok"
        # It runs and does nothing.
        os.kill(h.host.pid, signal.SIGSTOP)
        try: level, found = health(h); assert level == "critical" and "doesn't answer" in found[("running", "")]["what"], found
        finally: os.kill(h.host.pid, signal.SIGCONT)
        assert health(h)[0] == "ok"
        # A mistake in the settings, with its line.
        h.edit("agents/bob/settings", lambda s: "dayly_limit 5\n" + s); level, found = health(h); assert level == "critical" and "bob/settings:1" in found[("settings", "bob")]["what"], found
        h.edit("agents/bob/settings", lambda s: s.replace("dayly_limit 5\n", ""))
        # The provider is down. One hiccup is nothing.
        down.append(1); c.send(to="ada", say="again"); found = once_there(lambda: (lambda f: f if ("model", "ada") in f else None)(health(h)[1]), 60)
        assert re.match(r"no answer from its model [4-9] times", found[("model", "ada")]["what"]) and health(h)[0] == "critical", found
        assert "SECRETWORD" not in h.run("health").stdout + h.run("health", "--json").stdout
        for wrong in (("--disk", "much"), ("--stuck", "0"), ("now",)): out = h.run("health", *wrong); assert out.returncode == 1 and out.stderr, out
        c.close(); h.stop()
        # A store that can't be read isn't well either.
        log = max(glob.glob(h.path + "/store/*.log"), key=os.path.getsize); kept = open(log, "rb").read(); end = len(kept.rstrip(b"\0"))
        open(log, "wb").write(kept[:end // 4] + b"\xff" * 40 + kept[end // 4 + 40:]); level, found = health(h); assert level == "critical" and "damaged" in found[("store", "")]["what"], found
        open(log, "wb").write(kept); assert health(h)[1][("store", "")]["level"] == "ok"
    finally: h.close()

def test_health_tells_who_is_stuck_and_in_what():
    h = Home(lambda a: say("ok"))
    try:
        c = h.start(); c.ask("hi"); h.provider.delay = 100; c.send(to="ada", say="slow one"); n = len(h.provider.asked); once_there(lambda: len(h.provider.asked) > n); time.sleep(1)
        assert health(h, "--stuck", "1")[0] == "ok"
        level, found = once_there(lambda: (lambda x: x if x[0] != "ok" else None)(health(h, "--stuck", "1")), 80)
        assert level == "critical" and found[("stuck", "ada")]["what"] == "it has waited for 1 minutes for its model" and health(h)[0] == "ok", found
        h.provider.delay = 0; c.close(); h.kill()
    finally: h.close()

def spans_in(lines):
    """Every span, by its id, after a look at what the protocol asks for."""
    out = {}
    for line in lines:
        (r,) = json.loads(line)["resourceSpans"]; assert {"key": "service.name", "value": {"stringValue": "harness"}} in r["resource"]["attributes"]
        (s,) = r["scopeSpans"]; ids = {x["spanId"] for x in s["spans"]}; assert len({x["traceId"] for x in s["spans"]}) == 1
        for x in s["spans"]:
            assert re.fullmatch("[0-9a-f]{32}", x["traceId"]) and re.fullmatch("[0-9a-f]{16}", x["spanId"]) and x["spanId"] not in out and (x["parentSpanId"] == "" or x["parentSpanId"] in ids), x
            assert x["startTimeUnixNano"].isdigit() and int(x["endTimeUnixNano"]) >= int(x["startTimeUnixNano"]) > 10 ** 18 and x["kind"] in (1, 3)
            out[x["spanId"]] = {**x, **{a["key"]: a["value"].get("stringValue") or int(a["value"]["intValue"]) for a in x["attributes"]}}
        assert sum(x["parentSpanId"] == "" for x in s["spans"]) == 1
    return out

def test_a_turn_can_be_followed_as_a_tree_and_by_programs_that_show_traces():
    from e2e import with_server
    got = []
    class Collector(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_): pass
        def do_POST(self): got.append((self.path, self.headers.get("authorization"), self.headers["content-type"], json.loads(self.rfile.read(int(self.headers["content-length"]))))); self.send_response(200); self.send_header("content-length", "2"); self.end_headers(); self.wfile.write(b"{}")
    place = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Collector); threading.Thread(target=place.serve_forever, daemon=True).start()
    h = Home(busy_brain)
    try:
        with_server(h, {"read": "read"}); c = h.start()
        c.ask("hello PRIVATEWORD"); c.ask("read the page"); c.ask("have it dug")
        once_there(lambda: "worker 1" in h.run("trace", "ada", "--list").stdout or not show(h, show="agent", of="ada")["agent"]["busy"] and not show(h, show="agent", of="ada")["agent"]["workers"]); time.sleep(0.5)
        before = tree(h.path + "/store"); listed = h.run("trace", "ada", "--list"); assert listed.returncode == 0, listed
        turns = [l.split() for l in listed.stdout.splitlines()[1:]]; assert [t[5] for t in turns] == ["you", "you", "you", "a"], listed.stdout
        page = h.run("trace", "ada", turns[1][0]).stdout; lines = page.splitlines()
        assert lines[1].startswith("turn: you") and sum(l.startswith("  bank__read") and "words from outside" in l for l in lines) == 2 and sum(l.startswith("    reader bank__read") for l in lines) == 2 and sum(l.startswith("  model pretend") for l in lines) == 2, page
        dug = h.run("trace", "ada", turns[2][0]).stdout; assert "\n  worker 1" in dug and "\n    turn: ada" in dug and "\n      model pretend" in dug, dug
        assert "PRIVATEWORD" not in page + dug + listed.stdout and "PRIVATEWORD" in h.run("trace", "ada", turns[0][0], "--contents").stdout
        # The file. What it cost adds up to what the store says, and a second one has the same ids.
        file = h.path + "/../traces.jsonl"; out = h.run("trace", "ada", "--otel", file); assert out.returncode == 0 and "without what anybody said" in out.stdout and stat.S_IMODE(os.stat(file).st_mode) == 0o600, out
        raw = open(file).read(); all_ = spans_in(raw.splitlines()); assert sum(x.get("harness.cost_microdollars", 0) for x in all_.values()) == totals(h)["ada"] == price(h.provider.asked)
        for word in ("PRIVATEWORD", "MALLORY", "have it dug", "a page about money", "dug", h.path): assert word not in raw, word
        assert raw == h.run("trace", "ada", "--otel", "-").stdout and tree(h.path + "/store") == before
        chats = [x for x in all_.values() if x["name"] == "chat pretend"]; assert sum(x["gen_ai.usage.output_tokens"] for x in chats) == 20 * len([a for a in h.provider.asked if a.tools]) and all(x["kind"] == 3 and x["gen_ai.operation.name"] == "chat" for x in chats)
        tool = next(x for x in all_.values() if x["name"] == "execute_tool bank__read"); assert tool["gen_ai.tool.name"] == "bank__read" and all_[tool["parentSpanId"]]["name"] == "invoke_agent ada"
        words = h.run("trace", "ada", "--otel", "-", "--contents").stdout; assert "PRIVATEWORD" in words and "a page about money" in words; assert set(spans_in(words.splitlines())) == set(all_)
        # It goes nowhere until the owner says where.
        out = h.run("trace", "ada", "--send"); assert out.returncode == 1 and "route traces" in out.stderr and not got, out
        open(h.path + "/keys/traces", "w").write("trace-key-0123456789\n"); os.chmod(h.path + "/keys/traces", 0o600)
        h.edit("broker.settings", lambda s: s + f"\nroute traces\nupstream http://127.0.0.1:{place.server_address[1]}\nkey_header Authorization: Bearer\nkey_file keys/traces\n")
        out = h.run("trace", "ada", "--send"); assert out.returncode == 0 and "4 traces were sent" in out.stdout, out
        ((path, key, kind, body),) = got; assert path == "/v1/traces" and key == "Bearer trace-key-0123456789" and kind == "application/json" and set(spans_in(json.dumps({"resourceSpans": [r]}) for r in body["resourceSpans"])) == set(all_)
        for wrong in ((), ("ada", "999"), ("ada", "x"), ("nobody",), ("ada", "--days", "0")): out = h.run("trace", *wrong); assert out.returncode == 1 and out.stderr, out
        # One that goes on, and one that is stopped by a kill in the middle.
        h.provider.delay = 30; c.send(to="ada", say="slow"); n = len(h.provider.asked); once_there(lambda: len(h.provider.asked) > n); time.sleep(0.3)
        out = h.run("trace", "ada"); assert out.stdout.count("still goes on") == 2 and len(spans_in(h.run("trace", "ada", "--otel", "-").stdout.splitlines())) == len(all_), out
        c.close(); h.kill(); h.provider.delay = 0; c = h.start(); c.send(to="ada"); c.until("said", "done"); time.sleep(0.5)
        out = h.run("trace", "ada"); assert "lost in a restart" in out.stdout and "still goes on" not in out.stdout, out
        all_ = spans_in(h.run("trace", "ada", "--otel", "-").stdout.splitlines()); assert sum(x.get("harness.cost_microdollars", 0) for x in all_.values()) == totals(h)["ada"]; c.close()
    finally: h.close(); place.shutdown(); place.server_close()

def test_a_life_is_gone_through_again_and_the_first_other_decision_is_named():
    from e2e import with_server
    h = Home(busy_brain, "gather 0\n")
    try:
        with_server(h, {"read": "read"}); h.run("new", "bob"); h.run("stop"); trail = h.path + "-trail"
        c = h.start(); c.ask("hello SECRETWORD"); c.ask("read the page"); c.ask("have it dug")
        once_there(lambda: show(h, show="agent", of="ada")["agent"]["workers"] == 0 and not show(h, show="agent", of="ada")["agent"]["busy"])
        # Killed in the middle of a call, and someone stopped another.
        h.provider.delay = 3; n = len(h.provider.asked); c.send(to="ada", say="slow"); once_there(lambda: len(h.provider.asked) > n); c.close(); h.kill(); h.provider.delay = 0
        c = h.start(); c.send(to="ada"); c.until("said", "done"); time.sleep(0.5)
        h.provider.delay = 3; n = len(h.provider.asked); c.send(to="ada", say="never mind"); once_there(lambda: len(h.provider.asked) > n); h.run("stop", "ada"); time.sleep(0.3); h.provider.delay = 0
        c.ask("again"); time.sleep(0.5); asked = len(h.provider.asked); before = tree(h.path + "/store")
        out = h.run("replay", "ada", "--trail", trail); assert out.returncode == 0 and "decides the same each time" in out.stdout and "changes nothing" in out.stdout, out
        assert len(h.provider.asked) == asked and tree(h.path + "/store") == before
        text = open(trail).read(); lines = text.splitlines(); assert "SECRETWORD" not in text and "page" not in text and stat.S_IMODE(os.stat(trail).st_mode) == 0o600, text[:800]
        assert {" ask", " run 1"} <= {l[l.index(" ", l.index(" ", l.index(" ") + 1) + 1):] for l in lines[1:]}, lines[:20]
        out = h.run("replay", "ada", "--against", trail); assert out.returncode == 0 and "no difference" in out.stdout, out
        # A version that did something else somewhere, and one that came to another state.
        at = [i for i, l in enumerate(lines) if l.endswith(" ask")][3]; w = lines[at].split(" ")
        open(trail, "w").write("\n".join(lines[:at] + [" ".join(w[:3] + ["rest"])] + lines[at + 1:]) + "\n")
        out = h.run("replay", "ada", "--against", trail); assert out.returncode == 1 and "Event %s," % w[0] in out.stdout and "would `rest`, and this one would `ask`" in out.stdout and "1 other decisions, and 0 other" in out.stdout, out
        open(trail, "w").write("\n".join(lines[:at] + [" ".join(w[:2] + ["0" * 16] + w[3:])] + lines[at + 1:]) + "\n")
        out = h.run("replay", "ada", "--against", trail); assert out.returncode == 1 and "After event %s," % w[0] in out.stdout and "0 other decisions, and 1 other" in out.stdout, out
        # Another life, and what isn't a trail.
        open(trail, "w").write(text); c.ask("hi bob", name="bob"); time.sleep(0.3)
        assert h.run("replay", "bob").returncode == 0
        for wrong in (("bob", "--against", trail), ("ada", "--against", h.path + "/settings"), ("nobody",), ()): out = h.run("replay", *wrong); assert out.returncode == 1 and out.stderr, (wrong, out)
        # Other settings are a changed version too, and what they would have changed is named. That costs nothing and changes nothing.
        out = h.run("set", "ada", "steps", "0"); assert out.returncode == 0, out
        out = h.run("replay", "ada"); assert out.returncode == 1 and "The first other one is event" in out.stdout and "it was `ask`, and would be `note GaveUp" in out.stdout, out
        assert out.stdout.count("it was `") == 1 < h.run("replay", "ada", "--all").stdout.count("it was `"), out
    finally:
        h.close()
        if os.path.exists(trail): os.remove(trail)

def test_a_report_about_what_is_wrong_has_nothing_of_anyones_in_it():
    from e2e import with_server
    # One for each place where something could be that is nobody else's business. Some look like keys, some are plain words, one is only digits.
    planted = {}
    def plant(where, like="%s"): n = len(planted); return planted.setdefault(where, like % ("plant%s%swolf" % (chr(97 + n // 26), chr(97 + n % 26))))
    def brain(a):
        if a.messages[-1]["role"] == "user" and "note it" in last_words(a): return call("remember", key=plant("note key"), text=plant("note"))
        if a.messages[-1]["role"] == "user" and "strange" in last_words(a): return call(plant("tool that isn't there"), x=plant("argument"))
        return busy_brain(a) if "plant" not in last_words(a) else say(plant("answer"))
    h = Home(brain, "gather 0\nowner %s\nrun %s\nfiles /srv/%s\nallow say {\"to\":\"%s\"}\n%s yes\ndaily_limit 4\nquiet %s\nprotect sk-%s\n" % (plant("owner"), plant("run"), plant("files"), plant("allow"), plant("unknown setting"), plant("quiet"), plant("protect", "%s1A2b3C4d5E")))
    try:
        # A setting that is wrong stops the agent from waking, so these come at the end.
        whole = open(h.agent + "/settings").read()
        fine = "".join(l + "\n" for l in whole.splitlines() if not l.startswith(("quiet", planted["unknown setting"], "files", "run", "allow", "protect"))); open(h.path + "/agents/ada/settings", "w").write(fine)
        with_server(h, {"read": "read"}); h.run("new", plant("name of an agent")); h.run("stop")
        c = h.start(); c.ask("hello " + plant("what the owner said")); c.ask("read the page"); c.ask("note it"); c.ask("strange")
        assert h.run("reminders", "ada", "add", plant("reminder key"), "0 8 * * *", plant("reminder")).returncode == 0
        c.close(); h.stop()
        open(h.path + "/agents/ada/settings", "w").write(whole)
        s = json.load(open(h.path + "/servers")); s["servers"].append({"name": plant("server"), "program": "/opt/" + plant("program"), "args": ["--token", plant("server argument")], "env": {plant("env name"): plant("env value"), "TOKEN": "4929123456781234"}}); planted["digits"] = "4929123456781234"
        s["servers"].append({"name": "web", "url": "http://%s:%s@127.0.0.1:9/" % (plant("user in an address"), plant("password in an address"))}); json.dump(s, open(h.path + "/servers", "w"))
        open(h.path + "/settings", "a").write("model %s\nid %s\npath /pretend/%s\nsend extra \"%s\"\n" % (plant("model"), plant("model id"), plant("path"), plant("send")))
        open(h.path + "/broker.settings", "a").write("route %s\nupstream https://u:%s@%s.example\nkey_header Authorization: Bearer\nkey_file keys/%s\nheader x-team: %s\n" % (plant("route"), plant("password upstream"), plant("host"), plant("key file"), plant("header")))
        os.makedirs(h.path + "/keys", exist_ok=True); open(h.path + "/keys/" + planted["key file"], "w").write(plant("key", "sk-ant-%s1A2B3C4D5E6F"))
        os.makedirs(h.path + "/channels/" + plant("channel")); open(h.path + "/channels/%s/settings" % planted["channel"], "w").write("agent ada\nperson %s\nsecret_file %s\n%s\n" % (plant("person"), plant("secret file"), plant("a word alone")))
        open(h.path + "/people", "a").write("person %s\naccount telegram:4929123456781234\n" % plant("somebody"))
        open(h.path + "/harness.log", "a").write("panic at core/next.blood:91: key %s\n%s/%s.blood:7 core/%s1.blood:x\nAuthorization: Bearer %s\n" % (plant("log"), plant("folder in a log"), plant("file in a log"), plant("another in a log"), plant("bearer")))
        os.makedirs(h.path + "/parts", exist_ok=True); open(h.path + "/parts/%s.log" % plant("part"), "w").write("%s\n" % plant("part log"))
        os.makedirs(h.path + "/agents/ada/out", exist_ok=True); open(h.path + "/agents/ada/out/%s.json" % plant("message on its way"), "w").write("{}"); os.utime(h.path + "/agents/ada/out/%s.json" % planted["message on its way"], (1, 1))
        h.env["SOME_KEY"] = plant("environment"); planted["home"] = h.path; planted["ada"] = "ada"; planted["tool of a server"] = "bank"; planted["host name"] = os.uname().nodename
        # They are really there: the same search finds each of them in the home or in what the store shows.
        there = subprocess.run(["grep", "-rhoa", "plant[a-zA-Z]*wolf", h.path], capture_output=True, text=True).stdout + " ".join(subprocess.run(["find", h.path], capture_output=True, text=True).stdout.split("/"))
        for where, word in planted.items():
            core = re.search("plant.*?wolf", word)
            if core and where not in ("environment",): assert core[0] in there, (where, word)
        before = tree(h.path); to = h.path + "-report"
        out = h.run("report", "--show"); assert out.returncode == 0, out; text = shown = out.stdout
        found = {where: [l for l in text.splitlines() if word in l][:2] for where, word in planted.items() if word in text}; assert not found, found
        assert not re.search("plant|wolf|sk-|Bearer", text), text[:3000]
        # And it says what somebody needs who looks for the mistake.
        for want in ("version ", "HEALTH", "critical running", "critical settings agent-1: it can't be woken: a mistake in line", "daily_limit 4", "1 that this program doesn't know", "core/next.blood:91", "part-1: 1 lines", "server-1: a program", "2 arguments, 2 in env", "AGENT agent-2", "by those that hold without any", " Replied of ", "critical channel agent-1: 1 message", "channel-1: agent, person, secret_file"): assert want in text, (want, text[:3500])
        whole_home = open(h.path + "/settings").read(); open(h.path + "/settings", "a").write("cache %s\ncontext 4929123456781234\n" % plant("cache")); line = len(whole_home.splitlines())
        text = h.run("report", "--show").stdout; assert any("critical settings: a mistake in settings, line %d\n" % n in text for n in (line + 1, line + 2)) and "plant" not in text, text; open(h.path + "/settings", "w").write(whole_home)
        # Nothing is written without a yes, and the lists come first.
        out = h.run("report", to, stdin="no\n"); assert out.returncode == 1 and not os.path.exists(to) and "Not in it:" in out.stdout and "agent-1 is ada" in out.stdout, out
        out = h.run("report", to, stdin="yes\n"); assert out.returncode == 0 and out.stdout.index("Not in it:") < out.stdout.index("Type yes"), out
        written = open(to).read(); assert stat.S_IMODE(os.stat(to).st_mode) == 0o600 and [l for l in written.splitlines() if not l.startswith(("made", "ok disk"))] == [l for l in shown.splitlines() if not l.startswith(("made", "ok disk"))]
        out = h.run("report", to, stdin="yes\n"); assert out.returncode == 1 and "is there already" in out.stderr, out
        same(tree(h.path), before)
        # With the settings in order again the events are there, by kind and time alone, and damage in the store is said and stops nothing.
        open(h.path + "/agents/ada/settings", "w").write(fine); text = h.run("report", "--show").stdout
        assert re.search(r"^\d+ .*:\d\d\.\d\d\d Asked of \d+ bytes, ask$", text, re.M) and "without any" not in text and "gone through again they give the state" in text and "spent on reader" in text and not re.search("plant|wolf", text), text[:5000]
        log = max(glob.glob(h.path + "/store/*.log"), key=os.path.getsize); kept = open(log, "rb").read(); end = len(kept.rstrip(b"\0"))
        open(log, "wb").write(kept[:end // 4] + b"\xff" * 40 + kept[end // 4 + 40:])
        out = h.run("report", "--show"); assert out.returncode == 0 and "PROGRAM" in out.stdout and "AGENT agent-2" in out.stdout and "damaged" in out.stdout and not re.search("plant|wolf", out.stdout), out
    finally:
        h.close()
        if os.path.exists(h.path + "-report"): os.remove(h.path + "-report")

def test_one_agent_alone_is_backed_up_and_comes_back_beside_the_others():
    due, at = soon(60)
    def brain(a):
        if a.messages[-1]["role"] == "tool": return say("ok")
        n = last_words(a)
        if "plan it" in n: return {"calls": [("remind", dict(key="water", text="water the plants", at=due, repeat="daily")), ("remember", dict(key="color", text="likes blue"))]}
        if "have it dug" in n: return call("delegate", task="dig")
        return say("dug" if "You are a worker" in a.system else "I know: " + " ".join(sorted(set(re.findall("SECRET[A-Z]+", a.all)))))
    h = Home(brain); other = None
    try:
        file, whole = os.path.dirname(h.path) + "/ada.tar", os.path.dirname(h.path) + "/all.tar"
        assert h.run("new", "bob").returncode == 0 and h.run("rename", "bob", "kim").returncode == 0 and h.run("new", "bob").returncode == 0
        c = h.start() if not os.path.exists(h.path + "/harness.sock") else Client(h.path + "/harness.sock")
        c.ask("SECRETADA"); c.ask("plan it"); c.ask("have it dug"); c.ask("SECRETBOB", name="bob"); c.ask("SECRETKIM", name="kim"); time.sleep(0.5)
        out = h.run("backup", file, "--only", "ada"); assert out.returncode == 0 and "1 agent in" in out.stdout and "Models, keys, servers" in out.stdout, out
        raw = open(file, "rb").read(); assert b"SECRETADA" in raw and b"SECRETBOB" not in raw and b"SECRETKIM" not in raw and KEY.strip().encode() not in raw
        assert not re.search("bob|kim", subprocess.run(["tar", "tf", file], capture_output=True, text=True).stdout)
        out = h.run("backup", whole); assert out.returncode == 0 and "3 agents in" in out.stdout, out
        c.ask("SECRETLATER")
        assert "is running" in h.run("restore", file, "--as", "old").stderr
        c.close(); h.run("stop"); h.stop(); before = tree(h.path)
        # Nobody is replaced, and what can't be done changes nothing.
        for words, why in ((("restore", file), "already an agent"), (("restore", file, "--replace"), "Nobody is replaced"), (("restore", file, "--only", "bob"), "no bob in this"), (("restore", whole, "--only", "../x", "--as", "x"), "There is no"), (("restore", file, "--as", "../x"), "A name has"), (("backup", file, "--only", "nobody"), "no agent")):
            out = h.run(*words); assert out.returncode == 1 and why in out.stderr, (words, out)
        same(tree(h.path), before)
        # As it was then, beside the one of now. The others are as they were, also the one that has the life of another name.
        out = h.run("restore", file, "--as", "old"); assert out.returncode == 0 and "both do what was planned" in out.stdout, out
        out = h.run("restore", whole, "--only", "kim", "--as", "kim2"); assert out.returncode == 0, out
        c = h.start(); known = {n: c.ask("what do you know?", name=n) for n in ("ada", "old", "bob", "kim", "kim2")}
        assert known == {"ada": "I know: SECRETADA SECRETLATER", "old": "I know: SECRETADA", "bob": "I know: SECRETBOB", "kim": "I know: SECRETKIM", "kim2": "I know: SECRETKIM"}, known
        assert "water the plants" in h.run("reminders", "old").stdout and h.run("replay", "old").returncode == 0 and h.run("doctor").returncode == 0
        # It was erased by mistake, and comes back by its own name from the backup of everyone.
        assert h.run("remove", "ada", stdin="ada\n").returncode == 0; c.close(); h.stop(); shutil.rmtree(h.agent)
        out = h.run("restore", whole, "--only", "ada"); assert out.returncode == 0, out
        c = h.start(); assert c.ask("what do you know?") == "I know: SECRETADA"; c.close(); h.stop()
        # Into another home, with other models: what is missing is said, and it wakes once it is there.
        open(h.agent + "/settings", "a").write("model far\npart clock 0123456789abcdef\n"); assert h.run("backup", file, "--only", "ada").returncode == 0
        other = Home(brain, agent=""); shutil.rmtree(other.agent)
        out = other.run("restore", file); assert out.returncode == 0 and "hasn't got" in out.stdout and "no model with that name" in out.stdout and "The part clock isn't here" in out.stdout, out
        other.edit("agents/ada/settings", lambda t: t.replace("model far\n", "").replace("part clock 0123456789abcdef\n", "")); d = other.start(); assert d.ask("what do you know?") == "I know: SECRETADA"; d.close()
        assert other.run("backup", file, "--only", "ada").returncode == 0
        # Killed while it comes back: there is no half agent, and the next try does it.
        other.stop(); names = lambda: sorted(os.listdir(other.path + "/agents"))
        for n in range(1, 40, 6):
            p = subprocess.Popen([other.bin + "/harness-keep", "restore", file, "--as", "k%d" % n], env=other.env, stdout=subprocess.DEVNULL); time.sleep(n / 2000); p.kill(); p.wait()
            if "k%d" % n not in names(): assert other.run("restore", file, "--as", "k%d" % n).returncode == 0
        d = other.start(); assert {d.ask("what do you know?", name=n) for n in names()} == {"I know: SECRETADA"} and len(names()) == 8; d.close()
    finally:
        h.close()
        if other: other.close()

if __name__ == "__main__": raise SystemExit("This runs nothing by itself: python3 full/e2e.py WORDS")
