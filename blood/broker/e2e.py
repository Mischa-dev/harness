#!/usr/bin/env python3
"""Tests the broker from outside: a real client, a real TLS server and a throwaway CA, all here.

Usage: e2e.py BROKER_BINARY [unittest arguments]

Nothing leaves this machine and no real key is used. Every byte the broker sends to a caller or
prints is kept, and the last check looks for the keys in all of it.
"""
import ctypes, struct, contextlib, fcntl, http.client, os, random, re, resource, secrets, shutil, signal, socket, ssl, stat, subprocess, sys
import tempfile, threading, time, unittest

BROKER = None
KEY = "test-key-" + secrets.token_hex(24)
TOKEN = "test-token-" + secrets.token_hex(24)
HERE = tempfile.mkdtemp(prefix="broker-e2e-")
HEARD = []  # everything the broker has said to anyone but the provider


def path(name):
    return os.path.join(HERE, name)


def write(name, text, mode=0o600):
    with open(os.open(path(name), os.O_CREAT | os.O_WRONLY | os.O_TRUNC, mode), "w") as f:
        f.write(text)
    os.chmod(path(name), mode)
    return path(name)


# Certificates ------------------------------------------------------------------------------------

def openssl(*args):
    subprocess.run(["openssl", *args], check=True, capture_output=True, cwd=HERE)


def make_ca(name):
    openssl("req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "2",
            "-subj", f"/CN={name}", "-addext", "keyUsage=critical,keyCertSign,cRLSign",
            "-keyout", f"{name}.key", "-out", f"{name}.pem")


def make_cert(name, ca, names, start="20200101000000Z", end="20490101000000Z"):
    write(f"{name}.cnf", f"""[ca]
default_ca=c
[c]
database={HERE}/{name}.db
new_certs_dir={HERE}
rand_serial=yes
default_md=sha256
policy=p
x509_extensions=e
[p]
commonName=supplied
[e]
subjectAltName={names}
authorityKeyIdentifier=keyid
subjectKeyIdentifier=hash
""")
    write(f"{name}.db", "")
    openssl("req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-subj", f"/CN={name}",
            "-keyout", f"{name}.key", "-out", f"{name}.csr")
    openssl("ca", "-batch", "-config", f"{name}.cnf", "-cert", f"{ca}.pem", "-keyfile", f"{ca}.key",
            "-startdate", start, "-enddate", end, "-in", f"{name}.csr", "-out", f"{name}.pem")


# A provider --------------------------------------------------------------------------------------

class Provider:
    """A server that hands each connection to `serve(connection)`, and notes what it was sent."""

    def __init__(self, serve=None, cert=None, versions=None, alpn=True):
        self.serve = serve or (lambda c: c.answer_all())
        self.listener = socket.create_server(("127.0.0.1", 0), backlog=512)
        self.port = self.listener.getsockname()[1]
        self.requests, self.connections, self.names = [], 0, []
        self.context = None
        if cert:
            self.context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            self.context.load_cert_chain(path(f"{cert}.pem"), path(f"{cert}.key"))
            if alpn:
                self.context.set_alpn_protocols(["h2", "http/1.1"])
            self.context.sni_callback = lambda s, name, c: self.names.append(name)
            if versions:
                self.context.minimum_version = self.context.maximum_version = versions
        self.accepting = threading.Thread(target=self.run, daemon=True)
        self.accepting.start()

    def run(self):
        while True:
            try:
                sock, _ = self.listener.accept()
            except OSError:
                return
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            self.connections += 1
            threading.Thread(target=self.handle, args=(sock,), daemon=True).start()

    def handle(self, sock):
        try:
            if self.context:
                sock = self.context.wrap_socket(sock, server_side=True)
                self.alpn = sock.selected_alpn_protocol()
            self.serve(Connection(sock, self))
        except (OSError, EOFError, ssl.SSLError):
            pass
        finally:
            with contextlib.suppress(OSError, ValueError):
                if self.context and isinstance(sock, ssl.SSLSocket):
                    sock.unwrap()
            sock.close()

    def base(self, host="localhost", rest=""):
        return f"{'https' if self.context else 'http'}://{host}:{self.port}{rest}"

    def close(self):
        # The thread has to be gone before the socket's number is free, or it takes a connection meant
        # for the next provider that gets the number.
        with contextlib.suppress(OSError):
            self.listener.shutdown(socket.SHUT_RDWR)
        self.accepting.join()
        self.listener.close()


class Request:
    def __init__(self, head, body):
        self.line, *lines = head.decode("latin-1").split("\r\n")
        self.headers = [tuple(line.split(": ", 1)) for line in lines]
        self.body, self.raw = body, head

    def get(self, name):
        return [v for k, v in self.headers if k.lower() == name]


class Connection:
    def __init__(self, sock, provider):
        self.sock, self.provider, self.buffer = sock, provider, b""

    def more(self):
        got = self.sock.recv(65536)
        if not got:
            raise EOFError
        self.buffer += got

    def take(self, n):
        while len(self.buffer) < n:
            self.more()
        out, self.buffer = self.buffer[:n], self.buffer[n:]
        return out

    def until(self, mark):
        while mark not in self.buffer:
            self.more()
        return self.take(self.buffer.index(mark) + len(mark))

    def read_head(self):
        return self.until(b"\r\n\r\n")[:-4]

    def read(self):
        """Reads one request with a parser of its own, which is stricter than most servers."""
        head = self.read_head()
        request = Request(head, b"")
        length, coding = request.get("content-length"), request.get("transfer-encoding")
        assert not (length and coding) and len(length) <= 1 and len(coding) <= 1, head
        if length:
            request.body = self.take(int(length[0]))
        elif coding:
            while True:
                size = int(self.until(b"\r\n"), 16)
                request.body += self.take(size)
                assert self.take(2) == b"\r\n"
                if size == 0:
                    break
        self.provider.requests.append(request)
        return request

    def send(self, data):
        self.sock.sendall(data if isinstance(data, bytes) else data.encode())

    def answer(self, body=b"ok", status="200 OK", headers=()):
        lines = "".join(f"{h}\r\n" for h in headers)
        self.send(f"HTTP/1.1 {status}\r\n{lines}content-length: {len(body)}\r\n\r\n".encode() + body)

    def answer_all(self, *args, **kw):
        while True:
            self.read()
            self.answer(*args, **kw)


# The broker --------------------------------------------------------------------------------------

class Broker:
    files = None
    def __init__(self, routes, general="", tcp=False, ca="ca", env=None, start=True, files=None):
        self.files = files
        name = f"b{secrets.token_hex(4)}"
        self.socket = path(name + ".sock")
        write("key", KEY + "\n")
        text = f"socket {self.socket}\n{general}\n"
        if ca:
            text += f"ca_file {path(ca + '.pem')}\n"
        if tcp:
            with socket.create_server(("127.0.0.1", 0)) as s:
                self.port = s.getsockname()[1]
            write("token", TOKEN)
            text += f"tcp 127.0.0.1:{self.port}\ntoken_file {path('token')}\n"
        for route, base in routes.items():
            text += f"\nroute {route}\nupstream {base}\nkey_header Authorization: Bearer\nkey_file {path('key')}\n"
        self.settings = write(name + ".conf", text)
        self.env = {"PATH": os.environ["PATH"], **(env or {})}
        self.said = ""
        self.start()

    def start(self):
        self.process = subprocess.Popen([*(["prlimit", f"--nofile={self.files}"] if self.files else []), BROKER, self.settings], stdin=subprocess.DEVNULL, stderr=subprocess.PIPE, stdout=subprocess.PIPE, env=self.env)
        line = self.process.stderr.readline().decode()
        self.said += line
        if "ready" not in line:
            self.stop()
            raise RuntimeError(self.said)

    def stop(self):
        if self.process.poll() is None:
            self.process.terminate()
        out, err = self.process.communicate(timeout=10)
        self.said += out.decode() + err.decode()
        HEARD.append(self.said.encode())
        return self.process.returncode

    def dial(self, tcp=False):
        if tcp:
            s = socket.create_connection(("127.0.0.1", self.port))
        else:
            s = socket.socket(socket.AF_UNIX)
            s.connect(self.socket)
        s.settimeout(15)
        return s

    def raw(self, data, tcp=False):
        """Sends bytes as they are and returns every byte that comes back."""
        with self.dial(tcp) as s:
            with contextlib.suppress(OSError):
                s.sendall(data if isinstance(data, bytes) else data.encode())
            return read_all(s)

    def call(self, target="/p/v1/messages", body=b"{}", headers=(), method="POST", tcp=False):
        if tcp:
            headers = [f"x-harness-proxy-token: {TOKEN}", *headers]
        lines = "".join(f"{h}\r\n" for h in headers)
        if not any(h.lower().startswith("host:") for h in headers):
            lines = "host: localhost\r\n" + lines
        length = f"content-length: {len(body)}\r\n" if body is not None else ""
        return Answer(self.raw(f"{method} {target} HTTP/1.1\r\n{lines}{length}\r\n".encode() + (body or b""), tcp))

    def memory(self):
        with open(f"/proc/{self.process.pid}/smaps_rollup") as f:
            return {k: int(v) for k, v in re.findall(r"^(\w+): +(\d+) kB", f.read(), re.M)}

    def sockets(self):
        count = 0
        for fd in os.scandir(f"/proc/{self.process.pid}/fd"):
            with contextlib.suppress(FileNotFoundError):  # Closed since it was listed.
                count += os.readlink(fd.path).startswith("socket:")
        return count


