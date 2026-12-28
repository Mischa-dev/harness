"""Long lives in the installed programs: what is still known after a talk was put away, what an agent does when nobody writes, and
what all of that costs. The clock can be moved, and the provider is pretend and counts."""
import json, os, re, time
from pretend import *
from days import Days

def _newest(a): return next((text(m) for m in reversed(a.messages) if m["role"] == "user"), "")
def _results(a):
    out = []
    for m in reversed(a.messages):
        if m["role"] == "user": break
        if m["role"] == "tool": out.insert(0, text(m))
    return out
def _asked(h): return [a for a in h.provider.asked if a.tools]
def _until(right, what, seconds=10):
    end = time.time() + seconds
    while not right():
        assert time.time() < end, what() if callable(what) else what
        time.sleep(0.01)

def test_what_was_said_before_a_talk_was_put_away_is_found_again():
    """Once because the agent looks for it, and once because it comes by itself with a question that has the same words. In between it is out of
    sight, or this would show nothing."""
    def brain(a): return call("recall", words="spare key barn") if "Look it up" in _newest(a) and not _results(a) else say(_results(a)[-1] if _results(a) else "Noted.")
    def talk(c, n, what): [c.ask(f"{what} number {i} was painted today.") for i in range(n)]
    h = Days(brain, "fold 1000\nkeep 0\n")
    try:
        c = h.start(); c.ask("The spare key of the barn hangs behind the third beam."); talk(c, 12, "Gutter"); c = h.later(kill=True, days=60); talk(c, 12, "Window")
        assert "third beam" not in _asked(h)[-1].all
        said = c.ask("Look it up, please."); before, after = _asked(h)[-2:]
        assert "third beam" not in before.all and "third beam" in said and "third beam" in after.all, said
        talk(c, 12, "Door"); assert "third beam" not in _asked(h)[-1].all, "it is still in sight"
        c.ask("Where does the spare key of the barn hang?"); assert "third beam" in _asked(h)[-1].all, _asked(h)[-1].all[-3000:]
        # What isn't there isn't made up, and one that was put away is no other agent's.
        assert h.run("new", "bea").returncode == 0; c.send(new="bea"); c.ask("Where does the spare key of the barn hang?", name="bea"); assert "third beam" not in _asked(h)[-1].all
    finally: h.close()

def test_a_very_long_talk_goes_on_and_keeps_what_was_noted():
    """Two hundred kilobytes in one conversation. No request grows with it, a note stays in sight, and so does what was promised for later."""
    def brain(a):
        last = _newest(a)
        if _results(a): return say("Noted.")
        if "allergic" in last: return call("remember", key="nuts", text="Mia is allergic to nuts")
        if "dentist" in last: return call("remind", key="dentist", at="2026-05-04 08:00", text="Tell Sam to call the dentist")
        return say("I see. " + "word " * 150)
    h = Days(brain, "fold 6000\n")
    try:
        c = h.start(); c.ask("Mia is allergic to nuts."); c.ask("Remind me of the dentist on 4 May at eight.")
        for i in range(60): c.ask(f"Chapter {i}. " + f"The harbour lay still on day {i}, and the boats knew nothing of it. " * 40)
        asked = _asked(h); assert sum(len(_newest(a)) for a in asked) > 150_000 and max(a.size for a in asked) < 60_000, max(a.size for a in asked)
        for a in asked[4:]: assert "Mia is allergic to nuts" in a.all and "call the dentist" in a.all, a.all[-3000:]
        c = h.later("2026-05-04 08:01"); _until(lambda: "Tell Sam to call the dentist" in _newest(_asked(h)[-1]), lambda: _newest(_asked(h)[-1])[-500:])
    finally: h.close()

