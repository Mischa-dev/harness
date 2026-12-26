"""How the app with everything in it feels: until it can be used, from a key to the screen, scrolling through a long life, and what it costs while nobody does anything.
`python3 tools/desk.py [TURNS] [TIMES]`, 1000 and 10 if not said. It needs Playwright. The model is a rule on this machine.
What it should be was written down before the first run, in LIMITS. A miss is shown and makes the exit code 1."""
import json, os, re, statistics, subprocess, sys, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "full"))
from pretend import Home, say, slowly
from desk import Desk

LIMITS = {   # 95 of 100 have to be below it.
    "first_ms": (500, "from asking for the page until the conversation is there and can be written in"),
    "again_ms": (150, "from a click on Work until it is there"),
    "key_ms": (50, "from a key to the next picture, with the long conversation above"),
    "sent_ms": (100, "from Enter until what was said stands there"),
    "frame_ms": (34, "between two pictures while it scrolls"),
    "earlier_ms": (200, "to put 60 more things above"),
    "desk_own_kb": (4096, "memory of the program itself, nobody else's"),
    "desk_idle_ms": (0, "processor in 10 s while the page is open and nothing happens"),
    "page_idle_asks": (0, "requests of the page in these 10 s"),
}

def brain(a):
    if "slowly" in (a.all[-300:] if isinstance(a.all, str) else ""): return slowly(*[f"word{i} " for i in range(40)], pause=0.01)
    n = len(a.body["messages"])
    return say(f"**Number {n}.** The rent is due on the 1st.\n\n| Bill | Due |\n| --- | --- |\n| water | the {n % 28 + 1}th |\n\n- one thing\n- and `another`\n")

def cpu(pid): f = open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split(); return (int(f[11]) + int(f[12])) * 1000 // os.sysconf("SC_CLK_TCK")
def own(pid): return int(re.search(r"^Anonymous:\s+(\d+)", open(f"/proc/{pid}/smaps_rollup").read(), re.M)[1])

def main():
    n = [int(a) for a in sys.argv[1:] if a.isdigit()]; turns, times = (n + [1000, 10][len(n):])[:2]
    h = Home(brain, agent=""); c = h.start(); out = {}
    try:
        t = time.time()
        for i in range(turns): c.ask(f"What about bill {i}, and when is it due?")
        print(f"{turns} turns made in {time.time() - t:.0f} s, load {os.getloadavg()[0]:.1f}", flush=True)
        for _ in range(times):
            w = Desk(h)
            try:
                node = subprocess.Popen(["node", os.path.join(os.path.dirname(__file__), "desk.js"), w.url], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
                for line in node.stdout:
                    if line.startswith("PLEASE rest"):
                        before = cpu(w.p.pid); time.sleep(10); out.setdefault("desk_idle_ms", []).append(cpu(w.p.pid) - before)
                        out.setdefault("desk_own_kb", []).append(own(w.p.pid)); node.stdin.write("ok\n"); node.stdin.flush()
                    elif line.startswith("{"):
                        for k, v in json.loads(line).items(): out.setdefault(k, []).extend(v)
                    else: print(line, end="")
                assert node.wait() == 0
            finally: w.close()
    finally: c.close(); h.stop(); h.close()
    wrong = 0
    for k, (most, what) in LIMITS.items():
        v = sorted(out[k]); p95 = v[min(len(v) - 1, int(len(v) * .95))]; wrong += p95 > most
        print(f"{'  ' if p95 <= most else '! '}{k:16}{statistics.median(v):9.1f}{p95:9.1f}{v[-1]:9.1f}  of {len(v):<5} most {most:<6} {what}")
    if "--json" in sys.argv: json.dump({"turns": turns, "times": times, "load": os.getloadavg(), "found": out}, open(sys.argv[sys.argv.index("--json") + 1], "w"))
    return wrong > 0

if __name__ == "__main__": sys.exit(main())
