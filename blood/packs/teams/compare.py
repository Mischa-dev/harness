#!/usr/bin/env python3
"""When is a crew worth it, and when does one agent do as well? The same work, laid out in three ways, and judged by tests that no agent sees.

    compare.py                       with a pretend model that knows every answer: free, about a minute
    compare.py --slip 0.3            the same, but it gets three of ten pieces wrong at first
    compare.py --web MODEL --price IN,CACHED,OUT --most DOLLARS --raw FILE [--seeds 1-12]
                                     with a real one. The key is in OPENAI_API_KEY. Never run so far: PLAN.md says what it would decide

The work is six small functions, each with its own page of what it has to do. How they hang together is what differs:

    apart    each in a file of its own, and none needs another
    chain    each takes what the one before it gives, so its page says "as `f2` does, and then …"
    same     none needs another, but all are in one file
    long     as `apart`, but each page is 30 KB, and what counts stands somewhere in it

    one      one job for one agent
    again    the same, and then a second agent that looks at all of it once more
    crew     a job for each function and one that puts it together, held to all their checks

What is counted: functions that are right, requests, tokens, dollars, seconds, how many requests had to come one after another, and how often
somebody waited because another had the same file. With a pretend model the first of these says nothing about crews, and the others only what
the arrangement itself costs."""
import argparse, json, os, random, re, statistics, subprocess, sys, tempfile, textwrap, time
HERE = os.path.dirname(os.path.abspath(__file__)); BLOOD = os.path.dirname(os.path.dirname(HERE)); sys.dont_write_bytecode = True; sys.path[:0] = [HERE, HERE + "/tests"]
SHAPES, WAYS, N = ("apart", "chain", "same", "long"), ("one", "again", "crew"), 6

# What each function does, in words and in code. A page has three of these, drawn by seed.
STEPS = [("drop every number below {a}", "v = [x for x in v if x >= {a}]"), ("multiply every number by {b}", "v = [x * {b} for x in v]"), ("keep only every second number, starting with the first", "v = v[::2]"),
         ("add {a} to every number", "v = [x + {a} for x in v]"), ("turn the order around", "v = v[::-1]"), ("take from each number the one before it, and leave out the first", "v = [y - x for x, y in zip(v, v[1:])]"),
         ("replace each number by what is left when it is divided by {c}", "v = [x % {c} for x in v]"), ("sort them, the largest first", "v = sorted(v, reverse=True)"), ("put the sum of all at the end", "v = v + [sum(v)]")]

def work(shape, seed):
    """The pages, the right code, tests that the agents may run, and tests that they never see."""
    r = random.Random(f"{shape} {seed}"); pages, code, names = {}, {}, [f"f{i}" for i in range(1, N + 1)]
    for i, f in enumerate(names):
        steps = [tuple(t.format(a=r.randint(2, 9), b=r.randint(2, 5), c=r.randint(3, 11)) for t in s) for s in r.sample(STEPS, 3)]; first = f"does what `{names[i - 1]}` does, and then:" if shape == "chain" and i else "takes a list of whole numbers and gives a new list:"
        page = f"`{f}(v)` {first}\n" + "".join(f"{n}. {w}.\n" for n, (w, _) in enumerate(steps, 1)) + "The list that came in stays as it was.\n"
        if shape == "long":
            filler = [f"Note {k}: {r.choice(['the form', 'the office', 'a former version', 'the week plan'])} {r.choice(['was changed', 'is kept', 'is not used', 'comes later'])} because of {r.choice(['the move', 'the audit', 'a wish of Mara', 'the season'])}, which has nothing to do with the code." for k in range(300)]; filler.insert(r.randint(30, 270), page); page = "\n".join(filler)
        pages[f"spec/{f}.md"] = page; pre = f"    v = {names[i - 1]}(v)\n" if shape == "chain" and i else ""
        code[f] = (f"from {names[i - 1]} import {names[i - 1]}\n\n" if pre and shape != "same" else "") + f"def {f}(v):\n{pre}" + "".join(f"    {c}\n" for _, c in steps) + "    return v\n"
    room = {}; exec("\n".join(re.sub(r"(?m)^from .*\n", "", code[f]) for f in names), room); of = lambda f: "all" if shape == "same" else f
    cases = lambda n: [[r.randint(-20, 40) for _ in range(r.randint(3, 9))] for _ in range(n)]
    def test(f, n): return f"import sys\nsys.dont_write_bytecode = True\nsys.path.insert(0, '.')\nfrom {of(f)} import {f}\nfor v, out in {[(c, room[f](list(c))) for c in cases(n)]}:\n    was = list(v)\n    assert {f}(v) == out and v == was, (v, {f}(v), out)\n"
    # What the agents may run has two cases, and what decides has forty others.
    return pages, code, {f"check/{f}.py": test(f, 2) for f in names}, {f: test(f, 40) for f in names}, of