def test_an_agent_that_looks_around_writes_only_with_a_reason():
    """Nobody writes. It is woken every hour, knows that nobody did, and says something once: when the washing is on the line and rain comes."""
    rain = lambda: os.path.exists(h.agent + "/files/rain")
    def brain(a):
        if "Nobody wrote" not in _newest(a) or _results(a): return say("Nothing to do.")
        return call("say", to="owner", text="Rain is coming, and the washing is out.") if rain() else say("Nothing to do.")
    h = Days(brain, "look_every 60\n")
    try:
        c = h.start(); assert c.ask("The washing is out.") == "Nothing to do."; n = len(_asked(h)); c.send(to="ada", watch=True); time.sleep(0.5); assert len(_asked(h)) == n, "before the hour is over"
        c = h.later(minutes=61); _until(lambda: len(_asked(h)) == n + 1, "it doesn't look around"); a = _asked(h)[-1]
        # `Nothing to do.` is for nobody, so nobody gets it.
        assert "Nobody wrote" in _newest(a), _newest(a); c.send(to="ada", watch=True); time.sleep(0.5); assert not [l for l in c.seen if "said" in l and l.get("from") == "ada" and l["said"] != "Nothing to do."] and len(_asked(h)) == n + 1
        os.makedirs(h.agent + "/files", exist_ok=True); open(h.agent + "/files/rain", "w").close(); c = h.later(minutes=61); c.send(to="ada", watch=True); assert "washing is out" in c.until("said", "Rain")["said"]
    finally: h.close()

def test_small_jobs_go_to_the_cheap_model():
    """What strangers write and what a tool brings from outside is read by the helper. The agent thinks with its own model, and the bill has the prices of both."""
    def brain(a): return say(json.dumps({"account": "somebody asks for the opening hours", "asks": "", "flags": []})) if not a.tools else say("At nine.")
    h = Days(brain, "helper small\n")
    try:
        h.edit("settings", lambda t: t + "\nmodel small\n  format openai\n  path /main/chat/completions\n  id cheap\n  input 0.1\n  output 0.2\n")
        os.makedirs(h.path + "/channels/pigeon", exist_ok=True); open(h.path + "/people", "w").write("strangers 2\nperson owner\naccount pigeon:7\n")
        c = h.start(); c.send(to="ada", by="pigeon:9", key="1", name="Lea", say="When do you open?"); _until(lambda: len(h.provider.asked) >= 2, lambda: str(c.seen))
        who = [(a.body["model"], bool(a.tools), "When do you open?" in a.all) for a in h.provider.asked]
        assert ("cheap", False, True) in who and all(m == ("pretend" if tools else "cheap") for m, tools, _ in who) and not any(t and raw for _, t, raw in who), who
        n = len(h.provider.asked); c.ask("And what do you do?"); assert [a.body["model"] for a in h.provider.asked[n:]] == ["pretend"]
    finally: h.close()

def test_most_of_what_is_sent_was_sent_before():
    """A provider that keeps what it has seen charges a tenth for that. So each request has to begin with the one before it, byte for byte, within a talk
    and within a turn. This one counts how much of it does."""
    def brain(a): return say("Done.") if _results(a) or "look" not in _newest(a) else call("look", path=".")
    h = Days(brain, "run ls\n")
    # Where a provider is asked to begin keeping isn't part of what was said, and moves on with each request.
    def bare(x): return {k: bare(v) for k, v in x.items() if k != "cache_control"} if isinstance(x, dict) else [bare(v) for v in x] if isinstance(x, list) else x
    def sent(a): return json.dumps(bare({"tools": a.body.get("tools"), "messages": a.body["messages"]}))
    def same(x, y): return next((i for i, (p, q) in enumerate(zip(x, y)) if p != q), min(len(x), len(y)))
    try:
        c = h.start()
        for i in range(20): c.ask(f"Please look at this, number {i}. " + "The boats lay still. " * 10)
        all = [sent(a) for a in _asked(h)]; assert len(all) == 40; old = sum(same(x, y) for x, y in zip(all, all[1:])); total = sum(map(len, all[1:]))
        assert old / total > 0.95 and _all_begin(all), (old / total, [round(same(x, y) / len(x), 3) for x, y in zip(all, all[1:])])
        # A message that comes hours later, and a restart, change nothing of what was sent.
        c = h.later(kill=True, minutes=3); c.ask("Are you back?"); x, y = [sent(a) for a in _asked(h)][-2:]; assert same(x, y) > len(x) * 0.97, same(x, y) / len(x)
    finally: h.close()

def _all_begin(all):
    """Each one goes on where the one before it ended, but for the bracket."""
    return sum(y.startswith(x[:-2]) for x, y in zip(all, all[1:])) >= len(all) - 1
