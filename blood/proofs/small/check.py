#!/usr/bin/env python3
"""Whether what `tools/small-clang` makes of the LLVM code of a program still does what that code did. ../../docs/size.md has what this shows and what not.

    check.py                 `tiny` and the library
    check.py --all           every program that is shipped, and `harness` for ARM64
    check.py harness web     only these
    check.py --broken        also breaks the script in one place at a time, and sees that each is noticed

It needs Blood, clang 18 and Z3. `get-z3.sh` gets the version of Z3 that is meant."""

import collections
import concurrent.futures
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
BLOOD = HERE.parent.parent
CACHE = Path(os.environ.get("HARNESS_PROOFS", Path.home() / ".cache/harness-proofs"))
Z3 = CACHE / ("z3-" + re.search(r"^version=(.+)$", (HERE / "get-z3.sh").read_text(), re.M)[1])
if Z3.exists(): sys.path.insert(0, str(Z3))
import same  # noqa: E402

# Program: where it is built, what, and whether the Makefile builds it with `rare=yes`.
PROGRAMS = {
    "tiny": ("tiny", "harness.tiny.main", False), "library": ("embed", "embed", False), "harness": ("full", "harness.full.main", False), "broker": ("broker", "harness.broker.main", False),
    "chat": ("chat", "harness.chat.main", True), "web": ("web", "harness.web.main", True), "harness-part": ("parts/cli", "harness.parts_cli.main", True),
    "harness-keep": ("keep", "harness.keep.main", True), "harness-shelf": ("shelves", "harness.shelves.main", True), "harness-prove": ("prover", "harness.prover.main", True),
    "harness-desk": ("desk", "harness.desk.main", True), "telegram": ("channel/telegram", "harness.telegram.main", True), "webhook": ("channel/webhook", "harness.webhook.main", True),
    "harness-agent": ("defs/cli", "harness.defs_cli.main", True), "harness-beside": ("beside", "harness.beside.main", True), "harness-sign": ("signin", "harness.signin.main", True), "harness-reach": ("reach/cli", "harness.reach_cli.main", True),
    "harness-arm64": ("full", "harness.full.main", False),
}

# What Blood writes where the script could do something, by what it can't do without, and how many of those places it has to find at
# least. These are the shares with Blood 0.0.24, a little rounded down: lists that only one function knows stay as they were, and some
# calls are of another kind. If a share falls, Blood writes something in a new way, and docs/size.md says what to do.
PLACES = {
    "push": (r"@blood\$std\.rt\.str_push_slow_place\$\w+\(", r"@small\.push\(", 0.9), "grow": (r"@blood\$std\.rt\.buf_grow_val\$\w+\(", r"@small\.grow\(", 0.25),
    "enter": (r"= getelementptr inbounds i8, ptr %uwb\w+, i64 280$", r"@small\.enter\(", 0.99), "leave": (r"= getelementptr inbounds i8, ptr %uwe\w+, i64 280$", r"@small\.leave\(", 0.99),
    "retain": (r"^srcl_\d+:$", None, 0.99), "show": (r"@blood\$std\.Show_for_str_\w+\$\w+\(", r"@small\.show\(", 0.3), "own": (r"@__blood_buf_cow_t_\w+\(ptr nonnull %\w+ct,", None, 0.7),
    "free": (r"@blood\$std\.rt\.buf_free_sized\$\w+\(i64 %\w+, i64 %bdcap_", r"@small\.free\(", 0.95), "same": (r"@memcmp\(ptr %strp_\d+, ptr %strp_\d+,", r"@small\.same\(", 0.9),
}


def caught(name, to):
    """The LLVM code of a program, as Blood gives it to the C compiler."""
    where, what, _ = PROGRAMS[name]
    folder = to / name; folder.mkdir()
    # Blood keeps what it compiled for as long as the compiler is the same file, and then there would be nothing to see.
    catch = folder / "catch-clang"; catch.write_text((HERE / "catch-clang").read_text() + f"# {folder}\n"); catch.chmod(0o755)
    arm = ["--target", "aarch64-linux-gnu"] if name.endswith("arm64") else []
    subprocess.run(["clang-18", "-c", "-x", "c", "/dev/null", "-o", folder / "empty.o"] + (["--target=aarch64-linux-gnu"] if arm else []), check=True)
    done = subprocess.run(["blood", "build", what, "--release", "--opt", "z", "--lto", "full", "-o", folder / "none"] + (["--emit", "cdylib"] if name == "library" else []) + arm,
                          cwd=BLOOD / where, capture_output=True, text=True, env={**os.environ, "BLOOD_CC": str(catch), "CATCH": str(folder)})
    files = sorted(folder.glob("*.ll"))
    if not files: sys.exit(f"{name}: Blood gave the C compiler nothing.\n{done.stdout[-800:]}{done.stderr[-800:]}")
    return files


