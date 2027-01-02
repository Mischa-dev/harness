#!/usr/bin/env python3
"""`evals/run.py` with more kinds of agent: run_rivals.py --agent pi|hermes|openclaw|opencode ... and all else as there.

Nothing of `run.py` is copied. It only learns which class lives a task, and what the pretend model has to call the tools."""
import sys
import rival
from rival import RIVALS
import run, tasks
from pretend_rival import Pretend

HARNESS, RUN, LIVE = run.Harness, run.run, run.live
agent = None


def kind_of(task, setup, meter, **k): return RIVALS.get(setup["agent"], HARNESS)(task, setup, meter, **k)


def live(task, setup, model, *a, **k):
    if agent:
        setup = {**setup, "agent": agent}
        # An agent that has no `delegate` takes the way for one that is alone.
        if type(model) is tasks.Scripted: model = Pretend(task.alone if model.solution is task.reference else model.solution, agent)
    row = LIVE(task, setup, model, *a, **k)
    if getattr(model, "missing", None): row["problems"] = [*row["problems"], f"asked for tools that aren't there: {sorted(model.missing)}"]
    return row


def run_(o, *a, **k):
    if agent: o.agent = agent
    return RUN(o, *a, **k)


def main(args):
    global agent
    if "--agent" in args and args[(i := args.index("--agent")) + 1] in RIVALS: agent = args[i + 1]; args = args[:i] + args[i + 2:]
    run.Harness, run.run, run.live = kind_of, run_, live
    return run.main(args)


if __name__ == "__main__": sys.exit(main(sys.argv[1:]))
