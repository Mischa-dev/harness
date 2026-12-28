"""Which part of a harness helps its model, and which stands in its way? Runs the same tasks with a harness that differs in one thing.

    python3 lab/run.py run NAME --arms lab/arms/first.json --families partial,lookup --seeds 401-405 --model ... --most 1.00
    python3 lab/run.py table NAME [--families ...] [--than ARM]
    python3 lab/run.py story NAME ARM.TASK.REPEAT [--most 300]
    python3 lab/run.py pack NAME                                       the numbers without the words, into lab/found

An arm is a setup as in setups.json, with two more fields: `bin` is another folder with the programs of the harness, and `swap` puts
other words into what the harness says to its model, on the way ([[old, new], ...]). Each `old` has to be there exactly once, or the
run doesn't count. So a wording can be tried without building anything, and everything else is the same program.

These runs are for finding out, on open seeds. What is claimed afterwards needs a plan from before and tasks that nobody has seen:
`lab/judge.py`, or `bench run` to compare harnesses as they come. Every request is kept in NAME/calls, and no key ever is, because the gate adds it behind this."""
import argparse, collections, concurrent.futures as cf, fcntl, json, os, pathlib, random, sys, threading
HERE = pathlib.Path(__file__).resolve().parent; sys.path[:0] = [str(HERE.parent), str(HERE)]
from agentbench import campaign, gate, live, tasks
import clocked, flow, twice


class Kept(gate.Upstream):
    """A provider whose every request and answer goes to a file, as the model got it."""
    def __init__(self, path, model, swap=()):
        super().__init__(model["address"], model["kinds"], os.environ.get(model["key"]) if model.get("key") else None, True); self.path, self.swap, self.wrong, self.lock = path, swap, 0, threading.Lock(); path.write_text("")
    def ask(self, kind, path, body, headers, lost=lambda: None):
        # Whoever has no tools is a helper of the harness and not the one who works.
        if self.swap and body.get("tools"): body, n = swapped(body, self.swap); self.wrong += n
        status, form, pieces = super().ask(kind, path, body, headers, lost)
        def tee():
            got = b""
            for p in pieces: got += p; yield p
            with self.lock, open(self.path, "a") as f: f.write(json.dumps({"kind": kind, "ask": body, "got": got.decode("utf8", "replace")}, ensure_ascii=False) + "\n")
        return status, form, tee()


def swapped(body, swap):
    """-> (the request with other words, how many of them weren't there exactly once). Only what the harness says of itself: its
    instructions and what it says about its tools. Never what somebody wrote or a tool found."""
    body = json.loads(json.dumps(body)); wrong = 0; places = []
    def text(o, k):
        if isinstance(o.get(k), str): places.append((o, k))
        elif isinstance(o.get(k), list): [places.append((x, "text")) for x in o[k] if isinstance(x, dict) and isinstance(x.get("text"), str)]
    text(body, "instructions"); text(body, "system")
    for m in body.get("messages", [])[:1]: m.get("role") in ("system", "developer") and text(m, "content")
    for t in body["tools"]: text(t.get("function", t), "description")
    for old, new in swap:
        n = 0
        for o, k in places: n += o[k].count(old); o[k] = o[k].replace(old, new)
        wrong += n != 1
    return body, wrong


def runs(top):
    """From the records themselves, or else from what `pack` kept of them in lab/found."""
    at = next((p for p in (top / "runs.jsonl", HERE / "found" / f"{top.name}.jsonl") if p.exists()), None); return [json.loads(l) for l in at.read_text().splitlines()] if at else []
def lines(top, r): return [json.loads(l) for l in (top / "calls" / f"{r['arm']}.{r['task']}.{r['repeat']}.jsonl").read_text().splitlines()]


def seen(top, r): return r["flow"] if "flow" in r else {k: v for k, v in flow.flow(lines(top, r)).items() if k != "places"}


def waited(calls):
    """The seconds in which at least one request was with the model. What a run took beyond that is the harness and its tools."""
    end = total = 0.0
    for a, b in sorted((c["at"], c["at"] + c["ms"] / 1000) for c in calls if c.get("ms")): total += max(0, b - max(a, end)); end = max(end, b)
    return total