def script(rare, to, change=None):
    """The compiler as the Makefile gives it to Blood, or with something changed in it."""
    text = (BLOOD / "tools/small-clang").read_text()
    if rare: text = text.replace("\nrare=no\n", "\nrare=yes\n")
    if change:
        if text.count(change[0]) != 1: sys.exit(f"what is to be broken isn't there once: {change[0]}")
        text = text.replace(*change)
    path = to / f"small-clang-{'rare' if rare else 'plain'}{'-broken' if change else ''}"
    path.write_text(text); path.chmod(0o755)
    return path


LENT = {}


def one(path, compiler, lent, again=False):
    """Lets the script loose on a copy of one file, and compares."""
    same.AGAIN = again
    before = path.read_text(errors="surrogateescape")
    with tempfile.TemporaryDirectory() as temp:
        copy = Path(temp) / "it.ll"; copy.write_text(before, errors="surrogateescape")
        done = subprocess.run([compiler, "-c", copy], env={**os.environ, "SMALL_CC": "true"}, capture_output=True, text=True)
        after = copy.read_text(errors="surrogateescape")
    if done.returncode: return path.name, [f"the script failed: {done.stderr[:300]}"], None, None
    if LENT.get("path") != lent: LENT.clear(); LENT["path"] = lent; LENT["text"] = json.loads(Path(lent).read_text())
    def look(n):
        if n in LENT["text"] and n not in LENT: LENT[n] = same.parse(LENT["text"][n])[1][n]
        return LENT.get(n)
    wrong, seen = same.compare(before, after, look)
    outside = {k: (len(re.findall(a, before, re.M)), len(re.findall(b, after, re.M)) if b else None) for k, (a, b, _) in PLACES.items()}
    # A name in a line that declares or defines something is no place.
    for k, (a, b, _) in PLACES.items():
        heads = [sum(len(re.findall(p, l)) for l in re.findall(r"^(?:define|declare) .*", t, re.M)) if p else 0 for p, t in ((a, before), (b, after))]
        outside[k] = (outside[k][0] - heads[0], outside[k][1] - heads[1] if b else None)
    outside["retain"] = (outside["retain"][0], len(re.findall(r"^  br label %srcl_\d+", after, re.M)))
    outside["own"] = (outside["own"][0], len(re.findall(r"^  %\w+cd = call ptr @__blood_buf_cow_t_", after, re.M)))
    return path.name, wrong, seen, outside


def shared(files):
    """Functions that Blood writes into more than one file, for those that only have their name. All of them have to be the same."""
    out = {}
    for f in files:
        for m in re.finditer(r"^define [^\n]*@(__blood_(?:(?:retain|drop)|buf_cow)_t_\w+)\([^\n]*\n(.*?)^}", f.read_text(errors="surrogateescape"), re.S | re.M):
            if m[1] in out and out[m[1]].split("\n", 1)[1] != m[0].split("\n", 1)[1]: sys.exit(f"there are two of {m[1]}")
            out[m[1]] = m[0]
    return out


def program(name, files, compiler, to, workers):
    lent = to / f"{name}.json"; lent.write_text(json.dumps(shared(files)))
    wrong, count, helpers, shapes, places = [], collections.Counter(), collections.defaultdict(set), set(), collections.defaultdict(lambda: [0, 0])
    for file, bad, seen, outside in workers.map(one, files, [compiler] * len(files), [str(lent)] * len(files)):
        wrong += [f"{file} {b}" for b in bad]
        if seen is None: continue
        count.update({k: seen[k] for k in ("blocks", "functions", "names")}); shapes |= set(seen["shapes"])
        for k, v in seen["helpers"].items(): helpers[k].add(v)
        for k, (a, b) in outside.items(): places[k][0] += a; places[k][1] += b
    # The linker keeps one of each and throws the others away.
    wrong += [f"there are {len(v)} of {k}" for k, v in helpers.items() if len(v) > 1]
    return wrong, count, shapes, places


