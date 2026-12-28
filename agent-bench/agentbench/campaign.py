"""Plans, runs and the raw record. A plan is made before the first run and says every run there will be, in which order. The raw
record is only added to, and each line has the digest of the one before it, so a run that is missing or was changed is seen."""
import concurrent.futures, datetime, hashlib, json, os, pathlib, random, subprocess, threading, time
from . import VERSION, box, live, lock, tasks
from .adapters import ADAPTERS
from .gate import OUT, Purse, Upstream, allowed, too_cheap

ROOT = pathlib.Path(__file__).resolve().parent.parent
RESULTS = ROOT / "results"
RULES = lambda: json.loads((ROOT / "protocol.json").read_text())
SETUPS = lambda: json.loads((ROOT / "setups.json").read_text())
sha = lambda s: hashlib.sha256(s if isinstance(s, bytes) else s.encode()).hexdigest()
now = lambda: datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")


def seeds(split, r, count=None, secret=None, digest=None):
    """The open ones are in the protocol. The others follow from a number that nobody here can choose: see PROTOCOL.md."""
    if split == "dev": return r["development seeds"][: count or None]
    if not secret or not count: raise SystemExit("a held-out set needs --beacon and --count")
    return [int(sha(f"agent-bench held-out|{digest or lock.digest()}|{secret}|{i}")[:12], 16) for i in range(count)]


def lay(r, fams, chosen, split, count, beacon, repeats, digest):
    """All blocks and their order. It follows from the lock, the seeds and the choice of setups, so `verify` can lay them out again."""
    dice = random.Random(sha(f"order|{digest}|{beacon or split}")); blocks = []
    for f in fams:
        for s in seeds(split, r, count, beacon, digest):
            t = tasks.make(f, s, r["level"])
            for k in range(repeats): order = list(chosen); dice.shuffle(order); blocks.append({"task": t.id, "family": f, "seed": s, "repeat": k, "digest": t.digest(), "order": order})
    dice.shuffle(blocks); return blocks


def make(name, track, chosen, split, model, count=None, beacon=None, families=None, more=None, repeats=None, note=""):
    r, all_ = RULES(), SETUPS(); folder = RESULTS / name
    if folder.exists(): raise SystemExit(f"{folder} is there already. A plan isn't changed: take another name")
    if track not in ("controlled", "native"): raise SystemExit("a track is controlled or native")
    for s in chosen:
        if s not in all_["setups"]: raise SystemExit(f"no setup {s}. There are: " + ", ".join(all_["setups"]))
    if len(set(chosen)) != len(chosen) or len(chosen) < 1: raise SystemExit("each setup once, please")
    fams = families or r["families"]
    if more: tasks.more(more); fams = fams + [f for f in tasks.FAMILIES if f not in fams and f not in r["families"]]
    repeats = repeats or r["repeats"]; blocks = lay(r, fams, chosen, split, count, beacon, repeats, lock.digest())
    plan = {"name": name, "made": now(), "bench": VERSION, "lock": lock.digest(), "locked": not lock.changed(), "track": track, "setups": {s: all_["setups"][s] for s in chosen}, "ablations": [a for a in all_["ablations"] if a["whole"] in chosen and a["without"] in chosen],
            "families": fams, "count": count, "repeats": repeats, "split": split, "beacon": beacon, "more": closed(more) if more else None, "model": model, "rules": r, "blocks": blocks, "note": note}
    folder.mkdir(parents=True); (folder / "plan.json").write_text(json.dumps(plan, indent=1) + "\n"); return plan


def closed(folder): return sha(b"".join(p.read_bytes() for p in sorted(pathlib.Path(folder).glob("*.py"))))


class Raw:
    def __init__(self, folder):
        self.path = folder / "raw.jsonl"; self.lock = threading.Lock(); self.path.touch(); self.last = "start"; self.n = 0
        for l in self.path.read_text().splitlines(): self.last = sha(l); self.n += 1
    def add(self, o):
        with self.lock:
            line = json.dumps({"line": self.n, "before": self.last, **o})
            with open(self.path, "a") as f: f.write(line + "\n"); f.flush(); os.fsync(f.fileno())
            self.last = sha(line); self.n += 1
    def all(self): return [json.loads(l) for l in self.path.read_text().splitlines()]


