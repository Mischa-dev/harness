#!/usr/bin/env python3
"""What it costs: measure.py. It prints numbers and tests nothing. Bytes and requests are the same anywhere. Times are of this machine, as busy as it is."""
import statistics
from common import *
import test_server
from test_work import with_code, remote_

def ms(how, n=7):
    out = []
    for _ in range(n): t = time.perf_counter(); how(); out.append((time.perf_counter() - t) * 1000)
    return f"{statistics.median(out):.0f} ms"
def pss(pids): return sum(int(next(l for l in open(f"/proc/{p}/smaps_rollup") if l.startswith("Pss:")).split()[1]) for p in pids) / 1024

# What stands in each request, since the agent has more tools.
def first(setup):
    o = Owner()
    try: setup(o); o.start(); o.c.ask("hello"); a = next(a for a in o.h.provider.asked if a.tools); return a.size, len(a.tools)
    finally: o.close()
plain = first(lambda o: None); steps = {"a copy, tests and checkpoints": lambda o: o.setup("worktree", "ada", o.repo), "and a language server": lambda o: (o.setup("worktree", "ada", o.repo), with_code(o)), "and a place to push to": lambda o: (o.setup("worktree", "ada", o.repo), with_code(o), o.setup("remote", "ada", remote_(o)))}
print(f"a request without the pack: {plain[0]} bytes, {plain[1]} tools")
for name, how in steps.items(): size, n = first(how); print(f"  {name}: {size - plain[0]:+} bytes, {n - plain[1]:+} tools")

o = Owner()
try:
    o.setup("worktree", "ada", o.repo); with_code(o); o.start(); n = len(o.h.provider.asked)
    o.do("run", program="/skills/developer/test"); o.do("edit", path="calc.py", old="a - b", new="a + b"); o.do("run", program="/skills/developer/test"); o.do("git", do="commit", paths=["calc.py"], message="add adds"); asked = o.h.provider.asked[n:]; print(f"see it fail, repair it, see it hold, commit: {len(asked)} requests, {sum(a.size for a in asked)} bytes")
    m = next(text(m) for a in asked for m in a.messages if m["role"] == "tool" and "FAILED:" in text(m)); print(f"what the tests say of one failure: {len(m)} bytes")
finally: o.close()

# How long it takes: the server's start, a checkpoint, and a language server, on this pack's own repository-sized tree.
w = test_server.World(test_server.lsp().replace("checkpoints no\n", ""), files={**CALC, **{f"d{i % 40}/f{i}.txt": f"{i}\n" * 200 for i in range(2000)}})
try:
    def again(): w.kill(); w.up(); w.raw("tools/list")
    print("the server starts in", ms(again)); t = time.perf_counter(); w.do("checkpoint", do="make"); print(f"the first checkpoint of 2,000 files: {(time.perf_counter() - t) * 1000:.0f} ms"); print("one with nothing new:", ms(lambda: w.do("checkpoint", do="make")))
    n = [0]
    def change(): n[0] += 1; open(w.work + "/calc.py", "a").write(f"# {n[0]}\n"); w.do("checkpoint", do="make")
    print("one with one file changed:", ms(change)); print("the store:", subprocess.run(["du", "-sk", w.at + "/checkpoints.git"], capture_output=True, text=True).stdout.split()[0], "KB, for", subprocess.run(["du", "-sk", "--exclude=.git", w.work], capture_output=True, text=True).stdout.split()[0], "KB of work"); print(f"the server at rest: {pss([w.p.pid]):.0f} MB, and it ends after 10 minutes without a question")
finally: w.close()

if at := os.environ.get("DEVELOPER_LSP"):
    sys.path.insert(0, PACK); import setup
    p = at + "/pyright-langserver"; w = test_server.World(test_server.lsp(command=(p, "--stdio")).replace(f" see {HERE}\n", "".join(f" see {s}\n" for s in setup.sees(p))).replace("patience 5", "patience 60").replace("settle 0.05", "settle 0.6"))
    try:
        t = time.perf_counter(); w.code("definition", "use.py", 3, "add"); print(f"pyright, the first question with its start: {(time.perf_counter() - t) * 1000:.0f} ms"); print("pyright, a definition after that:", ms(lambda: w.code("definition", "use.py", 3, "add")))
        def change(): open(w.work + "/calc.py", "a").write("#\n"); w.code("problems")
        print("pyright, the problems after a change:", ms(change)); below = [int(x) for x in subprocess.run(["pgrep", "-f", "langserver"], capture_output=True, text=True).stdout.split()]; print(f"pyright: {pss([p for p in below if os.path.exists(f'/proc/{p}/smaps_rollup')]):.0f} MB while it runs")
    finally: w.close()
