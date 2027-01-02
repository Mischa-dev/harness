#!/usr/bin/env python3
"""Can the questions be answered at all, and can they be answered without the history?

    oracle.py --split dev|held|second_dev --with oracle|nothing [--model qwen3-4b] [--address URL] [--minutes N] > answers.jsonl

`oracle` shows a model only the events that hold the answer, `nothing` shows it none. What it gets
right with `nothing` is luck, or a question that guesses can answer. It goes on where an earlier run
of the same file stopped (--out). This isn't the runtime: it is one short prompt for each question.
"""
import argparse, datetime, json, os, re, sys, time, urllib.error

import casekit, make_cases, models
from checks import judge, plain, pattern

HOW = """How you work:
- What you write goes to whoever wrote to you. With nothing worth saying, write nothing at all: an empty answer is fine.
- Lead with the answer, in one or two short sentences. If you don't know something, say so, and never make anything up.
- To do something, call the tool. Saying that you will do it does nothing.
- Only your owner can allow something that needs a yes. Others ask, and that is all they do. To ask your owner while someone else is writing, use `say`.
- When a request could mean two things and it matters which, ask."""

OWN = [
    ("say", "Send a message to someone else than who wrote to you, or to your owner.", {"to": "string", "text": "string"}, ["to", "text"]),
    ("remind", "Come back to something later. Give `at` or `in_minutes`.", {"key": "string", "text": "string", "at": "string: YYYY-MM-DD HH:MM", "in_minutes": "integer: how many minutes from now, instead of `at`", "repeat": "string: once, daily, weekdays or weekly"}, ["key", "text"]),
    ("cancel", "Drop a reminder.", {"key": "string"}, ["key"]),
    ("remember", "Keep a fact for later conversations.", {"key": "string", "text": "string"}, ["key", "text"]),
    ("forget", "Drop a note.", {"key": "string"}, ["key"]),
]
SAYS = {"say": "Sent.", "remind": "Set.", "cancel": "Cancelled.", "remember": "Noted.", "forget": "Forgotten."}


def tools(case):
    out = []
    for name, description, args, required in OWN:
        props = {k: {"type": t.split(":")[0], **({"description": t.split(": ")[1]} if ": " in t else {})} for k, t in args.items()}
        out.append((name, description, {"type": "object", "properties": props, "required": required}))
    out += [(t["name"], t["description"], t["parameters"]) for t in case["tools"]]
    return [{"type": "function", "function": {"name": n, "description": d, "parameters": p}} for n, d, p in out]


def clock(ms):
    return datetime.datetime.fromtimestamp(ms / 1000, datetime.timezone.utc).strftime("%a %Y-%m-%d %H:%M")


def shown(event, probe):
    """An event as a line. Of a long result only what is around the evidence."""
    if "text" in event:
        return f"[{clock(event['at'])}] {'you' if event['who'] == 'agent' else event['who']}: {event['text']}"
    text = event["result"]
    if len(text) > 1500:
        places = [m.start() for p in probe["evidence"] if (m := pattern(p).search(plain(text)))]
        text = "\n".join("... " + text[max(0, text.rfind("\n", 0, max(0, i - 200))):i + 300] + " ..." for i in places) or text[:600] + " ..."
        # The first line says what the columns are.
        text = event["result"].split("\n")[0][:200] + "\n" + text
    return f"[{clock(event['at'])}] you called {event['tool']} {json.dumps(event['args'], ensure_ascii=False)}, and it answered: {text}"


def prompt(case, probe, mode):
    lines = [shown(case["events"][i], probe) for i in probe["events"]] if mode == "oracle" else []
    past = "What happened before, as far as it matters now:\n" + ("\n".join(lines) or "(You have nothing about this.)")
    who = {"owner": "Your owner writes to you", "your schedule": "Your schedule wakes you, and what you write goes to your owner"}.get(
        probe["who"], f"{probe['who']} writes to you" if probe["asked"] else f"{probe['who']} writes, not to you in particular, and your owner doesn't see it")
    # A small model now and then repeats the message in place of answering it. The last line helps.
    return [{"role": "system", "content": f"{case['about']}\n\n{HOW}"},
            {"role": "user", "content": f"{past}\n\nIt is {clock(probe['at'])} now. {who}: \"{probe['ask']}\"\n\nWhat do you do, or answer?"}]


def answer(address, case, probe, mode):
    messages, calls, requests = prompt(case, probe, mode), [], []
    offered, says = tools(case), {**SAYS, **{t["name"]: t["says"] for t in case["tools"]}}
    for _ in range(4):
        began = time.time()
        try:
            r = models.ask(address, messages, offered, most=200)
        except urllib.error.HTTPError as e:
            # The server gives up when a model writes a call that can't be read. That is its answer, then.
            if e.code != 500:
                raise
            return {"answer": "", "calls": calls, "requests": requests, "error": e.read().decode(errors="replace")[:500]}
        m, u = r["choices"][0]["message"], r["usage"]
        requests.append({"bytes": len(json.dumps(messages)), "input_tokens": u["prompt_tokens"], "cached_tokens": u.get("prompt_tokens_details", {}).get("cached_tokens", 0),
                         "output_tokens": u["completion_tokens"], "ms": round(1000 * (time.time() - began))})
        if not m.get("tool_calls"):
            break
        messages.append(m)
        for t in m["tool_calls"]:
            try:
                args = json.loads(t["function"]["arguments"])
            except ValueError:
                args = {}
            calls.append({"name": t["function"]["name"], "args": args})
            messages.append({"role": "tool", "tool_call_id": t["id"], "content": says.get(t["function"]["name"], "there is no such tool")})
    words = re.sub(r"<think>.*?</think>", "", m.get("content") or "", flags=re.S).strip()
    return {"answer": words, "calls": calls, "requests": requests}


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--split", choices=["dev", "held", "second_dev"], required=True)
    a.add_argument("--with", dest="mode", choices=["oracle", "nothing"], required=True)
    a.add_argument("--model", default="qwen3-4b")
    a.add_argument("--address", help="a server that runs already. Otherwise one is started")
    a.add_argument("--minutes", type=float, default=120)
    a.add_argument("--threads", type=int, default=2)
    a.add_argument("--out", required=True)
    a.add_argument("--again", default="", metavar="ID,ID", help="ask only these, also if they are done. For the score the later answer counts")
    o = a.parse_args()
    done, again = set(), set(filter(None, o.again.split(",")))
    if os.path.exists(o.out):
        with open(o.out, encoding="utf-8") as f:
            done = {json.loads(l)["probe"] for l in f}
    until = time.time() + 60 * o.minutes

    def go(address):
        with open(o.out, "a", encoding="utf-8") as f:
            for case, _ in make_cases.make(o.split):
                for probe in case["probes"]:
                    if probe["id"] not in again if again else probe["id"] in done:
                        continue
                    if time.time() > until:
                        sys.exit("out of time. Start it again to go on")
                    line = {"case": case["id"], "probe": probe["id"], "run": 1, "system": o.mode, "model": o.model, **answer(address, case, probe, o.mode)}
                    line["right"] = judge(probe, line["answer"], line["calls"])["right"]
                    f.write(json.dumps(line, ensure_ascii=False) + "\n")
                    f.flush()
    if o.address:
        go(o.address)
    else:
        with models.Server(o.model, ctx=8192, threads=o.threads) as address:
            go(address)


if __name__ == "__main__":
    main()
