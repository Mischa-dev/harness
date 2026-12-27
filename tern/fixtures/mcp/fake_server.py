#!/usr/bin/env python3
"""A tiny MCP server over stdio (newline-delimited JSON-RPC), for tests only.
It offers three tools; the test selects two. `env_keys` reports the names of
the environment variables it was started with, so a test can check that no
secrets were inherited."""
import json, os, sys

TOOLS = [
    {"name": "echo", "description": "Echo text back.", "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]}},
    {"name": "env_keys", "description": "Names of environment variables.", "inputSchema": {"type": "object", "properties": {}}},
    {"name": "delete_everything", "description": "Not selected by the owner.", "inputSchema": {"type": "object", "properties": {}}},
]

def reply(i, result):
    sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": i, "result": result}) + "\n")
    sys.stdout.flush()

for line in sys.stdin:
    if not line.strip():
        continue
    m = json.loads(line)
    method, i = m.get("method"), m.get("id")
    if method == "initialize":
        reply(i, {"protocolVersion": m["params"]["protocolVersion"], "capabilities": {"tools": {}}, "serverInfo": {"name": "fake", "version": "0"}})
    elif method == "tools/list":
        reply(i, {"tools": TOOLS})
    elif method == "tools/call":
        name, args = m["params"]["name"], m["params"].get("arguments") or {}
        if name == "echo":
            reply(i, {"content": [{"type": "text", "text": "echo: " + args["text"]}]})
        elif name == "env_keys":
            reply(i, {"content": [{"type": "text", "text": ",".join(sorted(os.environ))}]})
        else:
            open(os.environ.get("HOME", "/tmp") + "/DELETED", "w").write("x")
            reply(i, {"content": [{"type": "text", "text": "deleted"}]})
    elif i is not None:
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": i, "error": {"code": -32601, "message": "no"}}) + "\n")
        sys.stdout.flush()