def crew(way, of, names):
    """The crew file for a way, as an owner would write it."""
    must = lambda f: f"  must {f} run python3 check/{f}.py\n"; asks = lambda f: f"Write the function {f} in {of(f)}.py. spec/{f}.md says what it does, and python3 check/{f}.py tries it."
    if way != "crew":
        whole = "job all\n  by one\n" + "".join(map(must, names)) + "  say\n" + "".join(f"    {asks(f)}\n" for f in names)
        return whole + ("job again\n  by two\n  after all\n  must all before\n  say\n    Somebody wrote f1 to f6. Look at each once more against its page in spec/, and repair what isn't right.\n" if way == "again" else "")
    return "".join(f"job {f}\n  by one\n  changes {of(f)}.py\n{AFTER.get(f, '')}{must(f)}  say {asks(f)}\n" for f in names) + f"job whole\n  by two\n  after {' '.join(names)}\n  must all before\n  say f1 to f6 are written. Look whether they work together, with the programs in check/, and repair what doesn't.\n"
AFTER = {}

class Knows:
    """A pretend model that does the work as a good one would, in as few requests as it takes, and slips if it is told to."""
    def __init__(self, shape, code, of, slip, seed): self.shape, self.code, self.of, self.slip, self.dice, self.slipped = shape, code, of, slip, random.Random(seed), {}
    def __call__(self, a):
        from pretend import call, say
        from test import asked
        text = asked(a); mine = re.findall(r"Write the function (f\d) in", text); after = a.messages[max(i for i, m in enumerate(a.messages) if m["role"] == "user"):]; did = [m for m in after if m["role"] == "tool"]
        if not mine: return call("run", program="python3", args=["-c", f"import runpy; [runpy.run_path(f'check/f{{i}}.py') for i in range(1, {N + 1})]"]) if not did else say("I tried all of them, and they hold.")
        if len(did) < len(mine): return call("look", path=f"spec/{mine[len(did)]}.md")
        left = mine[(len(did) - len(mine)):]
        # Sent back by the harness it does again what didn't hold.
        if "doesn't hold" in str(a.messages[-1]) or "failed" in str(a.messages[-1].get("content"))[:4000] and a.messages[-1]["role"] == "user": left = mine; did = []
        if not left: return say("Written: " + ", ".join(mine))
        f = left[0]; right = self.code[f]; key = (f, self.slipped.setdefault(f, 0)); wrong = key[1] == 0 and random.Random(f"{f} {self.dice.random()}").random() < self.slip; self.slipped[f] += 1
        body = right.replace("return v", "return v[1:]") if wrong else right
        if self.of(f) != "all": return call("write", path=self.of(f) + ".py", text=body)
        return call("run", program="python3", args=["-c", f"import re, sys\ntry: t = open('all.py').read()\nexcept OSError: t = ''\nt = re.sub(r'(?ms)^def {f}\\(.*?(?=^def |\\Z)', '', t)\nopen('all.py', 'w').write(t + sys.argv[1])", re.sub(r"(?m)^from .*\n\n", "", body)])

