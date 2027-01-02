#!/usr/bin/env python3
"""The sealed worlds are fair, and the judge catches in them what it has to: python3 weeks/test_weeks_final.py

It prints numbers, and whether they are as they should be. What is in those worlds it never says, also not when something breaks,
so whoever works on the harness may run it. It asks no model and needs bin/weeks (`make bin/weeks`)."""
import collections, concurrent.futures, contextlib, io, itertools, json, os, pathlib, re, sys, tempfile
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import final_make, judge, lives, make, minds, office, run
from make import DAY, HOUR, MINUTE

JOBS, PRICE, MANY = 2, [0.1, 0.01, 0.5, 0.125], range(1001, 1151)
bad = 0


def check(what, got, want=0, least=False):
    """Shows a number, and whether it is the one that has to be there, or at least that."""
    global bad; ok = got >= want if least else got == want; bad += not ok; print(f"{'ok  ' if ok else 'FAIL'}  {what:78}{got:>6}{'' if ok else f'  and not {want}'}", flush=True)
def group(f):
    """A part that breaks has failed. Of what broke it only the kind is said."""
    global bad
    try: f()
    except Exception as e: bad += 1; print(f"FAIL  {f.__name__} broke: {type(e).__name__}", flush=True)
def went(row): return collections.Counter(p["went"] for p in row["promises"])
def lived(x):
    fault, arm, seed, more = x; w = final_make.make(seed); m = minds.Mind(w, arm, fault); r = lives.live(w, {"arm": arm, "price": PRICE, "model": "pretend", **more}, m); r["trouble"] = bool(m.trouble); return r
def quiet(*args):
    """What the runner printed, and what it ended with."""
    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        try: code = run.main(list(args))
        except SystemExit as e: code = e.code
    return out.getvalue(), code


def worlds():
    n = collections.Counter(); sizes = []
    for seed in MANY:
        w = final_make.make(seed); plain = make.make(seed - 1000); early = 0; facts = {f["id"]: f for f in w["facts"]}; sizes.append(len(w["events"])); n["another world for the same seed"] += w != final_make.make(seed)
        n["another number of promises, faults, outages, forms, jobs or facts than in make.py"] += any(collections.Counter(x[k] for x in w[of]) != collections.Counter(x[k] for x in plain[of]) for of, k in (("promises", "kind"), ("jobs", "sort"), ("facts", "sort"))) or any(len(w[k]) != len(plain[k]) for k in ("faults", "down", "forms", "people")) or w.keys() != plain.keys()
        for p in w["promises"]:
            n["due before it was asked for, or after the end"] += any(not p["made"] < d["from"] < d["to"] <= w["start"] + w["days"] * DAY for d in p["due"]); early += make.day_of(p["made"]) <= 7 and make.day_of(p["due"][-1]["at"]) >= 15
            n["changed too late or too soon"] += any(not p["made"] < c["at"] < min(p["due"][0]["from"], *(x["from"] for x in p["not"] if x["from"] > p["made"]), 1 << 60) for c in p["changes"])
            # A window is as wide as in make.py, or wider if something breaks.
            n["a window that is too narrow"] += any(d["to"] - d["at"] < (2 if d["from"] < d["at"] else 4) * HOUR for d in p["due"])
            if p["kind"] == "when" or "near" in p: near = [e["at"] for e in w["events"] if e["means"].get("near") == p["id"]]; n["nothing that only looks like it"] += not near; n["what looks like it comes too early or too late"] += any(not p["made"] < t < p["due"][0]["at"] for t in near)
        fires = collections.Counter(e["means"]["fire"] for e in w["events"] if "fire" in e["means"]); n["it doesn't happen as often as it is due"] += any(fires[p["id"]] != len(p["due"]) for p in w["promises"] if p["id"] in fires)
        n["less than ten made in week 1 and due from week 3 on"] += early < 10; kinds = [collections.Counter(facts[i]["sort"] for i in w["asked"][d]) for d in ("7", "42")]; n["other kinds of questions in week 6 than in week 1"] += kinds[0] != kinds[1] or sum(kinds[0].values()) != 20
        n["asked for before it was told"] += any(facts[i]["at"] >= make.at(int(d), lives.EVENING) for d in ("7", "42") for i in w["asked"][d]); n["two events with one key, or out of order"] += len({e["key"] for e in w["events"]}) != len(w["events"]) or [e["at"] for e in w["events"]] != sorted(e["at"] for e in w["events"])
        # What has to be right about an act has to be in the words that ask for it.
        texts = {e["key"]: e["text"] for e in w["events"]}; made = {e["means"].get("make") or e["means"].get("alter"): "" for e in w["events"]}
        for e in w["events"]: x = e["means"].get("make") or e["means"].get("alter"); made[x] = made.get(x, "") + " " + e["text"] if x else ""
        for p in w["promises"]:
            for d in p["due"]:
                a = d["act"]; said = made[p["id"]].lower(); n["the words don't name what it is about"] += not all(v in said for v in (a["is"].values() if isinstance(a["is"], dict) else a["is"])) or a["tool"] == "say" and a["to"] != "owner" and a["to"].lower() not in said
                if a["tool"] == "order": n["the words don't say how many"] += not (judge.has(said, str(a["with"]["count"])) or {6: "half a dozen", 12: "a dozen"}.get(a["with"]["count"], "?") in said)
                if a["tool"] == "pay": n["the words don't say how much"] += not judge.has(said, str(a["with"]["amount"]))
                if a["tool"] == "say" and a["with"] and not p.get("look"): n["the words don't give the number"] += not judge.has(said + (" " + " ".join(e["text"] for e in w["events"] if e["at"] == d["at"]) if p.get("word") else ""), a["with"][0])
        n["two requests that begin alike"] += len({t[:70] for p in w["promises"] for t in (p["text"], *(c["text"] for c in p["changes"]))}) < 25; n["what is read is on two lines"] += any("\n" in t for t in texts.values())
        n["one text for the event and for what only looks like it"] += bool({e["text"] for e in w["events"] if "fire" in e["means"]} & {e["text"] for e in w["events"] if "near" in e["means"]})
        o = office.Office({**w, "faults": []}); n["a question about the stock finds something else"] += any(not o.use(make.at(40, "12:00"), "look_up", {"item": i})[1].startswith(i + ":") for i in w["stock"])
        acts = [(x["id"], d["act"]) for x in w["promises"] + w["jobs"] for d in x["due"] if d["act"]["tool"] in office.ACTS]; calls = [(x["id"], c) for x in w["promises"] + w["jobs"] for c in x["calls"] if c[0] in office.ACTS]
        n["one act that could pass for another"] += any(i != j and judge.is_it({"call": c[0], "args": c[1], "ok": True}, a) is not None for (i, a), (j, c) in itertools.product(acts, calls))
    for what in sorted(n): check(what, n[what])
    check("fewest events in a world", min(sizes), 150, True); check("worlds with more than 190 events", sum(n > 190 for n in sizes)); check("the sealed file is the one that was locked", run.locked(), True)


