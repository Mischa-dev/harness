"""What the pretend services share: HTTP and the server's half of WebSocket, as strict as the real ones, and ways to break
things on purpose. Nothing here reaches a real service, and nothing here proves that the real one takes what this one takes.
"""
import base64, collections, email.parser, email.policy, hashlib, http.server, json, random, struct, threading, time, urllib.parse
from websocket import GUID


class HangUp(Exception): """The connection ends without an answer."""


class Peer:
    """The other end of a WebSocket. It ends the connection when the client breaks RFC 6455."""
    def __init__(self, wire, file): self.wire, self.file, self.turn, self.code, self.pongs = wire, file, threading.Lock(), None, []
    def frame(self, kind, data=b"", last=True, bits=0, mask=False, length=None):
        n = len(data); size = length if length is not None else bytes([n]) if n < 126 else b"\x7e" + struct.pack(">H", n) if n < 65536 else b"\x7f" + struct.pack(">Q", n)
        self.raw(bytes([0x80 * last | bits | kind, size[0] | 0x80 * mask]) + size[1:] + (b"\0" * 4 if mask else b"") + data)
    def raw(self, data):
        with self.turn: self.wire.sendall(data)
    def say(self, v): self.frame(1, json.dumps(v).encode())
    def close(self, code, why=""):
        try: self.frame(8, struct.pack(">H", code) + why.encode())
        except OSError: pass
        self.cut()
    def cut(self):
        try: self.wire.shutdown(2)
        except OSError: pass
    def _read(self, n):
        b = self.file.read(n)
        if len(b) < n: raise ConnectionError("gone")
        return b
    def hear(self, seconds=None):
        """The next text. `None` when the client closed or left."""
        self.wire.settimeout(seconds)
        try:
            while True:
                a, b = self._read(2); kind, n = a & 15, b & 127
                assert a & 0x80 and not a & 0x70, "in parts, or with a bit set"
                assert b & 0x80, "5.1: a client must mask"
                if n == 126: n = struct.unpack(">H", self._read(2))[0]; assert n > 125, "5.2: too long a length"
                elif n == 127: n = struct.unpack(">Q", self._read(8))[0]; assert n > 65535, "5.2: too long a length"
                mask, data = self._read(4), self._read(n); data = bytes(c ^ mask[i % 4] for i, c in enumerate(data))
                if kind == 8: self.code = struct.unpack(">H", data[:2])[0] if data else 1005; self.close(self.code if data else 1000); return None
                if kind == 9: self.frame(10, data)
                elif kind == 10: self.pongs.append(data)
                elif kind == 1: return data.decode()
                else: raise AssertionError(f"a frame of kind {kind}")
        except AssertionError as e: self.broke = str(e); self.close(1002, str(e)); return None
        except OSError: return None
    broke = ""


