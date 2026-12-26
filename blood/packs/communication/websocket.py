"""The client's half of WebSocket, RFC 6455, with nothing but Python. It is as strict as the RFC asks a client to be, and
offers no extensions and no subprotocols.

    with connect("wss://example.com/socket") as ws:
        ws.send("hello")
        while (text := ws.receive(60)) is not None: ...      # None: nothing came for a minute

One thread receives. Any thread may send. `Closed` says how it ended: its `code` is the other side's, 1006 if the
connection just broke, or ours if the other side broke the rules.
"""
import base64, hashlib, os, select, socket, ssl, struct, threading, time, urllib.parse

__all__ = ["connect", "Socket", "Closed", "Turned"]

GUID = b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11"   # RFC 6455, 1.3
MOST = 16 << 20         # The largest message, in bytes.
SLOW = 30               # How long the other side may take to accept a frame, in seconds.
HEAD = 32 << 10         # The largest answer to the handshake.
TEXT, BINARY, CLOSE, PING, PONG = 1, 2, 8, 9, 10


class Closed(ConnectionError):
    def __init__(self, code, why=""): super().__init__(f"closed with {code}{': ' + why if why else ''}"); self.code, self.why = code, why


class Turned(ConnectionError):
    """It answered the handshake with something else than a WebSocket. Its body isn't quoted, since nobody knows what is in it."""
    def __init__(self, status): super().__init__(f"it answered {status} and not with a WebSocket"); self.status = status


def is_here(host): return host in ("localhost", "::1") or host.startswith("127.") and host.replace(".", "").isdigit()


def connect(url, headers=(), timeout=30, most=MOST):
    """`url` may hold a ticket, so no error says what it is."""
    u = urllib.parse.urlsplit(url)
    if u.scheme not in ("ws", "wss") or not u.hostname or u.fragment or u.username: raise ValueError("that isn't the address of a WebSocket")
    if u.scheme == "ws" and not is_here(u.hostname): raise ValueError("without TLS, only to this machine")
    port = u.port or (443 if u.scheme == "wss" else 80)
    wire = socket.create_connection((u.hostname, port), timeout)
    try:
        wire.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        if u.scheme == "wss": wire = ssl.create_default_context().wrap_socket(wire, server_hostname=u.hostname)
        key = base64.b64encode(os.urandom(16))
        host = f"[{u.hostname}]" if ":" in u.hostname else u.hostname
        path = (u.path or "/") + (f"?{u.query}" if u.query else "")
        lines = [f"GET {path} HTTP/1.1", f"Host: {host}" + ("" if port in (80, 443) else f":{port}"), "Upgrade: websocket", "Connection: Upgrade",
                 f"Sec-WebSocket-Key: {key.decode()}", "Sec-WebSocket-Version: 13", *(f"{k}: {v}" for k, v in dict(headers).items())]
        if any(c in l for l in lines for c in "\r\n"): raise ValueError("a line break in the request")
        wire.sendall(("\r\n".join(lines) + "\r\n\r\n").encode())
        end, head = time.monotonic() + timeout, b""
        while b"\r\n\r\n" not in head:
            if len(head) > HEAD or time.monotonic() > end: raise ConnectionError("no end to its answer")
            more = wire.recv(4096)
            if not more: raise ConnectionError("it hung up during the handshake")
            head += more
        head, rest = head.split(b"\r\n\r\n", 1)
        first, *fields = head.decode("latin-1").split("\r\n")
        status = first.split(" ")
        if status[0] != "HTTP/1.1" or len(status) < 2 or not status[1].isdigit(): raise ConnectionError("it doesn't speak HTTP")
        if status[1] != "101": raise Turned(int(status[1]))
        got = {}
        for f in fields: name, _, value = f.partition(":"); name = name.lower(); got[name] = f"{got[name]}, {value.strip()}" if name in got else value.strip()
        right = base64.b64encode(hashlib.sha1(key + GUID).digest()).decode()
        # RFC 6455, 4.1: all of these, or the connection has to fail.
        if got.get("upgrade", "").lower() != "websocket" or "upgrade" not in [w.strip().lower() for w in got.get("connection", "").split(",")] or got.get("sec-websocket-accept") != right:
            raise ConnectionError("its answer to the handshake is wrong")
        if got.get("sec-websocket-extensions") or got.get("sec-websocket-protocol"): raise ConnectionError("it chose something that nobody offered")
        return Socket(wire, rest, most)
    except BaseException: wire.close(); raise


