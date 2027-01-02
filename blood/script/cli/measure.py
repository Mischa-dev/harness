#!/usr/bin/env python3
"""Times scripts in the interpreter: measure.py CLI. Each time is the best of five and includes
starting the process, which `nothing` shows by itself."""

import json
import subprocess
import sys
import time

EVENTS = [
    {"title": f"Rehearsal {i}" if i % 3 else "Lunch", "end": f"{i % 24:02}:30", "day": f"2026-01-{i % 28 + 1:02}"}
    for i in range(10_000)
]
LATE = """
const events = calendar_list({from: "2026-01-05", to: "2026-01-12"});
const late = events.filter(e => e.title.includes("Rehearsal") && e.end > "21:00");
return { count: late.length, days: late.map(e => e.day) };
"""
SCRIPTS = {
    "nothing": ("return 1", {}),
    "20 events from a tool": (LATE, {"calendar_list": EVENTS[:20]}),
    "10,000 events from a tool": (LATE, {"calendar_list": EVENTS}),
    "loop 1,000,000 times": ("let s = 0; for (let i = 0; i < 1000000; i++) s += i % 7; return s", {}),
    "filter 10,000 objects 20 times": (
        "const l = Array.from({ length: 10000 }, (_, i) => ({ n: i, s: 'a' + i })); let c = 0;"
        "for (let k = 0; k < 20; k++) c += l.filter(x => x.n % 2 === 0 && x.s.length > 3).length; return c", {}),
    "sort 10,000 numbers": (
        "return Array.from({ length: 10000 }, (_, i) => i * 7919 % 10007).sort((a, b) => a - b)[5]", {}),
    "90,000 calls": ("const f = n => n < 2 ? n : f(n - 1) + f(n - 2); return f(24)", {}),
    "join 100,000 texts": ("let s = ''; for (let i = 0; i < 100000; i++) s += i; return s.length", {}),
    "match 10,000 patterns": (
        "let c = 0; for (let i = 0; i < 10000; i++) if (/(\\d+)-(\\d+)/.test('abc ' + i + '-' + i)) c++; return c", {}),
    "run until the step limit": ("while (true);", {}),
    "run until the memory limit": ("const l = []; while (true) l.push({ a: 1 })", {}),
}


def main():
    for name, (source, tools) in SCRIPTS.items():
        line = json.dumps({"source": source, "tools": tools}) + "\n"
        best = float("inf")
        for _ in range(5):
            start = time.perf_counter()
            done = subprocess.run([sys.argv[1]], input=line, capture_output=True, text=True, check=True)
            best = min(best, time.perf_counter() - start)
        outcome = json.loads(done.stdout)
        print(f"{name:32}{best * 1000:8.1f} ms{outcome['steps']:12,} steps{outcome['bytes']:12,} bytes")


main()
