#!/usr/bin/env python3
"""What very simple strategies would show a model: simple.py CASES_DIR | evidence.py /dev/stdin CASES_DIR

They are measuring sticks, not proposals. A new strategy should beat them at the same size.

  everything      the whole history
  last 8k         its end, up to 8,000 tokens
  notes           what the agent noted and didn't drop, newest first, up to 16 KB as the runtime does
  notes+last 4k   both
  notes+search    the notes, and the eight best passages for the words of the question, by the rule that
                  `recall` uses
"""
import collections, json, sys

from casekit import tokens
from evidence import load


def told(e):
    if "text" in e:
        return f"{'you' if e['who'] == 'agent' else e['who']}: {e['text']}"
    return f"you called {e['tool']} {json.dumps(e['args'], ensure_ascii=False)}: {e['result']}"


def notes(events):
    kept = {}
    for e in events:
        if e.get("tool") == "remember":
            kept.pop(e["args"]["key"], None)
            kept[e["args"]["key"]] = e["args"]["text"]
        elif e.get("tool") == "forget":
            kept.pop(e["args"]["key"], None)
    out, room = [], 16_384
    for key, text in reversed(kept.items()):
        room -= len(key) + len(text) + 16
        if room < 0:
            break
        out.append(f"- [{key}] {text}")
    return "\n".join(out)


def last(events, most):
    out = []
    for e in reversed(events):
        text = told(e)
        most -= tokens(text)
        if most < 0:
            break
        out.append(text)
    return "\n".join(reversed(out))


def search(passages, question):
    words = list(dict.fromkeys(w for w in question.lower().split() if len(w) > 1))[:16]
    having, found = collections.Counter(), []
    for i, (text, low) in enumerate(passages):
        has = [w for w in words if w in low]
        having.update(has)
        if has:
            found.append((i, text, low, has))
    found.sort(key=lambda f: (-sum(1 / having[w] + 1 for w in f[3]), -f[0]))
    out = []
    for _, text, low, has in found[:8]:
        first = max(0, min(low.find(w) for w in has) - 100)
        out.append(text[first:first + 600])
    return "\n".join(out)


def main():
    for case in load(sys.argv[1]).values():
        events = case["events"]
        whole, noted = "\n".join(map(told, events)), notes(events)
        passages = [(t, t.lower()) for t in (e.get("text") or (e["args"].get("text", "") if e["tool"] == "remember" else e["result"]) for e in events)]
        end, short = last(events, 8000), last(events, 4000)
        for p in case["probes"]:
            for name, text in (("everything", whole), ("last 8k", end), ("notes", noted), ("notes+last 4k", noted + "\n" + short), ("notes+search", noted + "\n" + search(passages, p["ask"]))):
                print(json.dumps({"case": case["id"], "probe": p["id"], "system": name, "text": text + "\n" + p["ask"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
