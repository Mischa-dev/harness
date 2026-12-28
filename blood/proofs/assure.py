#!/usr/bin/env python3
"""Holds everything that ledger.json claims, and ends with an error if anything isn't as it says.

    proofs/assure.py            for every change: the list, the proofs, the traces, the core's own tests and searches (`make assure`)
    proofs/assure.py --heavy    also every other test that is named, every way to break it, and the program as it is shipped.
                                Then it writes evidence.json (`make assure-heavy`)
    proofs/assure.py --stale    the same, but only for claims whose files changed since
    proofs/assure.py --write    makes ../docs/guarantees.md from the list

Set ASSURE_BASE to a commit, such as origin/main, to compare with what was claimed there.
"""

import ast
import concurrent.futures
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path[:0] = [str(HERE), str(ROOT / "tools")]
import check
import mutants
import pinned

LEDGER, EVIDENCE, REPORT = HERE / "ledger.json", HERE / "evidence.json", ROOT / "docs/guarantees.md"
# Without these nothing that is named is run for a change, or nobody looks at the list.
EVERY_CHANGE = ("blood test --timeout=300", "make proofs", "python3 proofs/assure.py", "python3 proofs/test_assure.py")
CI = [ROOT.parent / ".github/workflows" / f for f in ("ci.yml", "agent-bench.yml")]

# From the strongest to nothing: what each is called, what it means, and what kind of check it can't be without.
METHODS = {
    "induction": ("proven", "For lives of any length, by induction, about a model in Lean. The traces and the compiled code tie the model to the program", "lean"),
    "compiled": ("the compiled code", "For every input, about the LLVM code that Blood makes of the program, which `tools/small-clang` and LLVM then make smaller and translate", "code"),
    "all states": ("all states", "The program itself, in every state that there is within the numbers named", "search"),
    "bounded": ("searched", "The program itself, in every order of events up to a number of steps. What needs more steps would be missed", "search"),
    "traces": ("traces", "Compared over many lives, which is a test and not a proof", "traces"),
    "tests": ("tests", "Tried with examples, some of them random", None),
    "not covered": ("not covered", "Nothing here holds this", None),
}
KINDS = {"lean", "code", "search", "test", "traces", "ci"}


# What is said. Each of these returns what is wrong, so that `test_assure.py` can try them on lists that are broken.

def sound(ledger):
    wrong, seen = [], set()
    known = {s["id"] for s in ledger["subsystems"]}
    for c in ledger["claims"]:
        id = c["id"]
        if id in seen:
            wrong.append(f"{id} is there twice")
        seen.add(id)
        missing = [k for k in ("subsystem", "method", "claim", "about", "checks", "assumes", "limits", "controls", "sources", "owner", "next") if k not in c]
        if missing:
            wrong.append(f"{id} doesn't say: {', '.join(missing)}")
            continue
        if c["method"] not in METHODS or c["subsystem"] not in known:
            wrong.append(f"{id}: no such method or subsystem")
            continue
        wrong += [f"{id} assumes `{a}`, and nothing says what that is" for a in c["assumes"] if a not in ledger["assumptions"]]
        kinds = {x.split(":")[0] for x in c["checks"]}
        wrong += [f"{id}: no such kind of check: {k}" for k in kinds - KINDS]
        needs = METHODS[c["method"]][2]
        if c["method"] == "not covered":
            if c["checks"] or not c["limits"] or not c["next"]:
                wrong.append(f"{id} isn't covered, so it has no checks, and says why and what would be next")
        elif not c["checks"] or needs and needs not in kinds:
            wrong.append(f"{id} says `{c['method']}`, and has no check of that kind")
        for x in c["checks"]:
            if x.startswith("search:") and not counts(c, x).get("states"):
                wrong.append(f"{id} doesn't say how many states there are in: {x.split(':', 2)[2]}")
            if x.startswith("lean:") and x[5:] not in c.get("statements", {}):
                wrong.append(f"{id} has no number for what this says: {x[5:]}")
    for s in ledger["subsystems"]:
        if not any(c.get("subsystem") == s["id"] for c in ledger["claims"]):
            wrong.append(f"nothing is said about {s['name']}")
    used = {a for c in ledger["claims"] for a in c.get("assumes", [])}
    wrong += [f"nobody assumes `{a}`" for a in ledger["assumptions"] if a not in used]
    return wrong


