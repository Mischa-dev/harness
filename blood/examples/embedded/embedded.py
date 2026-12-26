#!/usr/bin/env python3
"""An agent inside a Python program, with tools written in Python: embedded.py FOLDER NAME WORDS...

FOLDER is a home made by `harness init`, with its broker running (`bin/broker FOLDER/broker.settings`)."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)) + "/../../sdk/python")
from harness_agent import Agent

if __name__ == "__main__":
    agent = Agent(*sys.argv[1:3])

    @agent.tool("read")
    def stock():
        "What is in the store room."
        return "flour: 3 bags. yeast: none."

    @agent.tool("ask", item={"type": "string"}, count={"type": "integer"})
    def order(item, count):
        "Order something from the supplier."
        return f"Ordered {count} of {item}."

    for did in agent(say=" ".join(sys.argv[3:])):
        if "said" in did: print(did["said"])
        while "needs_yes" in did:
            yes = input(f"{did['tool']} {did['with']}? [y/n] ") == "y"
            did = next((d for d in agent(answer=did["needs_yes"], yes=yes) if "said" in d), {})
            if did: print(did["said"])
