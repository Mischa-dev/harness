#!/usr/bin/env python3
"""Where a program's bytes go: size.py PROGRAM_WITH_SYMBOLS [DEPTH]. Build it with `--symbols`."""
import collections, re, subprocess, sys

depth = int(sys.argv[2]) if len(sys.argv) > 2 else 2
groups, largest = collections.Counter(), collections.Counter()
for line in subprocess.run(["nm", "-S", sys.argv[1]], capture_output=True, text=True).stdout.splitlines():
    part = line.split(None, 3)
    if len(part) != 4: continue
    name = re.sub(r"(_[0-9a-f]{20,})?\$[0-9a-f]{32}$", "", part[3]).replace("blood$", "").split("$")[-1]
    size = int(part[1], 16)
    groups[".".join(re.split(r"[._]", name)[:depth])] += size
    largest[name] += size
for title, counter in (("BY PART", groups), ("LARGEST", largest)):
    print(title)
    for name, size in counter.most_common(28): print(f"{size:8} {name[:110]}")