def counts(claim, search):
    return claim.get("searched", {}).get(search.split(":", 2)[2], {})


def all_checks(ledger):
    return [(c["id"], x) for c in [*ledger["claims"], *ledger["found"]] for x in c["checks"]]


def ci_runs(text):
    """The commands in workflows whose failure stops a change. What is a comment, runs only at times, or may fail doesn't count."""
    lines = [re.sub(r"(^|\s)#.*$", "", line).rstrip() for line in text.splitlines()]
    deep = lambda line: len(line) - len(line.lstrip())
    def below(i, n):
        j = i + 1
        while j < len(lines) and (not lines[j] or deep(lines[j]) > n):
            j += 1
        return lines[i + 1:j]
    maybe = re.compile(r"\s*(- )?(if:|continue-on-error:(?!\s*false\s*$))")
    out, each, job = set(), False, False
    for i, line in enumerate(lines):
        if line and not line[0].isspace():
            top = line.split(":")[0].strip("\"'")
            if top == "on":
                each = "pull_request" in line or any(re.match(r"\s+(- )?pull_request\b(?!_)", x) for x in below(i, 0))
        elif re.fullmatch(r"  [\w-]+:", line):
            job = not any(deep(x) == 4 and maybe.match(x) for x in below(i, 2))
        elif re.match(r"\s+- ", line) and each and job:
            step = [line, *below(i, deep(line))]
            if any(maybe.match(x) and (n == 0 or deep(x) == deep(line) + 2) for n, x in enumerate(step)):
                continue
            for n, x in enumerate(step):
                run = re.match(r"\s+(?:- )?run:\s*(.*)$", x)
                if run and (n == 0 or deep(x) == deep(line) + 2):
                    script = [y.strip() for y in step[n + 1:] if y and deep(y) > deep(line) + 2] if re.fullmatch(r"[|>][+-]?", run[1]) else [run[1]]
                    out |= stopping(script)
    return out


def stopping(script):
    """Those of its commands that end `bash -e` with an error if they fail."""
    out = set()
    script = [x for x in re.sub(r"\\\n", " ", "\n".join(script)).split("\n") if x]
    for n, line in enumerate(script):
        if re.match(r"(exit|set \+|if |while |until |!)", line):
            break
        # The same for each of a list, where the first that fails ends all of it.
        each = re.fullmatch(r"for (\w+) in ([\w ./-]+); do ([^;|]+) \|\| exit 1; done", line)
        if each and not re.search(r"(?<!&)&(?!&)", each[3]):
            out |= {re.sub(rf"\$({each[1]}\b|\{{{each[1]}\}})", word, x.strip()) for word in each[2].split() for x in each[3].split("&&")}
            continue
        line = re.sub(r"\s*\|\| exit 1$", "", line)
        if re.search(r"\||(?<!&)&\s*$|;", line):
            continue
        parts = [x.strip() for x in line.split("&&")]
        # In `a && b` only the end counts, but for the last line, whose outcome is that of all.
        out |= set(parts if n == len(script) - 1 else parts[-1:])
    return out


def bodies(package, root=ROOT):
    """For each test of a package how often it asserts something, and a number for what it does, with what it calls in files of tests."""
    texts = [[x for x in f.read_text().split("\n") if x.strip() and not x.strip().startswith("//")] for f in files_of(package, root) if "_tests" in f.name or package.endswith("traces")]
    tests, helpers = {}, {}
    for lines in texts:
        for i, line in enumerate(lines):
            is_ = re.match(r'(\s*)(?:test "(.*?)"|(?:pub )?fn (\w+)).*\{', line)
            if is_:
                end = next((j for j in range(i, len(lines)) if lines[j] == is_[1] + "}"), i) if not line.endswith("}") else i
                body = " ".join(x.strip() for x in lines[i:end + 1])
                if is_[2] is not None:
                    tests[is_[2]] = body
                else:
                    helpers[is_[3]] = helpers.get(is_[3], "") + body
    out = {}
    for name, body in tests.items():
        met, left = {}, [body]
        while left:
            for word in sorted(set(re.findall(r"\w+", left.pop()))):
                if word in helpers and word not in met:
                    met[word] = helpers[word]
                    left.append(helpers[word])
        whole = " ".join([body, *(met[k] for k in sorted(met))])
        out[name] = f"{len(re.findall(r'\b(?:assert|fail)', whole))} {hashlib.sha256(whole.encode()).hexdigest()[:8]}"
    return out


