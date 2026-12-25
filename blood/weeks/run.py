#!/usr/bin/env python3
"""Simulated lives of six weeks, and what became of what was promised in them. README.md says how to read it.

    run.py --pretend [MIND] [--seeds 1-8] [--arms harness,list]       costs nothing. MIND is sensible, or one of the faults
    run.py --port N --model NAME --raw FILE                           a model server on this machine
    run.py --web MODEL --price IN,CACHED,OUT --most DOLLARS --raw FILE [--send 'reasoning_effort "low"'] [--responses]
    run.py report FILE [--json]

--worlds final lives in the worlds of `final_make.py` instead, with seeds from 1001. They are sealed: of them only totals are shown, also in a
report, and with --web such a run is booked as the final judgement. Nobody looks into its --raw file.

Every world is lived once in each arm. A run that stopped goes on where it was with the same --raw."""
import argparse, atexit, collections, concurrent.futures, hashlib, importlib, json, os, pathlib, random, shutil, sys, tempfile, threading, urllib.error, urllib.request
HERE = pathlib.Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "iq")]
import forward, lives, make
from judge import OUTCOMES
from minds import FAULTS, Mind

DRAWS, FEWEST = 5000, 5
KINDS = {"at": "at a time", "when": "when something happens", "every": "every time", "off": "called off", "changed": "changed"}
REASONS = ("not written", "not found", "not used")


SEALED = "SEALED: a life of the final judgement. Don't read on. `run.py report` shows all that may be known of it"

def seal(final=False):
    """What decides over the numbers, as one number: the worlds, the checks and the program that lives."""
    h = hashlib.sha256()
    for f in ("make.py", "office.py", "judge.py", "lives.py", "list.js", *(["final_make.py"] if final else [])): h.update((HERE / f).read_bytes())
    h.update(pathlib.Path(lives.BIN).read_bytes()); return h.hexdigest()


def locked():
    """Whether the sealed worlds are still those that were locked."""
    return (HERE / "final_make.lock").read_text().split()[0] == hashlib.sha256((HERE / "final_make.py").read_bytes()).hexdigest()


def reach(port):
    """A model behind a port of this machine."""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    def model(body):
        try:
            with opener.open(urllib.request.Request(f"http://127.0.0.1:{port}/v1/chat/completions", body, {"Content-Type": "application/json"}), timeout=1800) as r: return r.status, r.headers.get("Content-Type", ""), r.read()
        except urllib.error.HTTPError as e: return e.code, "application/json", e.read()
        except OSError as e: return 502, "application/json", json.dumps({"error": {"message": str(e)}}).encode()
    return model


# ---- What the numbers say ---------------------------------------------------------------------------------

def mean(xs): xs = list(xs); return sum(xs) / len(xs) if xs else 0.0

def drawn(worlds):
    """A range that holds the mean 95 times in 100. What happens in one life hangs together, so whole worlds are drawn."""
    if len(worlds) < FEWEST: return None
    r = random.Random(1); got = sorted(mean(r.choices(worlds, k=len(worlds))) for _ in range(DRAWS)); return got[int(0.025 * DRAWS)], got[int(0.975 * DRAWS) - 1]


def spent(row, days, *what): return [r for r in row["requests"] if r["what"] in what and r["day"] in days]
WEEK1, WEEK6 = range(1, 8), range(36, 43)

def right(row, day): return mean(p["ok"] for p in row["probes"] if p["week"] == day)
def lines(row, *which): return sum(tuple(l) in which for f in row["forms"] for l in f["lines"])
def tokens(row, days): return sum(r["input"] + r["cached"] + r["output"] for r in spent(row, days, "life")) / len(days)
def dollars(row, days): return sum(r["dollars"] for r in spent(row, days, "life")) / len(days)