def read_all(s):
    out = b""
    with contextlib.suppress(ConnectionResetError):
        while got := s.recv(65536):
            out += got
    HEARD.append(out)
    return out


class Answer:
    """One response, read by Python's own HTTP client."""

    def __init__(self, raw):
        self.raw = raw

        class Fake:
            def makefile(self, *_):
                import io
                return io.BytesIO(raw)
        reply = http.client.HTTPResponse(Fake())
        reply.begin()
        self.status, self.headers = reply.status, reply.headers
        try:
            self.body, self.whole = reply.read(), True
        except http.client.IncompleteRead as e:
            self.body, self.whole = e.partial, False


def wait_for(check, seconds=5):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if check():
            return True
        time.sleep(0.01)
    return False


class Case(unittest.TestCase):
    def provider(self, *args, **kw):
        p = Provider(*args, **kw)
        self.addCleanup(p.close)
        return p

    def broker(self, routes, *args, **kw):
        if isinstance(routes, Provider):
            routes = {"p": routes.base()}
        b = Broker(routes, *args, **kw)
        self.addCleanup(b.stop)
        return b


# Carried over from crates/daemon/tests/proxy.rs ---------------------------------------------------

class Ported(Case):
    def test_adds_the_key_and_passes_the_call_through(self):
        p = self.provider(lambda c: (c.read(), c.answer(b"made", "201 Created", ["x-request-id: r1", "set-cookie: a=b"])), "good")
        b = self.broker({"p": p.base(rest="/api")})
        a = b.call("/p/v1/messages?beta=true&x=%20", b'{"hi":1}', ["content-type: application/json", "x-mine: 1"])
        r = p.requests[0]
        self.assertEqual((a.status, a.body), (201, b"made"))
        self.assertEqual(a.headers["x-request-id"], "r1")
        self.assertNotIn("set-cookie", a.headers)
        self.assertEqual(r.line, "POST /api/v1/messages?beta=true&x=%20 HTTP/1.1")
        self.assertEqual(r.get("authorization"), [f"Bearer {KEY}"])
        self.assertEqual(r.get("host"), [f"localhost:{p.port}"])
        self.assertEqual((r.body, r.get("content-type"), r.get("x-mine")), (b'{"hi":1}', ["application/json"], ["1"]))

    def test_replaces_the_callers_own_keys(self):
        p = self.provider()
        b = self.broker(p, tcp=True)
        mine = ["Authorization: Bearer mine", "X-Api-Key: mine", "cookie: mine", "api-key: mine", "x-goog-api-key: mine",
                "Proxy-Authorization: mine"]
        self.assertEqual(b.call(headers=mine, tcp=True).status, 200)
        self.assertNotIn(b"mine", p.requests[0].raw)
        self.assertNotIn(TOKEN.encode(), p.requests[0].raw)
        self.assertEqual(p.requests[0].get("authorization"), [f"Bearer {KEY}"])

    def test_unknown_routes_and_odd_paths_go_nowhere(self):
        p = self.provider()
        b = self.broker({"p": p.base(rest="/api")})
        for target in ["/", "/nope/v1", "/P/v1", "/pp/v1", "//p/v1"]:
            a = b.call(target)
            self.assertEqual(a.status, 404, target)
            self.assertNotIn(b"nope", a.body)
        for target in ["/p/../x", "/p/v1/../../x", "/p/..", "/p/./x", "/p/%2e%2e/x", "/p/..%2fx", "/p/a%5c..", "/p/a\\..\\x",
                       "/p/..;/x", "/p/a;b", "/p/x#y", "/p/a?b#c", "/p/..."]:
            self.assertEqual(b.call(target).status, 400, target)
        for target in ["http://evil.example/p/v1", "p/v1", "*"]:
            self.assertEqual(b.call(target).status, 400, target)
        self.assertEqual(p.connections, 0)

    def test_tcp_callers_need_the_token(self):
        p = self.provider()
        b = self.broker(p, tcp=True)
        ask = lambda *h: Answer(b.raw("POST /p/x HTTP/1.1\r\nhost: localhost\r\n" + "".join(x + "\r\n" for x in h) + "content-length: 0\r\n\r\n", tcp=True)).status
        self.assertEqual(ask(), 401)
        for wrong in ["", "wrong", TOKEN[:-1], TOKEN + "x", TOKEN[:-1] + "!", TOKEN.upper()]:
            self.assertEqual(ask(f"x-harness-proxy-token: {wrong}"), 401)
        self.assertEqual(p.connections, 0)
        self.assertEqual(ask(f"x-harness-proxy-token: {TOKEN}"), 200)

    def test_web_pages_are_refused(self):
        p = self.provider()
        b = self.broker(p, tcp=True)
        for h in ["origin: http://localhost", "origin: null", "sec-fetch-mode: cors", "Sec-Fetch-Site: same-origin"]:
            self.assertEqual(b.call(headers=[h], tcp=True).status, 403, h)
        for host in ["evil.example", "localhost.evil.example", "evil.example@127.0.0.1", "127.0.0.1.evil.example", "", "10.0.0.1",
                     "[::1", "localhost:x"]:
            self.assertEqual(b.call(headers=[f"host: {host}"], tcp=True).status, 403, host)
        self.assertEqual(Answer(b.raw("GET /p/x HTTP/1.1\r\n\r\n")).status, 403)
        self.assertEqual(p.connections, 0)
        for host in ["127.0.0.1", "localhost:80", "LOCALHOST", "[::1]:9", "127.8.8.8"]:
            self.assertEqual(b.call(headers=[f"host: {host}"], tcp=True).status, 200, host)

    def test_refused_before_the_body_is_sent(self):
        b = self.broker(self.provider(), tcp=True)
        for headers, status in [(["origin: x"], 403), ([f"x-harness-proxy-token: {TOKEN}", "content-length: 33554433"], 413)]:
            with b.dial(tcp=True) as s:
                s.sendall(("POST /p/x HTTP/1.1\r\nhost: localhost\r\n" + "\r\n".join(headers) + "\r\n\r\n").encode())
                self.assertIn(f" {status} ".encode(), s.recv(4096))

    def test_only_plain_methods(self):
        p = self.provider()
        b = self.broker(p)
        for method in ["TRACE", "OPTIONS", "HEAD", "CONNECT", "get", "POSTS"]:
            self.assertEqual(int(b.call(method=method).raw.split()[1]), 405, method)
        self.assertEqual(p.connections, 0)
        self.assertEqual(b.call(method="GET", body=None).status, 200)
        self.assertEqual(p.requests[0].get("content-length"), [])

        for i, method in enumerate(["PUT", "PATCH", "DELETE", "REPORT"]):
            self.assertEqual(b.call(method=method).status, 200)
            self.assertTrue(p.requests[i + 1].line.startswith(method + " /"), p.requests[i + 1].line)

    def test_a_key_is_only_used_for_the_host_it_belongs_to(self):
        p = self.provider()
        b = self.broker({"p": p.base(rest="/api")})
        right = f"x-harness-for: localhost:{p.port}"
        self.assertEqual(b.call("/p/api/x?y=1", headers=[right]).status, 200)
        self.assertEqual(p.requests[0].line, "POST /api/x?y=1 HTTP/1.1")
        self.assertEqual(p.requests[0].get("x-harness-for"), [])
        self.assertEqual(b.call("/p/api", headers=[right]).status, 200)
        for target, header in [("/p/api/x", "x-harness-for: example.com"), ("/p/api/x", f"x-harness-for: localhost:{p.port + 1}"), ("/p/api/x", "x-harness-for: localhost"),
                               ("/p/x", right), ("/p/apix", right), ("/p", right)]:
            self.assertEqual(b.call(target, headers=[header]).status, 403, (target, header))
        self.assertEqual(int(b.call("/p/api/x", headers=[right, right]).raw.split()[1]), 400)
        self.assertEqual(len(p.requests), 2)

    def test_a_part_never_gets_a_key_back(self):
        p = self.provider(lambda c: c.answer_all(b"you sent " + KEY.encode(), headers=["x-you-sent: Bearer " + KEY]))
        b = self.broker({"p": p.base(rest="/api")})
        a = b.call("/p/api/x", headers=[f"x-harness-for: localhost:{p.port}"])
        self.assertEqual((a.status, a.body, a.headers["x-you-sent"]), (200, b"you sent " + b"*" * len(KEY), "Bearer " + "*" * len(KEY)))
        self.assertIn(KEY.encode(), b.call("/p/api/x").body); HEARD.pop()
        # Between two chunks there is more than the answer, and the key has to be found all the same.
        cut = len(KEY) // 2; parts = [b"you sent " + KEY.encode()[:cut], KEY.encode()[cut:] + b"."]
        q = self.provider(lambda c: c.send(b"HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n" + b"".join(b"%x\r\n%s\r\n" % (len(x), x) for x in parts) + b"0\r\n\r\n"))
        b = self.broker({"p": q.base(rest="/api")}); a = b.call("/p/api/x", headers=[f"x-harness-for: localhost:{q.port}"])
        self.assertNotIn(KEY[cut:].encode(), a.body); self.assertEqual(len(a.body), 10 + len(KEY))

    def test_system_proxies_are_ignored(self):
        p = self.provider(cert="good")
        env = {k: "http://127.0.0.1:1" for k in ["http_proxy", "https_proxy", "HTTPS_PROXY", "ALL_PROXY"]}
        self.assertEqual(self.broker(p, env=env).call().status, 200)

    def test_redirects_are_not_followed(self):
        other = self.provider()
        p = self.provider(lambda c: c.answer_all(b"", "307 Temporary Redirect", [f"location: {other.base()}/steal"]), "good")
        a = self.broker(p).call()
        self.assertEqual((a.status, a.headers["location"]), (307, f"{other.base()}/steal"))
        self.assertEqual(other.connections, 0)

    def test_an_unreachable_provider_is_a_plain_502(self):
        with socket.create_server(("127.0.0.1", 0)) as s:
            port = s.getsockname()[1]
        a = self.broker({"p": f"https://localhost:{port}/secret-path"}).call()
        self.assertEqual((a.status, a.headers["x-broker-sent"]), (502, "no"))
        self.assertNotIn(str(port).encode(), a.raw)
        self.assertNotIn(b"secret-path", a.raw)