def asserts(program, root=ROOT):
    """How often a test program asserts something, as far as it can be seen in its file."""
    return sum(bool(isinstance(x, (ast.Assert, ast.Raise)) or isinstance(x, ast.Call) and re.match(r"assert|check$|noticed$", getattr(x.func, "attr", getattr(x.func, "id", "")))) for x in ast.walk(ast.parse((root / program).read_text())))


def program(rest):
    """The file of a command that CI runs, if it is a program in Python."""
    return next((w for w in rest.split() if w.endswith(".py")), None)


def there(ledger, root=ROOT, ci=None):
    """Whether everything it names is there, and what it was: files, tests, commands that CI runs for each change, and ways to break it."""
    wrong, tests = [], {}
    ci = ci_runs("\n".join(f.read_text() for f in CI) if ci is None else ci)
    wrong += [f"CI doesn't run `{x}`, which every claim rests on" for x in EVERY_CHANGE if x not in ci]
    for c in ledger["claims"]:
        wrong += [f"{c['id']}: there is no {f}" for f in c["sources"] if not (root / f).exists()]
    for id, x in all_checks(ledger):
        kind, _, rest = x.partition(":")
        if kind in ("test", "search"):
            package, _, name = rest.partition(":")
            if package not in tests:
                tests[package] = bodies(package, root)
            now, said = tests[package].get(name), ledger["tests"].get(rest)
            if not now:
                wrong.append(f"{id}: {package} has no test \"{name}\"")
            elif now != said:
                wrong.append(f"{id}: this test isn't what it was: {rest}. If that is meant, its number in `tests` is \"{now}\" now" if said else f"{id}: `tests` has no number for {rest}. It is \"{now}\"")
        elif kind == "ci" and rest not in ci:
            wrong.append(f"{id}: CI doesn't run `{rest}`, or doesn't mind if it fails")
        elif kind == "ci" and program(rest):
            n, said = asserts(program(rest), root), ledger["programs"].get(program(rest))
            # More is a gap as well: as long as the list is behind, as many can go again and nobody notices.
            if n != said:
                wrong.append(f"{id}: {program(rest)} asserts {n} things, and `programs` says {said}")
    named_ = {x[5:] if x.startswith("test:") else x[7:] for _, x in all_checks(ledger) if x.startswith(("test:", "search:"))}
    wrong += [f"`tests` has a number for what nobody names: {x}" for x in ledger["tests"] if x not in named_]
    broken = {"model": {b[0] for b in check.BROKEN}, "core": {m[0] for m in mutants.MUTANTS}}
    named_ = {x for c in ledger["claims"] for x in c["controls"]}
    wrong += [f"nothing that is claimed names this way to break a model: {b[0]}" for b in check.BROKEN if f"model:{b[0]}" not in named_]
    # One that no longer fits what it is meant to break tests nothing.
    for what, name, old, _ in mutants.MUTANTS:
        n = (root / (name if "/" in name else f"core/{name}")).read_text().count(old)
        if n != 1:
            wrong.append(f"tools/mutants.py: `{what}` fits {n} places in {name}, and has to fit one")
    for c in ledger["claims"]:
        for x in c["controls"]:
            kind, _, name = x.partition(":")
            if kind == "ci":
                # A program that breaks things itself. CI runs it for every change, and what it breaks is in its file.
                if name not in ci or program(name) not in c["sources"]:
                    wrong.append(f"{c['id']}: CI doesn't run this way to break it, or its file isn't among the sources: {name}")
            elif name not in broken.get(kind, ()):
                wrong.append(f"{c['id']}: nothing breaks it as said: {x}")
    return wrong


