#!/usr/bin/env python3
"""Which way of putting a request together shows a model what it needs, and what does it cost?

    bench.py context [--split S] [--out FILE]              no model: minutes, and free
    bench.py minds --serve qwen3-4b | --port N  [--systems a,b] [--split S] [--only d01,d02] [--out FILE]
                                                        with a model that speaks like OpenAI on this machine
    bench.py minds --web MODEL --price IN,CACHED,OUT --most DOLLARS --raw FILE [--runs N] [--send 'reasoning_effort "low"']
                                                        with a paid one. Stops before it costs more than that
    bench.py estimate                                   what `minds` would cost with a paid model. Asks nothing

`context` builds every request and looks if what the answer needs is in it. `minds` has a model answer.
Both let the real runtime live through each history first. The splits are dev, held, final, second_dev
and second_final. Of `final` and `second_final` only totals are shown, and nothing may be tuned after looking at them."""
import argparse, concurrent.futures, json, os, pathlib, random, subprocess, sys, tempfile, threading

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import cost, evidence, make_cases, score

# How each works. `past` comes from rivals.py and takes the place of what the runtime would look up.
SYSTEMS = {
    "the whole conversation": {"rules": "found=0,context=100000000000"},
    "as before": {"rules": "found=0"},
    "last 8k and notes": {"rules": "found=1,keep=32000,notes=16384"},
    "notes only": {"rules": "found=1,keep=0,notes=16384"},
    "like tern": {"past": "tern"},
    "like nib without its summary": {"past": "nib"},
    "now": {"rules": "found=2500"},
    "now with half as much": {"rules": "found=1250,keep=600,notes=750"},
    "now with twice as much": {"rules": "found=5000,keep=2400,notes=3000"},
    "now with more of the last talk": {"rules": "found=2500,keep=16000"},
}
PASTS = threading.Lock()
ASK = os.environ.get("IQ_ASK", str(HERE.parent / "bin/iq-ask"))


def cases_of(split, tmp):
    folder = f"{tmp}/{split}"
    subprocess.run([sys.executable, HERE / "make_cases.py", "--split", split, "--out", folder], check=True, stdout=subprocess.DEVNULL)
    return folder


def ask(folder, name, how, tmp, *more, cases=None):
    """The lines that iq-ask writes for one way of working."""
    files = [f"{folder}/{c}.json" for c in cases or sorted(evidence.load(folder))]
    command = [ASK, *files, "--system", name, *more]
    if "rules" in how: command += ["--rules", how["rules"]]
    if "past" in how:
        past = f"{tmp}/{how['past']}.past"
        with PASTS:
            if not os.path.exists(past):
                with open(past, "w") as f: subprocess.run([sys.executable, HERE / "rivals.py", folder, how["past"]], stdout=f, check=True)
        command += ["--past", past, "--rules", "found=1"]
    return subprocess.run(command, capture_output=True, text=True, check=True).stdout.splitlines()


def apart(a, b, cases):
    """How much more often `a` has the answer in sight than `b`, in points, with a range that holds it 95 times in 100.
    Questions about one life aren't independent, so whole lives are drawn again."""
    lost = [set(r["not_found"]) for r in (a, b)]
    lives = [[((p["id"] not in lost[0]) - (p["id"] not in lost[1])) for p in c["probes"] if p["evidence"]] for c in cases.values()]
    lives = [l for l in lives if l]; r = random.Random(1); mean = lambda ls: 100 * sum(map(sum, ls)) / sum(map(len, ls))
    again = sorted(mean(r.choices(lives, k=len(lives))) for _ in range(5000))
    return {"points": round(mean(lives), 1), "from": round(again[125], 1), "to": round(again[4874], 1), "lives": len(lives)}


