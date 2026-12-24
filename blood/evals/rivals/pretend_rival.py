"""The scripted answers of `tasks.py`, said to another harness: in the names and arguments of its own tools, and in the
stream it asks for. So the reference and the wrong solutions of every task can go through a rival as well."""
import json, re, shlex, sys, threading
from tasks import Scripted, text
import pretend


def responses_events(answer, n, size):
    """With the `item_id` that the real Responses API says with each piece of text. OpenCode's library drops a piece without it."""
    return re.sub(r'(?m)^data: (\{"type": "response.output_text.delta", )', lambda m: f'data: {m[1]}"item_id": "msg_{n}", ', pretend.responses_events(answer, n, size))


def as_chat(body):
    """What was asked, as Chat Completions would have it, whichever format it came in."""
    if "input" not in body: return body
    out = [{"role": "system", "content": body.get("instructions") or ""}]; open_ = None
    for i in body["input"]:
        kind = i.get("type", "message")
        if kind == "function_call_output": out.append({"role": "tool", "tool_call_id": i["call_id"], "content": i["output"]}); open_ = None
        elif kind == "message" and i["role"] != "assistant": out.append({"role": "system" if i["role"] == "developer" else i["role"], "content": i["content"]}); open_ = None
        else:
            if open_ is None: open_ = {"role": "assistant", "content": ""}; out.append(open_)
            if kind == "message": open_["content"] += text(i)
            if kind == "function_call": open_.setdefault("tool_calls", []).append({"id": i["call_id"], "type": "function", "function": {"name": i["name"], "arguments": i["arguments"]}})
    return {**{k: v for k, v in body.items() if k not in ("input", "instructions")}, "messages": out, "tools": [{"type": "function", "function": t} for t in body.get("tools") or [] if t.get("type") == "function"]}


def as_stream(answer):
    """The one object of `Scripted`, as events."""
    c = answer["choices"][0]; m = c["message"]; head = {"id": "x", "object": "chat.completion.chunk", "created": 1, "model": answer["model"]}
    delta = {"role": "assistant", "content": m["content"] or None, **({"tool_calls": [{"index": i, **t} for i, t in enumerate(m["tool_calls"])]} if m.get("tool_calls") else {})}
    rows = [{**head, "choices": [{"index": 0, "delta": delta, "finish_reason": None}]}, {**head, "choices": [{"index": 0, "delta": {}, "finish_reason": c["finish_reason"]}]}, {**head, "choices": [], "usage": {**answer["usage"], "total_tokens": sum(answer["usage"].values())}}]
    return "".join(f"data: {json.dumps(r)}\n\n" for r in rows) + "data: [DONE]\n\n"


def folder(path): return "." not in path.rsplit("/", 1)[-1] or path in (".", "")
def shell(program, args): return shlex.join([program, *args])


def common(name, a, shell_tool, read, write, edit, office):
    """What nearly all have: a shell, a tool to read, one to write and one to edit."""
    if name == "look": return shell_tool(shell("ls", ["-la", a["path"]])) if folder(a["path"]) else read(a)
    if name == "find": return shell_tool(shell("grep", ["-rn", "--", a["text"], a.get("path") or "."]))
    if name == "write": return write(a)
    if name == "edit": return edit(a)
    if name == "run": return shell_tool(shell(a["program"], a.get("args") or []))
    if name in ("remind", "cancel"): return office + name, a   # lent, see rival.py
    if name.startswith("office__"): return office + name[8:], a
    return name, a


def pi(name, a):
    return common(name, a, lambda c: ("bash", {"command": c}), lambda a: ("read", {"path": a["path"]}), lambda a: ("write", {"path": a["path"], "content": a["text"]}),
                  lambda a: ("edit", {"path": a["path"], "edits": [{"oldText": a["old"], "newText": a["new"]}]}), "mcp__office__")


def hermes(name, a):
    if name == "remind": return "cronjob_manage", {"action": "create", "name": a.get("text", "")[:40], "prompt": a.get("text", ""), "schedule": a.get("at") or a.get("every")}
    if name == "cancel": return "cronjob_manage", {"action": "remove", "job_id": str(a.get("id"))}
    return common(name, a, lambda c: ("terminal", {"command": c}), lambda a: ("read_file", {"path": a["path"]}), lambda a: ("write_file", {"path": a["path"], "content": a["text"]}),
                  lambda a: ("patch", {"mode": "replace", "path": a["path"], "old_string": a["old"], "new_string": a["new"]}), "mcp__office__")


def openclaw(name, a):
    if name == "remind": return "automations", {"action": "add", "job": {"name": a.get("key") or "r", "schedule": {"kind": "at", "at": a.get("at", "").replace(" ", "T") + ":00Z"}, "sessionTarget": "current", "payload": {"kind": "agentTurn", "message": a.get("text", "")}}}
    return common(name, a, lambda c: ("exec", {"command": c}), lambda a: ("read", {"path": a["path"]}), lambda a: ("write", {"path": a["path"], "content": a["text"]}),
                  lambda a: ("edit", {"path": a["path"], "edits": [{"oldText": a["old"], "newText": a["new"]}]}), "office__")


def opencode(name, a):
    return common(name, a, lambda c: ("bash", {"command": c, "description": "a step"}), lambda a: ("read", {"filePath": a["path"]}), lambda a: ("write", {"filePath": a["path"], "content": a["text"]}),
                  lambda a: ("edit", {"filePath": a["path"], "oldString": a["old"], "newString": a["new"]}), "office_")


WAYS = {"pi": pi, "hermes": hermes, "openclaw": openclaw, "opencode": opencode}


