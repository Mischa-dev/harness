#!/usr/bin/env python3
"""Does an agent get to see the lines that a question is about? Asked with data that isn't ours, and without a model, so it is free.

    locomo.py DATA.json [--lives 0,1,2] [--out FILE]      what each way shows of the past, and how much that is
    locomo.py --fetch FOLDER                              gets the data, and checks that it is the version meant here

LoCoMo (Maharana and others, 2024, https://github.com/snap-research/locomo) has ten long friendships in up to 32 talks over
months, and 1,986 questions with the lines that answer each. It may not be used commercially, so it isn't in this repository
and nothing of it is printed. A model may know it, as it is old and public. That doesn't matter here, as none is asked.

One of the two is the owner and the other is the agent, and what each says has their name before it, as others do it too. The
runtime lives through all of it and then hears each question, a day after the last word. A line counts as seen if all its
words stand together in the request. Beside it are three simple ways that get exactly as many bytes for each question as ours
took: the newest lines, the lines that a plain BM25 finds, and those with the one before and after. Questions of the fifth kind
ask for what never happened, and are left out. The first three lives may be used to try things on. The other seven gave
the number in docs/evidence.md on 28 December 2026. Nobody had tuned on them before: say so if you do."""
import argparse, collections, datetime, hashlib, json, math, os, pathlib, random, re, subprocess, sys, tempfile, urllib.request
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); from bench import ASK
FROM, SUM = "https://raw.githubusercontent.com/snap-research/locomo/main/data/locomo10.json", "79fa87e90f04081343b8c8debecb80a9a6842b76a7aa537dc9fdf651ea698ff4"
KINDS = {1: "several lines together", 2: "when", 3: "with common sense", 4: "one line"}
WAYS = {"ours, 2,500 bytes": "found=2500", "ours, 5,000 bytes": "found=5000", "ours, 10,000 bytes": "found=10000", "ours, 20,000 bytes": "found=20000"}

def fetch(folder):
    raw = urllib.request.urlopen(FROM, timeout=60).read()
    if hashlib.sha256(raw).hexdigest() != SUM: sys.exit("The data there isn't the version that these numbers are about.")
    path = pathlib.Path(folder) / "locomo10.json"; path.parent.mkdir(parents=True, exist_ok=True); path.write_bytes(raw); print(path)

def when(words): return int(datetime.datetime.strptime(words.upper(), "%I:%M %p ON %d %B, %Y").replace(tzinfo=datetime.timezone.utc).timestamp() * 1000)
def plain(text): return " ".join(text.split())

def life(n, x):
    """The talk as a history that iq-ask can live through, and where each line is said."""
    talk, events, lines = x["conversation"], [], {}
    for s in sorted((k for k in talk if re.fullmatch(r"session_\d+", k)), key=lambda k: int(k[8:])):
        at = when(talk[s + "_date_time"])
        for i, t in enumerate(talk[s]):
            words = plain(f"{t['speaker']}: {t['text']}" + (f" [a picture: {t['blip_caption']}]" if t.get("blip_caption") else ""))
            events.append({"at": at + i * 30_000, "who": "owner" if t["speaker"] == talk["speaker_a"] else "agent", "text": words}); lines[t["dia_id"]] = words
    # Talks aren't always in order of their dates, and a life is.
    for a, b in zip(events, events[1:]): b["at"] = max(b["at"], a["at"] + 1_000)
    probes = []
    for i, q in enumerate(x["qa"]):
        named = [d for e in q.get("evidence", []) for d in re.findall(r"D\d+:\d+", e)]
        if q["category"] in KINDS and named and all(d in lines for d in named): probes.append({"id": f"q{i}", "at": events[-1]["at"] + 86_400_000, "who": "owner", "ask": q["question"], "asked": True, "evidence": named, "kind": KINDS[q["category"]]})
    return {"id": f"life{n}", "about": f"You are {talk['speaker_b']}, a friend of {talk['speaker_a']}.", "tools": [], "events": events, "probes": probes}, lines

WORD = re.compile(r"[a-z0-9]+")
class Simple:
    """BM25 over single lines, with the usual numbers, to compare with."""
    def __init__(self, lines):
        self.lines, self.has = lines, [collections.Counter(WORD.findall(l.lower())) for l in lines]; self.long = [sum(c.values()) for c in self.has]; self.mean = sum(self.long) / len(lines); self.df = collections.Counter(w for c in self.has for w in c)
    def order(self, ask):
        def score(i): c, l = self.has[i], self.long[i]; return sum(math.log(1 + (len(self.lines) - self.df[w] + .5) / (self.df[w] + .5)) * c[w] * 2.2 / (c[w] + 1.2 * (.25 + .75 * l / self.mean)) for w in set(WORD.findall(ask.lower())) if c[w])
        return sorted(range(len(self.lines)), key=lambda i: (-score(i), -i))
