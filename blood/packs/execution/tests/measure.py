#!/usr/bin/env python3
"""What it costs: measure.py. It prints numbers and tests nothing. Bytes are the same anywhere. Times are of this machine, as busy as it is.
Containers and the other machine are the real ones where the same variables as in test.py name them."""
import json, os, statistics, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); sys.dont_write_bytecode = True
import test
from test import BOX, Owner, World, sh

def first(*setups):
    o = Owner(*setups)
    try: o.c.ask("hello"); a = next(a for a in o.h.provider.asked if a.tools); return a.size, len(a.tools)
    finally: o.close()
plain, box, two = first(), first(BOX), first(BOX, ("container", "ada", "clean", "@IMAGE@", "--engine", "@ENGINE@", "--run", "sh")); print(f"a request without the pack: {plain[0]} bytes, {plain[1]} tools\n  with one place: {box[0] - plain[0]:+} bytes, {box[1] - plain[1]:+} tools\n  with two: {two[0] - plain[0]:+} bytes, {two[1] - plain[1]:+} tools")
def pss(pids): return sum(int(next(l for l in open(f"/proc/{p}/smaps_rollup") if l.startswith("Pss:")).split()[1]) for p in pids if os.path.exists(f"/proc/{p}/smaps_rollup")) / 1024
for kind in ("box", "container", "ssh"):
    w = World((kind,)); times = []
    try:
        what = kind + ("" if kind == "box" or (w.engine and w.engine.real) or (w.lab and w.lab.real) else " (a stand-in)")
        for _ in range(5): t = time.perf_counter(); got = sh(w, kind, "true"); times.append(time.perf_counter() - t); assert "ended with 0" in got, got
        sh(w, kind, "sleep 20", wait=1); k = w.keepers(); print(f"{what}: from the question to the end of a program that does nothing {statistics.median(times) * 1000:.0f} ms, the answer {len(got)} bytes, and {pss(k):.0f} MB for each job that runs"); w.do("stop", number=6)
        if kind == "box":
            for i in range(2000): w.write(f"d{i % 40}/f{i}.txt", f"{i}\n" * 200)
            t = time.perf_counter(); sh(w, kind, "true"); print(f"{what}, with 2,000 files to copy there and back: {(time.perf_counter() - t) * 1000:.0f} ms")
            def again(): w.kill(); w.up(); w.raw("tools/list")
            t = time.perf_counter(); again(); print(f"the server starts in {(time.perf_counter() - t) * 1000:.0f} ms and takes {pss([w.p.pid]):.0f} MB until it rests")
    finally: w.close()
