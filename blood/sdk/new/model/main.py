"""NAME: a way to a model that speaks a format of its own. The harness runs it in a sandbox, and the key stays outside."""
import json
from harness_model import Broker, Call, Model, Usage

model, far = Model(), Broker()


@model.answers
def think(ask):
    """`ask` has `model`, `system`, `messages`, `tools` and `limit`. Each piece that you yield goes on right away."""
    turns = [{"who": m.role, "text": m.text, "calls": [c._asdict() for c in m.calls], "of": m.of} for m in ask.messages]
    for line in far.lines("POST", "/far/think", {"model": ask.model, "system": ask.system, "turns": turns, "tools": ask.tools, "most": ask.limit}):
        v = json.loads(line)
        if "text" in v: yield v["text"]
        if "call" in v: yield Call(v["id"], v["call"], v["with"])
        if "read" in v: yield Usage(v["read"], v["wrote"])


model.run()