def version(adapter, places):
    """What the program says about itself, in the sandbox. "unknown" if it doesn't."""
    try: command, mounts = ADAPTERS[adapter].version(places.get(adapter, {}))
    except KeyError as e: return None, f"places.json has no {e} for {adapter}. It needs: " + "; ".join(f"{k}: {v}" for k, v in ADAPTERS[adapter].needs.items())
    code, out, err = box.run(command, "/tmp", read=mounts, seconds=120, env={"HOME": "/tmp"}); said = " ".join(out.split())[:120]
    return (said, "") if code == 0 and said else (None, (err or out).strip()[-400:] or f"ended with {code}")


def spec(plan):
    m, r = plan["model"], plan["rules"]; force = {}
    if plan["track"] == "controlled":
        # In this track everybody thinks as much and with the same dice, whatever they ask for themselves.
        e = m.get("effort"); force = {"chat": {"reasoning_effort": e, "temperature": None, "top_p": None}, "responses": {"reasoning": {"effort": e} if e else None, "temperature": None, "top_p": None}, "messages": {"output_config": {"effort": e} if e else None, "temperature": None, "top_p": None, "thinking": None}}
    return {"model": m["name"], "format": m.get("format"), "effort": m.get("effort"), "window": r["window"], "output": r["output"], "price": m["price"], "limits": {**r["limits"], "dollars": allowed(m, r)}, "output_as": m.get("output_as"), "force": force}


def tried(setups, track, s_, kinds, places, say=print):
    """Each setup does two open tasks with a pretend model that is always right, for free. If that fails, the setup is broken or
    this machine is, and a real run would count that against the harness. -> what is wrong"""
    bad = []
    for s, x in setups.items():
        cls = ADAPTERS[x["adapter"]]; format = next((f for f in ([s_["format"]] if s_["format"] else cls.formats) if f in cls.formats and f in kinds), None)
        if not format: bad.append(f"{s} speaks {', '.join(cls.formats)}, and this model {', '.join(kinds)}"); continue
        for f in ("finish", "promises"):
            r = live.live({**x, "track": track}, tasks.make(f, 1), {**s_, "format": format, "limits": {**s_["limits"], "dollars": 1e9}}, places.get(x["adapter"], {}), "right")
            asked = [c["effort"] for c in r["calls"]]
            if s_.get("effort") and not r["void"] and 2 * asked.count(s_["effort"]) <= len(asked): bad.append(f"{s} should ask for the effort {s_['effort']}, and asked for {sorted({str(e) for e in asked})}")
            # It costs nothing and it gets over it, or the task would have failed. So it is said and stops nothing.
            if r.get("asked wrongly"): say(f"{s} asks in a way that the provider refuses, by its documents, {len(r['asked wrongly'])} time(s) in {f}: {r['asked wrongly'][0]}")
            if r["void"] or not r["success"]: bad.append(f"{s} can't do {f} even with a model that is always right: " + str(r["void"] or r["troubles"] or [n for n, ok in r["needs"] if not ok])[:600])
        say(f"tried {s}")
    return bad