def numbers(top):
    """The numbers of each run and none of its words. Every table can be made again from it."""
    rows = []
    for r in runs(top):
        if r["void"]: continue
        used = [c["use"] for c in r["calls"] if c.get("use")]; once = {"use": {k: sum(u[k] for u in used) for k in ("in", "cached", "written", "out")}, "dollars": round(sum(c["dollars"] or 0 for c in r["calls"]), 8), "status": dict(collections.Counter(str(c.get("status")) for c in r["calls"])), "efforts": dict(collections.Counter(str(c.get("effort")) for c in r["calls"])), "lost": round(sum(c.get("lost", 0) for c in r["calls"]), 8), "longest": max((sum(u[k] for k in ("in", "cached", "written")) for u in used), default=0)}
        keep = {k: r.get(k) for k in ("arm", "family", "task", "seed", "repeat", "model", "success", "claim", "needs", "void", "limit", "questions", "load")} | {"unwanted": len(r.get("unwanted", ())), "waited": round(waited(r["calls"]), 2)}; rows.append(json.dumps(keep | {"seconds": round(r["seconds"], 2), "calls": [once], "flow": seen(top, r)}, ensure_ascii=False))
    return rows


def pack(top):
    """The same in a file, small enough for a repository."""
    out = HERE / "found" / f"{top.name}.jsonl"; out.parent.mkdir(exist_ok=True); rows = numbers(top); out.write_text("\n".join(rows) + "\n"); print(len(rows), "runs in", out)