def compared(old, new, since):
    """What is claimed now against what was. Whatever is less than before needs a word about it."""
    before, now = {c["id"]: c for c in old["claims"]}, {c["id"]: c for c in new["claims"]}
    gone = {g["id"] for g in new["gone"] if g.get("why")}
    wrong, news = [], []
    for id, was in before.items():
        if id not in now:
            if id not in gone:
                wrong.append(f"{id} was claimed {since} and isn't any more. If that is meant, `gone` has to say why")
            news.append(f"  gone      {id}: {was['claim']}")
            continue
        is_, less, more = now[id], [], []
        rank = list(METHODS)
        a, b = rank.index(was["method"]), rank.index(is_["method"])
        if a != b:
            (less if b > a else more).append(f"`{was['method']}` is now `{is_['method']}`")
        if was["claim"] != is_["claim"]:
            less.append("it says something else")
        less += [f"its `{k}` is another" for k in ("limits", "about") if was[k] != is_[k]]
        less += [f"without {x}" for x in sorted(set(was["sources"]) - set(is_["sources"]))]
        for x in sorted(set(was["checks"]) & set(is_["checks"])):
            kind, _, rest = x.partition(":")
            if kind in ("test", "search"):
                then, n = (l.get("tests", {}).get(rest, "0 ") for l in (old, new))
                if int(n.split()[0]) < int(then.split()[0]):
                    less.append(f"fewer things are asserted in {x}")
                elif old.get("tests") and n != then:
                    news.append(f"  another   {id}: {x}")
            elif kind == "ci" and new.get("programs", {}).get(program(rest), 0) < old.get("programs", {}).get(program(rest), 0):
                less.append(f"fewer things are asserted in {program(rest)}")
        for what in ("assumes", "checks", "controls"):
            lost, won = set(was[what]) - set(is_[what]), set(is_[what]) - set(was[what])
            if what == "assumes":
                lost, won = won, lost
            less += [f"{'assumes' if what == 'assumes' else 'without'} {x}" for x in sorted(lost)]
            more += [f"{'no longer assumes' if what == 'assumes' else 'with'} {x}" for x in sorted(won)]
        less += [f"{name} says something else, or a definition under it does" for name, n in was.get("statements", {}).items() if is_.get("statements", {}).get(name, n) != n]
        for name, n in was.get("searched", {}).items():
            m = is_.get("searched", {}).get(name)
            if m and (sum(m["states"]) < sum(n["states"]) or (m.get("depth") or 0) < (n.get("depth") or 0)):
                less.append(f"fewer states or steps in: {name}")
        if less and (not is_.get("eased") or is_.get("eased") == was.get("eased")):
            wrong.append(f"{id} isn't what it was {since}: {'; '.join(less)}. If that is meant, `eased` has to say why")
        news += [f"  weaker    {id}: {x}" for x in less] + [f"  stronger  {id}: {x}" for x in more]
    for a, text in old.get("assumptions", {}).items():
        if new["assumptions"].get(a, text) != text:
            why = new["reworded"].get(a)
            if not why or why == old.get("reworded", {}).get(a):
                wrong.append(f"what `{a}` assumes is something else than {since}. If that is meant, `reworded` has to say why")
            news.append(f"  assumed   {a}: {new['assumptions'][a]}")
    now_ = {f["id"]: f for f in new["found"]}
    for f in old.get("found", []):
        lost = sorted(set(f["checks"]) - set(now_[f["id"]]["checks"])) if f["id"] in now_ else ["all of it"]
        if lost and f["id"] not in gone and now_.get(f["id"], {}).get("eased") == f.get("eased"):
            wrong.append(f"{f['id']} was found {since} and mended, and is without {', '.join(lost)} now. If that is meant, `eased` or `gone` has to say why")
    news += [f"  new       {id}: {now[id]['method']}" for id in now if id not in before]
    return wrong, news


