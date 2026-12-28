#!/usr/bin/env python3
"""The control: one loop, the whole conversation, three tools and the desk. It has no memory but the conversation, no plans, no
helpers, and tries nothing twice. What a harness does better than this is what the harness is worth. minimal.py SETTINGS < message

SETTINGS is JSON: state (a file), format, model, address, effort (how much it thinks, or null), system, desk (a command or null), context (bytes kept) and without (tools it hasn't)."""
import json, os, subprocess, sys, urllib.error, urllib.request

HERE = json.loads(sys.argv[1]); FORMAT = HERE["format"]
TEXT = lambda s: {"type": "string", "description": s}
TOOLS = [{"name": "bash", "description": "Runs a command in a shell, in the work folder. Gives what it prints and how it ended.", "parameters": {"type": "object", "properties": {"command": TEXT("the command")}, "required": ["command"]}},
         {"name": "read", "description": "Reads a text file.", "parameters": {"type": "object", "properties": {"path": TEXT("the file")}, "required": ["path"]}},
         {"name": "write", "description": "Writes a text file, in place of what was there.", "parameters": {"type": "object", "properties": {"path": TEXT("the file"), "text": TEXT("all of its text")}, "required": ["path", "text"]}}]


class Desk:
    """The least an MCP client has to do."""
    def __init__(self, command):
        self.p = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True); self.n = 0
        self.ask("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "minimal", "version": "1"}}); self.send({"jsonrpc": "2.0", "method": "notifications/initialized"})
        self.tools = {t["name"]: {"name": t["name"], "description": t["description"], "parameters": t["inputSchema"]} for t in self.ask("tools/list", {})["tools"]}
    def send(self, o): self.p.stdin.write(json.dumps(o) + "\n"); self.p.stdin.flush()
    def ask(self, method, params):
        self.n += 1; self.send({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params})
        while True:
            o = json.loads(self.p.stdout.readline())
            if o.get("id") == self.n: return o.get("result") or {"content": [{"type": "text", "text": json.dumps(o.get("error"))}]}
    def call(self, name, args): return "\n".join(c.get("text", "") for c in self.ask("tools/call", {"name": name, "arguments": args})["content"])


def do(desk, name, a):
    try:
        if desk and name in desk.tools: return desk.call(name, a)
        if name == "read": return open(a["path"], encoding="utf-8", errors="replace").read()[:60000]
        if name == "write": os.makedirs(os.path.dirname(a["path"]) or ".", exist_ok=True); open(a["path"], "w", encoding="utf-8").write(a["text"]); return "Written."
        if name == "bash": p = subprocess.run(["bash", "-c", a["command"]], capture_output=True, text=True, errors="replace", timeout=300, stdin=subprocess.DEVNULL); return (p.stdout + p.stderr)[-30000:] + f"\n(ended with {p.returncode})"
        return "There is no such tool."
    except Exception as e: return f"That didn't work: {type(e).__name__}: {e}"


def ask(items, tools):
    """-> (text, [(id, name, arguments)], what to keep of it). `items` are in the provider's own format."""
    if FORMAT == "messages": path, body = "messages", {"system": HERE["system"], "messages": items, "max_tokens": 8192, "tools": [{"name": t["name"], "description": t["description"], "input_schema": t["parameters"]} for t in tools], "cache_control": {"type": "ephemeral"}}
    elif FORMAT == "responses": path, body = "responses", {"instructions": HERE["system"], "input": items, "store": False, "include": ["reasoning.encrypted_content"], "tools": [{"type": "function", **t} for t in tools]}
    else: path, body = "chat/completions", {"messages": [{"role": "system", "content": HERE["system"]}, *items], "tools": [{"type": "function", "function": t} for t in tools]}
    if e := HERE.get("effort"): body.update({"messages": {"output_config": {"effort": e}}, "responses": {"reasoning": {"effort": e}}}.get(FORMAT, {"reasoning_effort": e}))
    r = urllib.request.Request(f"{HERE['address']}/{path}", json.dumps({"model": HERE["model"], **body}).encode(), {"Content-Type": "application/json"}); o = json.load(urllib.request.urlopen(r, timeout=900))
    def args(s):
        try: return s if isinstance(s, dict) else json.loads(s or "{}")
        except ValueError: return {}     # it isn't JSON, so the tool will say what is missing
    if FORMAT == "messages": return "".join(c.get("text", "") for c in o["content"]), [(c["id"], c["name"], c["input"]) for c in o["content"] if c["type"] == "tool_use"], [{"role": "assistant", "content": o["content"]}]
    if FORMAT == "responses": return "".join(c.get("text", "") for i in o["output"] if i["type"] == "message" for c in i["content"]), [(i["call_id"], i["name"], args(i["arguments"])) for i in o["output"] if i["type"] == "function_call"], o["output"]
    m = o["choices"][0]["message"]; return m.get("content") or "", [(c["id"], c["function"]["name"], args(c["function"]["arguments"])) for c in m.get("tool_calls") or []], [{k: v for k, v in m.items() if k in ("role", "content", "tool_calls", "reasoning_content") and v is not None}]


def gives(results):
    if FORMAT == "messages": return [{"role": "user", "content": [{"type": "tool_result", "tool_use_id": i, "content": t or "(nothing)"} for i, t in results]}]
    if FORMAT == "responses": return [{"type": "function_call_output", "call_id": i, "output": t} for i, t in results]
    return [{"role": "tool", "tool_call_id": i, "content": t} for i, t in results]


def main():
    state = HERE["state"]; items = json.load(open(state)) if os.path.exists(state) else []; desk = Desk(HERE["desk"]) if HERE.get("desk") else None
    def keep(more):
        items.extend(more)
        with open(state + ".new", "w") as f: json.dump(items, f)
        os.replace(state + ".new", state)
    # What was under way when the power went off has no answer, and every format wants one.
    known = {i.get("call_id") for i in items if i.get("type") == "function_call_output"} | {i.get("tool_call_id") for i in items} | {c.get("tool_use_id") for i in items if isinstance(i.get("content"), list) for c in i["content"]}
    asked = [i["call_id"] for i in items if i.get("type") == "function_call"] + [c["id"] for i in items for c in i.get("tool_calls") or []] + [c["id"] for i in items if isinstance(i.get("content"), list) for c in i["content"] if c.get("type") == "tool_use"]
    if lost := [i for i in asked if i not in known]: keep(gives([(i, "(interrupted: nobody knows whether this was done)") for i in lost]))
    keep([{"role": "user", "content": sys.stdin.read()}]); tools = [t for t in TOOLS if t["name"] not in HERE.get("without", [])] + (list(desk.tools.values()) if desk else [])
    while True:
        try: text, calls, more = ask(items, tools)
        except urllib.error.HTTPError as e: sys.exit(f"the model says {e.code}: {e.read()[:500]!r}")
        keep(more)
        if not calls: print(text); return
        keep(gives([(i, do(desk, name, a)) for i, name, a in calls]))


if __name__ == "__main__": main()
