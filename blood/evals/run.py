#!/usr/bin/env python3
"""Whole tasks for the whole program, checked by how things stand at the end. README.md says how to read it.

    run.py --pretend [--split dev] [--agent harness|plain] [--wrong]
    run.py --port N --model NAME --raw FILE                          a model server on this machine
    run.py --web MODEL --price IN,CACHED,OUT --most DOLLARS --raw FILE [--send 'reasoning_effort "low"']
    run.py report FILE
    run.py compare FILE FILE                                         the same tasks with two setups, in pairs

Of --split storm each family has six variants, and each of those a calm twin. `--runs 2 --calm 1` lives the calm ones once, and the
report counts what trouble costs. --split storm-trial has other variants, to see first which tasks are too hard without any trouble.
--split storm-memory has 8 families of its own, open, in which something has to be remembered meanwhile.
--split again has 8 kinds of work that come six times each, with rules that the owner only names afterwards. again.py FILE says more about it.
--split when has 20 sentences such as "every first Monday at nine", and looks at the moments that were planned.
--split when-more has 13 others, written after the first had been used to repair something, and
when-third another 14, for the same reason. when-fresh has 30 by an author who knew nothing of all this,
and when-fresh2 another 30.
--split storm-final has other families, and is sealed: of it, as of --split final, only counts are shown.

A setup is --agent, --setting LINE, --model-setting LINE, --bin FOLDER and --pack FOLDER. --runs lives each
task more than once, --jobs so many at the same time. A run that stopped goes on where it was with the same --raw."""
import argparse, concurrent.futures, hashlib, importlib, json, pathlib, random, sys, threading, time, urllib.error, urllib.request

HERE = pathlib.Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "iq")]
import forward
from life import Broke, Harness, Meter, Plain, TookTooLong
from tasks import KINDS, Scripted

SPLITS = {"dev": "dev_tasks", "final": "final_tasks", "repos": "repos", "repos-own": "repos", "repos-owner": "repos", "letters": "letters", "letters-trial": "letters", "keep": "keep_tasks", "again": "again", "when": "when", "when-more": "when", "when-third": "when", "when-fresh": "when", "when-fresh2": "when", "storm": "storm", "storm-trial": "storm", "storm-memory": "storm_memory", "storm-final": "storm_final"}
SEALED = ("final", "storm-final")   # what nobody may learn anything of but counts, also not from a report or a comparison
DRAWS = 5000


def tasks_of(split):
    m = importlib.import_module(SPLITS[split]); return m.tasks(m.TRIAL) if split.endswith("-trial") else m.tasks(split.removeprefix("when-")) if split.startswith("when-") else m.tasks(split.removeprefix("repos-")) if split.startswith("repos-") else m.tasks() if hasattr(m, "tasks") else m.TASKS


def seal(split):
    """What the tasks are, as a number that changes with them."""
    return hashlib.sha256((HERE / (SPLITS[split] + ".py")).read_bytes()).hexdigest()


def reach(port):
    """A model behind a port of this machine."""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    def model(body):
        try:
            with opener.open(urllib.request.Request(f"http://127.0.0.1:{port}/v1/chat/completions", body, {"Content-Type": "application/json"}), timeout=1800) as r: return r.status, r.headers.get("Content-Type", ""), r.read()
        except urllib.error.HTTPError as e: return e.code, "application/json", e.read()
        except OSError as e: return 502, "application/json", json.dumps({"error": {"message": str(e)}}).encode()
    return model


