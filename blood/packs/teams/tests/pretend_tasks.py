"""The tasks of a small Agent Workspace, for tests. The names, the arguments and the outcomes are those in crates/workspace/src/tasks.rs of
this repository. It keeps what the real one promises: one claim at a time that ends by itself, versions, and the same `clientRequestId`
does something once. It can lose answers after it did what was asked, and it refuses arguments that it doesn't know."""
import http.server, json, random, threading, time

def schema(required, **p): return {"type": "object", "properties": {k: {"type": v} for k, v in p.items()}, "required": required}
TOOLS = {"task_list": schema([], projectId="string", status="string", assignee="string", claimed="string", labels="array", type="string", priority="string", updatedSince="string", blocked="boolean", query="string", parentId="string", includeDone="boolean", limit="integer", cursor="string"),
         "task_open": schema(["taskId"], taskId="string", include="array"),
         "task_update": schema(["taskId", "expectedVersion"], taskId="string", expectedVersion="integer", title="string", description="string", status="string", clientRequestId="string"),
         "task_comment": schema(["taskId", "text"], taskId="string", text="string", clientRequestId="string"),
         "task_claim": schema(["taskId"], taskId="string", note="string", minutes="integer", clientRequestId="string"),
         "task_release": schema(["taskId"], taskId="string", clientRequestId="string")}

class Tasks:
    def __init__(self, key="ws-key", renamed={}):
        self.tasks, self.once, self.calls, self.lose, self.trouble, self.key = {}, {}, [], 0.0, [], key; self.lock, self.dice = threading.RLock(), random.Random(3)
        self.renamed = renamed; me = self
        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *_): pass
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["content-length"])))
                if self.headers.get("authorization") != f"Bearer {me.key}": return self.give(401, b"{}")
                if "id" not in body: return self.give(202, b"")
                if body["method"] == "initialize": result = {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}}, "serverInfo": {"name": "ws", "version": "1"}}
                elif body["method"] == "tools/list": result = {"tools": [{"name": me.renamed.get(n, n), "description": n, "inputSchema": s} for n, s in TOOLS.items()]}
                else:
                    try: said = me.do(body["params"]["name"], body["params"].get("arguments") or {})
                    except Exception as e: me.trouble.append(repr(e)); raise
                    if me.dice.random() < me.lose: self.close_connection = True; return self.connection.close()
                    result = {"content": [{"type": "text", "text": json.dumps(said)}], "structuredContent": said}
                answer = json.dumps({"jsonrpc": "2.0", "id": body["id"], "result": result}).encode()
                self.give(200, b"event: message\ndata: " + answer + b"\n\n", "text/event-stream") if body["id"] % 2 else self.give(200, answer)
            def give(self, status, data, kind="application/json"):
                self.send_response(status); self.send_header("content-type", kind); self.send_header("content-length", str(len(data))); self.send_header("mcp-session-id", "s1"); self.end_headers(); self.wfile.write(data)
        class Server(http.server.ThreadingHTTPServer):
            daemon_threads = True
            def handle_error(self, *_): pass
        self.server = Server(("127.0.0.1", 0), Handler); self.place = f"http://127.0.0.1:{self.server.server_address[1]}"; threading.Thread(target=self.server.serve_forever, daemon=True).start()
    def close(self): self.server.shutdown(); self.server.server_close()
    def add(self, title, description="", labels=("crew",), criteria=()):
        key = f"AW-{len(self.tasks) + 1}"; self.tasks[key] = {"key": key, "title": title, "description": description, "labels": list(labels), "acceptanceCriteria": [{"text": c, "done": False} for c in criteria], "status": "To do", "version": 1, "holder": "", "until": 0, "comments": []}; return key
    def do(self, name, given):
        tool = {v: k for k, v in self.renamed.items()}.get(name, name)
        with self.lock:
            self.calls.append((tool, given)); once = given.get("clientRequestId")
            if once and (len(once) > 128 or not all(c.isalnum() or c in "-._" for c in once)): return {"outcome": "invalid", "field": "clientRequestId"}
            if bad := [k for k in given if k not in TOOLS[tool]["properties"]] or [k for k in TOOLS[tool]["required"] if k not in given]: return {"outcome": "invalid", "field": bad[0]}
            if once and once in self.once: return self.once[once]
            said = self.answer(tool, given)
            if once and said["outcome"] in ("ok", "applied"): self.once[once] = said
            return said
    def answer(self, tool, given):
        for t in self.tasks.values():
            if t["until"] <= time.time(): t["holder"] = ""
        if tool == "task_list":
            all_ = [{k: t[k] for k in ("key", "title", "status", "version", "labels")} for t in self.tasks.values() if set(given.get("labels", ())) <= set(t["labels"]) and t["status"] != "Done" and (given.get("claimed") != "no" or not t["holder"])]; at = int(given.get("cursor") or 0)
            return {"outcome": "ok", "value": {"tasks": all_[at:at + 2], "total": len(all_), "nextCursor": str(at + 2) if at + 2 < len(all_) else None}}
        t = self.tasks.get(given["taskId"])
        if not t: return {"outcome": "not_found", "message": "There is no such task."}
        if tool == "task_open": return {"outcome": "ok", "value": {"task": {k: v for k, v in t.items() if k not in ("holder", "until")}}}
        if tool == "task_claim":
            if t["holder"] not in ("", "me"): return {"outcome": "conflict", "message": f"{t['holder']} has it."}
            t["holder"], t["until"] = "me", time.time() + 60 * given.get("minutes", 120); return {"outcome": "ok", "value": {"taskId": t["key"]}}
        if tool == "task_release":
            if t["holder"] != "me": return {"outcome": "conflict", "message": "You don't have it."}
            t["holder"] = ""; return {"outcome": "ok", "value": {}}
        if tool == "task_comment": t["comments"].append(given["text"]); return {"outcome": "ok", "value": {}}
        if given["expectedVersion"] != t["version"]: return {"outcome": "conflict", "currentVersion": t["version"]}
        t["status"] = given.get("status", t["status"]); t["version"] += 1; return {"outcome": "applied", "value": {"version": t["version"]}}