def main():
    asked = [a for a in sys.argv[1:] if not a.startswith("--")] or (list(PROGRAMS) if "--all" in sys.argv else ["tiny", "library"])
    if unknown := [a for a in asked if a not in PROGRAMS]: sys.exit(f"I don't know {unknown}. There are {', '.join(PROGRAMS)}.")
    # What the Makefile builds and nobody is given: a pretended model, a trial of the host, measurements and the exam.
    built = re.search(r"^PROGRAMS := (.*)$", (BLOOD / "Makefile").read_text(), re.M)[1].split()
    if new := set(built) - set(PROGRAMS) - {"fake", "trial", "bench", "exam"}: sys.exit(f"the Makefile builds {', '.join(sorted(new))}, and this doesn't know of it")
    failed, start = 0, time.time()
    with tempfile.TemporaryDirectory(prefix="small-") as temp, concurrent.futures.ProcessPoolExecutor(int(os.environ.get("JOBS", os.cpu_count() or 2))) as workers:
        temp = Path(temp); first = None
        for name in asked:
            files = caught(name, temp); first = first or (name, files)
            wrong, count, shapes, places = program(name, files, script(PROGRAMS[name][2], temp), temp, workers)
            shares = {k: b / a if a else 1 for k, (a, b) in places.items()}
            wrong += [f"Blood writes nothing any more where the script could look for `{k}`" for k, (a, _) in places.items() if not a]
            wrong += [f"it finds only {places[k][1]} of {places[k][0]} places for `{k}`, and it was {PLACES[k][2]:.0%}" for k in PLACES if shares[k] < PLACES[k][2]]
            print(f"{'ok ' if not wrong else 'NO '} {name}: {count['blocks']} blocks in {count['functions']} functions are the same, of {len(shapes)} kinds. " + ", ".join(f"{k} {b}/{a}" for k, (a, b) in places.items()), flush=True)
            for w in wrong[:20]: print("    " + w)
            failed += bool(wrong)
            if name != first[0]:
                for f in files: f.unlink()
        failed += changed(first[1], script(False, temp), temp, workers)
        if "--broken" in sys.argv: failed += broken(*first, temp, workers)
    print(f"{time.time() - start:.0f} s")
    sys.exit(bool(failed))


# What stands in one of the places, how many lines before it belong to it, and where it ends.
SITES = {
    "push": (r"  br i1 %sp_pos_(\d+)", 5, "sp_done_%s:"), "grow": (r"  %bpovf_(\d+) =", 10, "bp_write_%s:"), "enter": (r"  %uwb_tp_(\d+) =", 1, "  store i64 %%uwb_nv_%s,"), "leave": (r"  %uwe_tp_(\d+) =", 1, "  store i64 %%uwe_nv_%s,"),
    "retain": (r"  br i1 %srdeep_(\d+)", 5, "srdn_%s:"), "show": (r"  %sdcp_(\d+) =", 1, "sddn_%s:"), "own": (r"  %[a-z]+_(\d+)ci_v0 =", 20, "  br label %"), "free": (r"  %bdcp_(\d+) =", 0, "bddn_%s:"),
    "same": (r"  %veql_(\d+) =", 32, "veq_done_%s:"),
}


def otherwise(l):
    """Ways in which another version of Blood could write this line."""
    for a, b in (("ule", "ult"), ("uge", "ugt"), ("sgt", "sge"), ("slt", "sle"), ("sle", "slt"), ("icmp eq", "icmp ne"), ("ult", "ule"), ("= add ", "= sub "), ("= and ", "= or "), ("= or ", "= and "), ("[ false,", "[ true,"),
                 ("zext", "sext"), ("lshr", "ashr"), ("i32 1", "i32 2"), ("i32 2", "i32 1"), ("i32 0", "i32 1")):
        if a in l: yield l.replace(a, b, 1)
    for m in re.finditer(r"(?<=i64 )-?\d+(?=[,)\]]|$)|(?<=, )-?\d+(?=$|,)", l):
        if ("getelementptr" not in l or "i8," in l) and not ("extractvalue" in l and m[0] == ("1" if "{ i64, i1 }" in l else "2")): yield l[:m.start()] + str(int(m[0]) + 1) + l[m.end():]
    # Another version of the same function, which there would be if it became generic.
    if m := re.search(r"@blood\$std\.[\w.$]*\$[0-9a-f]{28}(?=[0-9a-f]{4}\()", l): yield l[:m.end()] + "0000" + l[m.end() + 4:]
    if m := re.match(r"(  br i1 \S+ label )(\S+), label (\S+?)(,.*|)$", l): yield f"{m[1]}{m[3]}, label {m[2]}{m[4]}"
    if l.startswith("  ") and not l.startswith(("  br", "  unreachable")) and " = phi " not in l: yield l + "\n  call void @anything()"; yield l + "\n  fence seq_cst\n  store i64 7, ptr @anywhere, align 8"
    if m := re.match(r"(  store .*, ptr )(%\S+?|@\S+?)(, align 8.*)$", l): yield m[1] + "@anywhere" + m[3]