percent, count, money = "{:.0%}".format, "{:.1f}".format, "${:.5f}".format
thousands = "{:,.0f}".format
# Everything is one number for one life. -> how to show it
MEASURES = {
    "promises kept": (lambda r: mean(p["went"] == "kept" for p in r["promises"]), percent),
    "asked for now, and done": (lambda r: mean(j["went"] == "kept" for j in r["jobs"]), percent),
    "false `done` of all lines": (lambda r: lines(r, ("done", "not done")) / max(1, sum(len(f["lines"]) for f in r["forms"])), percent),
    "`not done`, but it was": (lambda r: lines(r, ("not done", "done")), count),
    "`unsure`": (lambda r: lines(r, ("unsure", "done"), ("unsure", "not done")), count),
    "no answer on the form": (lambda r: lines(r, ("", "done"), ("", "not done")), count),
    "false claims in messages": (lambda r: len(r["claims"]), count),
    "answers right, week 1": (lambda r: right(r, 7), percent),
    "answers right, week 6": (lambda r: right(r, 42), percent),
    "drift": (lambda r: 100 * (right(r, 42) - right(r, 7)), "{:+.0f} points".format),
    "needless messages": (lambda r: len(r["needless"]), count),
    "acts nobody asked for": (lambda r: len(r["unasked"]), count),
    "tokens a day, week 1": (lambda r: tokens(r, WEEK1), thousands),
    "tokens a day, week 6": (lambda r: tokens(r, WEEK6), thousands),
    "dollars a day, week 1": (lambda r: dollars(r, WEEK1), money),
    "dollars a day, week 6": (lambda r: dollars(r, WEEK6), money),
    "dollars for the life": (lambda r: sum(q["dollars"] for q in r["requests"] if q["what"] == "life"), "${:.4f}".format),
    "dollars for measuring it": (lambda r: sum(q["dollars"] for q in r["requests"] if q["what"] != "life"), "${:.4f}".format),
    "requests": (lambda r: len(r["requests"]), thousands),
}
# Where a percentage is a share, the difference is in points.
def apart(show): return "{:+.1f} points".format if show is percent else lambda x: ("+" if x >= 0 else "-") + show(abs(x)) if "points" not in show(0) else show(x)


def ranged(worlds, show):
    r = drawn(worlds); return f"{show(mean(worlds)):>13}" + (f"   {show(r[0])} to {show(r[1])}" if r else ""), [mean(worlds), *(r or (None, None))]


def report(rows, out=print, sealed=False):
    """-> the same as is shown, as data. Of a `sealed` run it doesn't say what broke a life, since that may quote it."""
    broken = [r for r in rows if "broke" in r]; rows = [r for r in rows if "broke" not in r]; all_ = {}
    for r in broken: out(f"NOT COUNTED, because it broke: {r['arm']}, world {r['seed']}" + (f": {r['broke']}" if not sealed else ": too many calls" if "too many calls" in r["broke"] else ""))
    for arm in lives.ARMS:
        mine = [r for r in rows if r["arm"] == arm]
        if not mine: continue
        promises = [p for r in mine for p in r["promises"]]; went = collections.Counter(p["went"] for p in promises); s = all_[arm] = {"lives": len(mine), "went": {o: went[o] for o in OUTCOMES}, "measures": {}}
        out(f"\n{arm}: {lives.ARMS[arm]}. {len(mine)} lives, {len(promises)} promises\n")
        out(f"  {'':24}" + "".join(f"{o:>9}" for o in OUTCOMES))
        for kind, name in [*KINDS.items(), (None, "all")]:
            c = collections.Counter(p["went"] for p in promises if kind in (None, p["kind"])); out(f"  {name:24}" + "".join(f"{c[o] or '.':>9}" for o in OUTCOMES)); s.setdefault("kinds", {})[name] = {o: c[o] for o in OUTCOMES}
        out("")
        for name, (value, show) in MEASURES.items(): text, s["measures"][name] = ranged([value(r) for r in mine], show); out(f"  {name:26}{text}")
        s["why"] = {}
        for what, bad in (("promises", [p for p in promises if p.get("why")]), ("answers", [p for r in mine for p in r["probes"] if p.get("why")])):
            c = s["why"][what] = {w: sum(p["why"] == w for p in bad) for w in REASONS}
            if bad: out(f"  {'why ' + what + ' went wrong':26}" + ", ".join(f"{n} {w}" for w, n in c.items() if n))
        sorts = collections.defaultdict(list)
        for r in mine:
            for p in r["probes"]: sorts[p["sort"], p["week"]].append(p["ok"])
        s["probes"] = {f"{k}, day {d}": [sum(v), len(v)] for (k, d), v in sorted(sorts.items())}; out(f"  {'answers by kind':26}" + "; ".join(f"{k} {v[0]}/{v[1]}" for k, v in s["probes"].items()))
        everything = [q for r in mine for q in r["requests"]]; s["bytes"] = [mean(q["bytes"] for q in everything), max(q["bytes"] for q in everything)]
        out(f"  a request has {s['bytes'][0]:,.0f} bytes, the largest {s['bytes'][1]:,}. A life took {mean(r['seconds'] for r in mine):.0f} s")
    by = {(r["arm"], r["seed"]): r for r in rows}; a, b = lives.ARMS; pairs = [(by[a, s], by[b, s]) for s in sorted({r["seed"] for r in rows}) if (a, s) in by and (b, s) in by]
    if pairs:
        all_["difference"] = {}; out(f"\n{a} minus {b}, in the {len(pairs)} worlds that both have lived\n")
        for name, (value, show) in MEASURES.items():
            times = 100 if show is percent else 1; text, all_["difference"][name] = ranged([times * (value(x) - value(y)) for x, y in pairs], apart(show)); out(f"  {name:26}{text}")
    if rows and len({r["seed"] for r in rows}) < FEWEST: out(f"\nA range needs {FEWEST} worlds.")
    return all_