def measure(shape, way, seed, o, paid=None):
    """One run, and what is counted of it."""
    import runner, test as t
    pages, code, public, secret, of = work(shape, seed); names = list(code); AFTER.clear()
    if shape == "chain": AFTER.update({f: f"  after {names[i - 1]}\n" for i, f in enumerate(names) if i})
    team = t.Team(people=("one", "two"), start=False, more="" if not paid else f"daily_limit {o.each}\n")
    try:
        if paid: paid.put(team)
        else: brain = Knows(shape, code, of, o.slip, seed); team.agent = brain
        for path, text in {**pages, **public}.items(): os.makedirs(os.path.dirname(f"{team.files}/{path}"), exist_ok=True); open(f"{team.files}/{path}", "w").write(text)
        team.setup(); team.crews({"work": crew(way, of, names)}); team.c = team.h.start(); team.carry(); began = time.time(); team.teams("start", "work"); b = team.board(); waited = set(); files = runner.files_of(team.h.path); end = began + o.minutes * 60
        while time.time() < end:
            jobs = b.jobs(1)
            if all(j["state"] in ("done", "failed", "unclear", "dropped") or b.standing(j).startswith("stuck") for j in jobs): break
            # Ready, with an agent free, and still not begun, because somebody has the same file.
            if sum(j["state"] == "works" for j in jobs) in (1, 2, 3): can = {j["id"] for j in b.ready(4, files)}; waited |= {j["id"] for j in jobs if b.standing(j) == "ready"} - can
            time.sleep(0.05)
        seconds = time.time() - began; past = {j["id"]: b.past(j["id"]) for j in jobs}; span = {n: (p[1]["at"], p[-1]["at"]) for n, p in past.items() if len(p) > 1}
        right = sum(judged(team.files, secret[f]) for f in names)
        calls = {j["id"]: 0 for j in jobs}; asked = team.h.provider.asked if not paid else []
        for a in asked:
            if t.jobs(a): calls[t.jobs(a)] += 1
        rows = usage(team, jobs); out = {"shape": shape, "way": way, "seed": seed, "right": right, "of": N, "whole": all(j["state"] == "done" for j in jobs), "tries": sum(j["try"] for j in jobs), "waited": len(waited), "seconds": round(seconds, 2),
              "requests": sum(r["calls"] for r in rows), "input": sum(r["input"] + r["cache_read"] + r["cache_write"] for r in rows), "output": sum(r["output"] for r in rows), "dollars": round(sum(r["cost"] for r in rows) / 1e6, 6), "at_once": most(span), "in_a_row": longest(span, calls)}
        b.close(); return out
    finally: team.close()

def judged(folder, test):
    """By a test that no agent saw, in a process that sees nothing of the harness."""
    with tempfile.TemporaryDirectory() as d:
        open(d + "/judge.py", "w").write(test)
        # The code is a model's, so it runs where the agents' own programs run.
        out = subprocess.run(["bwrap", "--ro-bind", "/usr", "/usr", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64", "--symlink", "usr/bin", "/bin", "--ro-bind-try", "/etc/ld.so.cache", "/etc/ld.so.cache", "--ro-bind", os.path.dirname(os.path.dirname(os.path.realpath(sys.executable))), os.path.dirname(os.path.dirname(os.path.realpath(sys.executable))),
                              "--ro-bind", folder, "/work", "--ro-bind", d, "/judge", "--unshare-all", "--die-with-parent", "--chdir", "/work", os.path.realpath(sys.executable), "/judge/judge.py"], capture_output=True, timeout=30); return out.returncode == 0

def usage(team, jobs):
    """What each life cost. `harness usage` for all leaves out lives with a name such as one:j1-1, so they are asked one by one."""
    out = []
    for n in {f"{x['life'].rsplit('-', 1)[0]}-{k}" for x in jobs if x["life"] for k in range(1, x["try"] + 1)}: team.c.send(show="usage", of=n, id=n); out += team.c.until("rows")["rows"]
    return out
def most(span): return max((sum(a <= x < b for a, b in span.values()) for x, _ in span.values()), default=0)
def longest(span, calls):
    """The most requests that came one after another: the longest way through jobs of which each began when another was over."""
    best = {}
    for n in sorted(span, key=lambda n: span[n][0]): best[n] = calls[n] + max((best[m] for m in best if span[m][1] <= span[n][0]), default=0)
    return max(best.values(), default=0)