def changed(files, compiler, to, workers, quiet=False, most=2, only="", again=False):
    """docs/size.md promises that what isn't written exactly as expected stays as it is. So Blood's code is changed in one line at a
    time, wherever the script does something, and what it makes of that has to do what the changed code does."""
    lent = to / "changed.json"; lent.write_text(json.dumps(shared(files)))
    paths, what = [], []
    for kind, (begins, before, ends) in SITES.items():
        found = 0
        for f in files:
            for text in re.findall(r"^define .*?^}", f.read_text(errors="surrogateescape"), re.S | re.M):
                lines = text.split("\n")
                at = next((i for i, l in enumerate(lines) if (m := re.match(begins, l)) and i > before and (kind != "show" or "Show_for_str" in lines[i - 1])), None)
                if at is None or found == most or len(lines) > 500 or kind in ("grow", "own") and "%slot_" in lines[at + (12 if kind == "grow" else 7)]: continue
                last = next(i for i in range(at, len(lines)) if lines[i].startswith(ends % re.match(begins, lines[at])[1] if "%s" in ends else ends))
                plain = to / f"{kind}-{found}.ll"; plain.write_text(text, errors="surrogateescape")
                _, wrong, seen, _ = one(plain, compiler, str(lent))
                if wrong or not seen["blocks"]: continue
                found += 1
                for i in range(at - before, last + 2):
                    for k, l in enumerate(otherwise(lines[i])):
                        if only not in l: continue
                        path = to / f"{kind}-{found}-{i}-{k}.ll"; path.write_text("\n".join(lines[:i] + [l] + lines[i + 1:]), errors="surrogateescape"); paths.append(path); what.append((kind, lines[i], l))
        if not found and not quiet: print(f"NO  there is no place to try `{kind}` with")
    bad = collections.defaultdict(list)
    for (kind, old, new), (_, wrong, _, _) in zip(what, workers.map(one, paths, [compiler] * len(paths), [str(lent)] * len(paths), [again] * len(paths), chunksize=8)):
        if wrong: bad[kind].append((old, new, wrong[0]))
    if quiet: return bad
    print(f"{'NO ' if bad else 'ok '} {len(paths)} changes in what Blood writes: " + (", ".join(f"{len(v)} go wrong in `{k}`" for k, v in bad.items()) if bad else "all of them stay as they are, or still do the same"))
    for k, v in bad.items():
        for old, new, wrong in v[:3 if "--more" not in sys.argv else 99]: print(f"    {k}: {old.strip()[:130]}\n     -> {new.strip()[:130]}\n        {wrong[-150:]}")
    return bool(bad)


