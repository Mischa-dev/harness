"""The one opening in a box: from an address on its own loopback to one model of the harness's broker. The program inside thinks that it
talks to its provider. It has no key, since the broker adds that on the way out, and here it is held to its model, to the few
questions that such a program has, and to how many of them.

`Door` stands outside, in the job's keeper. `inside.py` is the other end."""
import http.client, http.server, json, os, re, socket, socketserver, threading

LARGEST = 64_000_000
DROPPED = {"host", "authorization", "x-api-key", "api-key", "connection", "content-length", "transfer-encoding", "accept-encoding", "expect", "proxy-authorization", "cookie", "upgrade"}


class Door:
    def __init__(self, folder, conf):
        """`conf`: broker (a socket), to (the route and its path), asks (path here: path there), models, most (requests)."""
        os.makedirs(folder, mode=0o700, exist_ok=True); self.conf, self.n, self.said, self.no, self.lock, me = conf, 0, {"in": 0, "out": 0}, 0, threading.Lock(), self
        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *_): pass
            def address_string(self): return "the box"
            def refuse(self, status, why):
                me.no += 1; raw = json.dumps({"type": "error", "error": {"type": "permission_error", "message": why}}).encode(); self.close_connection = True
                self.send_response(status); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(raw))); self.send_header("connection", "close"); self.end_headers(); self.wfile.write(raw)
            def do_GET(self): self.refuse(404, "there is nothing to read here")
            def do_POST(self):
                try: size = int(self.headers.get("content-length") or -1)
                except ValueError: size = -1
                there = conf["asks"].get(self.path.split("?")[0])
                if there is None: return self.refuse(404, "this isn't a question that is let through")
                if not 0 <= size <= LARGEST: return self.refuse(413, "too large, or of a length that nobody knows")
                try: v = json.loads(self.rfile.read(size)); model = v.get("model")
                except (ValueError, AttributeError): return self.refuse(400, "that is no JSON")
                if model not in conf["models"]: return self.refuse(403, f"this worker may only ask {', '.join(conf['models'])}")
                with me.lock:
                    if me.n >= conf["most"]: return self.refuse(403, f"this worker may ask {conf['most']} times, and has")
                    me.n += 1
                me.pass_on(self, conf["to"] + there, json.dumps(v).encode())
        class Listens(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
            daemon_threads = True; request_queue_size = 32
            def handle_error(self, *_): pass
        # The path of a socket can only be so long, and a home may be far down.
        self.at = os.open(folder, os.O_RDONLY | os.O_DIRECTORY)
        try: os.unlink(folder + "/s")
        except FileNotFoundError: pass
        self.server = Listens(f"/proc/self/fd/{self.at}/s", Handler); threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def pass_on(self, h, path, body):
        class Broker(http.client.HTTPConnection):
            def connect(c): c.sock = socket.socket(socket.AF_UNIX); c.sock.settimeout(630); c.sock.connect(self.conf["broker"])
        c = Broker("localhost", timeout=630); more = {k: v for k, v in h.headers.items() if k.lower() not in DROPPED}
        try:
            c.request("POST", path, body, {**more, "content-type": "application/json", "content-length": str(len(body))}); r = c.getresponse()
        except (OSError, http.client.HTTPException): c.close(); return h.refuse(502, "the model can't be reached")
        h.send_response(r.status); h.send_header("content-type", r.getheader("content-type") or "application/json"); h.send_header("connection", "close"); h.end_headers(); h.close_connection = True; end = b""
        try:
            while data := r.read1(65536): h.wfile.write(data); h.wfile.flush(); end = (end + data)[-200_000:]
        except (OSError, http.client.HTTPException): pass
        finally: c.close()
        def last(*names): return max([int(m) for n in names for m in re.findall(rb'"%s"\s*:\s*(\d+)' % n.encode(), end)] + [0])
        with self.lock: self.said["in"] += last("input_tokens", "prompt_tokens"); self.said["out"] += last("output_tokens", "completion_tokens")
    def told(self): return {"asked": self.n, "refused": self.no, **self.said}
    def close(self): self.server.shutdown(); self.server.server_close(); os.close(self.at)
