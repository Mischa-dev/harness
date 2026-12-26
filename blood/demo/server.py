#!/usr/bin/env python3
"""A server without a screen, with three agents that share one part: server.py. Everything is real but the model, which is a few rules.

Each has a budget, a folder and plans of its own. A part of one of them breaks in three ways, one budget runs out, the whole
is killed, and each time the others go on. It ends with 1 if anything isn't as it says, and takes about a minute."""
import json, os, pathlib, sys, time
HERE = pathlib.Path(__file__).resolve().parent.parent
os.environ.setdefault("HARNESS_BIN", str(HERE / "bin/small")); sys.path.insert(0, str(HERE / "full"))
from pretend import *

TALLY = '''part({ about: "Counts what an agent asks it to" });
tool("count", "Counts one more.", {}, (_, host) => { const n = (host.get("n") || 0) + 1; host.set("n", n); return n });'''
BROKEN = '''part({ about: "Breaks in the way that it is told" });
tool("odd", "Does something odd.", { how: "string" }, ({ how }) => { if (how === "fails") throw new Error("no such thing"); if (how === "never ends") for (;;) {} ; const all = []; for (;;) all.push("x".repeat(1e6)) });'''

wrong = []
def show(what, how, fine):
    print(f"{'  ' if fine else '! '}{what:72}{how}", flush=True)
    if not fine: wrong.append(what)

def last(asked): return text(asked.messages[-1])

def brain(asked):
    """Does what its owner says, and tells what came of it."""
    if asked.messages[-1]["role"] == "tool": return say("It said: " + last(asked)[:300])
    said = next(text(m) for m in reversed(asked.messages) if m["role"] == "user")
    if "count" in said: return call("count")
    if "odd:" in said: return call("odd", how=said.split("odd:")[1].strip().split("\n")[0])
    if "look at" in said: return call("look", path=said.split("look at")[1].strip().split("\n")[0])
    return say("Fine.")

def of(h, what, name):
    c = Client(h.path + "/harness.sock"); c.send(show=what, of=name); out = c.until("shown"); c.close(); return out

