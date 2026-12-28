"""The paid part of the benchmark on a machine of its own. HANDOFF.md says how.

    python3 outside/outside.py doctor [--places places.json]      what is missing here. Costs nothing
    python3 outside/outside.py open                             makes the purse, with its ceiling. Once
    python3 outside/outside.py stage NAME [--jobs 4]            runs a stage, or goes on with it. Costs money
    python3 outside/outside.py status                           what was spent and what came out
    python3 outside/outside.py pack [--words]                   what to bring back, looked through for keys and names

Everything is in results/outside: the purse, the records and the package. The key is read from the variable and nowhere else. It is
never an argument, and it is in no file."""
import argparse, base64, collections, getpass, hashlib, io, json, os, pathlib, platform, pwd, re, socket, subprocess, sys, tarfile, time, urllib.parse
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
    # What the runs know to have cost is in the purse too, or it isn't the purse that they were paid from.
    known = sum(c["dollars"] for s in ALL["stages"] for r in run.runs(TOP / s["name"]) for c in r["calls"] if c.get("use"))
    if p.spent() < known - 1e-6: sys.exit(f"the runs here cost ${known:.4f}, and the purse knows of only ${p.spent():.4f}. Something was taken out of it. Don't go on, and bring that back")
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
    if begun := [s["name"] for s in ALL["stages"] if (TOP / s["name"] / "began.json").exists()]: sys.exit(f"{', '.join(begun)} was paid from a purse that isn't here any more. A new one wouldn't know of that. Put the old one back as {PURSE}, or bring this back")
    gate.Purse(PURSE, 0).cap(ALL["ceiling"], "credit that was there already. Nothing is bought"); print(f"the purse is open, and no call goes over ${ALL['ceiling']}"); return 0


def go(o):
    s = stage(o.name); m = TOP / "machine.json"; known = json.loads(m.read_text()) if m.exists() else {}
    if known.get("wrong") != [] or known.get("commit") != git("rev-parse", "HEAD"): sys.exit("run `doctor` first, at this commit, until it finds nothing wrong")
    if not os.environ.get(ALL["key"]): sys.exit(f"${ALL['key']} isn't set. In a shell: read -rs {ALL['key']} && export {ALL['key']}")
    if not re.fullmatch(r"[!-~]+", os.environ[ALL["key"]]): sys.exit(f"${ALL['key']} has something in it that no key has, such as a blank or the end of a line. Type it again")
    before = ALL["stages"][:ALL["stages"].index(s)]; missing = [b["name"] for b in before if not (TOP / b["name"] / "ended.json").exists()]
    if missing and not o.anyway: sys.exit(f"not run yet: {', '.join(missing)}. If they are left out on purpose, say --anyway")
    more = ROOT / "lab" / "families" / "first"
    if s["kind"] == "held-out":
        at = ROOT / s["plan"]; at.exists() or sys.exit("the plan for the held-out tasks isn't there yet. Wait for the commit that brings it"); plan = json.loads(at.read_text()); more = ROOT / plan["folder"]; commit = git("log", "--diff-filter=A", "--format=%H", "--", s["plan"]).splitlines()[-1]
        wrong = [f"{n}: another file" for n, d in plan["files"].items() if hashlib.sha256((more / n).read_bytes()).hexdigest() != d]
        if git("log", "--format=%H", "--", s["plan"]) != commit: wrong.append("the plan was changed after it was made")
        mine = plan.get("stages", {}).get(s["name"], {}); wrong += [f"stages.json and the plan have another {k}" for k, v in (("arms", s["arms"]), ("model", s["model"]), ("effort", s["effort"]), ("tasks of each family", s["seeds each"])) if mine and mine.get(k) != v]
        # The same source gives the same program, byte for byte, so what was frozen can be told from what wasn't.
        for a, d in plan.get("programs", {}).items():
            at_ = pathlib.Path(json.loads(pathlib.Path(known["places"]).read_text()).get(a, {}).get("programs", "nowhere")) / "harness"
            if not at_.exists() or hashlib.sha256(at_.read_bytes()).hexdigest() != d: wrong.append(f"{a} isn't the program that the plan froze. Run outside/get.sh again at this commit")
        if wrong: sys.exit("\n".join(wrong))
        seeds = judge.seeds({"tasks of each family": s["seeds each"]}, judge.key(at, commit)); families = plan["families"]
    else: seeds, families = s["seeds"], s["families"]
    p = purse(); mine = TOP / s["name"] / "began.json"; mine.parent.mkdir(parents=True, exist_ok=True)
    if not mine.exists(): mine.write_text(json.dumps({"spent before": p.spent(), "at": int(time.time())}))
    # A stage that is gone on with has the same limit as before, and not a new one.
    first = json.loads(mine.read_text())["spent before"]; most = min(ALL["ceiling"], first + s["most"]); arms = TOP / s["name"] / "arms.json"; arms.write_text(json.dumps({a: {k: v for k, v in ALL["arms"][a].items() if k != "what"} for a in s["arms"]})); k = gate.KNOWN[s["model"]]
    code = run.main(["run", s["name"], "--to", str(TOP), "--arms", str(arms), "--families", ",".join(families), "--more", str(more), "--seeds", seeds if isinstance(seeds, str) else ",".join(map(str, seeds)), "--places", known["places"], "--model", s["model"], "--address", ALL["address"], "--kinds", "messages", "--key", ALL["key"],
                     "--price", ",".join(str(k[x]) for x in ("in", "cached", "written", "out")), "--longer", f"{k['over']},{k['more_in']},{k['more_out']}" if k["over"] else "none", "--effort", s["effort"], "--track", s.get("track", "native"), "--jobs", str(o.jobs), "--requests", str(ALL["requests"]), "--purse", str(PURSE), "--most", str(most), *(["--quiet"] if s["kind"] == "held-out" else [])])
    want = len(families) * len(seeds.split(",") if isinstance(seeds, str) and "-" not in seeds else seeds if not isinstance(seeds, str) else range(int(seeds.split("-")[0]), int(seeds.split("-")[1]) + 1)) * len(s["arms"]); have = len(run.runs(TOP / s["name"]))
    if have >= want: (TOP / s["name"] / "ended.json").write_text(json.dumps({"runs": have, "at": int(time.time())}))
    print(f"{have} of {want} runs. " + ("The stage is over." if have >= want else "Not all of them: start the same command again, unless the limit of the stage is reached.") + f" ${p.spent() - first:.2f} of its ${s['most']:.2f} are spent or set aside."); status(o); return code or 0


