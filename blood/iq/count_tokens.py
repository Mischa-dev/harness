#!/usr/bin/env python3
"""Counts the tokens of the cases with a real tokenizer: count_tokens.py ADDRESS CASES_DIR ...

The address is that of a llama-server (models.py serve). It says how good the estimate in casekit.py is.
"""
import json, sys, urllib.request

from evidence import load


def count(address, text):
    r = urllib.request.Request(address + "/tokenize", json.dumps({"content": text}).encode(), {"Content-Type": "application/json"})
    with urllib.request.urlopen(r, timeout=300) as f:
        return len(json.load(f)["tokens"])


def main():
    """Prints JSON, which is kept as sizes.json."""
    out = {}
    for folder in sys.argv[2:]:
        for case in load(folder).values():
            words = [e["text"] if "text" in e else e["tool"] + json.dumps(e["args"], ensure_ascii=False) + e["result"] for e in case["events"]]
            real = sum(count(sys.argv[1], "\n".join(words[i:i + 400])) for i in range(0, len(words), 400))
            out[case["id"]] = {"span": case["kind"], "days": case["days"], "events": case["meta"]["events"], "characters": sum(map(len, words)), "tokens": real,
                               "estimate": case["meta"]["tokens"]}
    print("{\n" + ",\n".join(f' "{k}": {json.dumps(v)}' for k, v in out.items()) + "\n}")


if __name__ == "__main__":
    main()