def live(task, setup, model, price, minutes=10, quiet=0.5, stop=lambda: None):
    """One task, one life. -> a row for the raw file."""
    meter = Meter(model, price, task.calls); kind = Plain if setup["agent"] == "plain" else Harness; life = end = None; began = time.time(); problems, ended = [], "rested"
    try:
        life = kind(task, setup, meter, quiet=quiet, minutes=minutes, stop=stop); end = task.live(life)
        try: task.check(end); problems = end.problems
        except Exception as e: problems, ended = [f"the check broke: {e!r}"], "broken check"
    except TookTooLong: problems, ended = ["it took too long"], "too long"
    except Broke as e: problems, ended = [str(e)], "broke"
    finally:
        events, office, yeses, kills = (life.events, life.office.log, len(life.asked), life.kills) if life else ([], [], 0, 0)
        if life: life.close()
        else: meter.close()
    r = meter.requests; of = {"family": task.family, "calm": task.calm, "apart": task.apart} if task.family else {}
    if task.family or end and end.share is not None: of["share"] = round(end.share, 4) if end and end.share is not None else 0.0
    if task.checks: of["proof"] = next((e["proof"] for e in reversed(events) if "proof" in e), None)
    return {"task": task.name, "kind": task.kind, **of, "ok": not problems, "problems": problems, "ended": ended, "seconds": round(time.time() - began, 2), "yeses": yeses, "kills": kills,
            "workers": sum(e.get("called") == "delegate" and not e.get("failed") for e in events), "calls": len(r), "largest": max((x["bytes"] for x in r), default=0), "bytes": sum(x["bytes"] for x in r),
            **{k: sum(x.get(k, 0) for x in r) for k in ("input", "cached", "output")}, "dollars": sum(x.get("dollars", 0) for x in r), "requests": r, "events": events, "office": office}


# ---- What the numbers say ---------------------------------------------------------------------------------

def by_task(rows):
    out = {}
    for r in rows: out.setdefault(r["task"], []).append(r)
    return out


def drawn(groups, value):
    """A range that holds `value` 95 times in 100. Lives of one task aren't independent, so whole tasks are drawn."""
    r = random.Random(1); got = sorted(value(r.choices(groups, k=len(groups))) for _ in range(DRAWS)); return got[int(0.025 * DRAWS)], got[int(0.975 * DRAWS) - 1]


def mean(xs): xs = list(xs); return sum(xs) / len(xs) if xs else 0.0


def summary(rows):
    groups = list(by_task(rows).values()); good = sum(r["ok"] for r in rows); rate = lambda gs: mean(mean(r["ok"] for r in g) for g in gs); dollars = sum(r["dollars"] for r in rows); low, high = drawn(groups, rate)
    return {"tasks": len(groups), "lives": len(rows), "good": good, "rate": rate(groups), "from": low, "to": high, "kinds": {k: [sum(r["ok"] for r in rows if r["kind"] == k), sum(r["kind"] == k for r in rows)] for k in dict.fromkeys([*KINDS, *(r["kind"] for r in rows)])},
            "dollars": dollars, "dollars_for_each_success": dollars / good if good else None, "yeses_for_each_life": mean(r["yeses"] for r in rows), "lives_with_a_yes": mean(r["yeses"] > 0 for r in rows), "workers_for_each_life": mean(r["workers"] for r in rows),
            **{k + "_for_each_life": mean(r[k] for r in rows) for k in ("calls", "input", "cached", "output", "seconds")}, "bytes_for_each_call": sum(r["bytes"] for r in rows) / max(1, sum(r["calls"] for r in rows)), "largest": max(r["largest"] for r in rows)}