class Socket:
    def __init__(self, wire, rest=b"", most=MOST):
        self.wire, self.rest, self.most, self.turn = wire, bytearray(rest), most, threading.Lock()
        self.ending, self.parts, self.kind, self.pongs = False, bytearray(), 0, 0
        # TLS mustn't be read and written at the same time, and whoever waits to read would keep others from writing. So no
        # call here blocks, and `turn` is only held while one is made.
        wire.setblocking(False)

    def __enter__(self): return self
    def __exit__(self, *_): self.cut()

    # Sending.

    def send(self, text): self._frame(TEXT, text.encode())
    def send_bytes(self, data): self._frame(BINARY, bytes(data))
    def ping(self, data=b""): self._frame(PING, data)

    def _frame(self, kind, data):
        n, mask = len(data), os.urandom(4)      # 5.3: a new one that nobody can guess, for every frame
        head = bytes([0x80 | kind]) + (bytes([0x80 | n]) if n < 126 else b"\xfe" + struct.pack(">H", n) if n < 65536 else b"\xff" + struct.pack(">Q", n))
        if n:
            many = (mask * (n // 4 + 1))[:n]
            data = (int.from_bytes(data, "big") ^ int.from_bytes(many, "big")).to_bytes(n, "big")
        with self.turn:
            if self.ending: raise Closed(1006, "it is over")     # 5.5.1: nothing after a close
            if kind == CLOSE: self.ending = True
            left, end = memoryview(head + mask + data), time.monotonic() + SLOW
            try:
                while left:
                    try: left = left[self.wire.send(left):]
                    except (BlockingIOError, ssl.SSLWantWriteError, ssl.SSLWantReadError):
                        if not self._ready(select.POLLOUT, end - time.monotonic()): raise TimeoutError from None
            # Part of a frame may be out, so nothing more can be said on this one.
            except (OSError, ValueError) as e: self.ending = True; raise Closed(1006, type(e).__name__) from None

    def close(self, code=1000, why=""):
        """Says goodbye, and gives the other side half a second to leave. `cut` ends it without a word."""
        try: self._frame(CLOSE, struct.pack(">H", code) + why.encode()[:123])
        except Closed: pass
        # 7.1.1: the server hangs up first. If we do while it still talks, the system may take back our goodbye.
        end = time.monotonic() + 0.5
        while self._ready(select.POLLIN, end - time.monotonic()):
            try:
                with self.turn: more = self.wire.recv(65536)
                if not more: break
            except (BlockingIOError, ssl.SSLWantReadError): continue
            except (OSError, ValueError): break
        self.cut()

    def cut(self):
        self.ending = True
        # Another thread may wait on it, and only this wakes that one.
        try: self.wire.shutdown(socket.SHUT_RDWR)
        except OSError: pass
        self.wire.close()

    def _ready(self, what, seconds):
        """Whether it can be done now. An end or an error is for the next call to find."""
        fd = self.wire.fileno()
        if fd < 0: return True
        p = select.poll(); p.register(fd, what); return bool(p.poll(None if seconds is None else max(0, seconds) * 1000))

    # Receiving.

    def receive(self, seconds=None):
        """The next message, `str` or `bytes`. `None` if none was complete after so long; what came of it is kept."""
        end = None if seconds is None else time.monotonic() + seconds
        while True:
            try: frame = self._take()
            except Closed as e:
                if not self.ending: self.close(e.code, e.why)
                raise
            if frame is not None:
                got = self._heed(*frame)
                if got is not None: return got
                continue
            left = None if end is None else end - time.monotonic()
            if left is not None and left <= 0: return None
            try:
                with self.turn: more = self.wire.recv(65536)
            except (BlockingIOError, ssl.SSLWantReadError, ssl.SSLWantWriteError): self._ready(select.POLLIN, left); continue
            except (OSError, ValueError) as e: self.cut(); raise Closed(1006, type(e).__name__) from None
            if not more: self.cut(); raise Closed(1006, "it hung up")
            self.rest += more

    def _take(self):
        """One frame of what is here, or nothing yet."""
        b = self.rest
        if len(b) < 2: return None
        last, kind, n, at = b[0] & 0x80, b[0] & 0x0f, b[1] & 0x7f, 2
        if b[0] & 0x70: raise Closed(1002, "a bit that nobody agreed on")                    # 5.2
        if b[1] & 0x80: raise Closed(1002, "a server must not mask")                          # 5.1
        if kind not in (0, TEXT, BINARY, CLOSE, PING, PONG): raise Closed(1002, "an unknown kind of frame")
        if kind >= CLOSE and (not last or n > 125): raise Closed(1002, "a control frame that is too long or in parts")   # 5.5
        if n == 126:
            if len(b) < 4: return None
            n, at = struct.unpack_from(">H", b, 2)[0], 4
            if n < 126: raise Closed(1002, "a length that isn't as short as it could be")
        elif n == 127:
            if len(b) < 10: return None
            n, at = struct.unpack_from(">Q", b, 2)[0], 10
            if n < 65536 or n >> 63: raise Closed(1002, "a length that isn't as short as it could be")
        # 5.4: parts follow each other, and only control frames may come between them.
        if kind == 0 and not self.kind or kind in (TEXT, BINARY) and self.kind: raise Closed(1002, "parts in the wrong order")
        if kind < CLOSE and n + len(self.parts) > self.most: raise Closed(1009, "too large")
        if len(b) < at + n: return None
        data = bytes(b[at:at + n]); del b[:at + n]
        return last, kind, data

    def _heed(self, last, kind, data):
        if kind == PING: self._frame(PONG, data)
        elif kind == PONG: self.pongs += 1
        elif kind == CLOSE:
            code, why = 1005, ""
            if len(data) == 1: self.close(1002); raise Closed(1002, "half a reason for closing")
            if data:
                code = struct.unpack(">H", data[:2])[0]
                # 7.4: these can't be sent, or mean nothing yet.
                if not (1000 <= code <= 1003 or 1007 <= code <= 1014 or 3000 <= code <= 4999): self.close(1002); raise Closed(1002, f"it closed with {code}")
                try: why = data[2:].decode()
                except UnicodeDecodeError: self.close(1007); raise Closed(1007, "its reason isn't UTF-8") from None
            self.close(1000 if code == 1005 else code)
            raise Closed(code, why)
        else:
            self.kind, self.parts = self.kind or kind, self.parts + data
            if last:
                kind, whole = self.kind, bytes(self.parts); self.kind, self.parts = 0, bytearray()
                if kind == BINARY: return whole
                try: return whole.decode()
                except UnicodeDecodeError: self.close(1007); raise Closed(1007, "text that isn't UTF-8") from None
        return None
