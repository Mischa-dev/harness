#!/usr/bin/env python3
"""Where the numbers of the front page and of the budget proposal come from: figures.py [--write] [--loose].

Every line of SAID is a piece of a document with a hole for each number, and what goes into the holes, taken from a recorded run.
It fails when a document says something else than its record, and when the front page has a number that nothing here accounts for.

--write   puts what the records say into the documents
--try     changes each of these numbers in turn, and fails if one of them isn't noticed
--loose   shows the numbers that are accounted for only by their word: what is no measurement, such as a version"""
import argparse, json, pathlib, re, sys

HERE = pathlib.Path(__file__).resolve().parent.parent

def read(name): return json.loads((HERE / name).read_text())

class Records:
    def __init__(self):
        gate = read("docs/gate.json"); self.gate = {r["name"]: r for r in gate["exact"] + (gate.get("timed") or [])} | {n: {"now": v} for n, v in gate["without_budget"].items()}
        # The sum of every program has no budget since 2 January 2027 (docs/budget-proposal.md), so a newer record may not carry it.
        if "installed_bytes" not in self.gate: self.gate["installed_bytes"] = {"since": None, "now": sum(v["now"] for n, v in self.gate.items() if n.endswith("_bytes") and n not in ("tiny_bytes", "library_bytes", "harness_desk_bytes", "first_request_bytes", "request_40_bytes") and not n.startswith("profile_"))}
        self.speed, self.scale, self.context = read("docs/speed.json")["numbers"]["now"], read("docs/scale-1000000.json"), read("docs/context-dev.json")
    def now(self, name): return self.gate[name]["now"]
    def mb(self, *names): return f"{sum(self.now(n) for n in names) / 1e6:.1f}"
    def sum(self, *names): return f"{sum(self.now(f'harness_{n}_bytes') for n in names):,.0f}"
    def took(self, name, at="median", by=1, digits=0): return f"{self.speed[name][at] / by:,.{digits}f}"

FIVE = ("harness_bytes", "broker_bytes", "chat_bytes", "harness_part_bytes", "harness_keep_bytes")
R = "README.md"; B = "docs/budget-proposal.md"
SAID = [
    (R, "it is small: {} MB on disk for the usual five programs and {} for all of them, {} MB of memory of its own while it waits", lambda r: [r.mb(*FIVE), r.mb("installed_bytes"), f"{r.now('rest_own_kb') / 1024:.1f}"]),
    (R, "| yes: {} MB, and {} ms from a message to the answer (99% under {}), in the test host |", lambda r: [f"{r.scale['growth'][-1]['anon_kb'] / 1024:.0f}", f"{r.scale['work']['reply_random_agent_ms']['p50']:.1f}", f"{r.scale['work']['reply_random_agent_ms']['p99']:.1f}"]),
    (R, "| {} ({} to {}) bytes: with so few it is lost in the noise. {} with a million |", lambda r: [*(r.took("bytes_for_each_more_agent", a).replace("-", "−") for a in ("median", "from", "to")), f"{r.scale['growth'][-1]['bytes_each']['anon']:.0f}"]),
    (R, "| {} MB of their own. **Missed** if shared pages count: {} MB.", lambda r: [r.took("idle_kb, one agent, own, with broker", by=1000, digits=1), r.took("idle_kb, one agent, with shared code, with broker", by=1000, digits=1)]),
    (R, "| **missed** since an agent keeps ten times as much of the last talk: {} ({} to {}) µs |\n| Searching", lambda r: [r.took("open_1100_turns_p50_us", a) for a in ("median", "from", "to")]),
    (R, "| {} and {} ms. For a word that is in every message {} ms |", lambda r: [r.took("search_10000_messages_p50_us", by=1000, digits=1), r.took("search_1000000_messages_p50_us", by=1000, digits=1), r.took("search_1000000_messages_common_words_p50_us", by=1000)]),
    (R, "**missed:** {} KB. It was {} |", lambda r: [f"{r.context['lives']['now']['mean_bytes'] / 1000:.1f}", f"{r.context['lives']['as before']['mean_bytes'] / 1000:.0f}"]),
    (R, "**missed:** {} KB, {} MB for `harness` and `broker`, and {} MB with every face, channel and tool. The page for everything is {} MB more |", lambda r: [f"{r.now('tiny_bytes') / 1000:.0f}", r.mb("harness_bytes", "broker_bytes"), r.mb("installed_bytes"), r.mb("harness_desk_bytes")]),
    (R, "**missed:** {} ({} to {}) ms |", lambda r: [r.took("start_ms", a, digits=1) for a in ("median", "from", "to")]),
    (R, "**missed:** {} ({} to {}) µs after 100 turns, with writes that must reach the disk, which this one confirms in 0.04 ms. {} without a disk |", lambda r: [*(r.took("loop_turn_later_p50_us", a) for a in ("median", "from", "to")), r.took("loop_turn_later_without_a_disk_p50_us")]),
    (B, "| {} | {} | 6,550,000 |", lambda r: [f"{r.gate['installed_bytes']['since']:,.0f}", f"{r.now('installed_bytes'):,.0f}"]),
    (B, "| **2. `harness-keep`** | | {} | 1,236,998 |", lambda r: [f"{r.now('harness_keep_bytes'):,.0f}"]),
    (B, "| `harness`, `broker` | {} | always |", lambda r: [f"{r.now('harness_bytes') + r.now('broker_bytes'):,.0f}"]),
    (B, "| `chat` | {} | while", lambda r: [f"{r.now('chat_bytes'):,.0f}"]),
    (B, "| `web`, `telegram`, `webhook` | {} | who", lambda r: [f"{sum(r.now(n) for n in ('web_bytes', 'telegram_bytes', 'webhook_bytes')):,.0f}"]),
    (B, "The seven that came since are {} bytes.", lambda r: [r.sum("keep", "shelf", "beside", "prove", "agent", "sign", "reach")]),
    (B, "| `harness-beside`, `harness-reach`, `harness-sign` | {} | who", lambda r: [r.sum("beside", "reach", "sign")]),
    (B, "`harness-agent`, `harness-prove` | {} | while", lambda r: [r.sum("part", "keep", "shelf", "agent", "prove")]),
    (B, "| `harness-beside` | {} | 500,000 as", lambda r: [r.sum("beside")]),
    *[(B, f"| `harness-{n}` | {{}} | {most} |", lambda r, n=n: [r.sum(n)]) for n, most in (("prove", "717,000"), ("agent", "912,000"), ("sign", "725,000"), ("reach", "513,000"))],
]
# What the front page says that is no measurement. In its table of aims only the last column is one.
NONE = re.compile(r"127\.0\.0\.1:11434|0\.1\.0|x86[-_]64|ARM64|SHA256SUMS|Ubuntu 24\.04|22:00-08:00|AGENTS=1000000|QUICK=1|row of 32 bytes|4 cores at 2\.1 GHz|^  [123]  .*$", re.M)