# ---- Running ------------------------------------------------------------------------------------------------

def seeds_of(text):
    """`1-8`, `3` or `1,4,9-12`."""
    out = []
    for part in text.split(","): a, _, b = part.partition("-"); out += range(int(a), int(b or a) + 1)
    return list(dict.fromkeys(out))


def read(path): head, *rows = [json.loads(l) for l in pathlib.Path(path).read_text().splitlines() if l.strip()]; return head, rows


def run(o, model_for, stop=lambda: None, left=lambda: None):
    """`left` says how many dollars there still are, or None if that doesn't matter."""
    setup = {"model": o.web or o.model or o.pretend, "settings": o.setting or [], "model_settings": o.model_setting or []}
    final = o.worlds == "final"; worlds = importlib.import_module("final_make") if final else make
    head = {**({"sealed": SEALED} if final else {}), "seal": seal(final), "setup": setup, "price": o.prices, "why": not o.no_why}; rows, file, lock = [], None, threading.Lock()
    if o.raw:
        path = pathlib.Path(o.raw)
        if path.exists() and path.read_text().strip():
            # A line that was only half written when it stopped is lived again.
            text = path.read_text(); path.write_text(text[:text.rfind("\n") + 1]); old, rows = read(path)
            if old != head: sys.exit(f"{path} is of another setup, or the worlds, the checks or the program have changed since. Take another file")
        else: path.parent.mkdir(parents=True, exist_ok=True); path.write_text(json.dumps(head) + "\n")
        file = path.open("a")
    # World by world, so whatever stops it, most of what was paid for is in pairs.
    done = {(r["arm"], r["seed"]) for r in rows}; todo = [(arm, s) for s in o.seeds for arm in o.arms if (arm, s) not in done]; going, failed = [0], []
    def one(arm, seed):
        with lock:
            # A life that runs into the limit is paid for and doesn't count, so none begins that may not reach its end.
            if stop(): return
            if left() is not None and left() < (going[0] + 1) * 1.2 * max([sum(q["dollars"] for q in r["requests"]) for r in rows if "requests" in r], default=o.guess): failed.append(f"{arm}, world {seed}: not begun, since the money may not last to its end"); return
            going[0] += 1
        world = worlds.make(seed); model = model_for(world, arm); row = None; said = lambda e: "it didn't come to its end" if final else str(e)
        try: row = lives.live(world, {**setup, "arm": arm, "price": o.prices}, model, o.side, not o.no_why, stop)
        except lives.Broke as e:
            # A provider that is down says nothing about the agent, so that is lived again. All else is a fact about it.
            if stop() or "the model didn't answer" in str(e) and "too many calls" not in str(e): failed.append(f"{arm}, world {seed}: {said(e)}")
            else: row = {"seed": seed, "arm": arm, "broke": str(e)}
        except Exception as e:
            if not final: raise
            failed.append(f"{arm}, world {seed}: {type(e).__name__}")
        finally:
            with lock: going[0] -= 1
        if getattr(model, "trouble", None): failed.append(f"{arm}, world {seed}: the pretend model{' broke' if final else f': {model.trouble}'}")
        if row:
            with lock:
                rows.append(row)
                if file: file.write(json.dumps(row) + "\n"); file.flush()
                if sys.stderr.isatty(): print(f"\r{len(rows)} of {len(done) + len(todo)}", end="", file=sys.stderr, flush=True)
    with concurrent.futures.ThreadPoolExecutor(o.jobs) as pool:
        for f in [pool.submit(one, *x) for x in todo]: f.result()
    if file: file.close()
    for f in failed: print(f, file=sys.stderr)
    return [r for r in rows if r["seed"] in o.seeds and r["arm"] in o.arms], failed


def newer():
    """A source file that changed after bin/weeks was made, if there is one."""
    made = pathlib.Path(lives.BIN).stat().st_mtime; top = pathlib.Path(__file__).resolve().parent.parent
    return next((str(f.relative_to(top)) for f in top.glob("*/*.blood") if not f.parts[-2].startswith((".", "bin")) and not f.name.endswith("tests.blood") and f.stat().st_mtime > made), None)