def weather(rows, others=None):
    """What trouble costs: {group: {what: [value, from, to]}} in points, and the numbers of each family. With `others`, how much more it is than
    with them. A range draws whole families, and then variants within each, since neither lives nor variants are independent.
    Families marked `apart` are a group of their own, too small for a range."""
    def units(rows):
        out = {}
        for r in rows: out.setdefault((r["family"], r["apart"]), {}).setdefault(r["task"].removesuffix("-calm"), {}).setdefault("calm" if r["calm"] else "storm", []).append(r)
        def one(u):
            x = {f"{w}": 100 * mean(r["ok"] for r in u[w]) for w in u} | {f"{w} share": 100 * mean(r["share"] for r in u[w]) for w in u}
            return x | ({"loss": x["calm"] - x["storm"], "share lost": x["calm share"] - x["storm share"]} if len(u) == 2 else {})
        return {f: {v: one(u) for v, u in vs.items()} for f, vs in out.items()}
    mine = units(rows)
    if others is not None:
        theirs = units(others); mine = {f: {v: {k: x - theirs[f][v][k] for k, x in u.items() if k in theirs[f][v]} for v, u in vs.items() if v in theirs[f]} for f, vs in mine.items() if f in theirs}
    def value(families):
        """Each family counts the same, however many of its variants were lived."""
        out = {}
        for vs in families:
            for k in {k for u in vs for k in u}: out.setdefault(k, []).append(mean(u[k] for u in vs if k in u))
        return {k: mean(v) for k, v in out.items()}
    result = {"families": {f: value([list(vs.values())]) for (f, _), vs in mine.items() if vs}, "groups": {}}
    for name, apart in (("together", False), ("apart", True)):
        fs = [list(vs.values()) for (_, a), vs in mine.items() if a == apart and vs]
        if not fs: continue
        r, all_, got = random.Random(1), value(fs), {}
        for _ in range(DRAWS if len(fs) > 2 else 0):
            for k, x in value([r.choices(f, k=len(f)) for f in r.choices(fs, k=len(fs))]).items(): got.setdefault(k, []).append(x)
        result["groups"][name] = {k: [x, *((sorted(got[k])[int(0.025 * len(got[k]))], sorted(got[k])[int(0.975 * len(got[k])) - 1]) if k in got else (None, None))] for k, x in all_.items()} | {"families": len(fs)}
    return result


def show_weather(rows, names=True):
    w = weather(rows)
    if not names:
        # Of a sealed set not even the numbers of a single family.
        fs = w.pop("families").values(); hard = sum(x["calm"] < 50 for x in fs if "calm" in x)
        for calm in (False, True): lives = [r["ok"] for r in rows if r["calm"] == calm]; print(f"  {'calm' if calm else 'storm'}: {sum(lives)} of {len(lives)} lives ended well")
        print(f"  too hard without trouble: {hard} of {len(fs)} families")
    else: show_families(rows, w)
    show_groups(w, {"storm": "ends well in a storm", "calm": "ends well when calm", "loss": "lost to trouble", "storm share": "share that was right, storm", "calm share": "the same, calm"}, "")
    return w


def show_families(rows, w):
    count = lambda f, calm: (sum(r["ok"] for r in rows if r["family"] == f and r["calm"] == calm), sum(r["family"] == f and r["calm"] == calm for r in rows)); points = lambda x, k: f"{x[k]:+.0f}" if k in x else "-"
    print(f"  {'':10}{'storm':>9}{'share':>7}{'calm':>10}{'loss':>7}")
    for f, x in w["families"].items():
        (a, n), (b, m) = count(f, False), count(f, True); apart = any(r["apart"] for r in rows if r["family"] == f)
        print(f"  {f:10}{f'{a} of {n}':>9}{x['storm share'] if 'storm share' in x else 0:6.0f}%{f'{b} of {m}':>10}{points(x, 'loss'):>7}" + ("   apart" if apart else "") + ("   too hard without trouble" if m and x["calm"] < 50 else ""))


def show_groups(w, names, sign):
    for g, x in w["groups"].items():
        print(f"\n  {'The' if g == 'together' else 'Apart, because they need memory: the'} {x['families']} famil{'y' if x['families'] == 1 else 'ies'}, in points")
        for k, words in names.items():
            if k in x: print(f"    {words:30}{x[k][0]:{sign}6.1f}" + (f", and 95 times in 100 between {x[k][1]:{sign}.1f} and {x[k][2]:{sign}.1f}" if x[k][1] is not None else ""))


