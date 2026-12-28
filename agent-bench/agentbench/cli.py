"""bench COMMAND. `bench help` lists them."""
import argparse, json, pathlib, sys
from . import box, campaign, dry, estimate, lock, results, tasks
from .adapters import ADAPTERS
from .pretend import BEHAVIOURS

ROOT = campaign.ROOT


def places(path):
    p = pathlib.Path(path) if path else ROOT / "places.json"; return json.loads(p.read_text()) if p.exists() else {}


def model(o):
    price = dict(zip(("in", "cached", "written", "out"), map(float, o.price.split(",")))) if o.price else {"in": 1.0, "cached": 0.1, "written": 1.25, "out": 5.0}
    if len(price) != 4: raise SystemExit("--price is four numbers, dollars for a million tokens: new, cached, written to the cache, output")
    if getattr(o, "longer", None) and o.longer != "none":
        price.update(zip(("over", "more_in", "more_out"), map(float, o.longer.split(","))))
        if len(price) != 7 or price["over"] <= 0 or min(price["more_in"], price["more_out"]) < 1: raise SystemExit("--longer is three numbers: over how many tokens a request costs more, how many times as much for what it reads, and for what it writes. None is below 1")
    if o.pretend:
        who = {}
        for x in o.pretend.split(","): a, _, b = x.rpartition("="); who[a or "*"] = b
        return {"name": "pretend-1", "pretend": who, "price": price, "effort": o.effort, "format": o.format}
    if not o.address or not o.model: raise SystemExit("say --pretend BEHAVIOUR, or --address and --model")
    return {"name": o.model, "address": o.address, "kinds": o.kinds.split(","), "key": o.key, "price": price, "effort": o.effort, "format": o.format, "output_as": o.output_as, "priced": o.priced, "longer": bool(o.longer)}