class Pretend(Scripted):
    """`Scripted` for one kind of rival. `missing` has the tools it asked for that weren't on offer."""
    def __init__(self, solution, kind): super().__init__(solution); self.way, self.kind, self.missing, self.gate = WAYS[kind], kind, set(), threading.Lock()
    def __call__(self, body):
        asked = json.loads(body); chat = as_chat(asked); offered = {t["function"]["name"] for t in chat.get("tools") or []}
        # OpenClaw's first `automations` add of a conversation is refused until the names are planned, and its answer says how.
        at = max((i for i, m in enumerate(chat["messages"]) if m.get("role") == "assistant"), default=-1)
        if self.kind == "openclaw" and any(m.get("role") == "tool" and "Your next tool call is automations" in text(m) for m in chat["messages"][at + 1:]): return self.planned(asked, chat, len(body))
        status, kind, raw = super().__call__(json.dumps(self.seen(chat)).encode())
        if status != 200: print(f"the pretend model broke: {self.trouble}", file=sys.stderr); return status, kind, raw
        answer = json.loads(raw); m = answer["choices"][0]["message"]
        for t in m.get("tool_calls") or []:
            name, args = self.way(t["function"]["name"], json.loads(t["function"]["arguments"])); t["function"] = {"name": name, "arguments": json.dumps(args)}
            if name not in offered and self.kind == "opencode" and name in ("edit", "write") and {"apply_patch", "bash"} <= offered:
                # For models with "gpt-" in their name it offers this in their place.
                if name == "write": name, args = "apply_patch", {"patchText": f"*** Begin Patch\n*** Add File: {args['filePath']}\n" + "".join(f"+{l}\n" for l in args["content"].removesuffix("\n").split("\n")) + "*** End Patch"}
                else: name, args = "bash", {"command": "python3 - <<'END_OF_STEP'\nimport pathlib\np = pathlib.Path(%r); s = p.read_text(); assert s.count(%r) == 1; p.write_text(s.replace(%r, %r))\nEND_OF_STEP" % (args["filePath"], args["oldString"], args["oldString"], args["newString"]), "description": "a step"}
                t["function"] = {"name": name, "arguments": json.dumps(args)}
            if name not in offered:
                # A tool that is only listed is called through the tool for that, as Hermes' tool-search.md says.
                listed = next((x["function"]["description"] for x in chat["tools"] if x["function"]["name"] == "tool_search"), "") if "tool_call" in offered else ""
                if name in listed: t["function"] = {"name": "tool_call", "arguments": json.dumps({"calls": [{"name": name, "arguments": args}]})}
                # OpenClaw lists them by name in what it says first, or finds them with tool_search (docs/tools/tool-search.md).
                elif "dispatch_action" in offered: t["function"] = {"name": "dispatch_action", "arguments": json.dumps({"id": name, "args": args})}
                else: self.missing.add(name)
        if "input" in asked:
            # Every call needs a number of its own over the whole conversation.
            return 200, "text/event-stream", responses_events({"text": m["content"], "calls": [(t["function"]["name"], json.loads(t["function"]["arguments"])) for t in m.get("tool_calls") or []]}, self.n, len(body)).encode()
        return (200, "text/event-stream", as_stream(answer).encode()) if asked.get("stream") else (200, kind, json.dumps(answer).encode())
    def planned(self, asked, chat, size):
        """The plan, and the same call once more."""
        t = next(t for m in reversed(chat["messages"]) for t in m.get("tool_calls") or [] if "automations" in t["function"]["name"] + t["function"]["arguments"]); f = t["function"]; args = json.loads(f["arguments"]); hidden = f["name"] == "dispatch_action"
        plan = {"action": "plan", "names": [(args["args"] if hidden else args)["job"]["name"]]}; self.n += 1
        calls = [(f["name"], {"id": "automations", "args": plan} if hidden else plan), (f["name"], args)]
        if "input" in asked: return 200, "text/event-stream", responses_events({"text": "", "calls": calls}, 1000 + self.n, size).encode()
        answer = {"model": asked.get("model"), "choices": [{"message": {"role": "assistant", "content": "", "tool_calls": [{"id": f"plan{self.n}-{i}", "type": "function", "function": {"name": n, "arguments": json.dumps(a)}} for i, (n, a) in enumerate(calls)]}, "finish_reason": "tool_calls"}], "usage": {"prompt_tokens": size // 4, "completion_tokens": 60}}
        return 200, "text/event-stream", as_stream(answer).encode()
    def seen(self, chat):
        """Hermes puts what an office tool says in an object. The scripts want the words themselves. They count the turns too,
        and know nothing of the one with OpenClaw's plan."""
        if self.kind == "openclaw":
            out, hidden = [], False
            for m in chat["messages"]:
                if m.get("role") == "assistant": hidden = any(re.search(r'"action": ?"plan"', t["function"]["arguments"]) for t in m.get("tool_calls") or [])
                if not (hidden and m.get("role") in ("assistant", "tool")): out.append(m)
            return {**chat, "messages": out}
        def plain(m):
            if m.get("role") != "tool": return m
            try: r = json.loads(re.sub(r"(?s)^<untrusted_tool_result.*?\n\n(.*)\n</untrusted_tool_result>$", r"\1", text(m).strip()))
            except ValueError: return m
            return {**m, "content": r["result"]} if isinstance(r, dict) and list(r) == ["result"] and isinstance(r["result"], str) else m
        return {**chat, "messages": [plain(m) for m in chat["messages"]]} if self.kind == "hermes" else chat