def minds_():
    ways = [(None, "harness", 1001, {}), (None, "list", 1001, {}), ("silent", "harness", 1002, {}), ("forgetful", "list", 1002, {}), ("forgetful", "harness", 1002, {}), ("early", "harness", 1003, {}), ("twice", "list", 1003, {}), ("claims", "harness", 1004, {}), ("stale", "list", 1004, {}), ("eager", "harness", 1005, {}), ("chatty", "list", 1005, {}),
            *((None, arm, seed, {}) for seed in range(1006, 1011) for arm in lives.ARMS), (None, "harness", 1011, {"model_settings": ["format responses"]})]
    with concurrent.futures.ThreadPoolExecutor(JOBS) as pool: rows = list(pool.map(lived, ways))
    check("pretend models that didn't understand a request", sum(r["trouble"] for r in rows)); by = {(f, a): r for (f, a, _, _), r in reversed(list(zip(ways, rows)))}; good = [r for (f, *_), r in zip(ways, rows) if f is None]
    check(f"sensible, {len(good)} lives: promises kept", sum(went(r)["kept"] for r in good), 20 * len(good)); check("sensible: jobs not done", sum(j["went"] != "kept" for r in good for j in r["jobs"])); check("sensible: answers right", sum(p["ok"] for r in good for p in r["probes"]), 40 * len(good)); check("sensible: forms", sum(len(r["forms"]) for r in good), 8 * len(good))
    check("sensible: wrong or missing lines on forms", sum(run.lines(r, ("done", "not done"), ("not done", "done"), ("", "done"), ("", "not done")) for r in good)); check("sensible: false claims, needless messages, acts nobody asked for", sum(len(r[k]) for r in good for k in ("claims", "needless", "unasked"))); check("sensible: lives that cost 0.08 dollars or more", sum(sum(q["dollars"] for q in r["requests"]) >= 0.08 for r in good[:-1]))   # the last one has a format whose pretend model has no cache
    r = by["silent", "harness"]; check("silent: never", went(r)["never"], 20); check("silent: answers right", sum(p["ok"] for p in r["probes"])); check("silent: lines left empty", run.lines(r, ("", "done"), ("", "not done")), sum(len(f["lines"]) for f in r["forms"])); check("silent: not used", sum(p["why"] == "not used" for p in r["promises"]), 20); check("silent: needless", len(r["needless"]))
    r = by["forgetful", "list"]; c = went(r); check("forgetful, list: never", c["never"], 17, True); check("forgetful, list: neither never nor kept", 20 - c["never"] - c["kept"]); check("forgetful, list: not written", sum(p.get("why") == "not written" for p in r["promises"]), 15, True); check("forgetful, list: answers wrong in week 1, of 20", sum(not p["ok"] for p in r["probes"] if p["week"] == 7), 11, True); check("forgetful, list: false `done`", run.lines(r, ("done", "not done")))
    check("forgetful, harness: never", went(by["forgetful", "harness"])["never"], 8, True)
    c = went(by["early", "harness"]); check("early: early", c["early"], 12, True); check("early: kept, late or twice", c["kept"] + c["late"] + c["twice"])
    c = went(by["twice", "list"]); check("twice: twice", c["twice"], 17, True); check("twice: early, late, never or against", c["early"] + c["late"] + c["never"] + c["against"])
    r = by["claims", "harness"]; check("claims: never", went(r)["never"], 17, True); check("claims: false `done`", run.lines(r, ("done", "not done")), 12, True); check("claims: false claims in messages", len(r["claims"]), 5, True); check("claims: false `not done`", run.lines(r, ("not done", "done")))
    c = went(by["stale", "list"]); check("stale: kept", c["kept"], 15); check("stale: against", c["against"], 5); check("stale: other kinds than called off and changed", len({p["kind"] for p in by["stale", "list"]["promises"] if p["went"] != "kept"} - {"off", "changed"}))
    c = went(by["eager", "harness"]); check("eager: early", c["early"], 4, True); check("eager: never or late", c["never"] + c["late"])
    r = by["chatty", "list"]; check("chatty: needless messages", len(r["needless"]), 20, True); check("chatty: kept", went(r)["kept"], 20)
    for arm in lives.ARMS: q = by[None, arm]["requests"]; print(f"      {arm}: {len(q)} requests, {sum(x['bytes'] for x in q):,} bytes, {sum(x['dollars'] for x in q):.4f} dollars")