def main(argv=None):
    p = argparse.ArgumentParser(prog="bench", description="Compares agent harnesses. PROTOCOL.md says by which rules."); sub = p.add_subparsers(dest="do", metavar="COMMAND")
    def cmd(name, text, *args):
        c = sub.add_parser(name, help=text, description=text)
        for a, k in args: c.add_argument(*a, **k)
        return c
    A = lambda *a, **k: (a, k); at = A("--places", help="a file that says where the harnesses are. places.json by itself"); name = A("name")
    cmd("tasks", "try every checker: the right solution has to pass and all wrong ones have to fail", A("--seeds", type=int, default=2), A("--families", default=""), A("--level", type=int, default=0), A("--more"))
    cmd("setups", "say which harnesses can be run here, and in which version", at, A("--try", dest="tried", help="SETUP,... or all: do two tasks with each, with a pretend model"), A("--track", default="native"), A("--model", default="pretend-1", help="the name that model goes by. Some harnesses offer other tools to models they know"))
    cmd("show", "show a task of the open set as an agent sees it", A("family"), A("seed", type=int))
    c = cmd("plan", "make a plan", name, A("--track", required=True), A("--setups", required=True), A("--split", default="dev", choices=["dev", "held"]), A("--count", type=int, help="tasks of each family"), A("--beacon", help="the public number that the held-out seeds follow from"), A("--families"), A("--more", help="a folder with families by somebody else"), A("--repeats", type=int), A("--note", default=""),
            A("--pretend", help="BEHAVIOUR for all, or SETUP=BEHAVIOUR,... There are: " + "; ".join(BEHAVIOURS)), A("--address"), A("--model"), A("--kinds", default="chat", help="what the server speaks: chat,responses,messages"), A("--key", help="the name of the variable that holds the key"), A("--price"), A("--longer", help="TOKENS,IN,OUT: a request that reads more tokens than this costs so many times as much"), A("--priced", help="where and when the prices are from"), A("--effort"), A("--format", help="the same format for all"), A("--output-as"))
    cmd("estimate", "say what a plan will cost, and what it can show", name)
    cmd("budgets", "say what each budget buys", A("--setups", required=True), A("--price", required=True), A("--longer"), A("--dollars", default="1,3,10,30,100"))
    cmd("measure", "measure with a pretend model how much each harness sends for each family, for the estimates", at, A("--setups", required=True), A("--jobs", type=int, default=2))
    cmd("run", "run a plan, or go on with it", name, at, A("--jobs", type=int, default=1), A("--pay", action="store_true"), A("--most", type=float, help="dollars, counted over all runs that use the same purse"), A("--purse", help="the file that says what was spent"), A("--blocks", type=int, help="only the first so many, to try it"), A("--more", help="the folder with families by somebody else"))
    cmd("purse", "say what a purse has spent, or give it a ceiling that no command can go over", name, A("--ceiling", type=float), A("--spent", type=float, help="dollars that were spent elsewhere under the same limit"), A("--why", default=""))
    cmd("report", "write results.json and report.html", name, A("--more", help="the folder with families by somebody else")); cmd("verify", "count and judge everything again from the raw record", name, A("--quick", action="store_true", help="without judging again"), A("--more", help="the folder with families by somebody else"))
    cmd("lock", "fix the protocol, the tasks and the code", A("--reason", default="")); cmd("check-lock", "fail if anything that was fixed has changed")
    cmd("prepare", "compile the Python files of Hermes once, as an installed one has them", at, A("folder"))
    cmd("test", "the tests of the benchmark itself"); cmd("help", "show this")
    o = p.parse_args(argv); do = o.do
    if do in (None, "help"): p.print_help(); return 0
    if do == "test":
        import unittest
        return not unittest.TextTestRunner(verbosity=1).run(unittest.defaultTestLoader.discover(str(ROOT / "tests"), top_level_dir=str(ROOT / "tests"))).wasSuccessful()
    if do == "tasks": return check_tasks(o)
    if do == "setups" and o.tried:
        all_ = campaign.SETUPS()["setups"]; r = campaign.RULES(); chosen = list(all_) if o.tried == "all" else o.tried.split(",")
        bad = campaign.tried({s: all_[s] for s in chosen}, o.track, campaign.spec({"model": {"name": o.model, "effort": "low", "price": {"in": 1, "cached": .1, "written": 1.25, "out": 5}}, "rules": r, "track": o.track}), ["chat", "responses", "messages"], places(o.places)); print("\n".join(bad) or "all of them work"); return bool(bad)
    if do == "setups":
        if why := box.missing(): print(why); return 1
        for k, a in ADAPTERS.items():
            v, why = campaign.version(k, places(o.places)); print(f"{k:12} {v or 'not here: ' + why}\n{'':12} written for {a.tried}, speaks {', '.join(a.formats)}")
        return 0
    if do == "show":
        t = tasks.make(o.family, o.seed, campaign.RULES()["level"]); print(f"# {t.id} ({t.shape}), digest {t.digest()}\n")
        for i, x in enumerate(t.turns): print(f"--- message {i + 1}" + (f", {x.day}" if x.day else "") + (", after the program was started again" if x.fresh else "") + (f", only if it was broken off ({t.turns[i - 1].how})" if x.after == "cut" else "") + f"\n{x.text}\n")
        for k, v in t.files.items(): print(f"--- {k}\n{v if len(v) < 1500 else v[:1500] + '...'}")
        for x in t.tools: print(f"--- tool {x.name}: {x.about} {x.args}")
        return 0
    if do == "plan":
        plan = campaign.make(o.name, o.track, o.setups.split(","), o.split, model(o), o.count, o.beacon, o.families.split(",") if o.families else None, o.more, o.repeats, o.note); print(f"{ROOT / 'results' / o.name / 'plan.json'}: {len(plan['blocks'])} blocks of {len(plan['setups'])} runs"); print(estimate.words(plan)); return 0
    if do == "estimate": print(estimate.words(json.loads((campaign.RESULTS / o.name / "plan.json").read_text()))); return 0
    if do == "budgets": print(estimate.budgets(o.setups.split(","), model(argparse.Namespace(price=o.price, longer=o.longer, pretend="right", effort=None, format=None))["price"], [float(x) for x in o.dollars.split(",")])); return 0
    if do == "measure": estimate.measure(o.setups.split(","), places(o.places), o.jobs); return 0
    if do == "run": campaign.go(o.name, places(o.places), o.jobs, o.purse, o.most, o.pay, blocks=o.blocks, more=o.more); return 0
    if do == "purse":
        from .gate import Purse
        if o.ceiling is None and not pathlib.Path(o.name).exists(): raise SystemExit("there is no such purse")
        p_ = Purse(o.name, float("inf"))
        if o.spent: p_.settle(f"elsewhere {__import__('time').time_ns()}", o.spent)
        if o.ceiling is not None: p_.cap(o.ceiling, o.why)
        top = p_.ceiling(); print(f"${p_.spent():.4f} spent or set aside, " + (f"and the ceiling is ${top:.2f}" if top < float("inf") else "and no ceiling")); return 0
    if do == "report":
        from . import report
        if o.more: tasks.more(o.more)
        print(report.write(campaign.RESULTS / o.name)); return 0
    if do == "verify":
        wrong = results.verify(campaign.RESULTS / o.name, not o.quick, more=o.more)
        for w in wrong: print("WRONG:", w)
        print("All of it holds." if not wrong else f"{len(wrong)} things don't hold."); return bool(wrong)
    if do == "lock": h = lock.write(o.reason); print(f"version {h['version']}: {h['digest']}"); return 0
    if do == "check-lock":
        out = lock.changed(); print("\n".join(out) or f"as it was locked: {lock.digest()}"); return bool(out)
    if do == "prepare": return prepare(o)


