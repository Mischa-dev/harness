"""The small WebSocket client against RFC 6455: what a client has to do, and what a server may not do.

    python3 packs/communication/test_websocket.py [words of a test's name]
"""
import os, pathlib, socket, struct, subprocess, sys, tempfile, threading, time
HERE = pathlib.Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[1] / "full")]
import e2e, stand_in, websocket
from websocket import Closed, Turned, connect


class Server(stand_in.StandIn):
    """Does with each connection what a test says."""
    def __init__(self, do): self.does = do; super().__init__()
    def talk(self, peer, asked): self.does(peer)

def with_(do, use, most=1 << 20):
    s = Server(do)
    try:
        with connect(s.url.replace("http", "ws"), most=most) as ws: return use(ws)
    finally: s.close(); assert not s.wrong, s.wrong

def ends(do, code, most=1 << 20):
    """The client ends it with this code, and says so to the server."""
    heard = []
    def talk(p): do(p); p.hear(5); heard.append(p.code)
    def use(ws):
        try: got = ws.receive(5)
        except Closed as e: return e.code
        raise AssertionError(f"it took {got!r}")
    got = with_(talk, use, most); end = time.time() + 5
    while not heard and time.time() < end: time.sleep(0.01)
    assert (got, heard) == (code, [code]), (got, heard, code)

def test_every_length_and_both_ways():
    sizes = (0, 1, 125, 126, 127, 65535, 65536, 300_000)
    def echo(p):
        for n in sizes: t = p.hear(5); assert len(t) == n; p.frame(1, t.encode())
        p.hear(5)
    def use(ws):
        for n in sizes: ws.send("x" * n); assert ws.receive(5) == "x" * n, n
    with_(echo, use)

def test_parts_with_control_frames_between_them():
    pongs = []
    def talk(p):
        p.frame(1, "gr".encode() + b"\xc3", last=False); p.frame(9, b"are you there"); p.frame(0, b"\xbc", last=False); p.frame(10, b"nobody asked"); p.frame(0, b"", last=False); p.frame(0, b"n"); p.frame(2, b"\x00\xff")
        p.hear(5); pongs.extend(p.pongs)
    def use(ws): assert ws.receive(5) == "grün" and ws.receive(5) == b"\x00\xff"; ws.close()
    with_(talk, use); time.sleep(0.1); assert pongs == [b"are you there"], pongs

def test_one_byte_at_a_time():
    def talk(p):
        raw = b"\x01\x03abc\x89\x00\x80\x7e" + struct.pack(">H", 200) + b"d" * 200
        for b in raw: p.raw(bytes([b])); time.sleep(0.0005)
        p.hear(5)
    def use(ws):
        end = time.time() + 5
        while time.time() < end:
            got = ws.receive(0.002)      # What came so far has to survive each of these.
            if got is not None: assert got == "abc" + "d" * 200; return
        raise AssertionError("nothing came")
    with_(talk, use)