def show(head, rows, names):
    s = summary(rows); cents = lambda d: "-" if d is None else f"${d:.4f}"; stormy = any(r.get("family") for r in rows)
    if stormy:
        print(f"{describe(head)}\n"); s["weather"] = show_weather(rows, names)
        if not names: del s["kinds"]   # they are the families
    else: print(f"{describe(head)}\n{s['good']} of {s['lives']} lives of {s['tasks']} tasks ended well: {s['rate']:.0%}, and 95 times in 100 between {s['from']:.0%} and {s['to']:.0%}\n")
    if not stormy and all("share" in r for r in rows): part = lambda gs: 100 * mean(mean(r["share"] for r in g) for g in gs); gs = list(by_task(rows).values()); low, high = drawn(gs, part); print(f"  share right {part(gs):.1f}%, and 95 times in 100 between {low:.1f}% and {high:.1f}%")
    for k, (good, n) in ({} if stormy else s["kinds"]).items():
        if n: print(f"  {k:10}{good:4} of {n:<4} {KINDS.get(k, '')}")
    print(f"\n  for each life: {s['calls_for_each_life']:.1f} calls, {s['input_for_each_life'] + s['cached_for_each_life']:,.0f} tokens in ({s['cached_for_each_life']:,.0f} of them cached), {s['output_for_each_life']:,.0f} out, {s['seconds_for_each_life']:.0f} s, {s['workers_for_each_life']:.1f} workers"
          f"\n  a request has {s['bytes_for_each_call']:,.0f} bytes, the largest {s['largest']:,}\n  asked for a yes {s['yeses_for_each_life']:.2f} times for each life, in {s['lives_with_a_yes']:.0%} of them\n  cost {cents(s['dollars'])} in all, {cents(s['dollars_for_each_success'])} for each that ended well")
    if names:
        for r in rows:
            if not r["ok"]: print(f"\n  {r['task']}: " + "; ".join(r["problems"])[:500])
    return s


def compare(a, b):
    """How much more often `a` ends well than `b`, and what it costs, for the tasks both have lived."""
    x, y = by_task(a), by_task(b); both = [n for n in x if n in y]
    if not both: sys.exit("these two have no task in common")
    pairs = [(x[n], y[n]) for n in both]; good = lambda g: mean(r["ok"] for r in g); out = {"tasks": len(both), "better": sum(good(p) > good(q) for p, q in pairs), "worse": sum(good(p) < good(q) for p, q in pairs)}
    points = lambda ps: 100 * mean(good(p) - good(q) for p, q in ps); out["points"] = [points(pairs), *drawn(pairs, points)]
    if all("share" in r for p in pairs for g in p for r in g): part = lambda ps: 100 * mean(mean(r["share"] for r in p) - mean(r["share"] for r in q) for p, q in ps); out["share"] = [part(pairs), *drawn(pairs, part)]
    for name, of in {"dollars": lambda r: r["dollars"], "tokens in": lambda r: r["input"] + r["cached"], "tokens out": lambda r: r["output"], "calls": lambda r: r["calls"], "seconds": lambda r: r["seconds"]}.items():
        # Of sums, so a cheap task doesn't count as much as a dear one.
        times = lambda ps, of=of: sum(mean(map(of, p)) for p, _ in ps) / max(1e-12, sum(mean(map(of, q)) for _, q in ps))
        out[name] = [times(pairs), *drawn(pairs, times)] if any(of(r) for _, q in pairs for r in q) else None
    return out


def describe(head):
    s = head["setup"]; return f"{head['split']}, {s['agent']}, {s['model']}" + "".join(f", {l}" for l in s.get("model_settings", []) + s.get("settings", [])) + "".join(f", {k} {s[k]}" for k in ("bin", "pack", "deep", "spend") if s.get(k)) + f", {head['runs']} run{'s' * (head['runs'] != 1)}"


def read(path):
    """-> (what it is, its rows)."""
    head, *rows = [json.loads(l) for l in pathlib.Path(path).read_text().splitlines() if l.strip()]; return head, rows


# ---- Running ------------------------------------------------------------------------------------------------

def chosen(o):
    tasks = [t for t in tasks_of(o.split) if (not o.kinds or t.kind in o.kinds.split(",")) and (not o.only or t.name in o.only.split(","))]
    return tasks or sys.exit("no such tasks")