def run(o, top):
    (top / "calls").mkdir(parents=True, exist_ok=True); mine = open(top / "lock", "w")
    # Two at once would pay for everything twice and write over each other's records.
    try: fcntl.flock(mine, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError: raise SystemExit(f"{o.name} is running already, in another window")
    arms = json.loads(pathlib.Path(o.arms).read_text()); chosen = o.only.split(",") if o.only else list(arms); places = json.loads(pathlib.Path(o.places).read_text())
    price = dict(zip(("in", "cached", "written", "out"), map(float, o.price.split(",")))); model = {"name": o.model, "address": o.address, "kinds": o.kinds.split(","), "key": o.key, "price": price, "effort": o.effort, "format": None, "output_as": None}
    if o.longer and o.longer != "none": price.update(zip(("over", "more_in", "more_out"), map(float, o.longer.split(","))))
    if o.key and (why := gate.too_cheap(o.model, price, bool(o.longer))): raise SystemExit(why)
    if o.more: tasks.more(o.more)
    rules = campaign.RULES()
    if o.requests: rules["limits"]["calls"] = o.requests
    spec = campaign.spec({"model": model, "rules": rules, "track": o.track}); purse = gate.Purse(o.purse or top / "purse.jsonl", o.most); lock = threading.Lock(); done = {(r["arm"], r["task"], r["repeat"]) for r in runs(top)}
    seeds = [n for p in o.seeds.split(",") for a, _, b in [p.partition("-")] for n in range(int(a), int(b or a) + 1)]
    # One task after the other, each with all arms, so that whatever is done when the money ends can be compared.
    dice = random.Random(o.name); blocks = [(f, n, k) for k in range(o.repeats) for f in o.families.split(",") for n in seeds]; dice.shuffle(blocks); jobs = [(a, *b) for b in blocks for a in dice.sample(chosen, len(chosen))]; empty = threading.Event(); silent = [0]
    def one(arm, family, seed, k):
        t = tasks.make(family, seed, campaign.RULES()["level"]); x = arms[arm]
        if (arm, t.id, k) in done or empty.is_set(): return
        up = Kept(top / "calls" / f"{arm}.{t.id}.{k}.jsonl", model, x.get("swap", ())); place = {**places.get(x["adapter"], {}), **({"programs": x["bin"]} if x.get("bin") else {})}
        r = live.live({"adapter": x["adapter"], "options": x.get("options", {}), "track": o.track}, t, spec, place, up, purse=purse, keep=str(top / "kept" / f"{arm}.{t.id}.{k}") if o.keep else None)
        if up.wrong: r["void"] = f"{up.wrong} words to swap weren't there exactly once"
        # What was never lived isn't kept, so the next start tries it again.
        with lock:
            silent[0] = silent[0] + 1 if r["void"] == "the provider gave no answer" else 0
            if r["void"] in gate.OUT.values() or silent[0] >= 3 * o.jobs: empty.set()
            if r["void"]:
                print(f"{arm} {t.id}: doesn't count, {(r.get('why') or r['void'])[:200]}", flush=True)
                # Who often doesn't get as far as a result has to be seen, also if it is tried again.
                with open(top / "void.jsonl", "a") as f: f.write(json.dumps({"arm": arm, "task": t.id, "repeat": k, "void": r["void"], "dollars": sum(c["dollars"] or 0 for c in r["calls"])}) + "\n")
                return
            with open(top / "runs.jsonl", "a") as f: f.write(json.dumps({**r, "arm": arm, "task": t.id, "family": family, "seed": seed, "repeat": k, "model": o.model}) + "\n")
            # How anybody is doing isn't said before the end of a held-out run.
            if o.quiet: print(arm, t.id, flush=True); return
            print(arm, t.id, "ok" if r["success"] else f"NO {[n for n, good in r['needs'] if not good][:3]} {r['unwanted'][:2]}", flush=True)
    pool = cf.ThreadPoolExecutor(o.jobs)
    try: [x.result() for x in [pool.submit(one, *j) for j in jobs]]
    except BaseException:
        # Whoever stops this wants that nothing new is paid for. What is under way has been paid for, so it may end.
        empty.set(); print("Stopping. What is under way ends first, which can take 20 minutes. Ctrl-C again stops at once, and then it is done again next time", flush=True)
        try: pool.shutdown(cancel_futures=True)
        except KeyboardInterrupt: os._exit(130)
        raise
    pool.shutdown(); mine.close()
    print(f"spent in this purse: ${purse.spent():.4f}"); o.quiet or table(o, top)


def table(o, top):
    """What each arm did, and against one of them on the same tasks."""
    T = collections.defaultdict(dict); fam = collections.defaultdict(lambda: collections.defaultdict(list))
    for r in runs(top):
        if r["void"] or o.families and r["family"] not in o.families.split(","): continue
        n = seen(top, r)["numbers"]; used = [c["use"] for c in r["calls"] if c.get("use")]; fam[r["arm"]][r["family"]].append(r["success"])
        T[r["arm"]][r["task"], r["repeat"]] = {"ok": r["success"], "false done": r["claim"] == "done" and not r["success"], "needs": sum(g for _, g in r["needs"]) / max(1, len(r["needs"])), "computed": bool(n.get("calls that compute")), "requests": n.get("requests", 0) + n.get("requests of helpers", 0),
            "calls": n.get("calls", 0), "retold": n.get("results retold by a helper", 0), "hidden facts": n.get("facts that only helpers saw", 0), "again": n.get("the same call again", 0), "failed": n.get("results that failed", 0), "cut": n.get("results that were cut", 0), "gone later": n.get("results taken away later", 0) + n.get("results shortened later", 0),
            "new": sum(u["in"] + u["written"] for u in used), "cached": sum(u["cached"] for u in used), "out": sum(u["out"] for u in used), "$/1000": 1000 * sum(c["dollars"] or 0 for c in r["calls"]), "seconds": r["seconds"]}
    if not T: return print("nothing yet")
    # What was broken off half-way would else put one arm's easy tasks beside another's hard ones.
    shared = set.intersection(*(set(t) for t in T.values())); more = {k for t in T.values() for k in t} - shared
    if more and shared and not o.all:
        print(f"{len(more)} tasks weren't lived in every arm and are left out. --all has them\n"); T = {a: {k: v for k, v in t.items() if k in shared} for a, t in T.items()}; kinds = {(r["task"], r["repeat"]): r["family"] for r in runs(top)}; fam = {a: collections.defaultdict(list) for a in T}
        for a, t in T.items():
            for k, v in t.items(): fam[a][kinds[k]].append(v["ok"])
    whole = ("ok", "false done", "computed"); keys = list(next(iter(next(iter(T.values())).values()))); mean = lambda v: sum(v) / len(v)
    print("arm".ljust(13), *[k.rjust(max(8, len(k))) for k in keys])
    for a, t in sorted(T.items(), key=lambda x: -mean([v["ok"] for v in x[1].values()])): print(a.ljust(13), *[(f"{sum(v[k] for v in t.values())}/{len(t)}" if k in whole else f"{mean([v[k] for v in t.values()]):.2f}" if k == "needs" else f"{mean([v[k] for v in t.values()]):.1f}").rjust(max(8, len(k))) for k in keys])
    fs = sorted({f for v in fam.values() for f in v}); print("\n" + "arm".ljust(13), *[f.rjust(9) for f in fs])
    for a in sorted(fam, key=lambda a: -mean([v["ok"] for v in T[a].values()])): print(a.ljust(13), *[f"{sum(fam[a][f])}/{len(fam[a][f])}".rjust(9) for f in fs])
    if o.than and o.than in T:
        print(f"\nagainst {o.than}, on the same tasks (exact sign test, no correction for how many are compared)")
        for a, t in T.items():
            both = [k for k in t if k in T[o.than]]; up = sum(t[k]["ok"] and not T[o.than][k]["ok"] for k in both); down = sum(T[o.than][k]["ok"] and not t[k]["ok"] for k in both)
            if a != o.than: print(f"  {a:13} {up} better, {down} worse of {len(both)}, p = {sign(up, down):.3f}, cost ×{sum(t[k]['$/1000'] for k in both) / max(1e-12, sum(T[o.than][k]['$/1000'] for k in both)):.2f}")


def sign(a, b):
    from math import comb
    n = a + b; return min(1.0, 2 * sum(comb(n, i) for i in range(min(a, b) + 1)) / 2 ** n) if n else 1.0


def main(argv=None):
    p = argparse.ArgumentParser(prog="lab", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument("do", choices=["run", "table", "story", "pack"]); p.add_argument("name"); p.add_argument("which", nargs="?"); a = p.add_argument
    a("--arms"); a("--only", help="some of the arms"); a("--families"); a("--more", help="a folder with families by somebody else"); a("--seeds"); a("--repeats", type=int, default=1); a("--places", default=str(HERE.parent / "places.json")); a("--than"); a("--all", action="store_true", help="table: also tasks that weren't lived in every arm"); a("--keep", action="store_true", help="also the whole home of each run"); a("--track", default="native", choices=["native", "controlled"], help="controlled: the same instructions and tools for all, as far as they allow it"); a("--quiet", action="store_true", help="say nothing of how it goes")
    a("--model"); a("--address"); a("--kinds", default="responses,chat"); a("--key", help="the variable with the key"); a("--price", help="dollars for a million tokens: new, cached, written, output"); a("--longer", help="as in `bench plan`"); a("--effort", default="low"); a("--jobs", type=int, default=4); a("--requests", type=int, help="the most that one run may ask, for every arm alike. Without it the 80 of the rules")
    a("--most", type=float, help="run: dollars. story: letters"); a("--purse", help="one file for several names, so they share a limit"); a("--to", default=str(HERE.parent / "results" / "lab")); o = p.parse_args(argv); top = pathlib.Path(o.to) / o.name
    if o.do == "table": return table(o, top)
    if o.do == "pack": return pack(top)
    if o.do == "story": return print(flow.story([json.loads(l) for l in (top / "calls" / f"{o.which}.jsonl").read_text().splitlines()], int(o.most or 300)))
    missing = [k for k in ("arms", "families", "seeds", "model", "address", "price", "most") if getattr(o, k) is None]
    if missing: p.error("run needs --" + ", --".join(missing))
    run(o, top)


if __name__ == "__main__": main()