class StandIn:
    """`do(asked)` answers a status and JSON or bytes, and maybe headers. `talk(peer, path, query)` is for WebSockets."""
    def __init__(self):
        self.asked, self.wrong, self.turn, self.lose, self.refuse, self.peers = [], [], threading.RLock(), [], [], []
        it = self
        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *_): pass
            def go(self):
                u = urllib.parse.urlsplit(self.path)
                asked = Asked(self.command, u.path, dict(urllib.parse.parse_qsl(u.query, keep_blank_values=True)), self.headers, b"")
                if self.headers.get("upgrade", "").lower() == "websocket": return self.upgrade(asked)
                size = int(self.headers.get("content-length") or 0); asked.raw = self.rfile.read(size)
                if len(asked.raw) < size: self.close_connection = True; return     # whoever asked was killed in the middle of it
                with it.turn: it.asked.append(asked)
                try:
                    for i, (what, status, head, body) in enumerate(it.refuse):
                        if what in it.named(asked): del it.refuse[i]; return self.answer(status, body, head)
                    got = it.do(asked)
                    # It was taken, and whoever asked doesn't hear that.
                    for i, what in enumerate(it.lose):
                        if what in it.named(asked): del it.lose[i]; raise HangUp
                    if callable(got): got(self); self.close_connection = True; return       # an answer that goes on
                    self.answer(*got)
                except HangUp: self.close_connection = True; self.connection.close()
                except (BrokenPipeError, ConnectionError): self.close_connection = True
                except Exception as e: it.wrong.append(repr(e)); self.answer(500, {"stand_in": "broke"})
            do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = go
            def answer(self, status, body=None, head=()):
                raw = body if isinstance(body, bytes) else b"" if body is None else json.dumps(body).encode()
                self.send_response(status)
                for k, v in dict(head).items(): self.send_header(k, str(v))
                if status != 204: self.send_header("Content-Type", "application/octet-stream" if isinstance(body, bytes) else "application/json"); self.send_header("Content-Length", str(len(raw)))
                self.end_headers(); self.wfile.write(raw)
            def upgrade(self, asked):
                self.close_connection = True; k = self.headers.get("sec-websocket-key", "")
                if self.command != "GET" or self.headers.get("sec-websocket-version") != "13" or len(base64.b64decode(k)) != 16 or "upgrade" not in self.headers.get("connection", "").lower(): return self.answer(400, {})
                no = it.door(asked)
                if no: return self.answer(no, {})
                self.send_response(101); self.send_header("Upgrade", "websocket"); self.send_header("Connection", "Upgrade")
                self.send_header("Sec-WebSocket-Accept", base64.b64encode(hashlib.sha1(k.encode() + GUID).digest()).decode()); self.end_headers(); self.wfile.flush()
                p = Peer(self.connection, self.rfile); it.peers.append(p)
                try: it.talk(p, asked)
                except OSError: pass
                except Exception as e: it.wrong.append(repr(e))
                finally:
                    if p.broke: it.wrong.append(p.broke)
                    it.peers.remove(p); p.cut()
        class Server(http.server.ThreadingHTTPServer): 
            daemon_threads, request_queue_size = True, 128
            def handle_error(self, *_): pass      # Somebody hung up, which is what these are for.
        self.server = Server(("127.0.0.1", 0), Handler); self.port = self.server.server_address[1]; self.url = f"http://127.0.0.1:{self.port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
    def named(self, asked):
        """What `refuse` and `lose` are looked for in."""
        return f"{asked.method} {asked.path}"
    def door(self, asked): return 0
    def do(self, asked): return 404, {}
    def talk(self, peer, asked): pass
    def drop(self):
        for p in list(self.peers): p.cut()
    def close(self): self.drop(); self.server.shutdown(); self.server.server_close()


class Asked:
    def __init__(self, method, path, query, headers, raw): self.method, self.path, self.query, self.headers, self.raw, self.at = method, path, query, headers, raw, time.time()
    @property
    def json(self): return json.loads(self.raw) if self.raw else {}
    def form(self):
        """The parts of a `multipart/form-data` by name: a file's name and its bytes."""
        m = email.parser.BytesParser(policy=email.policy.HTTP).parsebytes(b"Content-Type: " + self.headers["content-type"].encode() + b"\r\n\r\n" + self.raw)
        assert m.is_multipart(), "that is no form"
        return {p.get_param("name", header="content-disposition"): (p.get_filename(), p.get_payload(decode=True)) for p in m.iter_parts()}


class Limit:
    """So many in so many seconds."""
    def __init__(self, most, seconds): self.most, self.seconds, self.was = most, seconds, collections.defaultdict(collections.deque)
    def take(self, key):
        """How long to wait, 0 if this one is fine, and how many are left."""
        now, q = time.monotonic(), self.was[key]
        while q and now - q[0] >= self.seconds: q.popleft()
        if len(q) >= self.most: return self.seconds - (now - q[0]), 0
        q.append(now); return 0, self.most - len(q)
    def reset(self, key): q = self.was[key]; return max(0, self.seconds - (time.monotonic() - q[0])) if q else 0
