"""A small MCP server over streamable HTTP for the tests. It prints its port and ends with its input."""
import json, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sessions, calls = [], []
SCHEMA = {"type": "object", "properties": {}}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def say(self, status, headers, body=b""):
        self.send_response(status)
        for name, value in headers.items():
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        message = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        method, n = message.get("method"), message.get("id")
        if n is None or method is None:
            return self.say(202, {})
        if self.path != "/tools/mcp" or self.headers.get("X-Broker") != "yes":
            return self.say(403, {})
        if method == "initialize":
            sessions.append("s-%d" % len(sessions))
            result = {"protocolVersion": "2025-06-18", "capabilities": {}}
            return self.json(n, result, {"Mcp-Session-Id": sessions[-1]})
        if self.headers.get("Mcp-Session-Id") != sessions[-1] or self.headers.get("Mcp-Protocol-Version") != "2025-06-18":
            return self.say(404, {})
        if method == "tools/list":
            return self.json(n, {"tools": [{"name": t, "description": t, "inputSchema": SCHEMA} for t in ("json", "events", "forget", "busy", "hang", "cut")]})
        tool = message["params"]["name"]
        calls.append(tool)
        result = {"content": [{"type": "text", "text": "%s %d é" % (tool, len(calls))}]}
        if tool == "json":
            return self.json(n, result)
        if tool == "forget":
            sessions.append("other")
            return self.json(n, result)
        if tool == "busy":
            return self.say(429, {"Retry-After": "7"})
        if tool == "hang":
            return time.sleep(5)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()
        self.chunk(": hello\n\ndata: {\"method\":\"notifications/progress\"}\n\n")
        if tool == "cut":
            self.close_connection = True
            return
        text = "event: message\ndata: %s\n\n" % json.dumps({"jsonrpc": "2.0", "id": n, "result": result})
        for i in range(0, len(text), 7):
            self.chunk(text[i:i + 7])
        time.sleep(5)  # The stream stays open: the client has to leave when it has its answer.

    def json(self, n, result, headers={}):
        self.say(200, {"Content-Type": "application/json", **headers}, json.dumps({"jsonrpc": "2.0", "id": n, "result": result}).encode())

    def chunk(self, text):
        data = text.encode()
        self.wfile.write(b"%x\r\n%s\r\n" % (len(data), data))
        self.wfile.flush()


server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
server.daemon_threads = True
print(server.server_port, flush=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
sys.stdin.read()
