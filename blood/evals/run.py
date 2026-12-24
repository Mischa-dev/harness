#!/usr/bin/env python3
"""Whole tasks for the whole program, checked by how things stand at the end. README.md says how to read it.

    run.py --pretend [--split dev] [--agent harness|plain] [--wrong]
    run.py --port N --model NAME --raw FILE                          a model server on this machine
    run.py --web MODEL --price IN,CACHED,OUT --most DOLLARS --raw FILE [--send 'reasoning_effort "low"']
    run.py report FILE
    run.py compare FILE FILE                                         the same tasks with two setups, in pairs

A setup is --agent, --setting LINE, --model-setting LINE, --bin FOLDER and --pack FOLDER. --runs lives each
task more than once, --jobs so many at the same time. A run that stopped goes on where it was with the same --raw."""
import argparse, concurrent.futures, hashlib, importlib, json, pathlib, random, sys, threading, time, urllib.error, urllib.request

HERE = pathlib.Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "iq")]
import forward
from life import Broke, Harness, Meter, Plain, TookTooLong
from tasks import KINDS, Scripted

SPLITS = {"dev": "dev_tasks", "final": "final_tasks", "repos": "repos", "keep": "keep_tasks"}
DRAWS = 5000


def tasks_of(split):
    m = importlib.import_module(SPLITS[split]); return m.tasks() if split == "repos" else m.TASKS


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
    meter = Meter(model, price); kind = Plain if setup["agent"] == "plain" else Harness; life = None; began = time.time(); problems, ended = [], "rested"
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
    r = meter.requests
    return {"task": task.name, "kind": task.kind, "ok": not problems, "problems": problems, "ended": ended, "seconds": round(time.time() - began, 2), "yeses": yeses, "kills": kills,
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
    return {"tasks": len(groups), "lives": len(rows), "good": good, "rate": rate(groups), "from": low, "to": high, "kinds": {k: [sum(r["ok"] for r in rows if r["kind"] == k), sum(r["kind"] == k for r in rows)] for k in KINDS},
            "dollars": dollars, "dollars_for_each_success": dollars / good if good else None, "yeses_for_each_life": mean(r["yeses"] for r in rows), "lives_with_a_yes": mean(r["yeses"] > 0 for r in rows), "workers_for_each_life": mean(r["workers"] for r in rows),
            **{k + "_for_each_life": mean(r[k] for r in rows) for k in ("calls", "input", "cached", "output", "seconds")}, "bytes_for_each_call": sum(r["bytes"] for r in rows) / max(1, sum(r["calls"] for r in rows)), "largest": max(r["largest"] for r in rows)}


def show(head, rows, names):
    s = summary(rows); cents = lambda d: "-" if d is None else f"${d:.4f}"
    print(f"{describe(head)}\n{s['good']} of {s['lives']} lives of {s['tasks']} tasks ended well: {s['rate']:.0%}, and 95 times in 100 between {s['from']:.0%} and {s['to']:.0%}\n")
    for k, (good, n) in s["kinds"].items():
        if n: print(f"  {k:10}{good:4} of {n:<4} {KINDS[k]}")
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
    for name, of in {"dollars": lambda r: r["dollars"], "tokens in": lambda r: r["input"] + r["cached"], "tokens out": lambda r: r["output"], "calls": lambda r: r["calls"], "seconds": lambda r: r["seconds"]}.items():
        # Of sums, so a cheap task doesn't count as much as a dear one.
        times = lambda ps, of=of: sum(mean(map(of, p)) for p, _ in ps) / max(1e-12, sum(mean(map(of, q)) for _, q in ps))
        out[name] = [times(pairs), *drawn(pairs, times)] if any(of(r) for _, q in pairs for r in q) else None
    return out


def describe(head):
    s = head["setup"]; return f"{head['split']}, {s['agent']}, {s['model']}" + "".join(f", {l}" for l in s.get("model_settings", []) + s.get("settings", [])) + "".join(f", {k} {s[k]}" for k in ("bin", "pack", "deep") if s.get(k)) + f", {head['runs']} run{'s' * (head['runs'] != 1)}"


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
    head = {"split": o.split, "tasks": seal(o.split), "setup": setup, "price": o.prices, "runs": o.runs}; rows = []; file = None; lock = threading.Lock()
    if o.raw:
        path = pathlib.Path(o.raw)
        if path.exists() and path.read_text().strip():
            # A line that was only half written when it stopped is lived again.
            text = path.read_text(); path.write_text(text[:text.rfind("\n") + 1]); old, rows = read(path)
            if {**old, "runs": 0} != {**head, "runs": 0}: sys.exit(f"{path} is of another setup, or of other tasks: {describe(old)}")
        else: path.parent.mkdir(parents=True, exist_ok=True); path.write_text(json.dumps(head) + "\n")
        file = path.open("a")
    done = {(r["task"], r["run"]) for r in rows}; todo = [(t, n) for n in range(o.runs) for t in tasks if (t.name, n) not in done]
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
    names = {t.name for t in tasks}; return head, [r for r in rows if r["task"] in names and r["run"] < o.runs]


def main(args=None):
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("what", nargs="?", default="run", choices=["run", "report", "compare"]); a.add_argument("files", nargs="*"); a.add_argument("--split", default="dev", choices=SPLITS); a.add_argument("--kinds"); a.add_argument("--only")
    a.add_argument("--pretend", action="store_true"); a.add_argument("--wrong", action="store_true", help="with --pretend: live the wrong solutions, which all have to fail"); a.add_argument("--port", type=int); a.add_argument("--model"); a.add_argument("--web"); a.add_argument("--address", default="https://api.openai.com/v1/chat/completions")
    a.add_argument("--price", default="0,0,0", help="dollars for a million tokens: new, cached, output, and written to the cache if that is known"); a.add_argument("--responses", action="store_true", help="with --web: OpenAI's Responses format, which allows thinking together with tools"); a.add_argument("--most", type=float); a.add_argument("--send", action="append", default=[]); a.add_argument("--runs", type=int, default=1); a.add_argument("--jobs", type=int, default=2); a.add_argument("--raw"); a.add_argument("--minutes", type=float, default=10)
    a.add_argument("--agent", default="harness", choices=["harness", "plain"]); a.add_argument("--setting", action="append"); a.add_argument("--model-setting", action="append"); a.add_argument("--bin"); a.add_argument("--pack"); a.add_argument("--deep", action="append", help="a second model called `deep`, the same one with these fields sent instead"); a.add_argument("--json", action="store_true")
    o = a.parse_args(args); 
    try: o.prices = forward.prices(o.price, o.address)
    except ValueError as e: sys.exit(str(e))
    if o.what == "report":
        for f in o.files: head, rows = read(f); s = show(head, rows, head["split"] != "final"); print(json.dumps(s) if o.json else "")
        return 0
    if o.what == "compare":
        if len(o.files) != 2: sys.exit("compare needs two files")
        (h, x), (g, y) = map(read, o.files)
        if h["tasks"] != g["tasks"]: sys.exit("these are of different tasks")
        c = compare(x, y); print(f"A: {describe(h)}\nB: {describe(g)}\n\nIn {c['tasks']} tasks A is better in {c['better']} and worse in {c['worse']}\n  ends well  {c['points'][0]:+.1f} points, and 95 times in 100 between {c['points'][1]:+.1f} and {c['points'][2]:+.1f}")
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
                missed = r["ok"] or r["ended"] != "rested"; bad += missed; print(f"{'NOT NOTICED' if missed else 'noticed':12}{t.kind if o.split == 'final' else t.name + ', ' + name + ': ' + '; '.join(r['problems'])[:150]}")
        return bool(bad)
    else: head, rows = run(o, lambda t: Scripted(t.alone if o.agent == "plain" else t.reference))
    s = show(head, rows, o.split != "final")
    if o.json: print(json.dumps(s))
    return 0


if __name__ == "__main__": sys.exit(main())
