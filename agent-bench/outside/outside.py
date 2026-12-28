"""The paid part of the benchmark on a machine of its own. HANDOFF.md says how.

    python3 outside/outside.py doctor --places places.json      what is missing here. Costs nothing
    python3 outside/outside.py open                             makes the purse, with its ceiling. Once
    python3 outside/outside.py stage NAME [--jobs 4]            runs a stage, or goes on with it. Costs money
    python3 outside/outside.py status                           what was spent and what came out
    python3 outside/outside.py pack [--words]                   what to bring back, looked through for keys and names

Everything is in results/outside: the purse, the records and the package. The key is read from the variable and nowhere else. It is
never an argument, and it is in no file."""
import argparse, collections, getpass, hashlib, io, json, os, pathlib, platform, re, socket, subprocess, sys, tarfile, time
HERE = pathlib.Path(__file__).resolve().parent; ROOT = HERE.parent; sys.path[:0] = [str(ROOT), str(ROOT / "lab")]
from agentbench import box, campaign, gate, lock, tasks
import judge, run

TOP = ROOT / "results" / "outside"; PURSE = TOP / "purse.jsonl"; ALL = json.loads((HERE / "stages.json").read_text())
SECRET = re.compile(rb"sk-ant-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY")


def stage(name): return next((s for s in ALL["stages"] if s["name"] == name), None) or sys.exit("no such stage. There are: " + ", ".join(s["name"] for s in ALL["stages"]))
def git(*a): return subprocess.run(["git", "-C", str(ROOT), *a], capture_output=True, text=True).stdout.strip()
def price(model): k = gate.KNOWN[model]; return {x: k[x] for x in ("in", "cached", "written", "out")} | ({x: k[x] for x in ("over", "more_in", "more_out")} if k["over"] else {})


def purse(most=None):
    if not PURSE.exists(): sys.exit("there is no purse yet: outside.py open")
    p = gate.Purse(PURSE, ALL["ceiling"] if most is None else most)
    if p.ceiling() > ALL["ceiling"]: sys.exit("the purse has no ceiling, or a higher one than was allowed")
    return p


def doctor(o):
    """Everything that can be known without paying."""
    bad = []; places = json.loads(pathlib.Path(o.places).read_text())
    if why := box.missing(): bad.append(why)
    if changed := lock.changed(): bad.append(f"these files aren't what was locked: {', '.join(changed[:5])}")
    if git("status", "--porcelain", "."): bad.append("there are changes in this folder that aren't in a commit")
    names = {ALL["arms"][a]["adapter"] for s in ALL["stages"] for a in s["arms"]}; found = {}
    for n in sorted(names):
        v, why = campaign.version(n, places); found[n] = v; v or bad.append(f"{n}: {why}")
    for n in ("HTTPS_PROXY", "ANTHROPIC_BASE_URL"):
        if os.environ.get(n): print(f"note: ${n} is set. The benchmark goes to {ALL['address']} whatever the second one says, and through a proxy if the first one names it")
    ways = {(s["model"], s["effort"], s.get("track", "native")) for s in ALL["stages"]}
    if not bad:
        for m, e, track in sorted(ways):
            print(f"trying the setups with a pretend {m}, effort {e}, {track} track, which costs nothing", flush=True); arms = {a: {k: v for k, v in ALL["arms"][a].items() if k != "what"} for s in ALL["stages"] if (s["model"], s["effort"], s.get("track", "native")) == (m, e, track) for a in s["arms"]}
            bad += campaign.tried(arms, track, campaign.spec({"model": {"name": m, "effort": e, "price": price(m)}, "rules": campaign.RULES(), "track": track}), ["messages"], places)
    TOP.mkdir(parents=True, exist_ok=True); (TOP / "machine.json").write_text(json.dumps({"commit": git("rev-parse", "HEAD"), "lock": lock.digest(), "versions": found, "cores": os.cpu_count(), "system": f"{platform.system()} {platform.release()} {platform.machine()}", "python": platform.python_version(), "wrong": bad, "places": str(pathlib.Path(o.places).resolve())}, indent=1) + "\n")
    print("\n".join("WRONG: " + b for b in bad) or "all is well. Next: outside.py open"); return bool(bad)