def hole(text): return re.compile(r"(\S+?)".join(re.escape(p) for p in text.split("{}")))

def try_it():
    """Each number that is accounted for is changed in turn, and so is each word of the front page that has a digit. All must be noticed."""
    import contextlib, io
    here = {d: (HERE / d).read_text() for d in {d for d, _, _ in SAID}}; missed = tried = 0; r = Records()
    for doc, says, takes in SAID:
        m = hole(says).search(here[doc])
        for g in range(1, says.count("{}") + 1):
            at = next(i for i in range(m.start(g), m.end(g)) if here[doc][i].isdigit()); new = str((int(here[doc][at]) + 1) % 10); tried += 1
            with contextlib.redirect_stdout(io.StringIO()): bad = check(r, {**here, doc: here[doc][:at] + new + here[doc][at + 1:]})
            if not bad: missed += 1; print("not noticed:", doc, says, g)
    for more in ("It takes 3 ms.", "| x | 1 | 7.5 MB |", "Twice as fast: 0.2 s"):
        tried += 1
        with contextlib.redirect_stdout(io.StringIO()): bad = check(r, {**here, R: here[R] + "\n" + more + "\n"})
        if not bad: missed += 1; print("not noticed:", more)
    print(f"{tried} wrong numbers, {missed} not noticed"); return bool(missed)

def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); a.add_argument("--write", action="store_true"); a.add_argument("--loose", action="store_true"); a.add_argument("--try", dest="tries", action="store_true"); o = a.parse_args()
    return try_it() if o.tries else check(Records(), {}, o.write, o.loose)

def check(r, texts, write=False, loose=False):
    wrong, seen = 0, {}
    for doc, says, takes in SAID:
        text = texts.setdefault(doc, (HERE / doc).read_text()); want = says.format(*takes(r)); found = hole(says).findall(text)
        if len(found) != 1: wrong += 1; print(f"{doc} should say this once, and has it {len(found)} times: {want}"); continue
        m = hole(says).search(text); seen.setdefault(doc, []).append(want)
        if m[0] == want: continue
        if write: texts[doc] = text[:m.start()] + want + text[m.end():]; print(f"{doc}: {want}")
        else: wrong += 1; print(f"{doc} says\n  {m[0]}\nand the record\n  {want}")
    if write: [(HERE / d).write_text(t) for d, t in texts.items()]
    front = texts[R]
    front = re.sub(r"\]\([^)]*\)", "]", front); table = front.index("| | Aim | Measured |"); end = front.index("\n\n", table)
    front = front[:table] + re.sub(r"^\|[^|\n]*\|[^|\n]*\|", "|", front[table:end], flags=re.M) + front[end:]
    for w in seen.get(R, []): front = front.replace(w.split("\n")[0].lstrip("| "), "")
    if loose: print("\n".join(m[0] for m in NONE.finditer(front)))
    for line in NONE.sub("", front).splitlines():
        for number in re.findall(r"(?<![\w.])\d[\d.,]*(?!\w)", line): wrong += 1; print(f"{R} says {number}, and nothing here knows where that is from: {line.strip()[:120]}")
    print(f"{len(SAID)} places, {sum(s.count('{}') for _, s, _ in SAID)} numbers, {wrong} wrong"); return bool(wrong)

if __name__ == "__main__": sys.exit(main())
