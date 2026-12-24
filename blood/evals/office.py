#!/usr/bin/env python3
"""The tools of a task's own, as an MCP server on stdio: office.py SOCKET [office|web].

It knows nothing itself. Every call goes to the runner, which has the pretend mail, bank or calendar
in its memory. So that world lives on when the harness is killed, and the checks can look at it."""
import json, socket, sys


def ask(path, **what):
    """One question to the runner, and its answer."""
    with socket.socket(socket.AF_UNIX) as s:
        s.connect(path)
        s.sendall(json.dumps(what).encode() + b"\n")
        return json.loads(s.makefile("rb").readline())


def main(path, which="office"):
    for line in sys.stdin:
        m = json.loads(line)
        if "id" not in m:
            continue
        if m["method"] == "initialize":
            r = {"protocolVersion": m["params"]["protocolVersion"], "capabilities": {"tools": {}}, "serverInfo": {"name": "office", "version": "1"}}
        elif m["method"] == "tools/list":
            r = {"tools": [{"name": t["name"], "description": t["description"], "inputSchema": t["parameters"]} for t in ask(path, list=True)["tools"] if t["outside"] == (which == "web")]}
        elif m["method"] == "tools/call":
            got = ask(path, call=m["params"]["name"], args=m["params"].get("arguments") or {})
            r = {"content": [{"type": "text", "text": got["text"]}], "isError": not got["ok"]}
        else:
            r = {}
        print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": r}), flush=True)


if __name__ == "__main__":
    main(*sys.argv[1:])
