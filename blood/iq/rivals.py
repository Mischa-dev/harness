#!/usr/bin/env python3
"""What tern and nib would show a model: rivals.py CASES_DIR [NAME]

One line of JSON for each question, for evidence.py, and for `iq-ask --past` to put before a model.

Written from their sources, with their own numbers and lists of words, so that they answer the same
questions. Only what comes from the history is here. Their instructions and tools aren't.

  tern   commit 462dec4, crates/turn/src/context.rs, `Standard`: the last 8 messages, the 5 notes that share
         most words with the question, and of the 200 messages before that the owner's, if they sound
         like a lasting fact
  nib    commit 693c37b, crates/turn/src/context.rs, `Standard`: the last 16 to 24 KB of messages and 4 KB of
         notes. It also has a summary of what came before, written by a model, up to 700 tokens. That
         isn't made here, so this is less than nib has

Both keep only what people and the agent said. Results of tools are gone after the turn."""
import json, re, sys, time

from evidence import load

ONE_OFF = ["only", "just this", "this time", "tomorrow", "tonight", "today", "instead", "this week"]
STANDING = ["remember", "always", "usually", "every", "my ", "i am", "i'm", "we rehearse", "rehearses", "prefer"]
STOP = set("the a an i me my is am are to of in on at and or what where when do you it for we our how who with that this was be".split())


def words(text):
    return [w.lower() for w in re.split(r"[^\w]|_", text) if len(w.encode()) > 1 and w.lower() not in STOP]


def notes(events):
    """Current notes, newest first, as (day, text)."""
    kept = {}
    for e in events:
        key = (e.get("args") or {}).get("key")
        if e.get("tool") == "remember":
            kept.pop(key, None)
            kept[key] = (time.strftime("%Y-%m-%d", time.gmtime(e["at"] / 1000)), e["args"]["text"])
        elif e.get("tool") == "forget":
            kept.pop(key, None)
    return list(kept.values())[::-1]


def tern(events, question):
    said = [e for e in events if e.get("text")]
    asked = words(question)
    best = sorted(notes(events)[:50], key=lambda n: -sum(w in set(words(n[1])) for w in asked))[:5]
    older, recent = said[:-8][-200:], said[-8:]
    lasting = [e["text"] for e in older if e["who"] != "agent" and any(k in e["text"].lower() for k in STANDING) and not any(k in e["text"].lower() for k in ONE_OFF)]
    return "\n".join([f"- {t}" for _, t in best] + [f"- {t}" for t in lasting] + [e["text"] for e in recent])


def nib(events, question):
    size = lambda t: len(t.encode())
    lines = [f"{t} ({day})" for day, t in notes(events)[:500]]
    if sum(map(size, lines)) > 4000:
        asked = words(question)
        lines.sort(key=lambda l: -sum(w in set(words(l)) for w in asked))
    kept, used = [], 0
    for line in lines:
        used += size(line)
        if used <= 4000:
            kept.append(line)
    recent, used = [], 0
    for e in reversed([e for e in events if e.get("text")]):
        used += size(e["text"])
        if used > 16_000 + 8_000:        # the most it ever sends word for word
            break
        recent.append(e["text"])
    return "\n".join(kept + recent[::-1])


def main():
    for case in load(sys.argv[1]).values():
        for p in case["probes"]:
            for name, make in (("tern", tern), ("nib", nib)):
                if len(sys.argv) < 3 or sys.argv[2] == name:
                    past = make(case["events"], p["ask"])
                    print(json.dumps({"case": case["id"], "probe": p["id"], "system": name, "past": past, "text": past + "\n" + p["ask"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