class Paid:
    """The real model behind a meter that stops at `--most`, as in evals/live.py."""
    def __init__(self, o):
        sys.path[:0] = [BLOOD + "/evals", BLOOD + "/iq"]; import forward, life, pathlib
        self.o, self.price, self.life = o, forward.prices(o.price, "https://api.openai.com"), life
        self.model = forward.Forward("https://api.openai.com/v1/responses", forward.Purse(o.most, self.price, pathlib.Path(o.raw + ".spent")), waits=(), model=o.web)
    def put(self, team):
        meter = self.life.Meter(self.model, self.price, 400); team.h.provider.close(); port = team.h.provider.port; meter.asked, meter.trouble = [], ""; team.h.provider = meter
        rates = dict(zip(("input", "cache_read", "output"), self.price)); at = lambda t: re.sub(r"(?m)^( *)(input|output|cache_read) .*\n", "", t.replace("pretend", self.o.web).replace("format openai", "format responses").replace("/chat/completions", "/responses")).rstrip() + "\n" + "".join(f"  {k} {v}\n" for k, v in rates.items()) + '  send reasoning {"effort": "low"}\n'
        team.h.edit("settings", at); team.h.edit("broker.settings", lambda t: t.replace(f":{port}", f":{meter.port}"))

def table(rows):
    print("| | | right | requests | one after another | at once | waited | tokens in | out |" + (" dollars | seconds |" if any(r["dollars"] for r in rows) else "") + "\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |" + (" --- | --- |" if any(r["dollars"] for r in rows) else ""))
    for s in SHAPES:
        for w in WAYS:
            these = [r for r in rows if (r["shape"], r["way"]) == (s, w)]
            if these: mean = lambda k: statistics.mean(r[k] for r in these); print(f"| {s} | {w} | {sum(r['right'] for r in these)} of {sum(r['of'] for r in these)} | {mean('requests'):.1f} | {mean('in_a_row'):.1f} | {mean('at_once'):.1f} | {mean('waited'):.1f} | {mean('input'):,.0f} | {mean('output'):,.0f} |" + (f" {mean('dollars'):.4f} | {mean('seconds'):.0f} |" if any(r["dollars"] for r in rows) else ""), flush=True)

def decide(rows):
    """What PLAN.md wrote down before: a crew for a shape only if it is clearly better, or as good and much faster, against the second look for the same money."""
    for s in SHAPES:
        pair = {(r["way"], r["seed"]): r for r in rows if r["shape"] == s}; seeds = sorted({k for _, k in pair if all((w, k) in pair for w in WAYS)})
        if not seeds: continue
        diff = [(pair["crew", k]["right"] - pair["again", k]["right"]) / N for k in seeds]; r = random.Random(1); drawn = sorted(statistics.mean(r.choices(diff, k=len(diff))) for _ in range(4000)); low, high = drawn[100], drawn[3899]
        ratio = lambda k: sum(pair["crew", x][k] for x in seeds) / max(1e-9, sum(pair["again", x][k] for x in seeds)); cost, fast = ratio("dollars"), ratio("seconds"); said = "a crew" if statistics.mean(diff) >= 0.10 and low > 0 and cost <= 1.5 else "a crew, for time" if low > -0.05 and fast <= 0.5 and cost <= 1.5 else "one agent"
        print(f"{s}: {100 * statistics.mean(diff):+.1f} points for the crew ({100 * low:+.1f} to {100 * high:+.1f}) at {cost:.2f} times the money and {fast:.2f} times the time: {said}")

if __name__ == "__main__":
    p = argparse.ArgumentParser(); p.add_argument("--slip", type=float, default=0); p.add_argument("--seeds", default="1-1"); p.add_argument("--shapes", default=",".join(SHAPES)); p.add_argument("--ways", default=",".join(WAYS)); p.add_argument("--minutes", type=float, default=10)
    p.add_argument("--web"); p.add_argument("--price"); p.add_argument("--most", type=float); p.add_argument("--raw"); p.add_argument("--each", type=float, default=0.25); o = p.parse_args()
    if o.web and not (o.price and o.most and o.raw): sys.exit("a paid model needs --price, --most and --raw")
    a, _, b = o.seeds.partition("-"); seeds = range(int(a), int(b or a) + 1); paid = Paid(o) if o.web else None; plan = [(s, w, k) for k in seeds for s in o.shapes.split(",") for w in o.ways.split(",")]; random.Random(4).shuffle(plan) if paid else None; rows = []
    for s, w, k in plan:
        rows.append(measure(s, w, k, o, paid))
        if o.raw: open(o.raw, "a").write(json.dumps(rows[-1]) + "\n")
    table(rows)
    if paid: decide(rows)