def fill(order, lines, most, around=0):
    out, used = set(), 0
    for i in order:
        for j in range(max(0, i - around), min(len(lines), i + around + 1)):
            if j in out: continue
            if used + len(lines[j].encode()) + 1 > most: return out
            out.add(j); used += len(lines[j].encode()) + 1
    return out

def mean(xs): return sum(xs) / len(xs) if xs else 0
def apart(rows, a, b, key="all"):
    """How much more often `a` has all of it than `b`, in points, with a range that holds it 95 times in 100. Whole lives are drawn again, as questions about one aren't independent."""
    by = collections.defaultdict(list)
    for r in rows: by[r["life"]].append(r[a][key] - r[b][key])
    lives, dice = list(by.values()), random.Random(5); draws = sorted(100 * mean([x for l in dice.choices(lives, k=len(lives)) for x in l]) for _ in range(4_000)); return [round(100 * mean([x for l in lives for x in l]), 1), round(draws[100], 1), round(draws[-101], 1)]

def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument("data", nargs="?"); p.add_argument("--fetch"); p.add_argument("--lives"); p.add_argument("--out"); o = p.parse_args()
    if o.fetch: return fetch(o.fetch)
    raw = pathlib.Path(o.data or p.error("which file?")).read_bytes(); assert hashlib.sha256(raw).hexdigest() == SUM, "another version of the data"; data = json.loads(raw)
    chosen = [int(n) for n in o.lives.split(",")] if o.lives else list(range(len(data))); out = {}
    with tempfile.TemporaryDirectory() as tmp:
        cases, lines = {}, {}
        for n in chosen: c, l = life(n, data[n]); cases[c["id"]], lines[c["id"]] = c, l; pathlib.Path(tmp, c["id"] + ".json").write_text(json.dumps(c))
        simple = {c: Simple(list(l.values())) for c, l in lines.items()}
        for name, rules in WAYS.items():
            # Nothing of the last talk is kept word for word, so what is seen was looked up.
            said = subprocess.run([ASK, *(f"{tmp}/{c}.json" for c in cases), "--system", name, "--text", "--rules", rules + ",keep=0"], capture_output=True, text=True, check=True).stdout.splitlines(); rows = []
            for a in map(json.loads, said):
                case, all = cases[a["case"]], list(lines[a["case"]].values()); probe = next(q for q in case["probes"] if q["id"] == a["probe"]); at = {d: i for i, d in enumerate(lines[a["case"]])}; text = plain(a["text"].replace("\n> ", " ")); need = [at[d] for d in probe["evidence"]]
                ours = {i for i, l in enumerate(all) if l in text}; most = sum(len(all[i].encode()) + 1 for i in ours); s = simple[a["case"]]; order = s.order(probe["ask"]); ways = {"ours": ours, "the newest": fill(reversed(range(len(all))), all, most), "BM25": fill(order, all, most), "BM25 with its neighbours": fill(order, all, most, 1)}
                rows.append({"life": a["case"], "kind": probe["kind"], "bytes": most, "request": a["requests"][0]["bytes"]} | {w: {"all": all_in(need, got), "part": mean([i in got for i in need])} for w, got in ways.items()})
            names = ["ours", "the newest", "BM25", "BM25 with its neighbours"]
            out[name] = {"questions": len(rows), "whole_lines_bytes": round(mean([r["bytes"] for r in rows])), "request_bytes": round(mean([r["request"] for r in rows])), "all_in_sight": {w: round(mean([r[w]["all"] for r in rows]), 4) for w in names}, "part_in_sight": {w: round(mean([r[w]["part"] for r in rows]), 4) for w in names},
                         "by_kind": {k: {"questions": sum(r["kind"] == k for r in rows)} | {w: round(mean([r[w]["all"] for r in rows if r["kind"] == k]), 4) for w in names} for k in KINDS.values()}, "more_than": {w: apart(rows, "ours", w) for w in names[1:]}}
            x = out[name]; print(f"{name}: {x['whole_lines_bytes']:,} bytes of whole lines, {x['questions']} questions\n" + "\n".join(f"  {w:28}{x['all_in_sight'][w]:6.1%} have all of it, {x['part_in_sight'][w]:6.1%} of the lines" + ("" if w == "ours" else f"   ours has {x['more_than'][w][0]:+} points ({x['more_than'][w][1]:+} to {x['more_than'][w][2]:+})") for w in names), flush=True)
    if o.out: pathlib.Path(o.out).write_text(json.dumps({"data": {"from": FROM, "sha256": SUM}, "lives": chosen, "ways": out}, indent=1) + "\n")
def all_in(need, got): return all(i in got for i in need)
if __name__ == "__main__": main()
