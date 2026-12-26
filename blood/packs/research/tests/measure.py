#!/usr/bin/env python3
"""What it costs: measure.py. It prints numbers and tests nothing. Times are of this machine as busy as it is, sizes are the same anywhere."""
import json, os, statistics, subprocess, sys, tempfile, time
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE); sys.dont_write_bytecode = True
import test, test_browser
from test_browser import Agent, web

def below(pid):
    out = [pid]
    for p in out: out += [int(x) for x in subprocess.run(["pgrep", "-P", str(p)], capture_output=True, text=True).stdout.split()]
    return out
def pss(pids): return sum(int(next(l for l in open(f"/proc/{p}/smaps_rollup") if l.startswith("Pss:")).split()[1]) for p in pids if os.path.exists(f"/proc/{p}")) / 1024

w = web(); first, later, open_, used, server = [], [], [], [], 0
for _ in range(5):
    with Agent(w) as a:
        a.look(); server = pss([a.p.pid]); t = time.monotonic(); a.go("shop"); first.append(time.monotonic() - t); used.append(pss(below(a.p.pid)[1:])); t = time.monotonic(); a.go("shop"); later.append(time.monotonic() - t)
        t = time.monotonic(); a.look(); open_.append(time.monotonic() - t); tools = json.dumps(a.raw("tools/list")["tools"])
print(f"browser: the first page {statistics.median(first):.2f}s with its start, the next {statistics.median(later):.2f}s, a look {open_ and statistics.median(open_):.2f}s")
print(f"browser: {statistics.median(used):.0f} MB while it is used, its server {server:.0f} MB, and nothing of either at rest")
with Agent(w) as a:
    for s, p in (("table", "/"), ("shop", "/"), ("lists", "/"), ("app", "/"), ("evil", "/endless")): a.go(s, p); print(f"a look at {s}{p}: {len(a.look().encode())} bytes for the reader, of {len(a.look())} letters")
place = tempfile.mkdtemp(); open(place + "/settings", "w").write("work /tmp\nfind wikipedia\n")
lib = subprocess.run([sys.executable, "-B", HERE + "/../servers/library.py", place], input=b'{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n', capture_output=True).stdout
print(f"what the tools add to each request of the agent: browser {len(tools)} bytes, library {len(json.dumps(json.loads(lib)['result']['tools']))} bytes")
o = test.test_book_a_table_for_four_on_friday(); all_ = o.h.provider.asked
print("the table, request by request: " + ", ".join(f"{'agent' if a.tools else 'reader'} {a.size}" for a in all_) + " bytes"); o.close(); w.close()