def go(name, places, jobs=1, purse_file=None, most=None, pay=False, say=print, blocks=None, more=None):
    folder = RESULTS / name; plan = json.loads((folder / "plan.json").read_text()); m = plan["model"]; r = plan["rules"]
    if plan["lock"] != lock.digest(): raise SystemExit("the plan was made with another protocol, tasks or code. What was run with one can't be gone on with in another: make a new plan")
    if plan["more"]:
        if not more or closed(more) != plan["more"]: raise SystemExit("the plan has families by somebody else: say where they are with --more, as they were when it was made")
        tasks.more(more)
    if why := box.missing(): raise SystemExit(why)
    pretend = "pretend" in m; purse = None
    if pretend: brain = lambda s: m["pretend"].get(s, m["pretend"].get("*", "right"))
    else:
        local = m["address"].startswith(("http://127.0.0.1", "http://localhost", "http://[::1]")); key = os.environ.get(m["key"]) if m.get("key") else None
        if m.get("key") and not key: raise SystemExit(f"${m['key']} isn't set")
        if not local or key:
            if not pay: raise SystemExit("this costs money. Look at `bench estimate` first, then add --pay and --most DOLLARS")
            if not most or not purse_file: raise SystemExit("a paid run needs --most DOLLARS and --purse FILE")
            if not all(m["price"][k] > 0 for k in ("in", "out")): raise SystemExit("a paid model needs its prices")
            if plan["split"] != "dev" and not plan["locked"]: raise SystemExit("the protocol isn't locked, so a held-out set mustn't be spent on it")
            if why := too_cheap(m["name"], m["price"], m.get("longer")): raise SystemExit(why)
            purse = Purse(purse_file, most)
            if purse.ceiling() == float("inf"): raise SystemExit("this purse has no ceiling of its own, so a slip in --most could go over what was allowed. Write it down once: bench purse FILE --ceiling DOLLARS")
        up = Upstream(m["address"], m["kinds"], key, bool(key)); brain = lambda s: up
    versions = {}
    for s, x in plan["setups"].items():
        v, why = version(x["adapter"], places)
        if not v: raise SystemExit(f"{s} can't be run here: {why}")
        versions[s] = v
    if not pretend and (bad := tried(plan["setups"], plan["track"], spec(plan), m["kinds"], places, say)): raise SystemExit("\n".join(bad))
    raw = Raw(folder); old = raw.all(); finished = {(e["block"], e["attempt"]): e for e in old if e["type"] == "block"}; lived = {(e["block"], e["attempt"], e["setup"]): e for e in old if e["type"] == "run"}; raw.add({"type": "start", "plan": sha((folder / "plan.json").read_bytes()), "at": now(), "versions": versions, "machine": {"cores": os.cpu_count(), "system": " ".join(os.uname()[:3]), "python": ".".join(map(str, __import__("sys").version_info[:3]))}, "jobs": jobs, "purse": {"most": most, "spent before": purse.spent()} if purse else None})
    stop = threading.Event(); ended = []; s_ = spec(plan)
    def block(i):
        b = plan["blocks"][i]; t = tasks.make(b["family"], b["seed"], r["level"])
        if t.digest() != b["digest"]: raise SystemExit(f"{b['task']} isn't what it was when the plan was made")
        for attempt in range(r["void tries"] + 1):
            if (i, attempt) in finished:
                if finished[i, attempt]["void"]: continue
                return
            void = None
            for s in b["order"]:
                if stop.is_set(): return
                # A run that has a result is never lived again, so breaking off and starting again changes nothing.
                if (i, attempt, s) in lived:
                    if lived[i, attempt, s]["void"]: void = f"{s}: {lived[i, attempt, s]['void']}"; break
                    continue
                ident = f"{i}.{attempt}.{s}"; raw.add({"type": "begin", "run": ident, "at": now()})
                got = live.live({**plan["setups"][s], "track": plan["track"]}, t, s_, places.get(plan["setups"][s]["adapter"], {}), brain(s), purse, luck=f"{b['repeat']}|{s}")
                raw.add({"type": "run", "run": ident, "block": i, "attempt": attempt, "setup": s, "task": b["task"], "family": b["family"], "seed": b["seed"], "repeat": b["repeat"], "version": versions[s], "at": now(), **got})
                if got["void"]: void = f"{s}: {got['void']}"; say(f"  {b['task']}: {void[:300]}")
                if got["void"] in OUT.values(): ended.append(got["void"]); stop.set(); return
                if void: break           # what is void for one is void for all, so the rest of this attempt needn't be paid for
            raw.add({"type": "block", "block": i, "attempt": attempt, "void": void})
            if not void: return
    todo = [i for i in range(len(plan["blocks"])) if (blocks is None or i < blocks)]; done = 0; began = time.time()
    with concurrent.futures.ThreadPoolExecutor(jobs) as pool:
        for f in concurrent.futures.as_completed([pool.submit(block, i) for i in todo]):
            f.result(); done += 1
            # How anybody is doing isn't said before the end, so nobody can stop at a good moment.
            say(f"{done} of {len(todo)} blocks, {time.time() - began:.0f} s" + (f", ${purse.spent():.3f} spent" if purse else ""))
    raw.add({"type": "stop", "at": now(), "why": ended[0] if ended else "all done" if len(todo) == len(plan["blocks"]) else f"only the first {len(todo)} blocks were asked for", "spent": purse.spent() if purse else None}); say(f"The record ends with {raw.last}")
