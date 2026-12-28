#!/usr/bin/env python3
"""The desk, from inside the sandbox: an MCP server over standard input and output. Whatever it is asked it passes on to the
runner outside, so there is nothing in here that could be looked up or changed.
desk.py call TOOL JSON does the same from a shell."""
import json, socket, sys


def ask(**o):
    s = socket.socket(socket.AF_UNIX); s.connect("/bench/desk.sock"); s.sendall(json.dumps(o).encode() + b"\n"); return json.loads(s.makefile("rb").readline())


def main():
    for line in sys.stdin:
        try: m = json.loads(line)
        except ValueError: continue
        if not isinstance(m, dict) or "id" not in m: continue
        what, p = m.get("method"), m.get("params") or {}; o = {"jsonrpc": "2.0", "id": m["id"]}
        if what == "initialize": o["result"] = {"protocolVersion": p.get("protocolVersion") or "2025-06-18", "capabilities": {"tools": {}}, "serverInfo": {"name": "desk", "version": "1.0"}}
        elif what == "ping": o["result"] = {}
        elif what == "tools/list": o["result"] = {"tools": ask(list=True)["tools"]}
        elif what == "tools/call": got = ask(call=p.get("name"), args=p.get("arguments") or {}); o["result"] = {"content": [{"type": "text", "text": got["text"]}], "isError": not got["ok"]}
        else: o["error"] = {"code": -32601, "message": "there is no such method"}
        print(json.dumps(o), flush=True)


if __name__ == "__main__":
    if sys.argv[1:2] == ["call"]: got = ask(call=sys.argv[2], args=json.loads(sys.argv[3])); print(got["text"]); sys.exit(not got["ok"])
    main()
