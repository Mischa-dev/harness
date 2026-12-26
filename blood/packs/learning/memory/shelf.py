#!/usr/bin/env python3
"""A memory of another kind for one agent: what was said and noted in an SQLite file with a full-text index, as an MCP server.
It is an example of a backend that knows nothing of the harness. It talks with nobody and reads only its own file: shelf.py FILE"""
import json, os, re, sqlite3, sys

# With flat arguments the harness hands these on as they are, and needs no `tools_find` for them.
TOOLS = [
    {"name": "search", "description": "What fits these words best, as JSON", "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}, "most": {"type": "integer"}}, "required": ["text"]}},
    {"name": "keep", "description": "Keeps things: a JSON list of {id, who, at, text}. One with the same id is replaced", "inputSchema": {"type": "object", "properties": {"things": {"type": "string"}}, "required": ["things"]}},
    {"name": "drop", "description": "Erases what has this id, or has these words in it, or all of it", "inputSchema": {"type": "object", "properties": {"id": {"type": "string"}, "all": {"type": "boolean"}, "words": {"type": "string"}}}},
    {"name": "count", "description": "How many things there are", "inputSchema": {"type": "object", "properties": {}}},
]

# Whoever uses it may say who they are. It is for them, and means nothing here.
for t in TOOLS: t["inputSchema"]["properties"]["by"] = {"type": "string"}

def open_file(path):
    os.umask(0o077); db = sqlite3.connect(path, timeout=10); db.execute("pragma secure_delete=on")
    # SQLite's own `lower` knows only the letters of ASCII.
    db.create_function("lower", 1, lambda s: str(s).lower(), deterministic=True)
    db.execute("create virtual table if not exists things using fts5(id unindexed, who unindexed, at unindexed, text, tokenize='porter unicode61 remove_diacritics 2')")
    db.commit(); return db

def use(db, name, a):
    if name == "search":
        words = list(dict.fromkeys(w for w in re.findall(r"\w+", a["text"].lower()) if len(w) > 2))[:40]
        if not words: return "[]"
        # Equal ones come newest first, and then by their id, so that the same question has the same answer.
        rows = db.execute("select id, who, at, text from things where things match ? order by round(bm25(things), 6), at desc, id limit ?", (" OR ".join(f'"{w}"' for w in words), min(int(a.get("most") or 6), 50)))
        return json.dumps([dict(id=i, who=w, at=t, text=x) for i, w, t, x in rows], ensure_ascii=False)
    if name == "keep":
        with db:
            for t in json.loads(a["things"]): db.execute("delete from things where id = ?", (str(t["id"]),)); db.execute("insert into things(id, who, at, text) values(?, ?, ?, ?)", (str(t["id"]), str(t.get("who", "")), int(t.get("at", 0)), str(t["text"])[:8000]))
        return "Kept."
    if name == "drop":
        with db:
            if a.get("id"): n = db.execute("delete from things where id = ?", (a["id"],)).rowcount
            elif a.get("words", "").strip(): n = db.execute("delete from things where instr(lower(who || char(10) || text), lower(?)) > 0", (a["words"].strip(),)).rowcount
            elif a.get("all") is True: n = db.execute("delete from things").rowcount
            else: raise ValueError("say what: an `id`, `words` or `all`")
        # The index keeps the words of what was erased until it is tidied up.
        with db: db.execute("insert into things(things) values('optimize')")
        return str(n)
    if name == "count": return str(db.execute("select count(*) from things").fetchone()[0])
    raise ValueError("there is no such tool")

if __name__ == "__main__":
    db = open_file(sys.argv[1])
    for line in sys.stdin.buffer:
        try: m = json.loads(line)
        except ValueError: continue
        if not isinstance(m, dict) or "id" not in m or "method" not in m: continue
        out = {}
        if m["method"] == "initialize": out = {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}}, "serverInfo": {"name": "shelf", "version": "1"}}
        elif m["method"] == "tools/list": out = {"tools": TOOLS}
        elif m["method"] == "tools/call":
            try: out = {"content": [{"type": "text", "text": use(db, m["params"]["name"], m["params"].get("arguments") or {})}]}
            except Exception as e: out = {"content": [{"type": "text", "text": str(e)}], "isError": True}
        sys.stdout.buffer.write(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": out}).encode() + b"\n"); sys.stdout.buffer.flush()
