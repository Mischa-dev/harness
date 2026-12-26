#!/usr/bin/env python3
"""Looks whether what was given away to workers is really done: each piece by what its worker was held to, on the work as it is now, and then
the whole. That a worker is through, that it says so, or that everybody agrees, decides nothing here.

    must children with did run python3 .delegation.py

It needs the part `children`, which keeps over days and restarts who was hired for what. `setup.py add AGENT` puts in both.
It says no if

- something that a worker was held to doesn't hold any more, although it held when that worker was done,
- a later worker got the same files without what the earlier one was held to, and that doesn't hold,
- a worker that changed files had nothing that could show it,
- two workers report another value for the same `FACT name = value`, or the answer says another one than they do,
- something that your own `plan.json` asks for doesn't hold.

It can't tell, and ends with 77, if its record is missing, was changed by somebody else, or isn't about this very answer.

`plan.json` is yours. It lies in this folder, where no agent gets, and can have

    {"pieces": [{"name": "prices", "must": ["prices run python3 -m unittest test_prices"]}],
     "facts": {"currency": "euro"},
     "whole": ["whole run python3 -m unittest whole"]}

What a criterion is worth is up to whoever wrote it. A worker's own tests are in the work area, and a later worker can change them. Tests that
no agent may change belong into this folder, and into `plan.json`. Python 3.9 and nothing else."""
import argparse, hashlib, json, os, pathlib, re, subprocess, sys, time

class CantTell(Exception): pass
VERBS = ("run", "file", "same")
LOOKS = ("look", "find", "recall", "more", "rest", "remember", "forget", "remind", "wait_for", "skill", "cancel", "say")   # As in children.js.
NOTES = re.compile(r"\[Checked by the harness[^\]]*\]")
FACT = re.compile(r"(?m)^\W*FACT\s+(.{1,80}?)\s*=\s*(.{1,200}?)\s*$")
plain = lambda s: re.sub(r"\s+", " ", NOTES.sub("", str(s))).strip()
sha = lambda s: hashlib.sha256(s.encode()).hexdigest()

def tidy(p): return "/".join(x for x in p.split("/") if x not in ("", "."))
def meet(a, b): return any(p == q or not p or not q or p.startswith(q + "/") or q.startswith(p + "/") for p in map(tidy, a) for q in map(tidy, b))
def covers(a, b): return bool(b) and all(any(not p or p == q or q.startswith(p + "/") for p in map(tidy, a)) for q in map(tidy, b))

def record(key):
    """Who was hired for what, as the part kept it. Nobody else can sign that."""
    at = pathlib.Path(".children.json")
    if at.is_symlink() or not at.is_file(): return None
    try: v = json.loads(at.read_text(encoding="utf-8")); body = v["body"]; good = v["sign"] == sha(key + sha(key + body)); v = json.loads(body)
    except (ValueError, KeyError, TypeError): good = False
    if not good: raise CantTell("somebody else than the part `children` has written .children.json")
    return v

def parsed(line):
    """`NAME [least N] … run PROGRAM ARGUMENTS`, as the harness reads it."""
    w, at, more = line.split(), 1, {}
    while at + 1 < len(w) and w[at] in ("least", "within", "with"): more[w[at] + w[at + 1] * (w[at] == "with")] = w[at + 1]; at += 2
    if at + 1 >= len(w) or w[at] not in VERBS: raise CantTell(f"`{line}` isn't something that can be looked at here")
    return w[at], json.loads(line[line.index("["):]) if w[at + 1].startswith("[") else w[at + 1:], more

def look(line, end, may=("*",)):
    """Whether it holds on the work that is here now: yes, no or None, and why."""
    verb, what, more = parsed(line); least = int(more.get("least", 0))
    if verb == "file": bad = [p for p in what if not os.path.exists(p) or os.path.isfile(p) and not os.path.getsize(p)]; return not bad, "missing or empty: " + ", ".join(bad)
    # An agent wrote this line. What it may not run, it can't have run here either.
    if "*" not in may and what[0] not in may: return None, f"{what[0]} isn't among the programs that the agent may run. If it is by now, put it after --may"
    left = end - time.time()
    if left <= 1: return None, "there was no time left for it"
    try: out = subprocess.run(what, capture_output=True, text=True, errors="replace", timeout=min(left, int(more.get("within", 300))), stdin=subprocess.DEVNULL)
    except FileNotFoundError: return None, f"there is no {what[0]}"
    except subprocess.TimeoutExpired: return None, "it took too long"
    said = (out.stdout + out.stderr).strip(); tests = sum(int(n) for n in re.findall(r"(?m)^Ran (\d+) tests?\b|\b(\d+) passed\b", said) for n in n if n)
    if out.returncode == 77: return None, said[-300:]
    if out.returncode == 5 or re.search(r"(?m)^(Ran 0 tests|no tests ran)", said): return None, "no test ran"
    if out.returncode == 0 and tests < least: return None, f"{tests} tests ran, and it takes {least}"
    return out.returncode == 0, f"it ends with {out.returncode}: {said[-500:]}"