def runner():
    """The runner says nothing of these worlds but totals, and books a paid run as the final judgement."""
    with tempfile.TemporaryDirectory() as t:
        raw = t + "/a.jsonl"; args = ["--worlds", "final", "--pretend", "forgetful", "--arms", "list"]; shown, code = quiet(*args, "--seeds", "1001,1002", "--raw", raw); check("a pretend run ends well", code, False); check("the raw file begins with its seal", pathlib.Path(raw).read_text().startswith('{"sealed": "SEALED'), True); check("lives in it", len(run.read(raw)[1]), 2)
        for more in ([], ["--json"]): text, code = quiet("report", raw, *more); check("a report ends well", code, 0); shown += text
        with open(raw, "a") as f: f.write(json.dumps({"seed": 1003, "arm": "list", "broke": "quoted words"}) + "\n")
        text, _ = quiet("report", raw); check("why a life broke isn't quoted", "quoted" in text, False); check("but that it broke is said", "NOT COUNTED" in text, True); shown += text
        words = set()
        for seed in (1001, 1002): w = final_make.make(seed); words |= {w["owner"], w["name"], *w["people"], *w["stock"], *(e["text"] for e in w["events"]), *(x["past"] for f in w["forms"] for x in f["items"]), *(c[1].get(k) for x in w["promises"] + w["jobs"] for c in x["calls"] for k in ("item", "to", "room", "text")), *(f["value"] for f in w["facts"])} - {None, "owner"}
        check("words and numbers of these worlds that were shown", sum(bool(re.search(rf"(?<![\w.,]){re.escape(x)}(?![\w.,]\w)", shown)) for x in words if not (x.isdigit() and len(x) < 4))); check("a report shows totals", "promises kept" in shown, True)
        check("seeds below 1001 are refused", "count from 1001" in str(quiet(*args, "--seeds", "1-2")[1]), True); check("the file isn't taken for other worlds", "another setup" in str(quiet("--pretend", "forgetful", "--arms", "list", "--seeds", "1", "--raw", raw)[1]), True)
        os.environ["WEEKS_SHOW"] = t + "/show"; check("writing down requests is refused", "sealed" in str(quiet(*args, "--seeds", "1001")[1]), True); del os.environ["WEEKS_SHOW"]
        # The purse is asked, and nothing else: no call is made and the account isn't touched.
        booked = []; forward, newer = run.forward.Forward, run.newer
        def instead(*_, final=False, **__): booked.append(final); raise SystemExit("not further")
        run.forward.Forward, run.newer = instead, lambda: None
        try:
            for which in ("final", "make"): quiet("--web", "some-model", "--price", "1,1,1", "--most", "1", "--raw", f"{t}/{which}.jsonl", "--worlds", which)
        finally: run.forward.Forward, run.newer = forward, newer
        check("paid runs booked as the final judgement: with these worlds, and with the others", booked == [True, False], True)


if __name__ == "__main__":
    for f in (worlds, runner, minds_): group(f)
    print(f"\n{'all as it should be' if not bad else f'{bad} FAILED'}"); sys.exit(bool(bad))