def test_what_a_server_may_not_do():
    for name, do, code in (
        ("mask", lambda p: p.frame(1, b"hi", mask=True), 1002),
        ("rsv1", lambda p: p.frame(1, b"hi", bits=0x40), 1002), ("rsv2", lambda p: p.frame(1, b"hi", bits=0x20), 1002), ("rsv3", lambda p: p.frame(9, b"", bits=0x10), 1002),
        *((f"kind {k}", lambda p, k=k: p.frame(k, b""), 1002) for k in (3, 7, 11, 15)),
        ("long ping", lambda p: p.frame(9, b"x" * 126), 1002), ("ping in parts", lambda p: p.frame(9, b"x", last=False), 1002), ("close in parts", lambda p: p.frame(8, b"\x03\xe8", last=False), 1002),
        ("goes on with nothing", lambda p: p.frame(0, b"x"), 1002), ("begins twice", lambda p: (p.frame(1, b"a", last=False), p.frame(1, b"b")), 1002),
        ("126 for 5", lambda p: p.frame(1, b"hello", length=b"\x7e\x00\x05"), 1002), ("127 for 126", lambda p: p.frame(1, b"x" * 126, length=b"\x7f" + struct.pack(">Q", 126)), 1002),
        ("63rd bit", lambda p: p.frame(1, b"x", length=b"\x7f" + struct.pack(">Q", 1 << 63 | 1)), 1002),
        ("no UTF-8", lambda p: p.frame(1, b"\xff\xfe"), 1007), ("half a letter", lambda p: p.frame(1, b"gr\xc3"), 1007), ("a surrogate", lambda p: p.frame(1, b"\xed\xa0\x80"), 1007),
        ("too large", lambda p: p.frame(1, b"x" * 2000), 1009), ("too large in parts", lambda p: (p.frame(1, b"x" * 800, last=False), p.frame(0, b"x" * 800)), 1009),
        ("too large, only said", lambda p: p.frame(1, b"", length=b"\x7f" + struct.pack(">Q", 1 << 40)), 1009),
        ("one byte of a reason", lambda p: p.frame(8, b"\x03"), 1002), ("reason without UTF-8", lambda p: p.frame(8, b"\x03\xe8\xff"), 1007),
        *((f"code {c}", lambda p, c=c: p.frame(8, struct.pack(">H", c)), 1002) for c in (0, 999, 1004, 1005, 1006, 1015, 1016, 2999, 5000))):
        try: ends(do, code, most=1000)
        except AssertionError as e: raise AssertionError(f"{name}: {e}") from None

def test_how_it_ends():
    for data, code, why, back in ((b"\x03\xe8", 1000, "", 1000), (b"\x0f\xa4no", 4004, "no", 4004), (b"", 1005, "", 1000)):
        heard = []
        def talk(p): p.frame(8, data); p.frame(1, b"after the end"); p.hear(5); heard.append(p.code)
        def use(ws):
            try: ws.receive(5); raise AssertionError("no end")
            except Closed as e: assert (e.code, e.why) == (code, why), e
            try: ws.send("x"); raise AssertionError("said after the end")
            except Closed: pass
        with_(talk, use); time.sleep(0.1); assert heard == [back], heard
    def leaves(ws):
        try: ws.receive(5); raise AssertionError("no end")
        except Closed as e: assert e.code == 1006, e
    with_(lambda p: p.cut(), leaves); with_(lambda p: (p.raw(b"\x81\x05he"), p.cut()), leaves)

def raw(answer):
    """A server that says exactly this to the handshake. `{accept}` is the right one."""
    import base64, hashlib
    s = socket.socket(); s.bind(("127.0.0.1", 0)); s.listen()
    def go():
        w, _ = s.accept(); head = w.recv(65536).decode(); key = head.split("Sec-WebSocket-Key: ")[1].split("\r\n")[0]
        w.sendall(answer.replace(b"{accept}", base64.b64encode(hashlib.sha1(key.encode() + websocket.GUID).digest()))); time.sleep(0.2); w.close()
    threading.Thread(target=go, daemon=True).start(); return f"ws://127.0.0.1:{s.getsockname()[1]}/"

def test_the_handshake():
    good = b"HTTP/1.1 101 Switching Protocols\r\nUPGRADE: WebSocket\r\nconnection: keep-alive, Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n"
    with connect(raw(good + b"\x81\x02hi")) as ws: assert ws.receive(2) == "hi"        # the first frame in the same packet
    for name, bad in (("accept", good.replace(b"{accept}", b"AAAAAAAAAAAAAAAAAAAAAAAAAAA=")), ("no upgrade", good.replace(b"UPGRADE: WebSocket\r\n", b"")), ("no connection", good.replace(b"keep-alive, Upgrade", b"keep-alive")),
                      ("extension", good.replace(b"\r\n\r\n", b"\r\nSec-WebSocket-Extensions: permessage-deflate\r\n\r\n")), ("protocol", good.replace(b"\r\n\r\n", b"\r\nSec-WebSocket-Protocol: chat\r\n\r\n")),
                      ("half", b"HTTP/1.1 101 Switching"), ("no HTTP", b"SSH-2.0-x\r\n\r\n"), ("endless", b"HTTP/1.1 101 x\r\n" + b"a: b\r\n" * 10_000)):
        try: connect(raw(bad), timeout=3).cut()
        except ConnectionError as e: assert not isinstance(e, Turned), name
        else: raise AssertionError(name)
    for status in (200, 302, 401, 429, 503):
        try: connect(raw(f"HTTP/1.1 {status} x\r\nLocation: ws://127.0.0.1:1/\r\nContent-Length: 6\r\n\r\nsecret".encode())); raise AssertionError(status)
        except Turned as e: assert e.status == status and "secret" not in str(e)
    for url in ("http://localhost/", "ws://example.com/", "ws://127.0.0.1.example.com/", "wss:///x", "wss://user:pw@example.com/"):
        try: connect(url); raise AssertionError(url)
        except ValueError as e: assert url not in str(e)

