"""The Model Context Protocol, as far as a server of tools needs it: one line of JSON for each message."""
import json, sys, traceback


def text(words, failed=False): return {"content": [{"type": "text", "text": words}], "isError": failed}


def tool(name, description, inputs):
    """`inputs` maps a name to its type and what it is. With `?` it can be left out."""
    kinds = {"string": {"type": "string"}, "integer": {"type": "integer"}, "strings": {"type": "array", "items": {"type": "string"}}}
    props, need = {}, []
    for k, (kind, about) in inputs.items():
        props[k.rstrip("?")] = {**({"type": "string", "enum": kind} if isinstance(kind, list) else kinds[kind]), **({"description": about} if about else {})}
        if not k.endswith("?"): need.append(k)
    return {"name": name, "description": description, "inputSchema": {"type": "object", "properties": props, "required": need}}


def answer(m, name, tools, use):
    """What to say to one message, or `None`."""
    if not isinstance(m, dict) or "id" not in m or "method" not in m: return None
    if m["method"] == "initialize": r = {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}}, "serverInfo": {"name": name, "version": "1"}}
    elif m["method"] == "ping": r = {}
    elif m["method"] == "tools/list": r = {"tools": tools}
    elif m["method"] == "tools/call":
        p = m.get("params") or {}
        # Whatever is odd in what it was given to read costs one answer, and never the server. The kind of an error is Python's word, and the rest could be a stranger's.
        try: r = use(p.get("name"), p.get("arguments") or {})
        except Exception as e: traceback.print_exc(); r = text(f"Something went wrong in here ({type(e).__name__}). Look what became of it before you do it again.", True)
    else: return {"jsonrpc": "2.0", "id": m["id"], "error": {"code": -32601, "message": "unknown method"}}
    return {"jsonrpc": "2.0", "id": m["id"], "result": r}


def say(m): sys.stdout.buffer.write(json.dumps(m).encode() + b"\n"); sys.stdout.buffer.flush()
