#!/usr/bin/env python3
"""Where a program's bytes go. Build it with `--symbols` first.

size.py PROGRAM [DEPTH]          sections, packages down to DEPTH names (2), kinds and the largest functions
size.py OLD NEW [DEPTH]          the same for both, with what changed, largest change first

Sizes are what ends up in the file once it is stripped, so the symbols themselves and the line tables
don't count. `--symbols` adds unwind tables that a shipped program doesn't have: they are left out too."""
import collections, re, signal, subprocess, sys

signal.signal(signal.SIGPIPE, signal.SIG_DFL)  # `| head` is fine
UNSHIPPED = (".symtab", ".strtab", ".eh_frame", ".eh_frame_hdr", ".debug", ".comment", ".note.gnu.build-id")

def run(*command): return subprocess.run(command, capture_output=True, text=True, check=True).stdout

def sections(program):
    found = {}
    for line in run("readelf", "-SW", program).splitlines():
        m = re.match(r"\s*\[\s*\d+\]\s+(\S+)\s+(\S+)\s+([0-9a-f]+)\s+[0-9a-f]+\s+([0-9a-f]+)", line)
        if m and m[2] not in ("NOBITS", "NULL") and int(m[4], 16) and not m[1].startswith(UNSHIPPED): found[m[1]] = int(m[4], 16)
    return found

def readable(symbol):
    """`blood$home_harness.home.Home.read_8c2c...$02f1...` is `harness.home.Home.read` of package `home`."""
    name = re.sub(r"(_[0-9a-f]{8,})?\$[0-9a-f]{32}$", "", symbol)
    if name.startswith("OUTLINED_FUNCTION"): return "(shared pieces)", "(shared pieces)"
    if name.startswith("__blood_drop"): return "(drops)", re.sub(r"_[0-9a-f]{32}$", "", name)
    if name.startswith(("__blood", "blood_rt", ".L__blood", "main")): return "(runtime)", name
    if name.startswith("qfnthunk"): return "(closures)", name
    if name.startswith("qconst"): return "(constants)", name
    if name.startswith(".lsite"): return "(places of errors)", name
    if name.startswith((".qstr", ".str")): return "(texts)", name
    if not name.startswith("blood$"): return "(other)", name
    name = name[len("blood$"):]
    # `package_namespace.name`, and the packages that come with Blood have no `package_`.
    package, _, rest = name.partition("_")
    return (rest, rest) if rest and "." not in package else (name, name)

def look(program, depth):
    kinds, parts, functions = collections.Counter(), collections.Counter(), collections.Counter()
    copies, end = collections.Counter(), 0
    for line in run("nm", "-S", "--numeric-sort", program).splitlines():
        field = line.split(None, 3)
        if len(field) != 4 or field[2] in "bB": continue
        start, size = int(field[0], 16), int(field[1], 16)
        group, name = readable(field[3])
        if field[2] in "tT":
            # What lies between two functions, because one that loops starts at a multiple of 64.
            if end and 0 < start - end < 64: kinds["(gaps)"] += start - end
            end = max(end, start + size)
        kind = re.search(r"\.(Pack|Eq|Ord|Hash|Show|Clone|Copy)_for_", "." + name)
        kinds[f"derived {kind[1]}" if kind else "std" if name.startswith("std.") else group if group[0] == "(" else "our own and packages"] += size
        parts[group if group[0] == "(" else ".".join(group.split(".")[:depth])] += size
        functions[name] += size
        copies[name] += 1
    return sections(program), kinds, parts, functions, copies

def table(title, old, new, most):
    print(title)
    if old is None:
        for name, size in new.most_common(most): print(f"{size:9,}  {name[:120]}")
    else:
        names = sorted(set(old) | set(new), key=lambda n: -abs(new[n] - old[n]))
        for name in [n for n in names if new[n] != old[n]][:most]:
            print(f"{old[name]:9,} {new[name]:9,} {new[name] - old[name]:+9,}  {name[:110]}")
        print(f"{sum(old.values()):9,} {sum(new.values()):9,} {sum(new.values()) - sum(old.values()):+9,}  together")
    print()

arguments = sys.argv[1:]
depth = int(arguments.pop()) if arguments and arguments[-1].isdigit() else 2
if len(arguments) not in (1, 2): sys.exit(__doc__)
seen = [look(p, depth) for p in arguments]
old, new = seen if len(seen) == 2 else (None, seen[0])
for i, title in enumerate(("SECTIONS", "KINDS", "PACKAGES", "FUNCTIONS")):
    table(title, collections.Counter(old[i]) if old else None, collections.Counter(new[i]), 40)
if not old:
    print("MANY COPIES of one generic function")
    several = sorted((n for n in new[4] if new[4][n] > 2 and n[0] != "." and not n.startswith(("q", "(", "OUT"))), key=lambda n: -new[3][n])
    for name in several[:20]: print(f"{new[3][name]:9,}  {new[4][name]:3} times  {name[:110]}")