def test_an_address_is_never_told():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    for url in (f"ws://127.0.0.1:{port}/?ticket=hush", raw(b"HTTP/1.1 403 no\r\n\r\n") + "?ticket=hush"):
        try: connect(url); raise AssertionError("it took that")
        except OSError as e: assert "hush" not in repr(e), e

def test_many_threads_say_whole_things():
    got = []
    def talk(p):
        while len(got) < 400: got.append(p.hear(10)); p.frame(1, b"y" * 5000)
        p.hear(5)
    def use(ws):
        ts = [threading.Thread(target=lambda n=n: [ws.send(f"{n}" * 3000) for _ in range(100)]) for n in range(4)]
        for t in ts: t.start()
        for _ in range(400): assert ws.receive(10) == "y" * 5000
        for t in ts: t.join()
    with_(talk, use); assert len(got) == 400 and all(len(set(g)) == 1 and len(g) == 3000 for g in got)

def test_cutting_it_wakes_whoever_waits():
    def use(ws):
        ended = []
        def wait():
            try: ws.receive()
            except Closed as e: ended.append(e.code)
        t = threading.Thread(target=wait); t.start(); time.sleep(0.1); ws.cut(); t.join(3); assert ended == [1006], ended
    with_(lambda p: p.hear(5), use)

def test_it_checks_who_is_there():
    """TLS with a certificate that nobody vouches for."""
    import ssl
    d = tempfile.mkdtemp(); subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", d + "/k", "-out", d + "/c", "-days", "2", "-subj", "/CN=localhost"], check=True, capture_output=True)
    c = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(d + "/c", d + "/k"); s = socket.socket(); s.bind(("127.0.0.1", 0)); s.listen()
    def go():
        try: c.wrap_socket(s.accept()[0], server_side=True)
        except OSError: pass
    threading.Thread(target=go, daemon=True).start()
    try: connect(f"wss://localhost:{s.getsockname()[1]}/", timeout=5); raise AssertionError("it trusted that")
    except ssl.SSLCertVerificationError: pass

def test_over_tls():
    import ssl
    d = tempfile.mkdtemp(); subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", d + "/k", "-out", d + "/c", "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"], check=True, capture_output=True)
    c = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(d + "/c", d + "/k"); n = 40
    def talk(p):
        for i in range(n): t = p.hear(10); p.frame(1, t.encode())
        p.hear(5)
    s = Server(talk); s.server.socket = c.wrap_socket(s.server.socket, server_side=True)
    code = ("import sys,threading; sys.path.insert(0, sys.argv[1]); from websocket import connect\n"
            f"ws = connect('wss://localhost:{s.port}/'); t = threading.Thread(target=lambda: [ws.send(chr(97 + i % 26) * 20000) for i in range({n})]); t.start()\n"
            f"for i in range({n}): assert ws.receive(10) == chr(97 + i % 26) * 20000\nt.join(); ws.close(); print('fine')")
    out = subprocess.run([sys.executable, "-c", code, str(HERE)], env={**os.environ, "SSL_CERT_FILE": d + "/c"}, capture_output=True, text=True, timeout=60); s.close()
    assert out.stdout == "fine\n", out.stderr

if __name__ == "__main__": e2e.main(globals().copy(), sys.argv[1:])
