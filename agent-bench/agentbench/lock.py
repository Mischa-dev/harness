"""What was fixed before the results. `protocol.lock` has the digest of every file that decides what is asked, what counts and
what is said about it. Whoever changes one of them needs a new version with a reason, and results of the old one stay with the old one."""
import datetime, functools, hashlib, json, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent; LOCK = ROOT / "protocol.lock"


def files():
    own = [p for p in [*(ROOT / "agentbench").rglob("*"), ROOT / "PROTOCOL.md", ROOT / "protocol.json", ROOT / "setups.json", ROOT / "bench"] if p.is_file() and "__pycache__" not in p.parts]
    return {p.relative_to(ROOT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(own)}
def whole(fs): return hashlib.sha256(json.dumps(fs, sort_keys=True).encode()).hexdigest()
@functools.cache
def digest(): return whole(files())


def changed():
    """-> what isn't as it was locked, in words. Empty if all is."""
    if not LOCK.exists(): return ["nothing is locked yet"]
    old = json.loads(LOCK.read_text()); a, b = old["files"], files(); out = [f"{k} was changed" for k in a if k in b and a[k] != b[k]] + [f"{k} is gone" for k in a if k not in b] + [f"{k} is new" for k in b if k not in a]
    if whole(a) != old["digest"]: out.append("the lock itself was changed")
    chain = "start"
    for h in old["history"]:
        if h["before"] != chain: out.append(f"the history of the lock doesn't fit at version {h['version']}")
        chain = hashlib.sha256(json.dumps(h, sort_keys=True).encode()).hexdigest()
    if not old["history"] or old["history"][-1]["digest"] != old["digest"]: out.append("the last version in the history isn't the one that is locked")
    return out


def write(reason):
    old = json.loads(LOCK.read_text()) if LOCK.exists() else {"history": []}
    if LOCK.exists() and not changed(): raise SystemExit("nothing has changed")
    if not reason: raise SystemExit("say why: bench lock --reason WORDS")
    fs = files(); last = old["history"][-1] if old["history"] else None
    h = {"version": len(old["history"]) + 1, "at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"), "digest": whole(fs), "reason": reason, "changed": sorted(k for k in fs.keys() | old.get("files", {}).keys() if fs.get(k) != old.get("files", {}).get(k)) if last else [], "before": hashlib.sha256(json.dumps(last, sort_keys=True).encode()).hexdigest() if last else "start"}
    LOCK.write_text(json.dumps({"digest": whole(fs), "files": fs, "history": [*old["history"], h]}, indent=1) + "\n"); return h