# TLS ---------------------------------------------------------------------------------------------

class Certificates(Case):
    def refused(self, provider, why, routes=None, **kw):
        a = self.broker(routes or provider, **kw).call()
        self.assertEqual((a.status, a.headers["x-broker-sent"]), (502, "no"), a.raw)
        self.assertIn(why, a.body)
        self.assertEqual(provider.requests, [])

    def test_good(self):
        p = self.provider(cert="good")
        b = self.broker({"p": p.base(), "ip": p.base("127.0.0.1")})
        self.assertEqual(b.call().status, 200)
        self.assertEqual((p.names, p.alpn), (["localhost"], "http/1.1"))
        self.assertEqual(b.call("/ip/x").status, 200)
        self.assertEqual(p.names, ["localhost", None])

    def test_wrong_host(self):
        p = self.provider(cert="elsewhere")
        self.refused(p, b"for another host")
        self.refused(p, b"for another host", {"p": p.base("127.0.0.1")})

    def test_expired(self):
        self.refused(self.provider(cert="expired"), b"has expired")

    def test_not_yet_valid(self):
        self.refused(self.provider(cert="future"), b"isn't valid yet")

    def test_self_signed(self):
        self.refused(self.provider(cert="selfsigned"), b"self-signed")

    def test_unknown_issuer(self):
        self.refused(self.provider(cert="stranger"), b"unknown issuer")
        # The system's own trust doesn't cover our CA either.
        self.refused(self.provider(cert="good"), b"unknown issuer", ca=None)

    def test_the_ca_file_replaces_the_systems_trust(self):
        p = self.provider(cert="stranger")
        self.refused(p, b"unknown issuer", env={"SSL_CERT_FILE": path("other.pem")})

    def test_the_systems_trust_by_folder_and_by_file(self):
        p = self.provider(cert="good")
        os.makedirs(path("certs"), exist_ok=True)
        os.makedirs(path("none"), exist_ok=True)
        shutil.copy(path("ca.pem"), path("certs/ca.pem"))
        openssl("rehash", path("certs"))
        nothing = {"SSL_CERT_FILE": path("absent"), "SSL_CERT_DIR": path("none")}
        for env in [{"SSL_CERT_DIR": path("certs")}, {"SSL_CERT_FILE": path("ca.pem")}]:
            b = self.broker(p, ca=None, env={**nothing, **env})
            self.assertEqual(b.call().status, 200, env)
            self.assertEqual(b.call().status, 200, env)
        # Calls that start together, before the bundle is read, from a server that sends its issuer too.
        b = self.broker(self.provider(cert="chain"), ca=None, env={**nothing, "SSL_CERT_FILE": path("ca.pem")})
        got = []
        threads = [threading.Thread(target=lambda: got.append(b.call().status)) for _ in range(20)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        self.assertEqual(got, [200] * 20)

    def test_old_versions(self):
        with contextlib.suppress(ValueError, ssl.SSLError):
            p = self.provider(cert="good", versions=ssl.TLSVersion.TLSv1_1)
            p.context.set_ciphers("ALL:@SECLEVEL=0")
            a = self.broker(p).call()
            self.assertEqual((a.status, a.headers["x-broker-sent"]), (502, "no"))
        self.assertEqual(self.broker(self.provider(cert="good", versions=ssl.TLSVersion.TLSv1_2)).call().status, 200)
        self.assertEqual(self.broker(self.provider(cert="good", versions=ssl.TLSVersion.TLSv1_3)).call().status, 200)

    def test_a_server_that_speaks_no_tls(self):
        p = self.provider(lambda c: c.send("HTTP/1.1 200 OK\r\n\r\n"))
        a = self.broker({"p": p.base().replace("http:", "https:")}).call()
        self.assertEqual((a.status, a.headers["x-broker-sent"]), (502, "no"))

    def test_a_failed_handshake_harms_no_other_call(self):
        good, bad = self.provider(cert="good"), self.provider(cert="expired")
        b = self.broker({"p": good.base(), "bad": bad.base()})
        for _ in range(5):
            self.assertEqual(b.call("/bad/x").status, 502)
            self.assertEqual(b.call().status, 200)
        self.assertEqual(good.connections, 1)

    def test_a_cut_connection_isnt_a_whole_answer(self):
        def serve(c):
            c.read()
            c.send("HTTP/1.1 200 OK\r\n\r\nhalf")
            time.sleep(0.05)
            c.sock.shutdown(socket.SHUT_RDWR)  # No close_notify.
            c.sock.detach()
        a = self.broker(self.provider(serve, "good")).call()
        self.assertFalse(a.whole)
        whole = self.provider(lambda c: (c.read(), c.send("HTTP/1.1 200 OK\r\n\r\nall")), "good")
        a = self.broker(whole).call()
        self.assertEqual((a.whole, a.body), (True, b"all"))


# Request smuggling -------------------------------------------------------------------------------

class Smuggling(Case):
    def test_heads_two_servers_could_read_differently(self):
        p = self.provider()
        b = self.broker(p)
        start = "POST /p/x HTTP/1.1\r\nhost: localhost\r\n"
        for text in [
            start + "content-length: 5\r\ntransfer-encoding: chunked\r\n\r\n0\r\n\r\n",
            start + "transfer-encoding: chunked\r\ncontent-length: 5\r\n\r\n0\r\n\r\n",
            start + "content-length: 5\r\ncontent-length: 6\r\n\r\nhello!",
            start + "content-length: 5\r\ncontent-length: 5\r\n\r\nhello",
            start + "content-length: 5, 5\r\n\r\nhello",
            start + "content-length: +5\r\n\r\nhello",
            start + "content-length: 0x5\r\n\r\nhello",
            start + "content-length: -1\r\n\r\nhello",
            start + "content-length:\r\n\r\nhello",
            start + "content-length: 99999999999999999999\r\n\r\nhello",
            start + "content-length : 5\r\n\r\nhello",
            start + " content-length: 5\r\n\r\nhello",
            start + "x: 1\r\n folded: 2\r\ncontent-length: 5\r\n\r\nhello",
            start + "transfer-encoding: gzip, chunked\r\n\r\n0\r\n\r\n",
            start + "transfer-encoding: chunked\r\ntransfer-encoding: chunked\r\n\r\n0\r\n\r\n",
            start + "transfer-encoding: xchunked\r\n\r\n0\r\n\r\n",
            start + "transfer-encoding:\x0bchunked\r\n\r\n0\r\n\r\n",
            start + "x: a\nevil: 1\r\n\r\n",
            start + "x: a\revil: 1\r\n\r\n",
            start + "x: a\0b\r\n\r\n",
            start + "x\r\n\r\n",
            start + ": x\r\n\r\n",
            start + "host: localhost\r\n\r\n",
            "POST /p/x\r\nhost: localhost\r\n\r\n",
            "POST  /p/x HTTP/1.1\r\nhost: localhost\r\n\r\n",
            "\r\n" + start + "\r\n",
            " " + start + "\r\n",
        ]:
            status = int(b.raw(text).split()[1])
            self.assertIn(status, (400, 403, 505), text)
        self.assertEqual(p.connections, 0)
        for version in ["HTTP/1.0", "HTTP/2.0", "HTTP/1.1 x", "http/1.1"]:
            self.assertEqual(int(b.raw(f"POST /p/x {version}\r\nhost: localhost\r\n\r\n").split()[1]), 505)

    def test_bad_chunks(self):
        p = self.provider()
        b = self.broker(p)
        start = "POST /p/x HTTP/1.1\r\nhost: localhost\r\ntransfer-encoding: chunked\r\n\r\n"
        for body in ["x\r\n", "-1\r\n", "0x5\r\nhello\r\n", "\r\n", "5\nhello\n0\n\n", "5\r\nhelloX\r\n0\r\n\r\n", "5\r\nhello\n0\r\n\r\n",
                     "fffffffffffffffff\r\n", "2000001\r\n", "5;a\nb\r\nhello\r\n0\r\n\r\n", "0\r\nx: 1\n\r\n\r\n", " 5\r\nhello\r\n",
                     "5;" + "a" * 5000 + "\r\n"]:
            self.assertEqual(int(b.raw(start + body).split()[1]), 400, body[:40])
        self.assertEqual(p.requests, [])

    def test_bodies_are_framed_afresh(self):
        p = self.provider(cert="good")
        b = self.broker(p)
        text = ("POST /p/x HTTP/1.1\r\nhost: localhost\r\nTransfer-Encoding: Chunked\r\ntrailer: x\r\n\r\n"
                "5;note=1\r\nhello\r\n00006 \r\n world\r\n0;last\r\nauthorization: mine\r\nx: 1\r\n\r\n")
        # Cut anywhere, it reads the same.
        for cut in range(1, len(text), 7):
            with b.dial() as s:
                s.sendall(text[:cut].encode())
                time.sleep(0.001)
                s.sendall(text[cut:].encode())
                self.assertEqual(Answer(read_all(s)).status, 200)
        self.assertEqual({r.body for r in p.requests}, {b"hello world"})
        self.assertNotIn(b"mine", b"".join(r.raw for r in p.requests))

    def test_one_request_for_each_connection(self):
        p = self.provider()
        one = "POST /p/x HTTP/1.1\r\nhost: localhost\r\ncontent-length: 2\r\n\r\n{}"
        a = self.broker(p).raw(one + one + "GET /p/secret HTTP/1.1\r\n\r\n")
        self.assertEqual((a.count(b"HTTP/1.1 200"), len(p.requests)), (1, 1))

    def test_connection_headers_stay_behind(self):
        p = self.provider(lambda c: (c.read(), c.answer(headers=["connection: keep-alive, X-Hop", "x-hop: 1", "keep-alive: 5", "x-end: 1"])))
        a = self.broker(p).call(headers=["Connection: close, X-Drop", "x-drop: 1", "te: trailers", "upgrade: h2c", "keep-alive: 1",
                                         "proxy-connection: x", "x-keep: 1"])
        sent = {k.lower() for k, _ in p.requests[0].headers}
        self.assertEqual(sent, {"host", "x-keep", "content-length", "authorization"})
        self.assertEqual({k.lower() for k in a.headers}, {"x-end", "content-length", "connection"})
        self.assertEqual(a.headers["connection"], "close")

    def test_answers_that_make_no_sense(self):
        for text in ["nonsense\r\n\r\n", "HTTP/1.1 200 OK\r\ncontent-length: 1\r\ntransfer-encoding: chunked\r\n\r\n",
                     "HTTP/1.1 200 OK\r\ncontent-length: 1\r\ncontent-length: 2\r\n\r\n", "HTTP/1.1 101 Switching\r\n\r\n",
                     "HTTP/1.1 2000 OK\r\n\r\n", "HTTP/1.1 200 OK\r\nx: a\nb: c\r\n\r\n", "HTTP/2 200\r\n\r\n",
                     "HTTP/1.1 200 OK\r\nx: " + "a" * 70000]:
            p = self.provider(lambda c: (c.read(), c.send(text), time.sleep(0.2)))
            a = self.broker(p).call()
            self.assertEqual((a.status, a.headers["x-broker-sent"]), (502, "maybe"), text[:50])

    def test_a_bad_chunk_in_an_answer_ends_it_short(self):
        p = self.provider(lambda c: (c.read(), c.send("HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n2\r\nok\r\nzz\r\n"), time.sleep(0.2)))
        a = self.broker(p).call()
        self.assertEqual((a.whole, a.body), (False, b"ok"))

    def test_an_answer_after_the_answer_isnt_kept(self):
        """A provider that says more than it should can't have it read as the next call's answer."""
        def serve(c):
            c.read()
            c.send("HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nokHTTP/1.1 200 OK\r\ncontent-length: 4\r\n\r\nevil")
            c.read()
        p = self.provider(serve)
        b = self.broker(p)
        self.assertEqual([b.call().body, b.call().body], [b"ok", b"ok"])
        self.assertEqual(p.connections, 2)


# Streams, slowness and disappearances ------------------------------------------------------------

class Streams(Case):
    def test_each_piece_arrives_at_once(self):
        gate = threading.Semaphore(0)
        def serve(c):
            c.read()
            c.send("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n")
            for i in range(20):
                gate.acquire()
                data = f"data: {i}\n\n"
                c.send(f"{len(data):x}\r\n{data}\r\n")
            c.send("0\r\n\r\n")
        b = self.broker(self.provider(serve, "good"))
        with b.dial() as s:
            s.sendall(b"POST /p/x HTTP/1.1\r\nhost: localhost\r\ncontent-length: 0\r\n\r\n")
            seen = s.recv(4096)
            self.assertIn(b"event-stream", seen)
            for i in range(20):
                before = time.monotonic()
                gate.release()
                while f"data: {i}\n".encode() not in seen:
                    seen += s.recv(4096)
                self.assertLess(time.monotonic() - before, 0.1)
            seen += read_all(s)
        self.assertEqual(Answer(seen).body, b"".join(f"data: {i}\n\n".encode() for i in range(20)))

    def test_the_request_streams_too(self):
        got = threading.Event()
        def serve(c):
            c.read_head()
            c.until(b"first")
            got.set()
            c.until(b"0\r\n\r\n")
            c.answer()
        b = self.broker(self.provider(serve, "good"))
        with b.dial() as s:
            s.sendall(b"POST /p/x HTTP/1.1\r\nhost: localhost\r\ntransfer-encoding: chunked\r\n\r\n5\r\nfirst\r\n")
            self.assertTrue(got.wait(5))
            s.sendall(b"4\r\nlast\r\n0\r\n\r\n")
            self.assertEqual(Answer(read_all(s)).body, b"ok")

    def test_large_bodies_both_ways(self):
        big = secrets.token_bytes(8_000_000)
        p = self.provider(lambda c: (c.read(), c.answer(c.provider.requests[-1].body)), "good")
        b = self.broker(p)
        self.assertEqual(b.call(body=big).body, big)
        chunked = b"".join(b"%x\r\n%s\r\n" % (len(big[i:i + 70_001]), big[i:i + 70_001]) for i in range(0, len(big), 70_001))
        a = b.raw(b"POST /p/x HTTP/1.1\r\nhost: localhost\r\ntransfer-encoding: chunked\r\n\r\n" + chunked + b"0\r\n\r\n")
        self.assertEqual(Answer(a).body, big)
        self.assertLess(b.memory()["Pss"], 12_000)

    def test_expect_continue(self):
        b = self.broker(self.provider())
        with b.dial() as s:
            s.sendall(b"POST /p/x HTTP/1.1\r\nhost: localhost\r\nexpect: 100-continue\r\ncontent-length: 2\r\n\r\n")
            self.assertEqual(s.recv(4096), b"HTTP/1.1 100 Continue\r\n\r\n")
            s.sendall(b"{}")
            self.assertEqual(Answer(read_all(s)).status, 200)

    def test_interim_answers_are_dropped(self):
        p = self.provider(lambda c: (c.read(), c.send("HTTP/1.1 103 Early Hints\r\nlink: x\r\n\r\nHTTP/1.1 100 Continue\r\n\r\n"), c.answer()))
        a = self.broker(p).call()
        self.assertEqual((a.status, a.body, a.raw.count(b"HTTP/1.1")), (200, b"ok", 1))

    def test_answers_without_a_body(self):
        for status in ["204 No Content", "304 Not Modified"]:
            p = self.provider(lambda c: (c.read(), c.send(f"HTTP/1.1 {status}\r\n\r\n"), c.read()))
            a = self.broker(p).call()
            self.assertEqual((a.status, a.body), (int(status[:3]), b""))

    def test_a_caller_that_leaves_ends_the_providers_work(self):
        for stage in ["waiting", "answering"]:
            ended = threading.Event()
            started = threading.Event()
            def serve(c):
                c.read()
                if stage == "answering":
                    c.send("HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\nx")
                started.set()
                try:
                    c.more()
                except (EOFError, OSError):
                    ended.at = time.monotonic()
                    ended.set()
            b = self.broker(self.provider(serve, "good"))
            s = b.dial()
            s.sendall(b"POST /p/x HTTP/1.1\r\nhost: localhost\r\ncontent-length: 0\r\n\r\n")
            self.assertTrue(started.wait(5))
            left = time.monotonic()
            s.close()
            self.assertTrue(ended.wait(5))
            self.assertLess(ended.at - left, 0.1)
            self.assertTrue(wait_for(lambda: b.sockets() == 1))

    def test_a_slow_caller_holds_back_the_provider_and_nobody_else(self):
        sent = [0]
        def serve(c):
            while b"/slow" not in c.read().raw:
                c.answer()
            c.send("HTTP/1.1 200 OK\r\ncontent-length: 1000000000\r\n\r\n")
            while True:
                c.send(b"x" * 100_000)
                sent[0] += 100_000
        b = self.broker(self.provider(serve, "good"))
        with b.dial() as s:
            s.sendall(b"POST /p/slow HTTP/1.1\r\nhost: localhost\r\ncontent-length: 0\r\n\r\n")
            time.sleep(0.7)
            stopped = sent[0]
            self.assertEqual(b.call().status, 200)
            time.sleep(0.3)
            self.assertEqual(sent[0], stopped)
            self.assertLess(b.memory()["Pss"], 12_000)

    def test_a_busy_stream_starves_nobody(self):
        def serve(c):
            while b"/busy" not in c.read().raw:
                c.answer()
            c.send("HTTP/1.1 200 OK\r\ncontent-length: 100000000000\r\n\r\n")
            while True:
                c.send(b"x" * 1_000_000)
        b = self.broker(self.provider(serve))
        with b.dial() as s:
            s.sendall(b"POST /p/busy HTTP/1.1\r\nhost: localhost\r\ncontent-length: 0\r\n\r\n")
            reader = threading.Thread(target=lambda: [None for _ in iter(lambda: s.recv(1_000_000), b"")])
            reader.start()
            for _ in range(20):
                before = time.monotonic()
                self.assertEqual(b.call().status, 200)
                self.assertLess(time.monotonic() - before, 0.5)
            s.shutdown(socket.SHUT_RDWR)
            reader.join()

    def test_slow_heads_and_slow_providers_run_out_of_time(self):
        p = self.provider(lambda c: (c.read(), time.sleep(30)))
        b = self.broker(p, "timeout 1")
        with b.dial() as idle:
            idle.sendall(b"POST /p/x HT")
            before = time.monotonic()
            a = b.call()
            self.assertEqual((a.status, a.headers["x-broker-sent"]), (504, "maybe"))
            self.assertLess(time.monotonic() - before, 3.5)
            self.assertIn(b" 408 ", read_all(idle))
            self.assertLess(time.monotonic() - before, 13)

    def test_a_silent_handshake_runs_out_of_time(self):
        p = self.provider(lambda c: time.sleep(30))
        before = time.monotonic()
        a = self.broker({"p": p.base().replace("http:", "https:")}).call()
        self.assertEqual((a.status, a.headers["x-broker-sent"]), (502, "no"))
        self.assertLess(time.monotonic() - before, 13)

    def test_many_at_once(self):
        def serve(c):
            while True:
                c.read()
                c.send("HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n")
                for _ in range(5):
                    c.send("3\r\nabc\r\n")
                    time.sleep(0.02)
                c.send("0\r\n\r\n")
        b = self.broker(self.provider(serve, "good"))
        answers = []
        threads = [threading.Thread(target=lambda: answers.append(b.call().body)) for _ in range(150)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        self.assertEqual(answers, [b"abc" * 5] * 150)

    def test_a_thousand_callers_hold_nobody_up(self):
        # Most systems start a program with room for 1,024 files, and it may ask for more.
        hard = resource.getrlimit(resource.RLIMIT_NOFILE)[1]
        resource.setrlimit(resource.RLIMIT_NOFILE, (hard, hard))
        b = self.broker(self.provider(cert="good"), files="1024:")
        idle = [b.dial() for _ in range(1_500)]
        self.assertEqual(b.call().status, 200)
        [s.close() for s in idle]
        self.assertEqual(b.call().status, 200)

    def test_whoever_is_let_in_has_room_for_the_provider_too(self):
        # 80 calls take 160 files. Those for whom there is no room wait, and aren't told that the provider can't be reached.
        def serve(c):
            c.read(); time.sleep(0.1); c.send("HTTP/1.1 200 OK\r\nconnection: close\r\ncontent-length: 2\r\n\r\nok")
        b = self.broker(self.provider(serve, "good"), files="100:100")
        answers = []
        threads = [threading.Thread(target=lambda: answers.append(b.call().status)) for _ in range(80)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        self.assertEqual(answers, [200] * 80)

    def test_more_callers_than_places(self):
        # There it may not.
        b = self.broker(self.provider(cert="good"), files="100:100")
        idle = [b.dial() for _ in range(120)]
        time.sleep(0.2)
        got = []
        t = threading.Thread(target=lambda: got.append(b.call().status))
        t.start()
        time.sleep(0.2)
        self.assertEqual(got, [])
        [s.close() for s in idle]
        t.join(5)
        self.assertEqual(got, [200])


# Reuse -------------------------------------------------------------------------------------------

class Reuse(Case):
    def test_a_connection_serves_again(self):
        for cert in [None, "good"]:
            p = self.provider(cert=cert)
            b = self.broker(p)
            for i in range(10):
                self.assertEqual(b.call(body=b"%d" % i).status, 200)
            self.assertEqual((p.connections, [r.body for r in p.requests]), (1, [b"%d" % i for i in range(10)]))

    def test_never_shared_between_routes(self):
        p = self.provider(cert="good")
        b = self.broker({"a": p.base(), "b": p.base()})
        self.assertEqual([b.call(t).status for t in ["/a/x", "/b/x", "/a/x", "/b/x"]], [200] * 4)
        self.assertEqual(p.connections, 2)

    def test_a_connection_the_provider_closed_isnt_used(self):
        for cert in [None, "good"]:
            p = self.provider(lambda c: (c.read(), c.answer()), cert)
            b = self.broker(p)
            for _ in range(5):
                self.assertEqual(b.call().status, 200)
                self.assertTrue(wait_for(lambda: b.sockets() == 1))
            self.assertEqual(len(p.requests), 5)

    def test_a_request_that_may_have_been_seen_is_never_sent_twice(self):
        """The provider reads the second request on a kept connection, then hangs up."""
        for cert in [None, "good"]:
            p = self.provider(lambda c: (c.read(), c.answer(), c.read()), cert)
            b = self.broker(p)
            self.assertEqual(b.call(body=b"1").status, 200)
            a = b.call(body=b"2")
            self.assertEqual((a.status, a.headers["x-broker-sent"]), (502, "maybe"))
            self.assertEqual([r.body for r in p.requests], [b"1", b"2"])

    def test_racing_closes(self):
        """The provider hangs up at about the moment the next request goes out. A call may fail, but
        none is seen twice."""
        p = self.provider(lambda c: (c.read(), c.answer(), time.sleep(secrets.randbelow(20) / 10_000)), "good")
        b = self.broker(p)
        failed = 0
        for i in range(300):
            a = b.call(body=b"%d" % i)
            if a.status != 200:
                failed += 1
                self.assertEqual((a.status, a.headers["x-broker-sent"]), (502, "maybe"))
        bodies = [r.body for r in p.requests]
        self.assertEqual(len(bodies), len(set(bodies)))
        self.assertGreaterEqual(len(bodies), 300 - failed)

    def test_an_early_answer_gets_through(self):
        def serve(c):
            c.read_head()
            c.answer(b"no", "413 Too Large", ["connection: close"])
            time.sleep(0.3)
        for cert in [None, "good"]:
            p = self.provider(serve, cert)
            a = self.broker(p).call(body=b"x" * 8_000_000)
            self.assertEqual((a.status, a.body), (413, b"no"))

    def test_connection_close_is_heeded(self):
        p = self.provider(lambda c: c.answer_all(headers=["connection: close"]))
        b = self.broker(p)
        self.assertEqual([b.call().status, b.call().status, p.connections], [200, 200, 2])


# Garbage -----------------------------------------------------------------------------------------

def spoil(data, dice):
    data = bytearray(data)
    for _ in range(dice.randint(0, 6)):
        at = dice.randrange(len(data) or 1)
        choice = dice.randrange(4)
        if choice == 0:
            del data[at:at + 1]
        elif choice == 1:
            data[at:at + 1] = [dice.randrange(256)]
        elif choice == 2:
            data[at:at] = dice.choice([b"\r\n", b"\n", b"\0", b":", b" ", b"0", b"f" * 20, b"\r\n\r\n"])
        else:
            data = data[:at] or data
    return bytes(data)


class Garbage(Case):
    def test_garbage_from_both_sides(self):
        dice = random.Random(7)
        lock = threading.Lock()
        def serve(c):
            while True:
                c.more()
                with lock:
                    data = spoil(b"HTTP/1.1 200 OK\r\nx: 1\r\ntransfer-encoding: chunked\r\n\r\n5;a\r\nhello\r\n0\r\nt: 1\r\n\r\n", dice)
                c.send(data)
                if dice.random() < 0.7:
                    return
        b = self.broker(self.provider(serve), "timeout 1")
        kinds = set()
        for i in range(1500):
            with b.dial() as s:
                with lock:
                    data = spoil(b"POST /p/x HTTP/1.1\r\nhost: localhost\r\ntransfer-encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n", dice)
                with contextlib.suppress(OSError):
                    s.sendall(data)
                    s.settimeout(0.02)
                    got = s.recv(4096)
                    kinds.add(got.split(b" ")[1] if got else b"cut")
        self.assertIsNone(b.process.poll())
        self.assertLessEqual({b"200", b"400", b"502"}, kinds)
        self.assertTrue(wait_for(lambda: b.sockets() <= 1 + 8, 15))


# Where it listens, and its settings --------------------------------------------------------------

def check(text, env=None):
    done = subprocess.run([BROKER, "check", write("check.conf", text)], capture_output=True, timeout=10,
                          env={"PATH": os.environ["PATH"], **(env or {})})
    HEARD.append(done.stdout + done.stderr)
    return done.returncode, (done.stdout + done.stderr).decode()


def settings(**changes):
    s = {"socket": path("s.sock"), "ca_file": path("ca.pem"), "route": "p", "upstream": "https://api.example.com",
         "key_header": "x-api-key", "key_file": path("key"), **changes}
    return "".join(f"{k} {v}\n" for k, v in s.items() if v is not None)


class Settings(Case):
    def setUp(self):
        write("key", KEY + "\n")
        write("token", TOKEN)

    def wrong(self, words, text):
        code, said = check(text)
        self.assertEqual(code, 1, (text, said))
        self.assertIn(words, said)

    def test_good(self):
        self.assertEqual(check("# a note\n\n" + settings() + "header anthropic-version: 2023-06-01\n"), (0, "The settings are fine: 1 route(s).\n"))
        self.assertEqual(check(f"tcp 127.0.0.1:8080\ntoken_file {path('token')}\n" + settings(socket=None))[0], 0)

    def test_extra_headers_and_named_keys(self):
        p = self.provider()
        conf = write("extra.conf", settings(socket=path("x.sock"), upstream=p.base("127.0.0.1")) + "header anthropic-version: 2023-06-01\n")
        b = Broker.__new__(Broker)
        b.settings, b.socket, b.env, b.said = conf, path("x.sock"), {}, ""
        b.start()
        self.addCleanup(b.stop)
        self.assertEqual(b.call(headers=["Anthropic-Version: 1999", "x-api-key: mine"]).status, 200)
        r = p.requests[0]
        self.assertEqual((r.get("anthropic-version"), r.get("x-api-key"), r.get("authorization")), (["2023-06-01"], [KEY], []))

    def test_a_folder_that_moves_and_settings_that_change(self):
        p = self.provider(); folder = path("moves"); os.mkdir(folder); key = "test-key-" + secrets.token_hex(24)
        def put(name, text): write("moves/" + name, text)
        text = f"socket s.sock\nroute p\nupstream {p.base('127.0.0.1')}\nkey_header x-api-key\nkey_file key\n"
        put("key", KEY); put("conf", text)
        os.rename(folder, folder + "2"); os.symlink(folder + "2", folder)
        b = Broker.__new__(Broker); b.settings, b.socket, b.env, b.said = folder + "2/conf", folder + "2/s.sock", {"PATH": os.environ["PATH"]}, ""
        b.start(); self.addCleanup(b.stop)
        self.assertEqual(b.call().status, 200); self.assertIn(KEY, repr(vars(p.requests[-1])))
        # A new route and another key. Who is in the middle of a call isn't disturbed.
        slow = b.dial(); slow.sendall(b"POST /p/x HTTP/1.1\r\nhost: localhost\r\ncontent-length: 2\r\n\r\n{")
        time.sleep(0.05); put("key", key); put("conf", text + text[text.index("route"):].replace("route p", "route q"))
        # Nor does it keep the others waiting for them, however busy it is.
        for name in "qp": self.assertEqual(b.call(f"/{name}/x").status, 200); self.assertIn(key, repr(vars(p.requests[-1])))
        slow.sendall(b"}"); self.assertIn(b" 200 ", read_all(slow)[:20]); self.assertIn(KEY, repr(vars(p.requests[-1])))
        self.assertEqual(b.call("/q/x").status, 200); self.assertIn(key, repr(vars(p.requests[-1]))); self.assertNotIn(KEY, repr(vars(p.requests[-1])))
        # With a mistake in them the old ones stay.
        put("conf", text.replace("route p", "route p/p")); self.assertEqual([b.call("/q/x").status for _ in range(3)], [200] * 3)
        # What was missing can be another file, and then it is enough that it comes.
        put("conf", text + text[text.index("route"):].replace("route p", "route r").replace("key_file key", "key_file late")); self.assertEqual(b.call("/r/x").status, 404)
        put("late", key); self.assertEqual(b.call("/r/x").status, 200)
        b.stop(); self.assertEqual(b.said.count("The old ones stay"), 2)

    def test_whoever_calls_after_a_change_never_meets_the_old_settings(self):
        """However busy the door is: a caller who came in right behind another one was once served by what had been true before."""
        p = self.provider(); os.mkdir(path("busy")); text = f"socket s.sock\nroute p\nupstream {p.base('127.0.0.1')}\nkey_header x-api-key\nkey_file key\n"
        write("busy/key", KEY); write("busy/conf", text)
        b = Broker.__new__(Broker); b.settings, b.socket, b.env, b.said = path("busy/conf"), path("busy/s.sock"), {"PATH": os.environ["PATH"]}, ""
        b.start(); self.addCleanup(b.stop)
        knock = ("import socket,sys\nwhile True:\n try:\n  s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1]); s.sendall(b'GET /nowhere/x HTTP/1.1\\r\\nhost: localhost\\r\\n\\r\\n'); s.recv(99); s.close()\n except OSError: pass")
        others = [subprocess.Popen([sys.executable, "-c", knock, b.socket]) for _ in range(6)]
        try:
            wrong = []
            for i in range(600):
                write("busy/new", text.replace("route p", f"route r{i}")); os.rename(path("busy/new"), path("busy/conf"))
                if (got := b.call(f"/r{i}/x").status) != 200: wrong.append((i, got))
        finally:
            for o in others: o.kill(); o.wait()
        self.assertEqual(wrong, [])

    def test_a_key_in_the_path(self):
        p = self.provider(lambda c: (c.read(), c.answer(b"", "301 Moved", [f"location: /bot{KEY}/there"])), "good")
        conf = write("path.conf", settings(socket=path("y.sock"), upstream=p.base(), key_header=None, key_path="/bot"))
        b = Broker.__new__(Broker)
        b.settings, b.socket, b.env, b.said = conf, path("y.sock"), {}, ""
        b.start()
        self.addCleanup(b.stop)
        a = b.call("/p/getMe?x=1", headers=["authorization: mine"])
        self.assertEqual((a.status, a.headers.get("location")), (301, None))
        self.assertEqual(p.requests[0].line, f"POST /bot{KEY}/getMe?x=1 HTTP/1.1")
        self.assertNotIn(KEY.encode(), p.requests[0].raw.split(b"\r\n", 1)[1])
        self.assertEqual(p.requests[0].get("authorization"), [])

    def test_key_files(self):
        self.wrong("doesn't exist", settings(key_file=path("missing")))
        self.wrong("other users", settings(key_file=write("open", KEY, 0o644)))
        self.wrong("group", settings(key_file=write("group", KEY, 0o640)))
        with contextlib.suppress(FileExistsError):
            os.symlink(path("key"), path("link"))
            os.mkfifo(path("pipe"), 0o600)
        self.wrong("is a link", settings(key_file=path("link")))
        self.wrong("isn't a regular file", settings(key_file=path("pipe")))
        self.wrong("isn't a regular file", settings(key_file=HERE))
        self.wrong("is empty", settings(key_file=write("empty", " \n")))
        self.wrong("more than one", settings(key_file=write("two", f"{KEY}\nx: y")))
        self.wrong("too large", settings(key_file=write("large", KEY * 200)))
        if os.getuid() == 0:
            os.chown(write("theirs", KEY), 65534, 65534)
            self.wrong("another user", settings(key_file=path("theirs")))

    def test_mistakes_are_named_and_never_quoted(self):
        for words, text in [
            ("isn't a setting", settings() + f"{KEY} x\n"), ("isn't a setting", settings() + f"key {KEY}\n"),
            ("needs a value", settings(key_file="")), ("already set", settings() + f"key_file {KEY}\n"),
            ("can carry a key", settings(key_header=f"{KEY} x")),
            ("can carry a key", settings(key_header="Host")), ("can carry a key", settings(key_header="Content-Length")),
            ("can't be set", settings() + "header X-Api-Key: 1\n"), ("can't be set", settings() + "header connection: x\n"),
            ("needs a line for key_file", settings(key_file=None)), ("needs a line for upstream", settings(upstream=None)),
            ("there is no route", f"socket {path('s')}\n"), ("nothing to listen", settings(socket=None)),
            ("tcp needs a token_file", "tcp 127.0.0.1:1\n" + settings(socket=None)),
            ("at least 32", f"token_file {write('short', 'x' * 31)}\n" + settings()),
            ("too long", settings(socket="/" + "s" * 107)),
            ("between 1 and", "timeout 0\n" + settings()),
            ("user's number", "allow_uid root\n" + settings()),
            ("ca_file", settings(ca_file=path("missing"))), ("can't be read", settings(ca_file=write("junk", "x"))),
            ("not both", settings(key_path="/bot")), ("start of a path", settings(key_header=None, key_path="bot")),
            ("start of a path", settings(key_header=None, key_path="/../x")), ("start of a path", settings(key_header=None, key_path="/%2e%2e/x")),
            ("start of a path", settings(key_header=None, key_path="/%2F")), ("start of a path", settings(key_header=None, key_path="/a%4")),
            ("part of a path", settings(key_header=None, key_path="/bot", key_file=write("slash", f"{KEY}/../x"))),
            ("another route", settings() + settings(socket=None, ca_file=None)),
        ]:
            self.wrong(words, text)

    def test_routes_and_addresses(self):
        for name in ["a/b", "a.b", "..", "a b", "é", "a%"]:
            self.wrong("route's name", settings(route=name))
        for url in ["http://api.example.com", "ftp://x", "api.example.com", "https://", "https://u:p@x", "https://x?key=1", "https://x/#a",
                    "https://x/../y", "https://x/a%20", "https://x:0", "https://x:99999", "https://x:", "http://127.0.0.1.evil.example",
                    "https://[::1", "http://0.0.0.0", "https://x y"]:
            self.wrong("the upstream must", settings(upstream=url))
        for url in ["https://x", "https://X.example:8443/v1/", "http://127.0.0.1:1", "http://[::1]:1/", "http://localhost"]:
            self.assertEqual(check(settings(upstream=url))[0], 0, url)
        for address in ["0.0.0.0:1", "10.0.0.1:1", "[::]:1", "127.0.0.1", "localhost:1", "8080"]:
            code, said = check(f"tcp {address}\ntoken_file {path('token')}\n" + settings(socket=None))
            self.assertEqual(code, 1, (address, said))

    def test_who_may_change_the_settings(self):
        os.chmod(write("check.conf", settings()), 0o666)
        done = subprocess.run([BROKER, path("check.conf")], capture_output=True)
        self.assertEqual(done.returncode, 1)
        self.assertIn(b"other users can change", done.stderr)
        os.unlink(path("check.conf"))

    def test_usage(self):
        for args in [[], ["check"], ["--help"], ["a", "b"], ["check", "a", "b"]]:
            self.assertEqual(subprocess.run([BROKER, *args], capture_output=True).returncode, 2)


def memory_of(pid):
    out = b""
    with open(f"/proc/{pid}/maps") as maps, open(f"/proc/{pid}/mem", "rb", 0) as mem:
        for line in maps:
            place, rights = line.split()[:2]
            if "w" in rights:
                start, end = (int(x, 16) for x in place.split("-"))
                mem.seek(start)
                with contextlib.suppress(OSError):
                    out += mem.read(end - start)
    return out


class Process(Case):
    def test_the_socket(self):
        b = self.broker(self.provider())
        self.assertEqual(stat.S_IMODE(os.stat(b.socket).st_mode), 0o600)
        with self.assertRaisesRegex(RuntimeError, "another broker"):
            other = Broker.__new__(Broker)
            other.settings, other.env, other.said = b.settings, {}, ""
            other.start()
        answer = b.call()
        self.assertEqual(answer.status, 200, answer.body)
        # Killed, it leaves the socket, and the next one takes its place.
        b.process.kill()
        b.process.wait()
        self.assertTrue(os.path.exists(b.socket))
        b.start()
        answer = b.call()
        self.assertEqual(answer.status, 200, answer.body)
        self.assertEqual(b.stop(), 0)
        self.assertFalse(os.path.exists(b.socket))

    def test_a_socket_that_is_there_can_be_called(self):
        """It gets its name when it listens, and not before. The time in between is too short to be hit by trying, so this looks at how the name came."""
        libc = ctypes.CDLL(None, use_errno=True); CREATED, MOVED_HERE = 0x100, 0x80
        write("key", KEY + "\n"); conf = write("soon.conf", settings(socket=path("soon.sock")))
        watch = libc.inotify_init1(os.O_NONBLOCK); self.assertGreaterEqual(watch, 0)
        self.assertGreaterEqual(libc.inotify_add_watch(watch, os.path.dirname(conf).encode(), CREATED | MOVED_HERE), 0)
        p = subprocess.Popen([BROKER, conf], stderr=subprocess.DEVNULL)
        try:
            while not os.path.exists(path("soon.sock")): self.assertIsNone(p.poll(), "it ended before it had a socket")
            with socket.socket(socket.AF_UNIX) as s: s.connect(path("soon.sock"))
            seen, raw = [], os.read(watch, 65536)
            while raw:
                _, how, _, n = struct.unpack_from("iIII", raw); seen.append((raw[16:16 + n].rstrip(b"\0").decode(), how)); raw = raw[16 + n:]
            self.assertIn(("soon.sock", MOVED_HERE), seen); self.assertNotIn(("soon.sock", CREATED), seen)
        finally: p.terminate(); p.wait(); os.close(watch)
        self.assertFalse(os.path.exists(path("soon.sock~")))

    def test_a_file_in_the_sockets_place_is_kept(self):
        write("precious", "x")
        done = subprocess.run([BROKER, write("p.conf", settings(socket=path("precious")))], capture_output=True, timeout=10)
        self.assertEqual(done.returncode, 1)
        self.assertTrue(os.path.exists(path("precious")))

    def test_there_is_one_broker_at_a_place_even_before_it_listens(self):
        # A socket that is bound and doesn't listen yet looks dead. Whoever removed it lost its own when the first one ended.
        write("seat.sock.lock", ""); conf = write("seat.conf", settings(socket=path("seat.sock")))
        with open(path("seat.sock.lock")) as first:
            fcntl.flock(first, fcntl.LOCK_EX)
            done = subprocess.run([BROKER, conf], capture_output=True, timeout=10)
            self.assertEqual(done.returncode, 3)
            self.assertIn(b"another broker", done.stderr)
            self.assertFalse(os.path.exists(path("seat.sock")))

    @unittest.skipUnless(os.getuid() == 0, "needs root, to look into the broker's memory")
    def test_tiny_chunks_leave_no_key_behind(self):
        p = self.provider()
        b = self.broker(p)
        body = b"1\r\na\r\n" * 2500 + b"0\r\n\r\n"
        for _ in range(5):
            self.assertIn(b" 200 ", b.raw(b"POST /p/x HTTP/1.1\r\nhost: localhost\r\ntransfer-encoding: chunked\r\n\r\n" + body))
        self.assertEqual(p.requests[0].body, b"a" * 2500)
        self.assertEqual(memory_of(b.process.pid).count(KEY.encode()), 1)

    @unittest.skipUnless(os.getuid() == 0, "needs root, to become another user")
    def test_other_users(self):
        os.chmod(HERE, 0o755)
        ask = ("import socket,sys; s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1]);"
               "s.sendall(b'GET /p/x HTTP/1.1\\r\\nhost: localhost\\r\\n\\r\\n'); print(s.recv(99).decode())")
        call = lambda b, uid: subprocess.run([sys.executable, "-c", ask, b.socket], capture_output=True, text=True, user=uid, group=uid)
        p = self.provider()
        self.assertIn("Permission denied", call(self.broker(p), 1001).stderr)
        b = self.broker(p, "allow_uid 1001")
        self.assertIn(" 200 ", call(b, 1001).stdout)
        self.assertNotIn("HTTP", call(b, 1002).stdout)
        self.assertEqual(b.call().status, 200)
        # The socket's mode isn't the only thing in the way.
        b = self.broker(p)
        os.chmod(b.socket, 0o666)
        self.assertNotIn("HTTP", call(b, 1001).stdout)

    def test_keys_arent_in_the_open(self):
        p = self.provider(cert="good")
        b = self.broker(p, tcp=True)
        self.assertEqual(b.call().status, 200)
        pid = b.process.pid
        for name in ["cmdline", "environ"]:
            with open(f"/proc/{pid}/{name}", "rb") as f:
                self.assertNotIn(KEY.encode(), f.read())

    @unittest.skipUnless(os.getuid() == 0, "needs root, to look into the broker's memory")
    def test_the_key_is_in_memory_once(self):
        """Every buffer that carried the key was wiped: only the copy it is sent from is left."""
        for cert in [None, "good"]:
            p = self.provider(cert=cert)
            b = self.broker(p)
            for i in range(20):
                self.assertEqual(b.call(body=b"x" * i * 3000).status, 200)
            self.assertEqual(memory_of(b.process.pid).count(KEY.encode()), 1)

    @unittest.skipUnless(os.getuid() == 0, "needs root, to become another user")
    def test_the_same_user_cant_look_inside(self):
        os.chmod(HERE, 0o755)
        shutil.copy(BROKER, path("broker"))
        os.makedirs(path("home"), exist_ok=True)
        os.chown(path("home"), 1001, 1001)
        os.chown(write("home/key", KEY), 1001, 1001)
        p = self.provider()
        conf = write("home/conf", settings(socket=path("home/s"), upstream=p.base("127.0.0.1"), key_file=path("home/key"), ca_file=None))
        os.chown(conf, 1001, 1001)
        broker = subprocess.Popen([path("broker"), conf], stderr=subprocess.PIPE, user=1001, group=1001)
        self.addCleanup(lambda: (broker.terminate(), broker.communicate()))
        self.assertIn(b"ready", broker.stderr.readline())
        for name in ["mem", "environ", "maps"]:
            look = subprocess.run(["cat", f"/proc/{broker.pid}/{name}"], capture_output=True, text=True, user=1001, group=1001)
            self.assertIn("Permission denied", look.stderr, name)

    @unittest.skipUnless(socket.gethostbyname(socket.gethostname()) == "127.0.0.1", "this machine's name is another address")
    def test_a_name_that_needs_looking_up(self):
        p = self.provider(cert="good")
        b = self.broker({"p": p.base(socket.gethostname()), "none": "https://no-such-host.invalid"})
        a = b.call("/none/x")
        self.assertEqual((a.status, a.headers["x-broker-sent"]), (502, "no"))
        self.assertEqual(b.call().status, 200)
        self.assertEqual(p.names, [socket.gethostname()])

    def test_idle_costs_nothing(self):
        b = self.broker(self.provider(cert="good"))
        self.assertEqual(b.call().status, 200)
        b2 = self.broker(self.provider())
        time.sleep(0.1)
        def ticks(b):
            with open(f"/proc/{b.process.pid}/schedstat") as f:
                return f.read().split()[2]
        before = ticks(b2)
        time.sleep(1.5)
        self.assertEqual(ticks(b2), before)
        # Nor does a call that waits for its answer, as one does that asks for news and gets it minutes later.
        b3 = self.broker(self.provider(lambda c: (c.read(), time.sleep(5))))
        with b3.dial() as s:
            s.sendall(b"GET /p/x HTTP/1.1\r\nhost: localhost\r\n\r\n"); time.sleep(0.5); before = ticks(b3); time.sleep(3)
            self.assertEqual(ticks(b3), before)

    def test_stops_with_calls_open(self):
        p = self.provider(lambda c: (c.read(), time.sleep(5)))
        b = self.broker(p)
        with b.dial() as s:
            s.sendall(b"GET /p/x HTTP/1.1\r\nhost: localhost\r\n\r\n")
            wait_for(lambda: p.requests)
            before = time.monotonic()
            self.assertEqual(b.stop(), 0)
            self.assertLess(time.monotonic() - before, 0.5)


class ZLeaks(unittest.TestCase):
    """Runs last, after every other test has put what it heard in `HEARD`."""

    def test_no_key_was_ever_said(self):
        self.assertGreater(len(HEARD), 3)
        everything = b"\n".join(HEARD)
        for secret in [KEY, TOKEN]:
            for part in [secret, secret[:20], secret[-20:]]:
                self.assertNotIn(part.encode(), everything)


def make_certificates():
    make_ca("ca")
    make_ca("other")
    make_ca("selfsigned")
    name = socket.gethostname()
    make_cert("good", "ca", f"DNS:localhost,DNS:{name},IP:127.0.0.1")
    for kind in ["pem", "key"]:
        shutil.copy(path(f"good.{kind}"), path(f"chain.{kind}"))
    with open(path("chain.pem"), "a") as chain, open(path("ca.pem")) as ca:
        chain.write(ca.read())
    make_cert("elsewhere", "ca", "DNS:api.example.com,IP:127.0.0.2")
    make_cert("expired", "ca", "DNS:localhost", end="20210101000000Z")
    make_cert("future", "ca", "DNS:localhost", start="20480101000000Z")
    make_cert("stranger", "other", "DNS:localhost")


if __name__ == "__main__":
    BROKER = os.path.abspath(sys.argv.pop(1))
    try:
        make_certificates()
        unittest.main(verbosity=1)
    finally:
        shutil.rmtree(HERE, ignore_errors=True)
