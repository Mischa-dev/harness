#!/usr/bin/env python3
"""What it costs, in requests and bytes, with the real harness and a pretend model. Tokens are bytes divided by four, which is a guess."""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE); sys.dont_write_bytecode = True
from test import Owner, WAY, setup, call, say, last_words, newest

def row(what, n, size, note=""): print(f"| {what} | {n} | {size:,} | {size // 4:,} | {note} |")
def size(asked): return len(asked), sum(a.size for a in asked)
def one(o, words): n = len(o.h.provider.asked); o.ask(words); return size(o.h.provider.asked[n:])

if __name__ == "__main__":
    print("| | requests | bytes | tokens, guessed | |\n| --- | --- | --- | --- | --- |"); words = "What is on the list for tomorrow?"
    base = None
    for parts in ((), ("learning",), ("corrections",), ("learning", "corrections")):
        o = Owner(parts=parts, more="bring 0\n")
        try:
            o.agent = lambda a: say("Nothing."); n, b = one(o, words); base = base or b
            row("a question, without the pack" if not parts else f"more for it with `{'` and `'.join(parts)}`", n if not parts else 0, b if not parts else b - base, "" if not parts else "in each request, most of it read from the provider's cache")
        finally: o.close()
    o = Owner(parts=("learning",))
    try:
        o.work(); n = len(o.h.provider.asked); o.ask("/learned now"); new = o.h.provider.asked[n:]; back = [a for a in new if a.system.startswith("You look back")]; row("looking back at one piece of work", *size(back), "once a day at most three, and none on days without such work")
        row("trying out one proposal on four cases", *size([a for a in new if a not in back]), "with real work each worker may ask more than once. `try_for` is the limit")
        o.agent = lambda a: say("Fine."); o.ask("/learned yes invoice-check"); o.ask("Is the total of this invoice right?"); line = last_words(o).split("From earlier work", 1)[1].split("Your owner (", 1)[0]; row("the line about a way that fits", 0, len(line.encode()) + 17, "none if nothing fits"); row("reading it", 1, len(WAY["text"]), "and the request that the call itself takes")
    finally: o.close()
    o = Owner(parts=("corrections",))
    try:
        o.agent = lambda a: call("remember", key="rule tea", text="Green tea") if a.messages[-1]["role"] == "user" and "keep it with `remember` now" in newest(a) else say("Green."); row("a correction, if the note has to be asked for", *one(o, "No, not black tea."), "without the part it is one request")
        o.agent = lambda a: call("remember", key="rule tea", text="Green tea") if a.messages[-1]["role"] == "user" else say("Green."); row("a correction, if it notes it by itself", *one(o, "No, green tea."), "")
    finally: o.close()
    o = Owner(parts=(), more="fold 1000\nkeep 0\n")
    try:
        setup(o, "memory", "ada"); o.later(seconds=1); o.agent = lambda a: say("Fine."); n, b = one(o, words); row("a question, with the other memory", n, b, f"{b - base:+,} bytes, and no request more")
    finally: o.close()