def status(o):
    p = purse(); print(f"${p.spent():.4f} spent or set aside of ${min(p.ceiling(), ALL['ceiling']):.2f}\n\n{'stage':10} {'runs':>5} {'refused':>8} {'failed':>7} {'lost':>5} {'dollars':>9}")
    for s in ALL["stages"]:
        rows = run.runs(TOP / s["name"]); calls = [c for r in rows for c in r["calls"]]
        if rows: print(f"{s['name']:10} {len(rows):5} {sum(c['status'] == 400 for c in calls) + sum(sum(ours(r).values()) for r in rows):8} {sum((c['status'] or 0) > 400 for c in calls):7} {sum('lost' in c for c in calls):5} {sum(c['dollars'] or 0 for c in calls):9.4f}")
        per = collections.Counter(r["arm"] for r in rows for c in r["calls"] if c["status"] == 400)
        for r in rows: per[r["arm"]] += sum(ours(r).values())
        if +per: print("           refused: " + ", ".join(f"{a} {n}" for a, n in (+per).items()))
        if gone := collections.Counter((v["arm"], v["void"][:90]) for v in voids(TOP / s["name"])): print(f"           {s['name']} didn't count, and is tried again: " + "; ".join(f"{a} {n}, {why}" for (a, why), n in gone.items()))
    return 0


def ours(r): return {k: n for k, n in r.get("elsewhere", {}).items() if k.startswith("refused: ")}      # what our own gate didn't let through never came as far as a call
def voids(top): return [json.loads(l) for l in (top / "void.jsonl").read_text().splitlines()] if (top / "void.jsonl").exists() else []


