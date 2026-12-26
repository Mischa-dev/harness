#!/usr/bin/env python3
"""What it costs, in requests and bytes, with the real harness and a pretend model. Tokens are bytes divided by four, which is a guess."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); sys.dont_write_bytecode = True
from test import EVE, Owner, call, newest, say, tells, used

def row(what, asked, note=""): b = sum(a.size for a in asked); print(f"| {what} | {len(asked)} | {b:,} | {b // 4:,} | {note} |")
def during(o, do): n = len(o.h.provider.asked); do(); return o.h.provider.asked[n:]

if __name__ == "__main__":
    print("| | requests | bytes | tokens, guessed | |\n| --- | --- | --- | --- | --- |"); base = 0
    for parts in ((), ("followup",), ("urgent",), ("goals",)):
        o = Owner(*parts, more="bring 0\n")
        try:
            o.agent = lambda a: say("Nothing."); new = during(o, lambda: o.ask("What is on the list?")); size = sum(a.size for a in new); base = base or size
            if parts: print(f"| more in each request with `{parts[0]}` | 0 | {size - base:,} | {(size - base) // 4:,} | |")
            else: row("a question", new)
        finally: o.close()
    o = Owner("followup")
    try:
        row("\"if Eve hasn't answered by Thursday, tell me\"", during(o, lambda: o.do(("follow_up", EVE)))); o.agent = tells("Eve hasn't answered."); row("Thursday evening, without an answer", during(o, lambda: (o.later(at="2026-03-05 18:01"), o.quiet())))
    finally: o.close()
    o = Owner()
    try:
        o.do(("remind", {"key": "morning", "text": "The overview for your owner. Use the skill `morning`", "at": "2026-03-03 07:45", "repeat": "weekdays"}))
        o.agent = lambda a: call("skill", name="morning") if not used(a) else call("say", to="owner", text="Bo waits.") if len(used(a)) == 1 else say(""); row("a morning with something to say", during(o, lambda: (o.later(at="2026-03-03 07:46"), o.quiet())))
        o.later(at="2026-03-06 23:00"); o.quiet(); row("a weekend on which nothing is due", during(o, lambda: (o.later(at="2026-03-08 23:00"), o.quiet())))
    finally: o.close()
