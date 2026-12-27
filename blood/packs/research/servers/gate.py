"""The one way out, for the browser and for the library: which addresses may be reached, and by whom. Python 3.11 and nothing else."""
import ipaddress, os, re, select, socket, struct, threading, urllib.parse


class No(Exception):
    """It didn't work, in words of ours. What a page or a server says is never in it, because nobody has read that."""


def public(ip):
    """Whether anyone on the internet could go there. What asks may have been talked into it, and this runs inside its owner's network."""
    a = ipaddress.ip_address(ip.split("%")[0])
    if a.version == 6:
        # Some of these lead to an IPv4 address, which could be any.
        if a.ipv4_mapped or a.sixtofour or a.teredo or a in ipaddress.ip_network("64:ff9b::/96") or a not in ipaddress.ip_network("2000::/3"): return False
    return a.is_global and not a.is_multicast and not a.is_reserved


def addresses(host, port):
    # RFC 6761: this name and those below it are this machine, also where the system doesn't know that.
    if host == "localhost" or host.endswith(".localhost"): return ["127.0.0.1"]
    try: return list(dict.fromkeys(x[4][0] for x in socket.getaddrinfo(host.strip("[]"), port, type=socket.SOCK_STREAM)))
    except (OSError, UnicodeError): raise No("there is no server of that name") from None


def connect(host, port, own=False, patience=20):
    """Goes to the address that was looked at and to no other, so a name can't change its mind in between. `own` is for a place that
    the owner named as one in their own network."""
    all_ = addresses(host, port)
    if not own and not all(map(public, all_)): raise No("that address is inside a private network, so it isn't opened")
    for ip in all_[:4]:
        try: return socket.create_connection((ip, port), patience)
        except OSError: pass
    raise No("the server can't be reached")


class Site:
    """One line of the owner's: `https://shop.example`, `shop.example`, `*.shop.example` or `http://127.0.0.1:8080`, and after it
    `searches`, `private` or `lets /path`."""
    def __init__(self, line):
        at, *more = line.split(); text = at if "://" in at else "https://" + at
        try: u = urllib.parse.urlsplit(text); self.port = u.port or {"https": 443, "http": 80}.get(u.scheme, 0)
        except ValueError: raise No(f"`{at}` isn't a site") from None
        self.scheme, self.host = u.scheme, (u.hostname or "").rstrip(".")
        if self.scheme not in ("http", "https") or not re.fullmatch(r"(\*\.)?[a-z0-9_.-]+|[0-9a-f:]+", self.host) or u.path.strip("/") or u.query or u.username is not None or self.host.startswith("*.") and "." not in self.host[2:]: raise No(f"`{at}` isn't a site. One is written like https://shop.example, without a path")
        self.searches, self.private, self.lets = False, False, []
        while more:
            word = more.pop(0)
            if word == "searches": self.searches = True
            elif word == "private": self.private = True
            elif word == "lets" and more and more[0].startswith("/"): self.lets.append(more.pop(0))
            else: raise No(f"after a site there can be `searches`, `private` and `lets /path`, and not `{word}`")
        # What it is called in a sentence of ours. Of `*.shop.example` anyone there may have chosen the rest.
        self.name = self.host + (f":{u.port}" if u.port else "")
    def has(self, scheme, host, port): return scheme == self.scheme and port == self.port and (host == self.host or self.host.startswith("*.") and host.endswith(self.host[1:]) and host != self.host[2:])


def split(url):
    """Scheme, host, port. Or `None` for what isn't on the web at all."""
    try: u = urllib.parse.urlsplit(url); port = u.port or {"https": 443, "http": 80}.get(u.scheme)
    except ValueError: return None
    if u.scheme not in ("http", "https") or not u.hostname or u.username is not None: return None
    return u.scheme, u.hostname.rstrip("."), port


def site_of(sites, url):
    at = split(url); return next((s for s in sites if s.has(*at)), None) if at else None


def shut(x, how=socket.SHUT_RDWR):
    try: x.shutdown(how)
    except OSError: pass