def forms(word):
    """The ways in which a word can be written in a file of ours. For base64 it's what stays the same wherever the word begins."""
    raw = word.encode(); out = {raw, json.dumps(word)[1:-1].encode(), urllib.parse.quote(word, safe="").encode()}
    if len(raw) >= 8: out |= {raw.hex().encode()} | {base64.b64encode(b"\0" * i + raw)[-(-i * 8 // 6):(i + len(raw)) * 8 // 6] for i in range(3)} | {base64.urlsafe_b64encode(b"\0" * i + raw)[-(-i * 8 // 6):(i + len(raw)) * 8 // 6] for i in range(3)}
    return out


def people():
    """What says whose machine this is."""
    full = pwd.getpwuid(os.getuid()).pw_gecos.split(",")[0]; host = socket.gethostname(); name = git("config", "user.name")
    return [("the name of this machine", host), ("the name of this machine", host.split(".")[0]), ("the name of who runs this", getpass.getuser()), ("the path of a home", str(pathlib.Path.home())), *[("the name of who runs this", n) for n in (full, name) if " " in n], *[("an address of who runs this", a) for a in [git("config", "user.email")] if not a.startswith("noreply@")]]


def clean(data, name):
    """Stops everything if there is something in it that must not leave this machine."""
    key = os.environ.get(ALL["key"]); bad = []; plain = re.sub(rb"\\u00([2-7][0-9a-fA-F])", lambda m: bytes([int(m[1], 16)]), data)
    if key and any(f in d for f in forms(key) for d in (data, plain)): bad.append("the key")
    if SECRET.search(plain) or any(f in data for f in forms("sk-ant-a")): bad.append("something that looks like a key")
    # Whoever is called like one of the setups is told apart from it by nobody, and that word is no secret.
    known = {w.lower() for w in re.findall(r"[\w.-]+", (HERE / "stages.json").read_text())} | {"root", "user", "ubuntu", "runner", "localhost", "/root", "/home/user"}
    for what, word in people():
        if len(word) > 3 and word.lower() not in known and what not in bad and any(re.search(rb"(?<![A-Za-z0-9])" + re.escape(f) + rb"(?![A-Za-z0-9])" if f == word.encode() else re.escape(f), d, re.I if f == word.encode() else 0) for f in forms(word) for d in (data, plain)): bad.append(what)
    if bad: sys.exit(f"{name} has {' and '.join(bad)} in it. Nothing was packed" + (". Without --words the conversations stay here and the numbers can still go" if "/" in name else ""))
    return data


def pack(o):
    """The numbers of every run without its words. With --words also the conversations of the open stages, which are all made up. Never those of the held-out ones: whoever tunes Harness mustn't read them."""
    out = TOP / f"outside-{int(time.time())}.tar.gz"; files = {}; m = json.loads((TOP / "machine.json").read_text()); m.pop("places", None); files["machine.json"] = json.dumps(m, indent=1).encode(); files["purse.jsonl"] = PURSE.read_bytes(); files["stages.json"] = (HERE / "stages.json").read_bytes()
    for s in ALL["stages"]:
        top = TOP / s["name"]
        if not run.runs(top): continue
        rows = [json.loads(x) for x in run.numbers(top)]
        # What was asked for is written in words, and those of a held-out task stay here.
        # So do the names of its tools, and those that a model made up.
        if s["kind"] == "held-out": rows = [r | {"needs": [[i + 1, ok] for i, (_, ok) in enumerate(r["needs"])], "flow": {"numbers": r["flow"]["numbers"]}} for r in rows]
        if gone := voids(top): files[f"{s['name']}.void.jsonl"] = "".join(json.dumps(v | {"void": v["void"].split(":")[0]}) + "\n" for v in gone).encode()
        files[f"{s['name']}.jsonl"] = "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows).encode()
        if o.words and s["kind"] != "held-out":
            for f in sorted((top / "calls").glob("*.jsonl")): files[f"{s['name']}/{f.name}"] = f.read_bytes()
    if not os.environ.get(ALL["key"]): print(f"note: ${ALL['key']} isn't set in this window, so only what looks like a key is looked for, and not yours by itself")
    for n, d in files.items(): clean(d, n)
    with tarfile.open(out, "w:gz") as t:
        for n, d in files.items(): i = tarfile.TarInfo(n); i.size = len(d); t.addfile(i, io.BytesIO(d))
    print(f"{out}\n{len(files)} files, sha256 {hashlib.sha256(out.read_bytes()).hexdigest()}"); return 0


def main(argv=None):
    p = argparse.ArgumentParser(prog="outside", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument("do", choices=["doctor", "open", "stage", "status", "pack"]); p.add_argument("name", nargs="?"); p.add_argument("--places", default=str(ROOT / "places.json")); p.add_argument("--jobs", type=int, default=4); p.add_argument("--anyway", action="store_true"); p.add_argument("--words", action="store_true"); o = p.parse_args(argv)
    if o.do == "stage" and not o.name: p.error("which stage?")
    return {"doctor": doctor, "open": open_, "stage": go, "status": status, "pack": pack}[o.do](o)


if __name__ == "__main__": sys.exit(main())
