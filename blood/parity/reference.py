"""The smallest loop that is still an agent, to compare everything else with. It has no walls: only try it in a sandbox.

ASK=http://127.0.0.1:11434/v1/chat/completions MODEL=name KEY=... python3 reference.py [WORDS]
"""
import json, os, subprocess, sys, urllib.request

def tool(name, about, **given): return {"type": "function", "function": {"name": name, "description": about, "parameters": {
    "type": "object", "properties": {k: {"type": "string", "description": v} for k, v in given.items()}, "required": list(given)}}}

TOOLS = [tool("read", "Read a file", path="its path"), tool("write", "Write a whole file", path="its path", text="all of it"), tool("run", "Run a shell command", command="the command")]

def do(name, a):
    try:
        if name == "read": return open(a["path"]).read()[:50_000]
        if name == "write": open(a["path"], "w").write(a["text"]); return "written"
        if name == "run": p = subprocess.run(a["command"], shell=True, capture_output=True, text=True, timeout=600); return f"exit {p.returncode}\n{p.stdout}{p.stderr}"[:50_000]
        return f"no tool {name}"
    except Exception as e: return f"{type(e).__name__}: {e}"

def ask(talk):
    body = json.dumps({"model": os.environ["MODEL"], "messages": talk, "tools": TOOLS}).encode()
    r = urllib.request.Request(os.environ["ASK"], body, {"content-type": "application/json", "authorization": "Bearer " + os.environ.get("KEY", "none")})
    return json.load(urllib.request.urlopen(r, timeout=600))["choices"][0]["message"]

def turn(talk, words):
    talk.append({"role": "user", "content": words})
    while True:
        said = ask(talk); talk.append(said)
        if not said.get("tool_calls"): return said.get("content") or ""
        for c in said["tool_calls"]: talk.append({"role": "tool", "tool_call_id": c["id"], "content": do(c["function"]["name"], json.loads(c["function"]["arguments"] or "{}"))})

if __name__ == "__main__":
    talk = [{"role": "system", "content": f"You are a careful assistant with a computer. You are in {os.getcwd()}."}]
    if sys.argv[1:]: print(turn(talk, " ".join(sys.argv[1:]))); sys.exit()
    while True:
        try: print(turn(talk, input("> ")))
        except (EOFError, KeyboardInterrupt): print(); break