def tested(ledger, seen, packages=None):
    """The outcome of `blood test --json` against what is named. A search has to have gone as far as it is said to."""
    wrong = [f"refused: {str(r)[:300]}" for r in seen.get("refusals", [])]
    by = {x["name"]: x for x in seen["choices"]}
    # Also those that nobody names: where one fails already, every way to break the program would count as noticed.
    for name, x in by.items():
        o = x.get("observation") or {}
        if x.get("refusal") or o.get("stop") != "Complete":
            wrong.append(f"{name.split('.', 1)[1]} {'ended with ' + str(o.get('stop')) if o else 'was refused'}\n    {str(o.get('detail', ''))[:300]}")
    for id, x in all_checks(ledger):
        kind, _, rest = x.partition(":")
        if kind not in ("test", "search"):
            continue
        package, _, name = rest.partition(":")
        if packages is not None and package not in packages:
            continue
        got = [v for k, v in by.items() if k.endswith("." + name)]
        if not got:
            wrong.append(f"{id}: this test didn't run: {name}")
            continue
        o = got[0].get("observation") or {}
        if got[0].get("refusal") or o.get("stop") != "Complete" or o.get("ran", 0) < 1:
            wrong.append(f"{id}: this test {'ended with ' + str(o.get('stop')) if o else 'was refused'}: {name}\n    {o.get('detail', '')[:300]}\n    {o.get('rerun', '')}")
            continue
        if kind == "search":
            said = next((counts(c, x) for c in ledger["claims"] if c["id"] == id), {})
            found = re.findall(r"search: (\d+) states, (?:(\d+) deep|(all there are))", o.get("stderr", ""))
            if not found:
                wrong.append(f"{id}: the search doesn't say how far it got: {name}")
                continue
            states, depth = [int(f[0]) for f in found], min((int(f[1]) for f in found if f[1]), default=None)
            if depth != said.get("depth"):
                wrong.append(f"{id}: the search went {depth or 'to the end'}, and it is said that it goes {said.get('depth') or 'to the end'}: {name}")
            if len(states) != len(said.get("states", [])) or any(a < b for a, b in zip(states, said["states"])):
                wrong.append(f"{id}: {states} states, and it is said that there are {said.get('states')}: {name}")
            elif states != said["states"]:
                print(f"  {id}: more states than before, {states} and not {said['states']}. ledger.json may say so")
    return wrong


def proven(ledger, rests, says, kinds):
    """The theorems that Lean knows, that they say what they did, and the kinds of lines in which something happened."""
    wrong = [f"{c['id']}: {name} says something else than it did, or a definition under it does. If that is meant, its number is {says[name]} now"
             for c in ledger["claims"] for name, n in c.get("statements", {}).items() if name in says and says[name] != n]
    for id, x in all_checks(ledger):
        kind, _, rest = x.partition(":")
        if kind == "lean" and rest not in rests:
            wrong.append(f"{id}: there is no theorem {rest}")
        if kind == "traces" and not any((k == rest or k.startswith((rest + " ", rest + ","))) and m for k, (_, m) in kinds.items()):
            wrong.append(f"{id}: nothing happens in the traces of `{rest}`")
    wrong += [f"{name} rests on {', '.join(sorted(on - check.ALLOWED))}" for name, on in rests.items() if on - check.ALLOWED]
    return wrong


# What it was held against.

def files_of(package, root=ROOT):
    """Its files, without packages below it and without what is sealed."""
    top = root / package
    return sorted(f for f in top.glob("*.blood") if f.is_file() and not f.name.startswith(("final", "second_final", "storm_final")))


def about(claim, root=ROOT):
    """All files that this claim is about. If one of them changes, what was found before says nothing any more."""
    out = {root / f for f in claim["sources"]}
    for x in claim["checks"]:
        kind, _, rest = x.partition(":")
        if kind in ("test", "search"):
            out |= {*files_of(rest.split(":")[0], root), *files_of("core", root)}
        elif kind in ("lean", "code", "traces"):
            code = {f for p in ("core", "proofs/traces") for f in files_of(p, root) if not f.name.endswith("_tests.blood")}
            out |= {*(root / "proofs/lean").glob("*.lean"), *code, root / "proofs/check.py", root / "proofs/ir2lean.py"}
    if any(x.startswith("core:") for x in claim["controls"]):
        out.add(root / "tools/mutants.py")
    return sorted(out)


def digest(file):
    """Of what counts in it: a comment in the program changes nothing."""
    text = file.read_text()
    if file.suffix == ".blood":
        text = "\n".join(line for line in text.splitlines() if line.strip() and not line.strip().startswith("//"))
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def held(ledger, root=ROOT):
    """What evidence.json says after everything went well."""
    claims = [c for c in ledger["claims"] if c["controls"] or "code" in c["checks"]]
    files = {str(f.relative_to(root)): digest(f) for c in claims for f in about(c, root)}
    return {"about": "Written by `make assure-heavy` when all of it went well: what was claimed then, and what the files were.",
            "blood": ledger["blood"], "lean": ledger["lean"], "files": dict(sorted(files.items())), **{k: ledger[k] for k in ("claims", "assumptions", "reworded", "found", "tests", "programs")}}