def context(o):
    split = o.split
    with tempfile.TemporaryDirectory() as tmp, concurrent.futures.ThreadPoolExecutor(os.cpu_count()) as pool:
        folder = cases_of(split, tmp); cases = evidence.load(folder)
        systems = {n: SYSTEMS[n] for n in o.systems.split(",")} if o.systems else SYSTEMS
        jobs = {n: pool.submit(ask, folder, n, how, tmp, "--text") for n, how in systems.items()}
        lines = {n: [json.loads(l) for l in j.result()] for n, j in jobs.items()}
        found = evidence.report([l for ls in lines.values() for l in ls], cases)
        rows = {}
        print(f"{split}: {len(cases)} histories. All of a request counts: words, tools, what is looked up\n\n{'':40}{'found':>7}{'misled':>8}{'exposed':>9}{'bytes':>10}{'~tokens':>9}")
        for n in systems:
            r, size = found[n], sorted(l["requests"][0]["bytes"] for l in lines[n])
            rows[n] = {k: r[k] for k in ("found", "part", "misled", "exposed", "probes", "with_evidence", "by_span", "not_found")} | {"bytes": round(sum(size) / len(size)), "bytes_p50": size[len(size) // 2], "bytes_max": size[-1]}
            print(f"{n:40}{r['found']:7.0%}{r['misled']:8.0%}{r['exposed']:9.0%}{rows[n]['bytes']:10,}{rows[n]['bytes'] // 4:9,}")
            # Deleted things that are in sight all the same: how many, and in how many of those the agent had used
            # `forget`. In the others it only said that it had. Then in how many the wish is in sight too.
            shown = [(any(e.get("tool") == "forget" for e in cases[l["case"]]["events"]), seen["found"]) for l in lines[n]
                     for p in cases[l["case"]]["probes"] if p["id"] == l["probe"] and p["deleted"] for seen in [evidence.look(p, l["text"])] if seen["exposed"]]
            rows[n]["exposed_of"] = {"in_sight": len(shown), "questions": sum(bool(p["deleted"]) for c in cases.values() for p in c["probes"]), "although_forget_was_used": sum(f for f, _ in shown), "with_the_wish_in_sight": sum(bool(w) for _, w in shown)}
        if "as before" in rows and "now" in rows: rows["now"]["more_than_before"] = apart(rows["now"], rows["as before"], cases)
        out = {"split": split, "histories": len(cases), "questions": sum(len(c["probes"]) for c in cases.values()), "evidence": rows}
        if split == "dev" and not o.systems:
            # Every request of whole lives. The longest two would take as long as all the others.
            short = sorted(cases)[:10]
            jobs = {(n, c): pool.submit(ask, folder, n, SYSTEMS[n], tmp, "--life", cases=[c]) for n in ("as before", "now") for c in short}
            lives = {k: json.loads(j.result()[0])["requests"] for k, j in jobs.items()}
            out["lives"] = {}
            for n in ("as before", "now"):
                all_of = [r for c in short for r in lives[n, c]]
                out["lives"][n] = {"requests": len(all_of), "mean_bytes": round(sum(r[1] for r in all_of) / len(all_of)),
                                   "tokens_in_the_price_of_new_ones": {k: round(sum(cost.cost(lives[n, c], *v) for c in short) / len(all_of)) for k, v in cost.KINDS.items()}}
            print(f"\nEvery request of {len(short)} whole lives, {out['lives']['now']['requests']:,} of them. A turn's input, in the price of tokens that aren't cached\n\n{'':40}{'bytes':>10}" + "".join(f"{k:>29}" for k in cost.KINDS))
            for n, l in out["lives"].items(): print(f"{n:40}{l['mean_bytes']:10,}" + "".join(f"{v:29,}" for v in l["tokens_in_the_price_of_new_ones"].values()))
    save(o, f"context-{split}", out)


def minds(o):
    o.systems = o.systems or "now,like tern,like nib without its summary"
    if o.serve:
        import models
        name, o.serve, o.model = o.serve, None, o.serve
        models.fetch_engine(); models.fetch(name)
        with models.Server(name, o.port, o.ctx, os.cpu_count()): return minds(o)
    if o.web and not o.port:
        import forward
        if not (o.most and o.price and o.raw): sys.exit("a paid model needs --price, --most and --raw")
        purse = forward.Purse(o.most, forward.prices(o.price, o.address), pathlib.Path(o.raw).with_suffix(".spent.json")); way = forward.Forward(o.address, purse, model=o.web, final=o.split.endswith("final")); o.trouble = lambda: way.trouble
        with way as o.port:
            try: return minds(o)
            finally: print(f"\nSpent so far: ${purse.spent['dollars']:.3f} for {purse.spent['calls']} calls", file=sys.stderr)
    split = o.split
    with tempfile.TemporaryDirectory() as tmp:
        folder = cases_of(split, tmp); cases = evidence.load(folder)
        settings = f"{tmp}/model.settings"
        more = ("" if o.responses else "limit_as max_completion_tokens\n") + "max_output 4000\n" + "".join(f"send {s}\n" for s in o.send or []) if o.web else ""
        pathlib.Path(settings).write_text(f"model {o.model}\nformat {'responses' if o.responses else 'openai'}\npath /v1/{'responses' if o.responses else 'chat/completions'}\nid {o.web or 'none'}\n{more}")
        raw = pathlib.Path(o.raw or f"{tmp}/answers.jsonl"); done = set()
        if raw.exists(): done = {(l["system"], l["case"], l.get("run", 1)) for l in map(json.loads, raw.open())}
        todo = [(n, c, run) for run in range(1, o.runs + 1) for n in o.systems.split(",") for c in (o.only.split(",") if o.only else sorted(cases)) if (n, c, run) not in done]
        writing = threading.Lock()
        def one(job):
            # One history at a time, so a run that is stopped goes on from there.
            n, c, run = job
            lines = [json.dumps({**json.loads(l), "run": run}, ensure_ascii=False) for l in ask(folder, n, SYSTEMS[n], tmp, "--port", str(o.port), "--model", settings, cases=[c])]
            with writing, raw.open("a") as f: f.write("".join(l + "\n" for l in lines))
            print(f"  {n}: {c}, run {run}", file=sys.stderr, flush=True)
        with concurrent.futures.ThreadPoolExecutor(o.jobs) as pool:
            jobs = [pool.submit(one, j) for j in todo]
            try:
                for j in concurrent.futures.as_completed(jobs): j.result()
            except subprocess.CalledProcessError as e: pool.shutdown(cancel_futures=True); sys.exit(f"stopped: {o.trouble() or e.stderr.strip()[-300:]}. What is there stays in {raw}")
        only = {c: v for c, v in cases.items() if not o.only or c in o.only.split(",")}
        kept = f"{tmp}/some"; os.mkdir(kept)
        for c in only: os.link(f"{folder}/{c}.json", f"{kept}/{c}.json")
        subprocess.run([sys.executable, HERE / "score.py", raw, kept, "--reference", o.systems.split(",")[0]], check=True)
        out = json.loads(subprocess.run([sys.executable, HERE / "score.py", raw, kept, "--reference", o.systems.split(",")[0], "--json"], capture_output=True, text=True, check=True).stdout)
        # Is a wrong answer the lookup's fault or the model's? `context` has said for each question whether the answer is in the first request.
        seen, rows = HERE.parent / f"docs/context-{split}.json", score.judged([json.loads(l) for l in raw.open()], only)
        for n, s in out["systems"].items():
            hidden = json.loads(seen.read_text())["evidence"].get(n, {}).get("not_found") if seen.exists() else None
            if hidden is None: continue
            of = {True: [], False: []}
            for (_, probe), runs in rows[n].items():
                if runs[0]["with_evidence"]: of[probe not in hidden] += [r["right"] for r in runs]
            s["right_when"] = {"in_sight": [sum(of[True]), len(of[True])], "not_in_sight": [sum(of[False]), len(of[False])]}
            print(f"{n}: right {sum(of[True])} of {len(of[True])} times with the answer in sight, and {sum(of[False])} of {len(of[False])} without")
    save(o, f"minds-{split}", {"split": split, "model": o.web or o.model, "runs": o.runs, "histories": sorted(only), "scores": out})


def save(o, name, what):
    path = pathlib.Path(o.out or HERE.parent / f"docs/{name}.json")
    path.write_text(json.dumps(what, indent=1, ensure_ascii=False) + "\n"); print(f"\nAll of it is in {path}")


def estimate(o):
    """From the requests that `context` built. A question takes about 1.6 calls, as the agent sometimes looks further."""
    for split, questions in (("dev", 60), ("held", 120), ("final", 90), ("second_dev", 60), ("second_final", 90)):
        d = json.loads((HERE.parent / f"docs/context-{split}.json").read_text())["evidence"] if (HERE.parent / f"docs/context-{split}.json").exists() else None
        if not d: print(f"{split}: run `bench.py context --split {split}` first"); continue
        print(f"\n{split}: {questions} questions, 3 times each. Price: ${o.input} and ${o.output} for a million tokens in and out, nothing cached")
        for n, r in d.items():
            tokens = r["bytes"] / 4 * questions * 3 * 1.6; print(f"  {n:40}{tokens / 1e6:9.1f} million in   ${tokens / 1e6 * o.input + questions * 3 * 1.6 * 150 / 1e6 * o.output:9.2f}")


if __name__ == "__main__":
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("what", choices=["context", "minds", "estimate"]); a.add_argument("--split", choices=make_cases.SPLITS, default="dev"); a.add_argument("--out"); a.add_argument("--port", type=int, default=0)
    a.add_argument("--serve", help="start this one of models.py, and stop it at the end"); a.add_argument("--ctx", type=int, default=16384)
    a.add_argument("--model", default="local"); a.add_argument("--systems", help="some of the ways, with commas between them"); a.add_argument("--only"); a.add_argument("--raw", help="keep the answers here, and go on from what is there")
    a.add_argument("--web"); a.add_argument("--responses", action="store_true", help="with --web: OpenAI's Responses format, which allows thinking together with tools"); a.add_argument("--price"); a.add_argument("--most", type=float); a.add_argument("--send", action="append"); a.add_argument("--runs", type=int, default=1); a.add_argument("--jobs", type=int, default=0)
    a.add_argument("--address", default="https://api.openai.com/v1/chat/completions")
    a.add_argument("--input", type=float, default=3.0); a.add_argument("--output", type=float, default=15.0)
    o = a.parse_args(); o.trouble = lambda: None; o.jobs = o.jobs or (12 if o.web else 1)
    if not o.web: o.port = o.port or 8391
    {"context": context, "minds": minds, "estimate": estimate}[o.what](o)
