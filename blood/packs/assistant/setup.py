#!/usr/bin/env python3
"""Makes an assistant of one of your agents, and takes that away again. You run this yourself, never an agent.

    setup.py add AGENT       its parts, its skills and its words. It shows what each part may do, and asks for each
    setup.py remove AGENT    takes away all that it put here

`harness new NAME packs/assistant` begins a new agent with the same. It writes into the home of your harness (~/.harness, or
HARNESS_HOME), and shows what. README.md has the settings that go with it."""
import argparse, os, re, shutil, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.dont_write_bytecode = True; sys.path.insert(0, os.path.join(os.path.dirname(HERE), "execution"))
from install import Pack, put, read
# `search` and `calendar` need a key each, and README.md says which.
PARTS = ("followup", "goals", "urgent")

def add():
    skills, words = f"{pack.home}/agents/{a.agent}/skills", f"{pack.home}/agents/{a.agent}/agent.md"
    for s in sorted(os.listdir(HERE + "/skills")):
        if os.path.lexists(f"{skills}/{s}"): print(f"  a skill {s} is there already, and stays"); continue
        if not os.path.isdir(skills): pack.made(skills)
        pack.made(f"{skills}/{s}"); shutil.copytree(f"{HERE}/skills/{s}", f"{skills}/{s}"); print(f"  the skill {skills}/{s}")
    ours = read(HERE + "/agent.md")
    if ours not in read(words): pack.change(words, lambda: put(words, read(words).rstrip("\n") + "\n\n" + ours)); print(f"  who it is, below what stood in {words}")
    for p in PARTS:
        try: pack.part(f"{HERE}/parts/{p}.js")
        except SystemExit: print(f"  without the part `{p}`. Later: setup.py add {a.agent}")
    print("\nNow: harness restart")

def remove():
    s, words, ours = pack.state(), f"{pack.home}/agents/{a.agent}/agent.md", read(HERE + "/agent.md")
    if a.agent in s["agents"] and ours in read(words): pack._back(s, words, read(words).replace(ours, "").rstrip("\n") + "\n"); print("  took its words out of", words)
    pack.remove(); print("\nReminders that it made stay: harness reminders " + a.agent + "\nNow: harness restart")

p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument("what", choices=["add", "remove"]); p.add_argument("agent"); p.add_argument("--harness", default="harness", help="where the program is")
if __name__ == "__main__":
    a = p.parse_args(); pack = Pack("assistant", a.agent, a.harness)
    try: {"add": add, "remove": remove}[a.what]()
    except (KeyboardInterrupt, EOFError): raise SystemExit("\nStopped.")