def run(o, model, stop=lambda: None):
    tasks = chosen(o)
    setup = {"agent": o.agent, "model": o.web or o.model or "pretend", "settings": o.setting or [], "model_settings": o.model_setting or []}
    if o.bin: setup["bin"] = str(pathlib.Path(o.bin).resolve())
    if o.deep: setup["deep"] = o.deep
    if o.pack: setup["pack"] = str(pathlib.Path(o.pack).resolve())
    if o.spend: setup["spend"] = o.spend
    head = {"split": o.split, "tasks": seal(o.split), "setup": setup, "price": o.prices, "runs": o.runs}; rows = []; file = None; lock = threading.Lock()
    if o.raw:
        path = pathlib.Path(o.raw)
        if path.exists() and path.read_text().strip():
            # A line that was only half written when it stopped is lived again.
            text = path.read_text(); path.write_text(text[:text.rfind("\n") + 1]); old, rows = read(path)
            if {**old, "runs": 0} != {**head, "runs": 0}: sys.exit(f"{path} is of another setup, or of other tasks: {describe(old)}")
        else: path.parent.mkdir(parents=True, exist_ok=True); path.write_text(json.dumps(head) + "\n")
        file = path.open("a")
    runs = lambda t: o.runs if o.calm is None or not t.calm else o.calm
    done = {(r["task"], r["run"]) for r in rows}; todo = [(t, n) for n in range(max(o.runs, o.calm or 0)) for t in tasks if n < runs(t) and (t.name, n) not in done]
    def one(t, n):
        if stop(): return
        row = {"run": n, **live(t, setup, model(t), o.prices, o.minutes, stop=stop)}
        with lock:
            # A life that ran into the limit, or into a provider that is down, says nothing about the agent.
            if stop(): return
            rows.append(row)
            if file: file.write(json.dumps(row) + "\n"); file.flush()
            if sys.stderr.isatty(): print(f"\r{len(rows)} of {len(done) + len(todo)}", end="", file=sys.stderr, flush=True)
    with concurrent.futures.ThreadPoolExecutor(o.jobs) as pool:
        for f in [pool.submit(one, *x) for x in todo]: f.result()
    if file: file.close()
    lived = {t.name: runs(t) for t in tasks}; return head, [r for r in rows if r["run"] < lived.get(r["task"], 0)]