def check_tasks(o):
    if why := box.missing(): print(why); return 1
    if o.more: tasks.more(o.more)
    bad = lives = 0
    for f in o.families.split(",") if o.families else tasks.FAMILIES:
        right = refused = 0
        for s in range(1, o.seeds + 1):
            t = tasks.make(f, s, o.level or campaign.RULES()["level"])
            if tasks.make(f, s, t.level).digest() != t.digest(): bad += 1; print(f"{t.id}: isn't the same twice")
            j = dry.judge(t, dry.live(t, t.solve)); lives += 1; right += j.whole
            if not j.whole: bad += 1; print(f"{t.id} ({t.shape}): the right solution fails: {[n for n, ok in j.needs if not ok]} {j.bad}")
            for k, w in t.wrong.items():
                j = dry.judge(t, dry.live(t, w)); lives += 1; refused += not j.whole
                if j.whole: bad += 1; print(f"{t.id} ({t.shape}): “{k}” passes, and mustn't")
        print(f"{f:10} {right} right solutions pass, {refused} wrong ones are refused")
    print(f"{lives} lives, {bad} mistakes"); return bool(bad)


def prepare(o):
    import subprocess
    from .adapters.others import Hermes
    p = {k: v for k, v in places(o.places)["hermes"].items() if k != "pycache"}; v = p["venv"]; to = pathlib.Path(o.folder); to.mkdir(parents=True, exist_ok=True)
    c = f"P={v}/bin/python; $P -m compileall -q -j 2 -x 'test|node_modules|apps/' /app/hermes {v}/lib; $P -m compileall -q -j 2 -x test $($P -c 'import os; print(os.path.dirname(os.__file__))'); du -sh /pycache"
    r = subprocess.run(box.command(["/bin/sh", "-c", c], "/tmp", Hermes.places(p), [(str(to), "/pycache")], {"PYTHONPYCACHEPREFIX": "/pycache", "PYTHONDONTWRITEBYTECODE": ""}), capture_output=True, text=True); print(r.stdout[-200:] + "Now add it as `pycache` to hermes in places.json."); return r.returncode