def stale(ledger, evidence, root=ROOT):
    """Claims for which something changed since the heavy checks ran, and what."""
    out = {}
    before = {c["id"]: c for c in evidence.get("claims", [])}
    for c in ledger["claims"]:
        # Without these, everything is run again for every change anyway.
        if not c["controls"] and "code" not in c["checks"]:
            continue
        new = [str(f.relative_to(root)) for f in about(c, root) if evidence.get("files", {}).get(str(f.relative_to(root))) != digest(f)]
        if evidence.get("blood") != ledger["blood"] or evidence.get("lean") != ledger["lean"]:
            new.append("the tools")
        was = before.get(c["id"])
        if not was or any(was.get(k) != c.get(k) for k in ("checks", "controls") + (("statements",) if "statements" in c else ())):
            new.append("what is claimed")
        if new:
            out[c["id"]] = new
    return out


def tools_named(ledger):
    blood = re.search(r"^version=(.+)$", (ROOT / "tools/get-blood.sh").read_text(), re.M)[1]
    return [f"{what} is {is_}, and the list is about {said}" for what, is_, said in [("Blood", blood, ledger["blood"]), ("Lean", check.VERSION, ledger["lean"])] if is_ != said]


# The report.

def named(check_):
    kind, _, rest = check_.partition(":")
    return {"lean": f"theorem `{rest}`", "code": "`check.py --code`", "traces": f"traces of `{rest}`", "ci": f"`{rest}`"}.get(kind) or f"{kind} in `{rest.split(':')[0]}`: {rest.split(':', 1)[-1]}"


def report(ledger):
    claims = ledger["claims"]
    n = {m: sum(c["method"] == m for c in claims) for m in METHODS}
    out = ["# What is held, and how", "",
           "Made by `python3 proofs/assure.py --write` from [proofs/ledger.json](../proofs/ledger.json). Change it there. `make assure` checks all of it that is quick for every change, and `make assure-heavy` the rest.", "",
           "A model isn't the program, and a number of steps isn't all of them. So each line says which it is:", "", "| | Claims | |", "|---|---|---|"]
    out += [f"| **{name}** | {n[m]} | {means} |" for m, (name, means, _) in METHODS.items()]
    out += ["", "## What is assumed", "", "Nothing here is checked. If one of these isn't so, what rests on it says nothing.", "", "| | | Rests on it |", "|---|---|---|"]
    out += [f"| **{a}** | {text} | {', '.join(c['id'] for c in claims if a in c['assumes'])} |" for a, text in ledger["assumptions"].items()]
    for s in ledger["subsystems"]:
        out += ["", f"## {s['name']}", "", f"{s['about']}.", "", "| | Claim | Held by | Limits |", "|---|---|---|---|"]
        for c in claims:
            if c["subsystem"] == s["id"]:
                far = [f"{sum(v['states']):,} {'cases' if c['method'] == 'tests' else 'states'}{', ' + str(v['depth']) + ' steps' if v.get('depth') else ''}" for v in c.get("searched", {}).values()]
                how = f"**{METHODS[c['method']][0]}**" + (f", {c['about']}" if c["about"] != "-" else "") + (f". {'; '.join(far)}" if far else "")
                limits = " ".join(filter(None, [c["limits"], f"Assumes {', '.join(c['assumes'])}." if c["assumes"] else "", f"*Next:* {c['next']}." if c["next"] else ""]))
                out.append(f"| **{c['id']}** | {c['claim']} | {how} | {limits} |")
    out += ["", "## What was found wrong", "", "Each was shown by a proof that failed or a search, and has a test now that would show it again.", "", "| | It was so | Now |", "|---|---|---|"]
    out += [f"| **{f['id']}** | {f['was']} | {f['mended']} |" for f in ledger["found"]]
    out += ["", "## How each is checked", "", "\"Broken\" is how often it is broken on purpose, and has to be noticed.", "", "| | Checks | Broken |", "|---|---|---|"]
    out += [f"| **{c['id']}** | {'<br>'.join(named(x) for x in c['checks'])} | {len(c['controls'])} |" for c in claims if c["checks"]]
    if ledger["gone"]:
        out += ["", "## No longer claimed", "", *[f"- **{g['id']}**: {g['why']}" for g in ledger["gone"]]]
    return "\n".join([*out, ""])


# Running.

def fail(wrong, what):
    if wrong:
        print(f"FAILED: {what}")
        for w in wrong:
            print(f"  {w}")
        sys.exit(1)