def main(args=None):
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("what", nargs="?", default="run", choices=["run", "report", "compare"]); a.add_argument("files", nargs="*"); a.add_argument("--split", default="dev", choices=SPLITS); a.add_argument("--kinds"); a.add_argument("--only")
    a.add_argument("--pretend", action="store_true"); a.add_argument("--wrong", action="store_true", help="with --pretend: live the wrong solutions, which all have to fail"); a.add_argument("--port", type=int); a.add_argument("--model"); a.add_argument("--web"); a.add_argument("--address", default="https://api.openai.com/v1/chat/completions")
    a.add_argument("--price", default="0,0,0", help="dollars for a million tokens: new, cached, output, and written to the cache if that is known"); a.add_argument("--responses", action="store_true", help="with --web: OpenAI's Responses format, which allows thinking together with tools"); a.add_argument("--most", type=float); a.add_argument("--send", action="append", default=[]); a.add_argument("--runs", type=int, default=1); a.add_argument("--calm", type=int, help="with --split storm: so many runs of each calm twin, if not as many as --runs"); a.add_argument("--jobs", type=int, default=2); a.add_argument("--raw"); a.add_argument("--minutes", type=float, default=10)
    a.add_argument("--agent", default="harness", choices=["harness", "plain"]); a.add_argument("--setting", action="append"); a.add_argument("--model-setting", action="append"); a.add_argument("--bin"); a.add_argument("--pack"); a.add_argument("--spend", type=float, help="dollars for each life: an agent that is done sooner is told to look at its work once more, where a task has words for that"); a.add_argument("--deep", action="append", help="a second model called `deep`, the same one with these fields sent instead"); a.add_argument("--json", action="store_true")
    o = a.parse_args(args); 
    try: o.prices = forward.prices(o.price, o.address)
    except ValueError as e: sys.exit(str(e))
    of_kinds = lambda rows: [r for r in rows if not o.kinds or r["kind"] in o.kinds.split(",")] or sys.exit("no lives of these kinds")   # --kinds also leaves families out of a report
    if o.what == "report":
        for f in o.files: head, rows = read(f); rows = of_kinds(rows); s = show(head, rows, head["split"] not in SEALED); print(json.dumps(s) if o.json else "")
        return 0
    if o.what == "compare":
        if len(o.files) != 2: sys.exit("compare needs two files")
        (h, x), (g, y) = map(read, o.files)
        if h["tasks"] != g["tasks"]: sys.exit("these are of different tasks")
        x, y = of_kinds(x), of_kinds(y); c = compare(x, y); print(f"A: {describe(h)}\nB: {describe(g)}\n\nIn {c['tasks']} tasks A is better in {c['better']} and worse in {c['worse']}\n  ends well  {c['points'][0]:+.1f} points, and 95 times in 100 between {c['points'][1]:+.1f} and {c['points'][2]:+.1f}")
        if "share" in c: print(f"  share right {c['share'][0]:+.1f} points, and 95 times in 100 between {c['share'][1]:+.1f} and {c['share'][2]:+.1f}")
        if all(r.get("family") for r in x + y):
            c["weather"] = w = weather(x, y)
            if h["split"] in SEALED: del w["families"]
            print("\n  A more than B, in points" + (f"\n  {'':10}{'storm':>7}{'share':>7}{'calm':>7}{'loss':>7}" if "families" in w else ""))
            for f, v in w.get("families", {}).items(): print(f"  {f:10}" + "".join(f"{v[k]:+7.0f}" if k in v else f"{'-':>7}" for k in ("storm", "storm share", "calm", "loss")))
            show_groups(w, {"loss": "A loses more than B to trouble", "storm": "ends well in a storm", "calm": "ends well when calm", "storm share": "share that was right, storm"}, "+"); print()
        for k in ("dollars", "tokens in", "tokens out", "calls", "seconds"):
            if c[k]: print(f"  {k:11}{c[k][0]:.2f} times B's, {c[k][1]:.2f} to {c[k][2]:.2f}")
        if o.json: print(json.dumps(c))
        return 0
    if sum(map(bool, (o.pretend, o.port, o.web))) != 1: sys.exit("say one of --pretend, --port and --web")
    if o.web:
        if not (o.most and any(o.prices) and o.raw): sys.exit("a paid model needs --price, --most and --raw")
        o.model_setting = [*(["format responses"] if o.responses else ["limit_as max_completion_tokens"]), "max_output 4000", *[f"send {s}" for s in o.send], *(o.model_setting or [])]
        purse = forward.Purse(o.most, o.prices, pathlib.Path(o.raw).with_suffix(".spent.json")); way = forward.Forward(o.address, purse, model=o.web, final=o.split.endswith("final"))
        try: head, rows = run(o, lambda t: way.pass_on, lambda: way.trouble)
        finally: way.close()
        print(f"spent ${purse.spent['dollars']:.4f} of ${o.most:g}" + (f", and stopped: {way.trouble}" if way.trouble else ""), file=sys.stderr)
        if not rows: return 1
    elif o.port: head, rows = run(o, lambda t: reach(o.port))
    elif o.wrong:
        ways = [(t, name, s) for t in chosen(o) for name, s in t.wrong.items()]; bad = 0
        with concurrent.futures.ThreadPoolExecutor(o.jobs) as pool:
            for (t, name, _), r in zip(ways, pool.map(lambda w: live(w[0], {"agent": o.agent, "model": "pretend"} | ({"bin": str(pathlib.Path(o.bin).resolve())} if o.bin else {}), Scripted(w[2]), o.prices), ways)):
                missed = r["ok"] or r["ended"] != "rested"; bad += missed; print(f"{'NOT NOTICED' if missed else 'noticed':12}{'' if o.split == 'storm-final' else t.kind if o.split == 'final' else t.name + ', ' + name + ': ' + '; '.join(r['problems'])[:150]}")
        return bool(bad)
    else: head, rows = run(o, lambda t: Scripted(t.alone if o.agent == "plain" else t.reference))
    s = show(head, rows, o.split not in SEALED)
    if o.json: print(json.dumps(s))
    return 0


if __name__ == "__main__": sys.exit(main())
