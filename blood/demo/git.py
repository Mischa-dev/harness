#!/usr/bin/env python3
"""An agent out of a Git repository, as somebody meets it who has never seen it: git.py [--say]

They look at it, choose a model of their own for it, let it work, get a new version that wants more than they like to give, say no to
that, and go back. What it knows about them stays all the time. The model is a few rules on this machine, and all else is real.
It ends with 1 if anything isn't as it says. --say prints what the programs answer."""
import os, pathlib, re, shutil, subprocess, sys
HERE = pathlib.Path(__file__).resolve().parent.parent
os.environ.setdefault("HARNESS_BIN", str(HERE / "bin/small")); sys.path.insert(0, str(HERE / "full"))
from pretend import *

wrong = []
def show(what, how, fine):
    print(f"{'  ' if fine else '! '}{what:76}{how}", flush=True)
    if not fine: wrong.append(what)

def brain(asked):
    said = next(text(m) for m in reversed(asked.messages) if m["role"] == "user")
    if asked.messages[-1]["role"] == "tool": return say("Noted.")
    if "remember" in said: return call("remember", key="field", text="reads about glaciers")
    return say("You read about glaciers." if "glaciers" in asked.all else "I don't know you yet.")

h = Home(brain); top = pathlib.Path(h.path).parent; repo = top / "repo"; h.env["GIT_CONFIG_GLOBAL"] = "/dev/null"
def git(*args): return subprocess.run(["git", "-C", str(repo), "-c", "user.name=Author", "-c", "user.email=author@localhost", *args], check=True, capture_output=True, text=True).stdout.strip()
def harness(*args, ok=True):
    out = h.run(*args); all_ = out.stdout + out.stderr
    if "--say" in sys.argv: print(f"\n$ harness {' '.join(args)}\n" + re.sub("(?m)^", "    ", all_.rstrip()) + "\n")
    if ok and out.returncode: wrong.append(" ".join(args)); print(f"! harness {' '.join(args)}: {all_}")
    return all_
def came(): return "\n".join(l for l in (pathlib.Path(h.path) / "agents/news/from").read_text().splitlines() if not l.startswith("came "))   # What it has. `came without` is what it hasn't.

try:
    shutil.copytree(HERE / "examples/agents", repo); git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "One"); git("tag", "v1"); address = f"file://{repo}//news"
    print("Somebody else's repository, version 1")
    plan = harness("agent", "plan", f"{address} at v1")
    show("the plan says what it asks for, and what it can cost", "a part, a time to wake", "part shelf" in plan and "every papers" in plan and "$2" in plan)
    show("looking at it changes nothing", "no agent, no request", "news" not in os.listdir(h.path + "/agents") and not h.provider.asked)
    number = re.search(r"--agree ([\w-]+)", harness("agent", "install", f"{address} at v1", "--give", "part shelf", ok=False))
    harness("agent", "install", f"{address} at v1", "--give", "part shelf", *(["--agree", number[1]] if number else []))
    show("it has the part that they gave it, and not the time that they didn't", "", "part shelf" in came() and "every papers" not in came())

    if "--say" in sys.argv: print(came())
    print("Their own model, and a first talk")
    harness("model", "add", "mine", "pretend-local", "1", "2"); harness("model", "use", "mine", "news")
    harness("ask", "news", "Please remember that I read about glaciers"); asked = h.provider.asked[-1]
    show("it thinks with the model that they chose", asked.body["model"], asked.body["model"] == "pretend-local")
    knows = lambda: "You read about glaciers." in harness("ask", "news", "What do I read about?")
    show("it knows them", "", knows())

    print("Version 2 wants to start programs, and spend more")
    p = repo / "news/agent.md"; p.write_text(p.read_text().replace("daily_limit 2\n", "daily_limit 50\nrun *\n").replace("The three best", "The two best")); git("commit", "-qam", "Two"); git("tag", "v2")
    seen = harness("agent", "update", "news", "at", "v2", "--preview")
    show("the preview tells both apart from what is only different", "", all(w in seen.split("not given")[-1] for w in ("run *", "daily_limit 50")))
    harness("agent", "update", "news", "at", "v2"); harness("ask", "news", "hi"); asked = h.provider.asked[-1]
    show("it is version 2 now, by its words", "The two best", "The two best" in asked.system)
    show("and it has got neither", "", "run" not in asked.tools and "run *" not in came() and "daily_limit 50" not in came())
    show("it still knows them", "", knows())

    print("Back again")
    harness("agent", "rollback", "news"); harness("ask", "news", "hi"); asked = h.provider.asked[-1]
    show("it is version 1", "The three best", "The three best" in asked.system)
    show("it still knows them, and what was said under version 2", "", knows() and "hi" in asked.all)
    show("the doctor finds nothing wrong with it", "", "news" in harness("agent", "doctor", "news"))
    harness("agent", "remove", "news"); gone = "news" not in os.listdir(h.path + "/agents"); harness("agent", "bring", "news")
    show("put away and brought back, it knows them", "", gone and knows())
finally: h.close()
print(f"\n{len(wrong)} not as it should be: {wrong}" if wrong else "\nAll of it is as it says."); sys.exit(bool(wrong))
