"""What each adapter costs while nobody writes: processes, memory, and how often something wakes up. Against a stand-in, so what
other people say in the same places isn't in it.

    python3 packs/communication/measure.py [SECONDS]
"""
import json, os, sys, time
import test
from e2e import say

def tree(pid): return [pid] + [q for c in test.children(pid) for q in tree(c)]
def memory(pid): return {l.split(":")[0]: int(l.split()[1]) for l in open(f"/proc/{pid}/smaps_rollup") if ":" in l and l.split()[1].isdigit()}
def wakes(pid): return sum(int(l.split()[1]) for t in os.listdir(f"/proc/{pid}/task") for l in open(f"/proc/{pid}/task/{t}/status") if l.startswith("voluntary"))
def cpu(pid): return sum(int(x) for x in open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split()[11:13]) * 10

seconds = int(sys.argv[1]) if len(sys.argv) > 1 else 120
for kind in test.KITS:
    k = kind(lambda a: say("fine"), test.PEOPLE)
    try:
        k.home.start(); k.start().up(); k.writes(test.OWNER, "hi"); k.hears("fine"); time.sleep(15)
        all_ = tree(k.p.pid); before = {p: (wakes(p), cpu(p)) for p in all_}; asked = len(k.world.asked); time.sleep(seconds)
        print(json.dumps({"adapter": k.name, "processes": len(all_), "threads": sum(len(os.listdir(f"/proc/{p}/task")) for p in all_), "own memory in MB": [round((memory(p)["Private_Dirty"] + memory(p)["Private_Clean"]) / 1024, 1) for p in all_], "rss in MB": [round(memory(p)["Rss"] / 1024, 1) for p in all_],
                          "wakeups a minute": [round((wakes(p) - before[p][0]) * 60 / seconds, 1) for p in all_], "cpu ms a minute": [round((cpu(p) - before[p][1]) * 60 / seconds) for p in all_], "requests a minute": round((len(k.world.asked) - asked) * 60 / seconds, 1)}), flush=True)
    finally: k.close()