def open_(o):
    if PURSE.exists(): print(f"there is one already, with ${purse().spent():.4f} in it"); return 0
    gate.Purse(PURSE, 0).cap(ALL["ceiling"], "credit that was there already. Nothing is bought"); print(f"the purse is open, and no call goes over ${ALL['ceiling']}"); return 0


def go(o):
    s = stage(o.name); m = TOP / "machine.json"; known = json.loads(m.read_text()) if m.exists() else {}
    if known.get("wrong") != [] or known.get("commit") != git("rev-parse", "HEAD"): sys.exit("run `doctor` first, at this commit, until it finds nothing wrong")
    if not os.environ.get(ALL["key"]): sys.exit(f"${ALL['key']} isn't set. In a shell: read -rs {ALL['key']} && export {ALL['key']}")
    before = ALL["stages"][:ALL["stages"].index(s)]; missing = [b["name"] for b in before if not (TOP / b["name"] / "ended.json").exists()]
    if missing and not o.anyway: sys.exit(f"not run yet: {', '.join(missing)}. If they are left out on purpose, say --anyway")
    more = ROOT / "lab" / "families" / "first"
    if s["kind"] == "held-out":
        at = ROOT / s["plan"]; at.exists() or sys.exit("the plan for the held-out tasks isn't there yet. Wait for the commit that brings it"); plan = json.loads(at.read_text()); more = ROOT / plan["folder"]; commit = git("log", "--diff-filter=A", "--format=%H", "--", s["plan"]).splitlines()[-1]
        wrong = [f"{n}: another file" for n, d in plan["files"].items() if hashlib.sha256((more / n).read_bytes()).hexdigest() != d]
        if git("log", "--format=%H", "--", s["plan"]) != commit: wrong.append("the plan was changed after it was made")
        if wrong: sys.exit("\n".join(wrong))
        seeds = judge.seeds({"tasks of each family": s["seeds each"]}, commit); families = plan["families"]
    else: seeds, families = s["seeds"], s["families"]
    p = purse(); mine = TOP / s["name"] / "began.json"; mine.parent.mkdir(parents=True, exist_ok=True)
    if not mine.exists(): mine.write_text(json.dumps({"spent before": p.spent(), "at": int(time.time())}))
    # A stage that is gone on with has the same limit as before, and not a new one.
    most = min(ALL["ceiling"], json.loads(mine.read_text())["spent before"] + s["most"]); arms = TOP / s["name"] / "arms.json"; arms.write_text(json.dumps({a: {k: v for k, v in ALL["arms"][a].items() if k != "what"} for a in s["arms"]})); k = gate.KNOWN[s["model"]]
    code = run.main(["run", s["name"], "--to", str(TOP), "--arms", str(arms), "--families", ",".join(families), "--more", str(more), "--seeds", seeds if isinstance(seeds, str) else ",".join(map(str, seeds)), "--places", known["places"], "--model", s["model"], "--address", ALL["address"], "--kinds", "messages", "--key", ALL["key"],
                     "--price", ",".join(str(k[x]) for x in ("in", "cached", "written", "out")), "--longer", f"{k['over']},{k['more_in']},{k['more_out']}" if k["over"] else "none", "--effort", s["effort"], "--track", s.get("track", "native"), "--jobs", str(o.jobs), "--purse", str(PURSE), "--most", str(most), *(["--quiet"] if s["kind"] == "held-out" else [])])
    want = len(families) * len(seeds.split(",") if isinstance(seeds, str) and "-" not in seeds else seeds if not isinstance(seeds, str) else range(int(seeds.split("-")[0]), int(seeds.split("-")[1]) + 1)) * len(s["arms"]); have = len(run.runs(TOP / s["name"]))
    if have >= want: (TOP / s["name"] / "ended.json").write_text(json.dumps({"runs": have, "at": int(time.time())}))
    print(f"{have} of {want} runs. " + ("The stage is over." if have >= want else "Not all of them: start the same command again, unless the limit of the stage is reached.")); status(o); return code or 0