def main():
    h = Home(brain)
    def ask(name, words, **more):
        # What it was still saying before this was heard answers something else.
        c = Client(h.path + "/harness.sock"); c.s.settimeout(40); key = f"mine {time.time_ns()}"; c.send(new=name); c.send(to=name, say=words, key=key)
        try:
            while c.until("heard")["key"] != key: pass
            return c.until("said")["said"]
        finally: c.close()
    try:
        for name, limit in (("ada", "5"), ("bea", "2"), ("cyd", "0.13")):
            if name != "ada": out = h.run("new", name); assert out.returncode == 0, out.stderr
            h.edit(f"agents/{name}/settings", lambda t: t + ("" if "gather" in t else "gather 0\n") + f"daily_limit {limit}\n")
            pathlib.Path(h.path, "agents", name, "files").mkdir(exist_ok=True); pathlib.Path(h.path, "agents", name, "files/own.txt").write_text(f"only for {name}\n")
        for file, source, names in (("tally.js", TALLY, ("ada", "bea", "cyd")), ("odd.js", BROKEN, ("bea",))):
            path = h.path + "/../" + file; open(path, "w").write(source)
            for i, name in enumerate(names):
                out = h.run("part", "add", *([path] if i == 0 else [file[:-3]]), name, stdin="yes\n"); assert out.returncode == 0, out.stdout + out.stderr
        h.start().close()

        print("Three agents in one process, with one part for all of them:")
        ask("ada", "count"); ask("ada", "count"); ada, bea = ask("ada", "count"), ask("bea", "count")
        show("the part counts for each of them alone", f"ada {ada.split()[-1]}, bea {bea.split()[-1]}", ada.endswith("3") and bea.endswith("1"))
        other = ask("ada", f"look at {h.path}/agents/bea/files/own.txt"); mine = ask("ada", "look at own.txt")
        show("ada sees her own files and not bea's", "refused" if "only for bea" not in other else "she saw them", "only for bea" not in other and "only for ada" in mine)

        print("\nEach has plans of its own:")
        c = Client(h.path + "/harness.sock")
        for name, key, how in (("ada", "tea", dict(in_minutes=1)), ("bea", "rent", dict(repeat="0 9 1 * *")), ("cyd", "plants", dict(in_minutes=1, paused=True))):
            c.send(change="plan", of=name, key=key, text=f"{key} is due", **how); c.until("changed")
        c.close(); planned = time.time()
        plans = {n: [(d["key"], d["paused"]) for d in of(h, "reminders", n)["due"]] for n in ("ada", "bea", "cyd")}
        show("in a minute, each month, and one that is paused", json.dumps(plans).replace('"', ""), plans == {"ada": [["tea", False]], "bea": [["rent", False]], "cyd": [["plants", True]]} or plans == {"ada": [("tea", False)], "bea": [("rent", False)], "cyd": [("plants", True)]})

        print("\nA part of bea's breaks, and nobody else notices:")
        for how, words in (("fails", "it fails"), ("never ends", "it never ends"), ("eats memory", "it takes all the memory it can get")):
            c = Client(h.path + "/harness.sock"); c.s.settimeout(60); c.send(new="bea"); c.send(to="bea", say=f"odd: {how}")
            time.sleep(0.3); t = time.time(); fine = ask("ada", "count"); took = time.time() - t
            said = c.until("said")["said"]; c.close()
            show(words, f"ada was answered in {took:.1f} s. bea: {said[9:].splitlines()[0][:110]}", "It said:" in fine and took < 5 and "It said:" in said)
        again = ask("bea", "count"); show("bea goes on too, with the part that all share", again.split()[-1], again.endswith("2"))

        print("\nOne budget runs out:")
        c = Client(h.path + "/harness.sock"); c.send(new="cyd"); stopped = ""
        for i in range(60):
            c.send(to="cyd", say="count")
            while True:
                line = json.loads(c.f.readline())
                if "paused" in line: stopped = line["paused"]; break
                if "resting" in line: break
            if stopped: break
        c.close(); rows = {n: sum(r["cost"] for r in of(h, "usage", n)["rows"]) / 1e6 for n in ("ada", "bea", "cyd")}
        show("cyd stops before 13 cents could be passed", f"{stopped}: ${rows['cyd']:.4f}, and one call may cost up to $0.11", bool(stopped) and rows["cyd"] <= 0.13)
        show("ada and bea have their own", f"${rows['ada']:.4f} and ${rows['bea']:.4f}", "It said:" in ask("ada", "count") and "It said:" in ask("bea", "count"))

        print("\nIt is killed and started again:")
        counted = int(ask("ada", "count").split()[-1]); h.kill(); h.start().close()
        now = int(ask("ada", "count").split()[-1]); show("ada goes on where she was", f"{counted}, then {now}", now == counted + 1)
        kept = {n: [d["key"] for d in of(h, "reminders", n)["due"]] for n in ("bea", "cyd")}; show("so do the plans", json.dumps(kept).replace('"', ""), kept == {"bea": ["rent"], "cyd": ["plants"]})
        still = next(a for a in of(h, "agents", "")["agents"] if a["name"] == "cyd")["paused"]; show("and a budget that ran out is still out", still, bool(still))
        heard = []
        while time.time() < planned + 75 and not heard: time.sleep(1); heard = [t for t in of(h, "life", "ada")["things"] if "time for tea" in t["text"]]
        show("what ada had planned came, and only to her", f"{time.time() - planned:.0f} s after it was planned", bool(heard) and not any("it was time for" in t["text"] for n in ("bea", "cyd") for t in of(h, "life", n)["things"]))
        out = h.run("part", "off", "tally", "bea"); assert out.returncode == 0, out.stderr + out.stdout
        gone = ask("bea", "count"); show("the part is off for bea, and ada still has it", "bea: " + gone[:60], "It said:" in ask("ada", "count") and not gone.endswith("3"))
        rss = int(next(l for l in open(f"/proc/{h.host.pid}/status") if l.startswith("VmRSS")).split()[1]); print(f"\nAll of it is one process with {rss / 1024:.1f} MB.")
    finally: h.close()
    print("\n" + (f"{len(wrong)} aren't as they should be: " + ", ".join(wrong) if wrong else "All as it should be.")); return bool(wrong)

if __name__ == "__main__": sys.exit(main())