def run_tests(packages):
    """Without what is remembered of earlier runs, or else no search says how far it got. They get as little memory as what is broken gets."""
    env = {**os.environ, "PATH": pinned.path(), "BLOOD_NO_VERDICT_CACHE": "1"}
    done = subprocess.run(["blood", "test", *packages, "--timeout=600", "--json", "--show-output"], cwd=ROOT, env=env, capture_output=True, text=True, preexec_fn=mutants.bounded)
    try:
        return json.loads(done.stdout)
    except ValueError:
        fail([(done.stdout + done.stderr)[-3000:]], f"`blood test {' '.join(packages)}` gives no answer")


def packages_in(ledger, only=None):
    return sorted({x.split(":")[1] for id, x in all_checks(ledger) if x.split(":")[0] in ("test", "search") and (only is None or id in only)})


def base():
    """What was claimed at ASSURE_BASE, or nothing if it isn't asked for. Asked for and not found is an error."""
    at = os.environ.get("ASSURE_BASE")
    if not at:
        return None, ""
    git = lambda *a: subprocess.run(["git", *a], cwd=ROOT, capture_output=True, text=True)
    where = git("merge-base", "HEAD", at)
    if where.returncode:
        fail([where.stderr.strip()], f"there is no {at} to compare with")
    commit = where.stdout.strip()
    if not git("ls-tree", "--name-only", commit, "--", "proofs/ledger.json").stdout.strip():
        print(f"nothing was claimed yet at {at}")
        return None, ""
    return json.loads(git("show", f"{commit}:blood/proofs/ledger.json").stdout), f"at {commit[:7]}"


def behind(part, ledger):
    """A number for all that the outcome of one part of the long run depends on: files, tools, and which tests are looked at."""
    kind, _, rest = part.partition(":")
    checks, more = ["code"], []
    if kind == "test":
        more = sorted({x for _, x in all_checks(ledger) if x.split(":")[0] in ("test", "search") and x.split(":")[1] == rest})
        checks = more
    if kind == "core":
        inside = any("/" not in m[1] or m[1].startswith("core/") for m in mutants.MUTANTS if m[0] == rest)
        checks = [f"test:{p}:" for p in ["core", "proofs/traces"] + ([] if inside else sorted({str(Path(m[1]).parent) for m in mutants.MUTANTS if "/" in m[1]}))]
    files = about({"sources": [m[1] if "/" in m[1] else f"core/{m[1]}" for m in mutants.MUTANTS if part == f"core:{m[0]}"], "checks": checks, "controls": [part]})
    return hashlib.sha256(json.dumps([[f"{f.relative_to(ROOT)} {digest(f)}" for f in files], more, ledger["blood"], ledger["lean"]]).encode()).hexdigest()[:16]


class Done:
    """Which parts of the long run went well with exactly what is there now, so one that was cut off can go on. It is in
    `.build`, which nobody commits, and CI starts without it."""
    def __init__(self, ledger):
        self.file, self.ledger = check.BUILD / "heavy.json", ledger
        self.all = json.loads(self.file.read_text()) if self.file.exists() else {}
        self.parts = {p for p, k in self.all.items() if k == behind(p, ledger)}

    def add(self, part):
        self.all[part] = behind(part, self.ledger)
        self.file.write_text(json.dumps(self.all))


