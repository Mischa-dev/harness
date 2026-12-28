"""Quill answers in lines that begin with a sign: + a piece of text, ? a tool that it wants used, # what it counted, . how it ended, ! that it broke off."""
import json
from harness_model import Broker, Busy, Call, Full, Model, Refused, Usage

model, quill = Model(), Broker()


def turn(m):
    if m.role == "tool": return {"by": "tool", "tag": m.of, "words": m.text}
    if m.role == "user": return {"by": "human", "words": m.text}
    return {"by": "quill", "words": m.text, "wants": [{"tag": c.id, "tool": c.name, "with": c.arguments} for c in m.calls]}


@model.answers
def think(ask):
    body = {"engine": ask.model, "brief": ask.system, "room": ask.limit, "turns": [turn(m) for m in ask.messages],
            "toolbox": [{"tool": t["name"], "about": t["about"], "takes": t["takes"]} for t in ask.tools]}
    over = False
    for line in quill.lines("POST", "/quill/quill/think", body):
        kind, rest = line[:1], line[1:].strip()
        if kind == "+": yield json.loads(rest)
        elif kind == "?": w = json.loads(rest); yield Call(w["tag"], w["tool"], w["with"])
        elif kind == "#": n = json.loads(rest); yield Usage(n["read"], n["wrote"], n.get("kept", 0))
        elif kind == "!": raise Busy(0, f"Quill broke off: {rest}")
        elif kind == ".":
            over = True
            if rest == "full": yield Full()
            if rest == "no": raise Refused("Quill doesn't want to answer this")
    if not over: raise Busy(0, "Quill's answer ended in the middle")


model.run()