def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); a.add_argument("--plan", default="plan.json"); a.add_argument("--within", type=int, default=540, help="seconds for all of it")
    a.add_argument("--may", default="", help="the programs that the agent may run, with commas. setup.py writes them down")
    o = a.parse_args(); may = o.may.split(","); end = time.time() + o.within; wrong, unsure, held, once = [], [], [], []
    try: key = pathlib.Path(".key").read_text().strip(); os.remove(".key")   # What is run below is an agent's, and has no business with it.
    except OSError: raise CantTell("its key isn't here. setup.py add AGENT makes one") from None
    try: did = json.loads(pathlib.Path(".did.json").read_text(encoding="utf-8"))
    except OSError: raise CantTell("what was done isn't here. The line needs `with did`") from None
    try: plan = json.loads(pathlib.Path(o.plan).read_text(encoding="utf-8")); os.remove(o.plan)
    except FileNotFoundError: plan = {}
    except ValueError as e: raise CantTell(f"{o.plan} can't be read: {e}") from None
    # A request in which nothing was changed can't have broken anything, and the part writes nothing then.
    if not [d for d in did.get("did", []) if d.get("tool") not in LOOKS]: print("Nothing was changed, so there is nothing to look at."); return 0
    kept = record(key); hired = [d for d in did.get("did", []) if d.get("tool") == "delegate" and d.get("worked") and re.match(r"worker:\d+ has started", str(d.get("gave")))]
    if kept is None: raise CantTell(".children.json isn't here, so nobody knows who was hired before. Is the part `children` on?")
    if plain(kept.get("text", "")) != plain(did.get("claim", "")): raise CantTell(".children.json is from another answer than this one")
    kids = kept["children"]; by = {k["n"]: k for k in kids}
    for d in hired:
        n = int(re.match(r"worker:(\d+)", d["gave"])[1])
        if n not in by: unsure.append(f"worker:{n} was hired, and its record isn't there")

    # What each one was held to, whoever came after it. The same thing is looked at once.
    asked = {}
    for k in kids:
        if k.get("let_go"): continue
        for m in k["must"]:
            if m not in k["dropped"]: verb, what, more = parsed(m); asked.setdefault(json.dumps([verb, what, sorted(k for k in more if k.startswith("with") and k != "within")]), []).append((k, m))
    for these in asked.values():
        (first, line), last = these[0], these[-1][0]; verb, _, more = parsed(line)
        if verb == "same" or "withbefore" in more or "withdid" in more:
            # It is about what was there when that worker began, and only the harness knew that. What it found then is all there is.
            good = last["seal"].startswith("verified"); (once if good else wrong).append(f"`{line}`, which worker:{last['n']} had to keep" + ("" if good else f": the harness didn't see it hold when that worker was done ({last['seal'] or 'it never came to that'})")); continue
        try: ok, why = look(line, end, may)
        except (ValueError, IndexError, OSError, CantTell) as e: ok, why = None, str(e)
        who = " and ".join(f"worker:{k['n']}" for k, _ in these)
        if ok: held.append(f"`{line}`, which {who} had to keep"); continue
        then = " It held when that worker was done, so somebody has changed something since." if last["seal"].startswith("verified") else ""
        heirs = [k for k in kids if k["n"] > last["n"] and k["state"] != "cancelled" and meet(k["changes"], last["changes"])]
        if heirs: then += f" worker:{heirs[-1]['n']} got the same files later, and wasn't held to this."
        (unsure if ok is None else wrong).append(f"`{line}`, which {who} had to keep: {why}.{then}")

    over = lambda k: any(x["n"] > k["n"] and x["state"] != "cancelled" and covers(x["changes"], k["changes"]) for x in kids)
    for k in kids:
        if k["changes"] and not k["must"] and not k.get("let_go") and k["state"] != "cancelled" and not over(k): wrong.append(f"worker:{k['n']} changed {', '.join(k['changes'])}, and nothing was asked that could show that it is right. It says itself: {plain(k['report'])[:150] or 'nothing'}")

    # The same name has one value, whoever says it. What a worker said whose files another one took over doesn't count.
    said = {}
    for k in kids:
        if k["state"] == "reported" and not over(k):
            for n, v in (k.get("facts") or {}).items(): said.setdefault(n, {}).setdefault(plain(v).lower(), []).append(f"worker:{k['n']}")
    for n, v in (plan.get("facts") or {}).items(): said.setdefault(n.lower(), {}).setdefault(plain(v).lower(), []).append("your owner")
    for n, v in FACT.findall(str(did.get("claim", ""))): said.setdefault(n.lower(), {}).setdefault(plain(v).lower(), []).append("the answer")
    for n, v in said.items():
        if len(v) > 1: wrong.append(f"`{n}` is " + ", but ".join(f"{x} for {' and '.join(w)}" for x, w in v.items()))
        elif len(next(iter(v.values()))) > 1: held.append(f"`{n}` is the same for {' and '.join(next(iter(v.values())))}")

    # What the owner asked for, whoever did it, and the whole at the end.
    for name, lines in [*((p.get("name", "?"), p.get("must", [])) for p in plan.get("pieces", [])), ("the whole", plan.get("whole", []))]:
        for line in lines:
            ok, why = look(line, end); (held if ok else unsure if ok is None else wrong).append(f"`{line}`, which your owner asks of {name}" + ("" if ok else f": {why}"))

    for w in wrong: print("Doesn't hold: " + w)
    for u in unsure: print("Can't be told: " + u)
    for h in held: print("Holds: " + h)
    for x in once: print("Held then, and can't be looked at again: " + x)
    if not wrong and not unsure: print(f"{len(held)} passed" if held else "There was nothing to look at.")
    return 1 if wrong else 77 if unsure else 0

if __name__ == "__main__":
    try: sys.exit(main())
    except CantTell as e: print(f"Can't be told: {e}"); sys.exit(77)