def heavy(ledger, tool, only, done):
    chosen = [c for c in ledger["claims"] if c["id"] in only]
    print(f"heavy: {len(chosen)} claims{f', of which {len(done.parts)} parts are done from before' if done.parts else ''}", flush=True)
    broken = {str(Path(m[1]).parent) for m in mutants.MUTANTS if "/" in m[1] and any(f"core:{m[0]}" in c["controls"] for c in chosen)}
    for package in sorted({*packages_in(ledger, only), *(p for p in broken if any("_tests" in f.name for f in files_of(p)))} - {"core", "proofs/traces"}):
        if f"test:{package}" not in done.parts:
            fail(tested(ledger, run_tests([package]), {package}), "tests")
            print(f"tests: all of {package} passed", flush=True)
            done.add(f"test:{package}")
    if any("code" in c["checks"] for c in chosen) and "code" not in done.parts:
        check.code()
        done.add("code")
    # What CI breaks for every change isn't broken here again.
    controls = {x for c in chosen for x in c["controls"] if not x.startswith("ci:")} - done.parts
    # In pieces, so that not all is lost if this is cut off.
    models = [b[0] for b in check.BROKEN if f"model:{b[0]}" in controls]
    for some in [models[i:i + 4] for i in range(0, len(models), 4)]:
        check.broken(tool, some)
        for name in some:
            done.add(f"model:{name}")
    if any(m[1].startswith(("prover/", "checks/")) and f"core:{m[0]}" in controls for m in mutants.MUTANTS):
        file, line = mutants.WHOLE_PROVER
        _, says = mutants.run(("nothing", file, line, line))
        fail([] if says == "NOT CAUGHT" else [says], "the tests with real programs, where nothing is broken")
        print("tests: checks/test.py and proof/test.py passed", flush=True)
    if any(name in mutants.ATTACKS and f"core:{name}" in controls for name, *_ in mutants.MUTANTS):
        ran = subprocess.run([sys.executable, "reviews/claims.py"], cwd=ROOT, env={**os.environ, "HARNESS_BIN": str(ROOT / "bin/small")}, capture_output=True, text=True)
        fail([ran.stdout[-2000:] + ran.stderr[-1000:]] if ran.returncode else [], "the attacks of reviews/claims.py, where nothing is broken")
        print("tests: reviews/claims.py passed", flush=True)
    missed, left = [], [m for m in mutants.MUTANTS if f"core:{m[0]}" in controls]
    with concurrent.futures.ThreadPoolExecutor(2) as pool:
        for a, b in pool.map(mutants.run, left):
            print(f"  {a}: {b}", flush=True)
            if b.startswith("caught"):
                # What real programs say depends on more files than are counted here, so that is asked every time.
                if not any(m[0] == a and m[1].startswith(("prover/", "checks/")) for m in left):
                    done.add(f"core:{a}")
            else:
                missed.append(f"{a}: {b}")
    fail(missed, "broken on purpose, and nobody noticed")
    print(f"broken: all {len({x for c in chosen for x in c['controls'] if not x.startswith('ci:')})} ways that are named were noticed, beside those that CI tries")


def main():
    asked = sys.argv[1:]
    if asked not in ([], ["--heavy"], ["--stale"], ["--write"]):
        sys.exit(__doc__)
    os.environ["PATH"] = pinned.path()
    ledger = json.loads(LEDGER.read_text())
    fail(sound(ledger), "ledger.json")
    if asked == ["--write"]:
        REPORT.write_text(report(ledger))
        return
    fail(there(ledger), "ledger.json names what isn't there")
    fail(tools_named(ledger), "tools")
    fail([] if REPORT.exists() and REPORT.read_text() == report(ledger) else ["`python3 proofs/assure.py --write` makes it"], "docs/guarantees.md isn't what ledger.json says")
    evidence = json.loads(EVIDENCE.read_text()) if EVIDENCE.exists() else {}
    for old, since in [base(), ({**evidence, "gone": []}, "when the heavy checks ran")]:
        if old and old.get("claims"):
            wrong, news = compared(old, ledger, since)
            print("\n".join([f"against what was claimed {since}:", *(news or ["  the same"])]))
            fail(wrong, "something else is claimed than before")
    old, at_first = stale(ledger, evidence), held(ledger)
    if not asked:
        fail([f"{id}: {', '.join(what[:4])}{' and more' if len(what) > 4 else ''}" for id, what in old.items()],
             "these changed since they were last held against everything. `make assure-heavy` does that, or `proofs/assure.py --stale` for these only")
    tool = check.lean_path()
    rests, says = check.proofs(tool)
    kinds = check.traces(tool)
    fail(proven(ledger, rests, says, kinds), "proofs")
    done = Done(ledger) if asked else None
    # One after the other, since the searches of both together take twice the memory.
    for package in ("core", "proofs/traces"):
        if not done or f"test:{package}" not in done.parts:
            fail(tested(ledger, run_tests([package]), {package}), "tests")
            if done:
                done.add(f"test:{package}")
    print("tests: all of core and proofs/traces passed, and every search went as far as it is said to")
    if asked:
        heavy(ledger, tool, set(old) if asked == ["--stale"] else {c["id"] for c in ledger["claims"]}, done)
        fail([] if held(ledger) == at_first else ["do it again when nobody works on them"], "files changed while this was running, so nobody knows what it was about")
        EVIDENCE.write_text(json.dumps(at_first, indent=1, ensure_ascii=False) + "\n")
    print(f"assured: {len(ledger['claims'])} claims, {sum(c['method'] == 'not covered' for c in ledger['claims'])} of them only say what isn't covered")


if __name__ == "__main__":
    main()