def status(o):
    p = purse(); print(f"${p.spent():.4f} spent or set aside of ${min(p.ceiling(), ALL['ceiling']):.2f}\n\n{'stage':10} {'runs':>5} {'refused':>8} {'failed':>7} {'lost':>5} {'dollars':>9}")
    for s in ALL["stages"]:
        rows = run.runs(TOP / s["name"]); calls = [c for r in rows for c in r["calls"]]
        if rows: print(f"{s['name']:10} {len(rows):5} {sum(c['status'] == 400 for c in calls):8} {sum((c['status'] or 0) > 400 for c in calls):7} {sum('lost' in c for c in calls):5} {sum(c['dollars'] or 0 for c in calls):9.4f}")
        if rows and any(c["status"] == 400 for c in calls):
            per = collections.Counter(r["arm"] for r in rows for c in r["calls"] if c["status"] == 400); print("           refused: " + ", ".join(f"{a} {n}" for a, n in per.items()))
    return 0


def clean(data, name):
    """Stops everything if there is something in it that must not leave this machine."""
    key = (os.environ.get(ALL["key"]) or "\0").encode(); bad = []
    if key in data: bad.append("the key")
    if SECRET.search(data): bad.append("something that looks like a key")
    for what, word in (("the name of this machine", socket.gethostname()), ("the name of who runs this", getpass.getuser()), ("the path of a home", str(pathlib.Path.home()))):
        if len(word) > 3 and word not in ("root", "user", "ubuntu", "runner", "localhost", "/root", "/home/user") and re.search(rb"(?<![A-Za-z0-9])" + re.escape(word.encode()) + rb"(?![A-Za-z0-9])", data): bad.append(what)
    if bad: sys.exit(f"{name} has {' and '.join(bad)} in it. Nothing was packed")
    return data


def pack(o):
    """The numbers of every run without its words. With --words also the conversations of the open stages, which are all made up. Never those of the held-out ones: whoever tunes Harness mustn't read them."""
    out = TOP / f"outside-{int(time.time())}.tar.gz"; files = {}; m = json.loads((TOP / "machine.json").read_text()); m.pop("places", None); files["machine.json"] = json.dumps(m, indent=1).encode(); files["purse.jsonl"] = PURSE.read_bytes(); files["stages.json"] = (HERE / "stages.json").read_bytes()
    for s in ALL["stages"]:
        top = TOP / s["name"]
        if not run.runs(top): continue
        rows = [json.loads(x) for x in run.numbers(top)]
        # What was asked for is written in words, and those of a held-out task stay here.
        if s["kind"] == "held-out": rows = [r | {"needs": [[i + 1, ok] for i, (_, ok) in enumerate(r["needs"])]} for r in rows]
        files[f"{s['name']}.jsonl"] = "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows).encode()
        if o.words and s["kind"] != "held-out":
            for f in sorted((top / "calls").glob("*.jsonl")): files[f"{s['name']}/{f.name}"] = f.read_bytes()
    for n, d in files.items(): clean(d, n)
    with tarfile.open(out, "w:gz") as t:
        for n, d in files.items(): i = tarfile.TarInfo(n); i.size = len(d); t.addfile(i, io.BytesIO(d))
    print(f"{out}\n{len(files)} files, sha256 {hashlib.sha256(out.read_bytes()).hexdigest()}"); return 0


def main(argv=None):
    p = argparse.ArgumentParser(prog="outside", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument("do", choices=["doctor", "open", "stage", "status", "pack"]); p.add_argument("name", nargs="?"); p.add_argument("--places", default=str(ROOT / "places.json")); p.add_argument("--jobs", type=int, default=4); p.add_argument("--anyway", action="store_true"); p.add_argument("--words", action="store_true"); o = p.parse_args(argv)
    if o.do == "stage" and not o.name: p.error("which stage?")
    return {"doctor": doctor, "open": open_, "stage": go, "status": status, "pack": pack}[o.do](o)


if __name__ == "__main__": sys.exit(main())
