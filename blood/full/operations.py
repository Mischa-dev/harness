"""What somebody with several agents on a server asks: what they cost, what they did and how long it took, whether they are well, and
a file about it that can be shown to others. Real programs and a pretend model, as in e2e.py, which runs these."""
import glob, json, os, re, shutil, signal, subprocess, sys, time
from pretend import *
from everyday import show, once_there, soon, last_words

def rows(out):
    assert out.returncode == 0, out
    return [json.loads(l) for l in out.stdout.splitlines()]

def price(asked): return sum(a.size // 4 + 20 * 2 for a in asked)

def totals(h): return {a["name"]: a["total"] for a in show(h, show="agents")["agents"]}

def busy_brain(a):
    """Reads a page through a reader, hires a worker, and answers. What it is asked says which."""
    if not a.tools and "account" in a.all: return say(json.dumps({"account": "a page about money", "asks": "", "flags": []}))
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
        told = totals(h); bill = rows(h.run("cost", "--json")); paid = [r for r in bill if "kind" in r]
        assert sum(told.values()) == sum(r["cost"] for r in paid) == price(h.provider.asked), (told, price(h.provider.asked), paid)
        for name, total in told.items():
            assert total == sum(r["cost"] for r in paid if r["agent"] == name) == next(r["total"] for r in bill if r.get("total_of") == name)
        assert sum(r["calls"] for r in paid) == len(h.provider.asked)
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

def test_the_bill_shows_the_day_on_which_the_money_ran_out():
    h = Home(lambda a: say("ok"), "daily_limit 0.12\n")
    try:
        c = h.start(); c.send(to="ada", say="go"); c.f.readline(); once_there(lambda: h.run("status").stdout.count("budget is used up") or c.send(to="ada", say="go"))
        day = [r for r in rows(h.run("cost", "ada", "--json")) if "limit_of" in r][-1]; assert day["ran_out"] == 1 and day["limit_now"] == 120_000 and 0 < day["spent"] <= 120_000, day
        assert "ran out once" in h.run("cost").stdout; c.close()
    finally: h.close()