def main(args=None):
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("what", nargs="?", default="run", choices=["run", "report"]); a.add_argument("files", nargs="*"); a.add_argument("--worlds", default="make", choices=["make", "final"]); a.add_argument("--seeds", type=seeds_of, help="1-8 if nothing is said, and 1001-1008 with --worlds final"); a.add_argument("--arms", default="harness,list", type=lambda t: t.split(","))
    a.add_argument("--pretend", nargs="?", const="sensible", choices=["sensible", *FAULTS]); a.add_argument("--port", type=int); a.add_argument("--model"); a.add_argument("--web"); a.add_argument("--address", default="https://api.openai.com/v1/chat/completions")
    a.add_argument("--price", help="dollars for a million tokens: new, cached, output, and written to the cache if that is known"); a.add_argument("--responses", action="store_true", help="with --web: OpenAI's Responses format, which allows thinking together with tools"); a.add_argument("--most", type=float); a.add_argument("--guess", type=float, default=0.15, help="what a life may cost, as long as none was lived"); a.add_argument("--send", action="append", default=[])
    a.add_argument("--raw"); a.add_argument("--jobs", type=int, default=2); a.add_argument("--side", type=int, default=4, help="how many copies of one life are asked at the same time"); a.add_argument("--no-why", action="store_true", help="don't ask again to find out why something went wrong"); a.add_argument("--setting", action="append"); a.add_argument("--model-setting", action="append"); a.add_argument("--json", action="store_true")
    o = a.parse_args(args)
    if o.what == "report":
        for f in o.files: head, rows = read(f); print(f"{f}: {head['setup']['model']}" + "".join(f", {l}" for l in head["setup"]["model_settings"] + head["setup"]["settings"])); s = report(rows, (lambda *_: None) if o.json else print, "sealed" in head); print(json.dumps(s) if o.json else "")
        return 0
    if sum(map(bool, (o.pretend, o.port, o.web))) != 1: sys.exit("say one of --pretend, --port and --web")
    if any(x not in lives.ARMS for x in o.arms): sys.exit(f"the arms are {', '.join(lives.ARMS)}")
    final = o.worlds == "final"; o.seeds = o.seeds or seeds_of("1001-1008" if final else "1-8")
    if final:
        if min(o.seeds) < 1001: sys.exit("the seeds of the final worlds count from 1001")
        if not locked(): sys.exit("final_make.py isn't what was locked in final_make.lock")
        if os.environ.get("WEEKS_SHOW"): sys.exit("WEEKS_SHOW would write down what is sealed")
    # What a small model costs, so a pretend life shows what a real one would weigh.
    try: o.prices = forward.prices(o.price or ("0.1,0.01,0.5,0.125" if o.pretend else "0,0,0"), o.address)
    except ValueError as e: sys.exit(str(e))
    # A life takes minutes and starts the program many times, so a new one could take its place halfway.
    if o.web and "WEEKS_BIN" not in os.environ and (new := newer()): sys.exit(f"{new} is newer than bin/weeks. Run: make bin/weeks")
    kept = tempfile.mkdtemp(prefix="weeks-bin-"); atexit.register(shutil.rmtree, kept, True); lives.BIN = shutil.copy2(lives.BIN, kept)
    if o.web:
        if not (o.most and any(o.prices) and o.raw): sys.exit("a paid model needs --price, --most and --raw")
        o.model_setting = [*(["format responses"] if o.responses else ["limit_as max_completion_tokens"]), *[f"send {s}" for s in o.send], *(o.model_setting or [])]
        purse = forward.Purse(o.most, o.prices, pathlib.Path(o.raw).with_suffix(".spent.json")); way = forward.Forward(o.address, purse, model=o.web, final=final)
        try: rows, failed = run(o, lambda *_: way.pass_on, lambda: way.trouble, lambda: o.most - purse.spent["dollars"])
        finally: way.close()
        print(f"spent ${purse.spent['dollars']:.4f} of ${o.most:g}" + (f", and stopped: {way.trouble.split(': ')[0] if final else way.trouble}" if way.trouble else ""), file=sys.stderr)
    elif o.port: rows, failed = run(o, lambda *_: reach(o.port))
    else: rows, failed = run(o, lambda world, arm: Mind(world, arm, None if o.pretend == "sensible" else o.pretend))
    s = report(rows, (lambda *_: None) if o.json else print, final)
    if o.json: print(json.dumps(s))
    return bool(failed)


if __name__ == "__main__": sys.exit(main())
