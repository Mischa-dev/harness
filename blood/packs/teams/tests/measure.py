#!/usr/bin/env python3
"""What the board costs, in requests and bytes, with the real harness and a pretend model. Tokens are bytes divided by four, which is a guess."""
import os, sys, time
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE); sys.dont_write_bytecode = True
from test import GATED, PACK, PAIR, Team, asked, call, fresh, jobs, pair, say

def row(what, asked, note=""): n, b = asked; print(f"| {what} | {n} | {b:,} | {b // 4:,} | {note} |", flush=True)
def size(asked): return len(asked), sum(a.size for a in asked)
def off(o, do): n = len(o.h.provider.asked); do(); return o.h.provider.asked[n:]
def left(a): return call("write", path="left.txt", text="left") if fresh(a) else say("I wrote left.txt.")

def direct(o, to, words):
    def do(): o.c.send(to=to, say=words); o.c.until("said"); time.sleep(0.3)
    return off(o, do)

if __name__ == "__main__":
    print("| | requests | bytes | tokens, guessed | |\n| --- | --- | --- | --- | --- |"); TEXT = "Write left.txt for number 1."
    o = Team(start=False)
    try: o.c = o.h.start(); o.agent = lambda a: say("Fine."); before = size(direct(o, "ada", "What is on for today?")); o.agent = left; plain = size(direct(o, "writer", TEXT))
    finally: o.close()
    o = Team(crews={"pair": PAIR, "gated": GATED})
    try:
        o.agent = lambda a: say("Fine."); with_ = size(direct(o, "ada", "What is on for today?")); row("a question to the agent that the board speaks through", before, "without the pack")
        row("more for it with the board", (with_[0] - before[0], with_[1] - before[1]), "nor in a request of anybody else")
        o.agent = pair
        def crew(): o.teams("start", "pair"); o.until(3, "done")
        got = off(o, crew); row("a crew of three, two of them at once", size(got), "each has a life of its own"); print(f"| what the board writes around the words of one job | 0 | {len(asked(got[0]).encode()) - len(TEXT):,} | {(len(asked(got[0]).encode()) - len(TEXT)) // 4:,} | with what it has to hold |")
        o.agent = left; row("a piece of work, asked of an agent directly", plain)
        def one(): o.teams("add", "writer", TEXT, "--changes", "left.txt"); o.until(4, "done")
        row("the same as a job", size(off(o, one)), "its words are longer, and the life is a new one")
        o.agent = lambda a: say("Done."); time.sleep(0.5)
        def ask(): o.teams("start", "gated", "n=5"); o.question(); time.sleep(0.5)
        row("asking for your yes", size(off(o, ask)), "no model has a hand in it"); q = o.question()
        def no(): o.c.send(to="ada", answer=q["call"], yes=False); o.until(5, "dropped"); time.sleep(0.5)
        row("your no, and the news about it", size(off(o, no)))
        def look(): o.c.send(to="ada", say="/board"); time.sleep(2)
        row("`/board`", size(off(o, look)))
        def lines():
            all_ = [open(f"/proc/{o.p.pid}/task/{x}/status").read() for x in os.listdir(f"/proc/{o.p.pid}/task")]; at = lambda k, s: next(int(l.split()[1]) for l in s.split("\n") if l.startswith(k + ":"))
            return {"voluntary_ctxt_switches": sum(at("voluntary_ctxt_switches", s) for s in all_), "VmRSS": at("VmRSS", all_[0])}
        time.sleep(10); a = lines(); n = len(o.h.provider.asked); time.sleep(30); b = lines(); print(f"| half a minute in which nothing happens | {len(o.h.provider.asked) - n} | 0 | 0 | teams.py run woke up {b['voluntary_ctxt_switches'] - a['voluntary_ctxt_switches']} times, and takes {b['VmRSS'] / 1024:.0f} MB |")
    finally: o.close()
    code = [f for f in os.listdir(PACK) if f.endswith(".py") and f != "compare.py"] + ["parts/board.js"]; print(f"\nCode that runs: {len(code)} files, {sum(os.path.getsize(f'{PACK}/{f}') for f in code):,} bytes, {sum(len(open(f'{PACK}/{f}').readlines()) for f in code):,} lines")