class Line:
    """One connection from the browser to a server. `used` is whether the browser said something on it since a thing was sent that may go only once."""
    def __init__(self, at, c, s): self.at, self.c, self.s, self.used = at, c, s, False


def offers(hello):
    """What a browser says at the start of TLS that it wants to speak. A WebSocket says only `http/1.1`, and WebRTC nothing."""
    try:
        if hello[0] != 22 or hello[5] != 1: return None
        i = 5 + 4 + 2 + 32; i += 1 + hello[i]; i += 2 + struct.unpack_from(">H", hello, i)[0]; i += 1 + hello[i]; end = i + 2 + struct.unpack_from(">H", hello, i)[0]; i += 2
        while i < end:
            kind, n = struct.unpack_from(">HH", hello, i); i += 4
            if kind == 16:
                out, j = [], i + 2
                while j < i + n: out.append(bytes(hello[j + 1:j + 1 + hello[j]])); j += 1 + hello[j]
                return out
            i += n
        return []
    except (IndexError, struct.error): return None


AGAIN = b"HTTP/1.1 502 Once\r\nx-gate: again\r\ncontent-length: 0\r\n\r\n"


class Gate:
    """A proxy on a socket in a folder. The browser has no other network, so what this refuses can't be reached: not by a page, not
    by a script, not by the browser itself."""
    def __init__(self, path, rules, tells=lambda host: False):
        """`tells` is whether the name of a server gives something away. A page can have a line opened without asking for anything there."""
        self.rules, self.tells, self.unreached, self.lock = rules, tells, 0, threading.Lock(); self.lines, self.once = set(), None
        if os.path.exists(path): os.remove(path)
        self.door = socket.socket(socket.AF_UNIX); self.door.bind(path); os.chmod(path, 0o600); self.door.listen(64); threading.Thread(target=self.serve, daemon=True).start()
    def close(self): self.door.close()
    def serve(self):
        while True:
            try: c, _ = self.door.accept()
            except OSError: return
            threading.Thread(target=self.one, args=(c,), daemon=True).start()
    # A browser sends a form again by itself if the line breaks before an answer comes: every Chromium does, on a line that was used before,
    # and tells nobody. Whoever said yes to one order would have two. In here nobody can see inside a line with TLS, but it can be seen to that
    # there is no second one on which the same could go.
    def begin(self, method, url):
        """From here to `end` what goes to this place goes once, and rather not at all than twice."""
        with self.lock:
            self.once = {"at": split(url), "what": (method, url.split("#")[0]), "asked": False, "lost": False, "carried": False, "unreached": False}
            for l in self.lines: l.used = False
    def end(self):
        with self.lock: self.once = None
    def nothing(self, once):
        """Whether it is certain that nothing of it went: its own place couldn't be reached, and no line there carried anything."""
        with self.lock: return once["unreached"] and not once["carried"]
    def shut_for(self, at, but=None):
        """Whether what may go only once could go again on a line to this place. Whoever asks holds the lock."""
        o = self.once; return bool(o and at == o["at"] and at[0] == "https" and (o["lost"] or any(l.used for l in self.lines if l is not but and l.at == at)))
    def new(self, at, c, s):
        with self.lock: l = Line(at, c, s); self.lines.add(l); return l
    def out(self, l):
        """From the browser to the server."""
        try:
            while got := l.c.recv(65536):
                with self.lock:
                    if (o := self.once) and l.at == o["at"]:
                        # It may have gone on another line already, that is still open: after a 408 a browser tries again on its own.
                        if self.shut_for(l.at, l): break
                        l.used = o["carried"] = True
                l.s.sendall(got)
        except OSError: pass
        self.ended(l); shut(l.s, socket.SHUT_WR)
    def back(self, l):
        try:
            while got := l.s.recv(65536): l.c.sendall(got)
        except OSError: pass
        # Before the browser hears of it.
        self.ended(l); shut(l.c, socket.SHUT_WR)
    def ended(self, l):
        with self.lock:
            o = self.once; gone = []
            if o and l.at == o["at"] and l.at[0] == "https" and l.used and not o["lost"]: o["lost"] = True; gone = [x for x in self.lines if x is not l and x.at == l.at]
        for x in gone: shut(x.s); shut(x.c)
    def way(self, scheme, host, port):
        """A connection, or `None` if the owner's rules don't have it."""
        sites, others = self.rules(); s = next((s for s in sites if s.has(scheme, host, port)), None)
        if not s and not (others and port == {"https": 443, "http": 80}[scheme] and not self.tells(host)): return None
        try: return connect(host, port, bool(s and s.private))
        except No:
            with self.lock:
                self.unreached += 1
                if self.once and self.once["at"] == (scheme, host, port): self.once["unreached"] = True
            raise
    def one(self, c):
        s = l = None
        try:
            c.settimeout(60); head = b""
            while b"\r\n\r\n" not in head:
                got = c.recv(65536)
                if not got or len(head) > 100_000: return
                head += got
            line, _, rest = head.partition(b"\r\n"); method, target, _ = line.decode("latin1").split(" ", 2)
            if method == "CONNECT":
                host, _, port = target.rpartition(":"); at = ("https", host.strip("[]").rstrip("."), int(port)); host = host.strip("[]")
                # Before it is tried whether the server is there: what can't be reached now may have taken it a moment ago.
                with self.lock:
                    if self.shut_for(at): return c.sendall(AGAIN)
                # Only a WebSocket asks for a tunnel to a place without TLS.
                s = self.way("https", host, int(port))
                if not s: return c.sendall(b"HTTP/1.1 403 No\r\ncontent-length: 0\r\n\r\n")
                l = self.new(at, c, s); c.sendall(b"HTTP/1.1 200 OK\r\n\r\n"); hello = c.recv(65536)
                while len(hello) >= 5 and hello[0] == 22 and len(hello) < 5 + struct.unpack_from(">H", hello, 3)[0]:
                    got = c.recv(65536)
                    if not got: return
                    hello += got
                said = offers(hello)
                # A page's requests offer `h2`. What doesn't is a line on which something could go without anyone seeing it.
                if not said or b"h2" not in said: return
                with self.lock:
                    # Another one may have carried it in the meantime.
                    if self.shut_for(at, l): return
                    if self.once and at == self.once["at"]: l.used = self.once["carried"] = True
                s.sendall(hello)
            else:
                with self.lock:
                    if (o := self.once) and o["what"] == (method, target):
                        if o["asked"]: return c.sendall(AGAIN)
                        o["asked"] = True
                at = split(target); s = self.way(*at) if at and at[0] == "http" else None
                if not s: return c.sendall(b"HTTP/1.1 403 No\r\ncontent-length: 0\r\n\r\n")
                l = self.new(at, c, s); u = urllib.parse.urlsplit(target); path = (u.path or "/") + (f"?{u.query}" if u.query else "")
                # One request for each connection, so that the next one is looked at too.
                kept = [h for h in rest.split(b"\r\n\r\n", 1)[0].split(b"\r\n") if not h.lower().startswith((b"proxy-", b"connection:", b"upgrade:"))]
                with self.lock:
                    if self.once and at == self.once["at"]: self.once["carried"] = True
                s.sendall(f"{method} {path} HTTP/1.1\r\n".encode("latin1") + b"\r\n".join(kept) + b"\r\nConnection: close\r\n\r\n" + head.split(b"\r\n\r\n", 1)[1])
            s.settimeout(None); c.settimeout(None)
            t = threading.Thread(target=self.out, args=(l,), daemon=True); t.start(); self.back(l); t.join(30)
        except No: 
            try: c.sendall(b"HTTP/1.1 502 Unreached\r\nx-gate: unreached\r\ncontent-length: 0\r\n\r\n")
            except OSError: pass
        except (OSError, ValueError, KeyError): pass
        finally:
            if l:
                self.ended(l)
                with self.lock: self.lines.discard(l)
            for x in (c, s):
                if x: x.close()