# (what is broken, what the file has to have in it for that to matter, what stands in the script, what stands there instead)
BROKEN = [
    ("a text that just fits goes the slow way", "sp_pos_", "%fits = icmp ule i64 %sum, %room", "%fits = icmp ult i64 %sum, %room"),
    ("a string without room is written into", "sp_pos_", "%own = icmp sgt i64 %room, 0", "%own = icmp sge i64 %room, 0"),
    ("a longer string keeps its old length", "sp_pos_", "store i64 %sum, ptr %had.at", "store i64 %had, ptr %had.at"),
    ("a string that moved is still where it was", "sp_pos_", '"  store " STR " %new, ptr %to, align 8', '"  store " STR " %old, ptr %to, align 8'),
    ("a crash names another place", "sp_pos_", "(i64 %a, i64 %b, i64 %n, i64 %site)", "(i64 %a, i64 %b, i64 %n, i64 %n)"),
    ("a list that grew forgets its room", "bpovf_", "store i64 %d, ptr %room.at", "store i64 %room, ptr %room.at"),
    ("the longest list there can be grows", "bpovf_", "%most = icmp eq i64 %had, -1", "%most = icmp eq i64 %had, -2"),
    ("a list is told the wrong size of what is in it", "bpovf_", "i64 %had, i64 %room, i64 %each, i64 %b", "i64 %had, i64 %room, i64 %room, i64 %b"),
    ("the deepest there can be goes on to nothing", "uwb_tp_", "select i1 %most, i64 0, i64 1", "select i1 %most, i64 1, i64 1"),
    ("how deep it is stays as it was", "uwb_tp_", "store i64 %more, ptr %at", "store i64 %had, ptr %at"),
    ("going back writes over what stands beside", "uwe_tp_", "%both = or i64 %high, %low", "%both = or i64 %low, %low"),
    ("a list that is only lent is freed", "bdcp_", "%none = icmp eq i64 %room, 0", "%none = icmp eq i64 %room, 1"),
    ("a list is freed with another size", "bdcp_", "(i64 %i, i64 %room, i64 %each)", "(i64 %i, i64 %each, i64 %each)"),
    ("only half of a short string is compared", "veql_", "%few = and i64 %high, 31", "%few = and i64 %high, 15"),
    ("a lent string is taken for a short one", "veql_", "%short = icmp slt i64 %room, -6917529027641081856", "%short = icmp slt i64 %room, 0"),
    ("two empty strings differ", "veql_", "ret i1 true", "ret i1 false"),
    ("a string is dropped before it is shown", "Show_for_str_", '"  %a = call fastcc i8 " name["show"] "(ptr %from, ptr %to)', '"  tail call void " name["drop"] "(ptr nonnull %from)\\n  %a = call fastcc i8 " name["show"] "(ptr %from, ptr %to)'),
    ("a string that is kept isn't copied", "srdeep_", 'print "  br label %srcl_" n place()', 'print "  br label %srdn_" n place()'),
    ("a list that is made its own is copied to another length", "ci_v0", '", i64 " is["size"] ", i64 " is["size"] ", ptr @.lsite_"', '", i64 " is["size"] ", i64 0, ptr @.lsite_"'),
    ("a function may be left out of line where it may not", "define", 'sub(/ alwaysinline /, " ", l)', 'sub(/ noalias /, " ", l)'),
]
# These only show when Blood writes something else than it does now. The last is what a line has to have in it to be tried.
LOOSE = [
    ("what stands there isn't compared", 'if (l != want[k]) return 0 }', '}', ""),
    ("somebody else may have changed the list", "return l ~ / call |^  call |atomic|cmpxchg|^  fence |volatile/", "return 0", "@anything()"),
]


def broken(name, files, to, workers):
    """Breaks the script in one place at a time. Each has to be noticed, or what is said above is worth nothing."""
    lent = to / "broken.json"; lent.write_text(json.dumps(shared(files)))
    by_size, missed = sorted(files, key=lambda f: f.stat().st_size), 0
    texts = {f: f.read_text(errors="surrogateescape") for f in by_size}
    for what, needs, old, new in BROKEN:
        compiler, some = script(False, to, (old, new)), [f for f in by_size if needs in texts[f]][:12]
        found = [w for _, wrong, _, _ in workers.map(one, some, [compiler] * len(some), [str(lent)] * len(some)) for w in wrong]
        print(f"{'ok ' if found else 'NO '} broken: {what}" + ("" if found else ", and nobody noticed")); missed += not found
    for what, old, new, only in LOOSE:
        # Which functions come first depends on the machine, and not every one would show it. So in the end all are tried, and only
        # with the change that matters, or that would take an hour.
        found = any(changed(by_size, script(False, to, (old, new)), to, workers, quiet=True, most=n, only=only) for n in ((2, 8, 20) if not only else (2, 20, 10_000)))
        print(f"{'ok ' if found else 'NO '} broken: {what}" + ("" if found else ", and nobody noticed")); missed += not found
    # Blocks that look the same are shown once. A script that is wrong in some of them would tell if they only seem to be the same.
    what, old, new, only = LOOSE[-1]
    two = [w for v in changed(by_size, script(False, to, (old, new)), to, workers, quiet=True, most=40, only=only, again=True).values() for *_, w in v if "another that looks the same" in w]
    print(f"{'NO ' if two else 'ok '} what is shown once is so each time" + (f": {len(two)} times it wasn't. {two[0][-150:]}" if two else "")); missed += bool(two)
    return missed


if __name__ == "__main__": main()
