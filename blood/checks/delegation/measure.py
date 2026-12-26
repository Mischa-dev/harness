#!/usr/bin/env python3
"""What the check costs, in requests and bytes, with the real harness and a pretend model. Tokens are bytes divided by four, which is a guess."""
import json, os, sys, time
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE); sys.dont_write_bytecode = True
from test import Boss, PRICE, UNIT, hire, writes

def one(pack, n=1, hires=None):
    b = Boss(pack=pack, hires=hires or [hire(f"Write p{i}.md\nmust there file p{i}.md", f"p{i}.md") for i in range(n)], does={f"p{i}.md": writes(**{f"p{i}_md": "x"}) for i in range(n)} | {"price.py": writes(price_py=PRICE)})
    try:
        got = b.ask(); asked = b.h.provider.asked; mine = [a for a in asked if "You are a worker" not in a.system and a.tools]; kept = b.files / ".children.json"; return got[0], len(asked), sum(a.size for a in asked), mine[0].size, len(mine), kept.stat().st_size if kept.exists() else 0
    finally: b.close()

if __name__ == "__main__":
    print("| | requests | bytes of all | bytes of the agent's first | its record |\n| --- | --- | --- | --- | --- |"); rows = {}
    for what, n in (("one worker", 1), ("five workers", 5)):
        for pack in (False, True): rows[n, pack] = r = one(pack, n); print(f"| {what}, {'with' if pack else 'without'} the check | {r[1]} | {r[2]:,} | {r[3]:,} | {r[5]:,} |", flush=True); assert not pack or r[0] == "verified", r
    r = one(True, hires=[hire("Write price.py, and be careful", "price.py"), hire(f"Write price.py\n{UNIT}", "price.py")]); print(f"| one worker, whose task had nothing to hold it to at first | {r[1]} | {r[2]:,} | {r[3]:,} | {r[5]:,} |")
    print(f"\nMore in each request of the agent: {rows[1, True][3] - rows[1, False][3]:,} bytes, about {(rows[1, True][3] - rows[1, False][3]) // 4} tokens.\nCode: " + ", ".join(f"{f} {os.path.getsize(HERE + '/' + f):,} bytes" for f in ("children.js", ".delegation.py", "setup.py")))
