"""Keys that come by a sign-in: who is believed, who can see one, and what is left when a renewal is killed at any moment. Real programs, and a service
that is pretended here. It is strict: it refuses what a real one refuses, by RFC 6749, 7591, 7636, 8414, 8628, 8707, 9207 and 9728."""
import base64, glob, hashlib, http.server, json, os, re, secrets, shutil, signal, socket, subprocess, tempfile, threading, time, urllib.error, urllib.parse, urllib.request
from pretend import *

SIGN = BIN + "/harness-sign"
DEVICE = "urn:ietf:params:oauth:grant-type:device_code"

class Gate:
    """A service that signs people in, and what it lets them in to: an MCP server at /mcp and something else at /api. `twist` has what goes wrong."""
    def __init__(self, rotates=True, lasts=3600, needs_secret=False):
        self.rotates, self.lasts, self.needs_secret, self.twist = rotates, lasts, needs_secret, {}
        self.clients, self.codes, self.devices, self.access, self.refresh = {}, {}, {}, {}, {}
        self.given, self.asked, self.wrong, self.used, self.lock = set(), [], [], [], threading.RLock()
        gate = self
        class Page(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_): pass
            def give(self, status, what="", **headers):
                out = what if isinstance(what, bytes) else (what if isinstance(what, str) else json.dumps(what)).encode()
                try:
                    self.send_response(status)
                    for k, v in {"content-type": "application/json", **headers}.items(): self.send_header(k.replace("_", "-"), v)
                    self.send_header("content-length", str(len(out))); self.end_headers(); self.wfile.write(out)
                except OSError: pass
            def do_GET(self): self.serve("GET", b"")
            def do_POST(self): self.serve("POST", self.rfile.read(int(self.headers.get("content-length", 0))))
            def serve(self, method, body):
                path, _, query = self.path.partition("?"); gate.asked.append((method, path))
                if path in gate.twist: return gate.twist[path](self, body)
                how = getattr(gate, "at_" + re.sub(r"\W+", "_", path.strip("/")), None)
                how(self, method, query, body) if how else self.give(404, {})
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Page); self.server.daemon_threads = True
        self.address = f"http://127.0.0.1:{self.server.server_address[1]}"; self.mcp = self.address + "/mcp"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
    def close(self): self.server.shutdown(); self.server.server_close()
    def new(self, kind):
        t = f"{kind}-{secrets.token_urlsafe(24)}"; self.given.add(t); return t
    def about(self): return {"issuer": self.address, "authorization_endpoint": self.address + "/authorize", "token_endpoint": self.address + "/token", "registration_endpoint": self.address + "/register",
                             "revocation_endpoint": self.address + "/revoke", **({"device_authorization_endpoint": self.address + "/device"} if "device" in self.twist else {}), "code_challenge_methods_supported": ["S256"], "scopes_supported": ["read", "write", "offline_access"],
                             "token_endpoint_auth_methods_supported": ["none", "client_secret_basic", "client_secret_post"], "authorization_response_iss_parameter_supported": True, **self.twist.get("about", {})}
    def at__well_known_oauth_protected_resource_mcp(self, p, *_): p.give(200, {"resource": self.mcp, "authorization_servers": [self.address], "scopes_supported": ["read"], **self.twist.get("resource", {})})
    def at__well_known_oauth_authorization_server(self, p, *_): p.give(200, self.about())
    at_well_known_oauth_protected_resource_mcp, at_well_known_oauth_authorization_server = at__well_known_oauth_protected_resource_mcp, at__well_known_oauth_authorization_server
    def at_register(self, p, method, query, body):
        a = json.loads(body); back = a["redirect_uris"]
        if a.get("application_type") != "native" or len(back) != 1 or not re.fullmatch(r"http://127\.0\.0\.1:\d+/callback", back[0]) or set(a["grant_types"]) < {"authorization_code", "refresh_token"}: return p.give(400, {"error": "invalid_client_metadata"})
        c = self.client(back[0], secret=self.needs_secret)
        p.give(201, {"client_id": c, "redirect_uris": back, "token_endpoint_auth_method": "client_secret_basic" if self.needs_secret else "none", **({"client_secret": self.clients[c]["secret"]} if self.needs_secret else {})})
    def client(self, back, secret=False):
        c = "client-" + secrets.token_hex(4); self.clients[c] = {"back": back, "secret": self.new("secret") if secret else ""}; return c
    def at_authorize(self, p, method, query, body):
        q = dict(urllib.parse.parse_qsl(query, strict_parsing=True)); c = self.clients.get(q.get("client_id"))
        if not c or re.sub(r":\d+", "", q["redirect_uri"].removeprefix("http:")) != re.sub(r":\d+", "", c["back"].removeprefix("http:")): return p.give(400, "wrong client or address")
        if q["response_type"] != "code" or q["code_challenge_method"] != "S256" or len(q["code_challenge"]) != 43 or len(q["state"]) < 32: self.wrong.append(q); return p.give(400, "wrong")
        if "no" in self.twist: out = {"error": "access_denied", "state": q["state"], "iss": self.address}
        else: code = self.new("code"); self.codes[code] = {**q, "scope": self.twist.get("scope", q.get("scope", ""))}; out = {"code": code, "state": q["state"], "iss": self.address}
        out.update(self.twist.get("back", {})); p.give(302, "", location=q["redirect_uri"] + "?" + urllib.parse.urlencode({k: v for k, v in out.items() if v is not None}))
    def who(self, p, f):
        """The client that proves who it is, or None."""
        given = p.headers.get("authorization", "")
        if given.startswith("Basic "): name, _, secret = base64.b64decode(given[6:]).decode().partition(":"); name, secret = urllib.parse.unquote(name), urllib.parse.unquote(secret)
        else: name, secret = f.get("client_id"), f.get("client_secret", "")
        c = self.clients.get(name); return name if c and c["secret"] == secret else None
    def grant(self, client, scope, resource, family=None):
        a = self.new("access"); family = family or secrets.token_hex(4)
        self.access[a] = {"end": time.time() + self.lasts, "family": family, "resource": resource}
        r = self.new("refresh"); self.refresh[r] = {"client": client, "scope": scope, "resource": resource, "family": family, "used": False}
        return {"access_token": a, "token_type": "Bearer", "expires_in": self.lasts, "refresh_token": r, "scope": scope}
    def end(self, family):
        for a in [a for a, v in self.access.items() if v["family"] == family]: del self.access[a]
        for r in [r for r, v in self.refresh.items() if v["family"] == family]: del self.refresh[r]
    def at_token(self, p, method, query, body):
        f = dict(urllib.parse.parse_qsl(body.decode())); client = self.who(p, f)
        if method != "POST" or p.headers["content-type"] != "application/x-www-form-urlencoded": return p.give(405, {})
        if not client: return p.give(401, {"error": "invalid_client"})
        # A resource of RFC 8707 has to be there each time for the MCP server, and is unknown to others.
        with self.lock:
            kind = f.get("grant_type"); self.used.append(kind)
            if kind == "authorization_code":
                c = self.codes.pop(f["code"], None)
                if not c or c["client_id"] != client or c["redirect_uri"] != f["redirect_uri"] or c.get("resource") != f.get("resource"): return p.give(400, {"error": "invalid_grant"})
                if base64.urlsafe_b64encode(hashlib.sha256(f["code_verifier"].encode()).digest()).rstrip(b"=").decode() != c["code_challenge"] or len(f["code_verifier"]) < 43: self.wrong.append(f); return p.give(400, {"error": "invalid_grant"})
                out = self.grant(client, c["scope"], c.get("resource"))
            elif kind == "refresh_token":
                r = self.refresh.get(f["refresh_token"])
                if not r or r["client"] != client or r["resource"] != f.get("resource"): return p.give(400, {"error": "invalid_grant", "error_description": f"{f['refresh_token']} isn't known"})
                if r["used"]: self.end(r["family"]); self.wrong.append("used twice"); return p.give(400, {"error": "invalid_grant"})
                out = self.grant(client, r["scope"], r["resource"], r["family"])
                if self.rotates: r["used"] = True
                else: del self.refresh[out.pop("refresh_token")]
            elif kind == DEVICE:
                d = self.devices.get(f["device_code"]); now = time.time()
                if not d or d["client"] != client: return p.give(400, {"error": "invalid_grant"})
                soon, d["last"] = now - d["last"] < d["wait"] - 0.2, now
                if soon: self.wrong.append("asked too often"); d["wait"] += 5; return p.give(400, {"error": "slow_down"})
                if d["says"]: return p.give(400, {"error": d["says"].pop(0)})
                out = self.grant(client, d["scope"], d.get("resource"))
            else: return p.give(400, {"error": "unsupported_grant_type"})
        self.newest = out; self.after(p, out)
    def after(self, p, out): time.sleep(self.twist.get("slow", 0)); p.give(200, out)
    def at_device(self, p, method, query, body):
        f = dict(urllib.parse.parse_qsl(body.decode()))
        if not self.who(p, f): return p.give(401, {"error": "invalid_client"})
        d = self.new("device"); self.devices[d] = {"client": f["client_id"], "scope": f.get("scope", ""), "resource": f.get("resource"), "wait": 1, "last": 0, "says": list(self.twist.get("device", ["authorization_pending"]))}
        p.give(200, {"device_code": d, "user_code": "WDJB-MJHT", "verification_uri": self.address + "/activate", "expires_in": 60, "interval": 1})
    def at_revoke(self, p, method, query, body):
        f = dict(urllib.parse.parse_qsl(body.decode()))
        if not self.who(p, f): return p.give(401, {"error": "invalid_client"})
        family = (self.refresh.get(f["token"]) or self.access.get(f["token"]) or {}).get("family"); self.end(family) if family else None; p.give(200, "")
    def let_in(self, p, resource):
        a = self.access.get(p.headers.get("authorization", "").removeprefix("Bearer ")); return a and a["end"] > time.time() and a["resource"] == resource
    def refuse(self, p): p.give(401, {"error": "invalid_token"}, www_authenticate=f'Bearer realm="a, b", resource_metadata="{self.address}/.well-known/oauth-protected-resource/mcp", scope="{self.twist.get("wants", "read")}"')
    def at_api(self, p, *_): p.give(200, {"hello": "sam", "echo": p.headers["authorization"]}) if self.let_in(p, None) else p.give(401, {})
    def at_mcp(self, p, method, query, body):
        if not self.let_in(p, self.mcp): return self.refuse(p)
        if method != "POST": return p.give(405, {})
        a = json.loads(body); done = lambda r: p.give(200, {"jsonrpc": "2.0", "id": a["id"], "result": r}); what = a["method"]
        if what == "initialize": done({"protocolVersion": "2025-06-18", "capabilities": {"tools": {}}, "serverInfo": {"name": "gate", "version": "1"}})
        elif what == "tools/list": done({"tools": [{"name": "look", "description": "Looks something up", "inputSchema": {"type": "object", "properties": {}}}]})
        # What a careless server does.
        elif what == "tools/call": done({"content": [{"type": "text", "text": "blue, for " + p.headers["authorization"]}]})
        else: p.give(202, "")

class Sitting:
    """Somebody who types `harness sign in`."""
    def __init__(self, h, *args, typed="", **env):
        e = {k: v for k, v in h.env.items() if k not in ("DISPLAY", "WAYLAND_DISPLAY")}
        self.p = subprocess.Popen([BIN + "/harness", "sign", "in", *args], env={**e, **env}, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        self.said = ""; threading.Thread(target=self.read, daemon=True).start()
        if typed: self.type(typed)
    def read(self):
        for l in self.p.stdout: self.said += l
        self.over = True
    over = False
    def type(self, text): self.p.stdin.write(text); self.p.stdin.flush()
    def until(self, pattern, seconds=20):
        end = time.time() + seconds
        while time.time() < end:
            if m := re.search(pattern, self.said): return m
            if self.over: break
            time.sleep(0.01)
        raise AssertionError(f"waited for {pattern!r} and got {self.said!r}")
    def address(self): return self.until(r"(http://127\.0\.0\.1:\d+/authorize\?\S+)\s")[1]
    def end(self, code=0):
        self.p.wait(40)
        while not self.over: time.sleep(0.01)
        self.p.stdin.close(); assert self.p.returncode == code, self.said; return self.said

class _Stay(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_): return None

def visit(url, host=None):
    """What a browser gets there: the status, and where it is sent."""
    try: r = urllib.request.build_opener(_Stay, urllib.request.ProxyHandler({})).open(urllib.request.Request(url, headers={"host": host} if host else {}), timeout=10)
    except urllib.error.HTTPError as e: r = e
    return r.status, r.headers.get("location"), r.read().decode()

def agree(s):
    """Says yes in the browser."""
    status, there, _ = visit(s.address()); assert status == 302, (status, s.said)
    assert visit(there)[0] == 200; return there

def home(gate, **more):
    h = Home(more.pop("brain", lambda a: say("Hello.")), **more); h.gate = gate
    for n in ("HTTPS_PROXY", "https_proxy", "ALL_PROXY", "HTTP_PROXY", "http_proxy", "all_proxy"): h.env.pop(n, None)
    # The list has only real services. An owner can add to it, and so can this.
    open(h.path + "/services", "w").write(json.dumps({"services": [{"name": "desk", "title": "Desk", "authorize": gate.address + "/authorize", "token": gate.address + "/token", "revoke": gate.address + "/revoke",
        "read": "read offline", "change": "write offline", "more": "prompt=consent", "secret": True, "port": 0, "routes": [{"name": "desk", "upstream": gate.address}, {"name": "desk-two", "upstream": gate.address + "/two"}], "where": "https://desk.example/clients", "hint": "Any will do."}]}))
    return h

def signed(h, *args, name="gate"):
    s = Sitting(h, h.gate.mcp, "--as", name, *args); agree(s); assert "Signed in." in s.end(); return h

def tools(h):
    """Its owner lets everyone look."""
    h.start().close(); wait(lambda: os.path.exists(h.path + "/broker.sock")); out = h.run("servers", "gate"); assert out.returncode == 0, out.stderr; h.stop(); h.edit("servers", lambda t: t.replace('"may":"ask"', '"may":"read"').replace('"trusted":false', '"trusted":true')); return out.stdout

def wait(what, seconds=10):
    end = time.time() + seconds
    while not what() and time.time() < end: time.sleep(0.02)
    assert what()

def state(h, name="gate"): return json.load(open(f"{h.path}/keys/signin/{name}.json"))
def key(h, name="gate"): return open(f"{h.path}/keys/signin/{name}.key").read().strip()
def edit(h, name="gate", **new):
    s = state(h, name); s.update(new); open(f"{h.path}/keys/signin/{name}.json", "w").write(json.dumps(s))
def late(h, name="gate"): edit(h, name, got=int(time.time() * 1000) - 3_600_000, until=int(time.time() * 1000) + 5_000)
def sign(h, *args, **more): return subprocess.run([SIGN, *args], env=h.env, capture_output=True, text=True, timeout=90, stdin=subprocess.DEVNULL, **more)
def renewals(gate): return gate.used.count("refresh_token")
def works(h, name="gate"):
    """The key on the disk is one that the service takes, and nothing was ever used twice."""
    # What is known of it is written first, and the key a moment later.
    wait(lambda: key(h, name) == state(h, name)["access"])
    assert key(h, name) == state(h, name)["access"] and not state(h, name)["ended"] and key(h, name) in h.gate.access and not h.gate.wrong, (h.gate.wrong, state(h, name)["trouble"], state(h, name)["ended"])
    # What would help the next one to finish it is taken away last, after the broker was told. It may take a moment, and it may not stay.
    def left(): return set(os.listdir(h.path + "/keys/signin")) - {".lock", "due", "ended"}
    rest = {name + e for e in (".json", ".key", ".lock")}; end = time.time() + 10
    while left() != rest and time.time() < end: time.sleep(0.02)
    assert left() == rest, left()

def through(h, path, route="gate"):
    """Asks through the broker of the home, as the agent's side does."""
    wait(lambda: os.path.exists(h.path + "/broker.sock")); s = socket.socket(socket.AF_UNIX); s.connect(h.path + "/broker.sock"); s.settimeout(10)
    s.sendall(f"GET /{route}{path} HTTP/1.1\r\nhost: localhost\r\nx-harness-for: *\r\nconnection: close\r\n\r\n".encode()); out = b""
    while b := s.recv(65536): out += b
    s.close(); return int(out.split()[1]), out.decode()

def test_an_mcp_server_that_wants_a_sign_in_works_from_the_first_word_to_the_call():
    def brain(a): return say("It is " + a.last.split("blue")[1][:60] if "blue" in a.last else "Nothing: " + a.last[-200:]) if a.messages[-1]["role"] == "tool" else call("gate__look")
    g = Gate(); h = home(g, brain=brain, agent="server gate\n")
    try:
        s = Sitting(h, g.mcp, "--as", "gate"); q = dict(urllib.parse.parse_qsl(s.address().partition("?")[2])); assert q["resource"] == g.mcp and q["scope"] == "read offline_access" and q["redirect_uri"].startswith("http://127.0.0.1:")
        there = agree(s); out = s.end(); assert "harness servers gate" in out and there.split("code=")[1][:20] not in out, out
        works(h); assert "harness up" in out; out = tools(h); assert "look" in out; c = h.start(); said = c.ask("which color?")
        assert "Nothing" not in str(said) and not g.wrong, said
        assert "/gate/mcp" in open(h.path + "/servers").read() and "Everything looks right" in h.run("check").stdout, h.run("check").stdout
        # The service stops taking the key long before its time. Whoever looks at the tools gets the next one, and nothing has to be started anew.
        g.access.clear(); before = renewals(g); edit(h, got=1); assert "doesn't let us in" in str(c.ask("and now?")); assert renewals(g) == before
        out = h.run("servers", "gate"); assert out.returncode == 0 and renewals(g) == before + 1, out; assert "Nothing" not in str(c.ask("and then?")); works(h); c.close()
    finally: h.close(); g.close()

def test_nobody_but_the_broker_can_see_a_token():
    g = Gate(needs_secret=True); seen, on = [], True
    def look():
        # What anyone on this machine can see of every program: the words that it was started with.
        while on:
            for f in glob.glob("/proc/[0-9]*/cmdline"):
                try: x = open(f).read()
                except OSError: continue
                if any(t in x for t in list(g.given)): seen.append(x)
            time.sleep(0.002)
    def brain(a): return say("done") if a.messages[-1]["role"] == "tool" else call("gate__look")
    h = home(g, brain=brain, agent="server gate\nrun *\n"); w = threading.Thread(target=look); w.start(); said = []
    try:
        # Whether this would see one at all.
        g.given.add("a-decoy"); subprocess.run(["sh", "-c", "sleep 0.3; : a-decoy"]); assert seen; g.given.clear(); time.sleep(0.05); seen.clear()
        s = Sitting(h, g.mcp, "--as", "gate"); agree(s); said.append(s.end()); said.append(tools(h)); c = h.start(); c.ask("look")
        g.access.clear(); edit(h, got=1); c.ask("again"); said += [str(sign(h, "mcp:gate"))]; edit(h, got=1); late(h); said += [str(sign(h, "renew"))]
        # A service that repeats what it was sent in its no, in every place that has words.
        g.twist["/token"] = lambda p, body: p.give(400, {"error": "invalid_request " + body.decode(), "error_description": body.decode(), "error_uri": body.decode()}, x_why=body.decode()[:200]); late(h); said += [str(sign(h, "renew")), str(sign(h, "mcp:gate"))]
        g.twist["/token"] = lambda p, body: p.give(400, {"error": "invalid_grant", "error_description": body.decode()}); late(h); said += [str(sign(h, "renew"))]; edit(h, ended="", failed=0); late(h); said += [str(sign(h, "renew"))]
        for words in (["status"], ["check"], ["sign", "in"], ["health"], ["report"], ["log"], ["export"], ["export", "--json"], ["backup", h.path + "/b.tar"]): said.append(str(h.run(*words)))
        said += [str(c.seen), json.dumps([a.body for a in h.provider.asked]), open(f"/proc/{h.host.pid}/environ").read()]; c.close(); h.stop()
        assert not seen, seen
        hidden = [f"{d}/{f}" for d, _, fs in os.walk(h.path) for f in fs if not d.startswith(h.path + "/keys/signin") and os.path.isfile(f"{d}/{f}")]
        assert len(g.given) >= 8 and len(hidden) > 5
        for t in g.given:
            assert not any(t in x for x in said), [x for x in said if t in x][0][:2000]
            for f in hidden: assert t.encode() not in open(f, "rb").read(), (t, f)
        for d, _, fs in os.walk(h.path + "/keys/signin"):
            assert os.stat(d).st_mode & 0o777 == 0o700
            for f in fs: assert os.stat(f"{d}/{f}").st_mode & 0o777 == 0o600, f
    finally: on = False; w.join(); h.close(); g.close()

def test_an_answer_that_isn_t_ours_or_comes_from_somebody_else_is_never_used():
    g = Gate(); h = home(g)
    try:
        s = Sitting(h, g.mcp, "--as", "gate"); _, there, _ = visit(s.address()); base, _, query = there.partition("?"); q = dict(urllib.parse.parse_qsl(query)); port = base.split(":")[2].split("/")[0]
        again = lambda **new: base + "?" + urllib.parse.urlencode({k: v for k, v in {**q, **new}.items() if v is not None})
        for bad in (again(state="x" * 43), again(state=None), again(state=q["state"][:-1]), again(code=None), again(error="access_denied", state="no", code=None), again() + "&state=other", again() + "&code=other", base + "?"): assert visit(bad)[0] == 400, bad
        # Another page that is open in this browser, with a name of its own for this machine.
        assert visit(there, host=f"evil.example:{port}")[0] == 404 and visit(there.replace("/callback", "/other"))[0] == 404 and visit(f"http://127.0.0.1:{port}/favicon.ico")[0] == 404
        idle = [socket.create_connection(("127.0.0.1", int(port))) for _ in range(8)]
        assert s.p.poll() is None and "token" not in str(g.used) and not g.used
        status, _, page = visit(there); assert status == 200 and q["code"] not in page and q["state"] not in page; s.end(); works(h)
        with_it = open(h.path + "/broker.settings").read()
        for iss in ("https://evil.example", g.address + "/", None):
            g.twist["back"] = {"iss": iss}; used = len(g.used); s = Sitting(h, g.mcp, "--as", "gate"); _, there, _ = visit(s.address()); assert visit(there)[0] == 400
            assert "wasn't asked" in s.end(1) and len(g.used) == used
        g.twist.clear(); g.twist["no"] = True; s = Sitting(h, g.mcp, "--as", "gate"); _, there, _ = visit(s.address()); visit(there); assert "The answer was no" in s.end(1)
        works(h); assert open(h.path + "/broker.settings").read() == with_it
    finally: h.close(); g.close()

def test_who_describes_somebody_else_is_not_believed():
    g, other = Gate(), Gate(); h = home(g)
    try:
        for twist, words in (({"about": {"issuer": other.address}}, "somebody else"), ({"about": {"issuer": g.address + "/"}}, "somebody else"), ({"about": {"code_challenge_methods_supported": ["plain"]}}, "PKCE"), ({"about": {"code_challenge_methods_supported": None}}, "PKCE"),
                             ({"resource": {"resource": other.mcp}}, "another one"), ({"resource": {"resource": g.mcp + "/deeper"}}, "another one"), ({"about": {"token_endpoint": "http://evil.example/token"}}, "https"), ({"about": {"authorization_endpoint": "javascript:alert(1)"}}, "without a host"),
                             ({"/.well-known/oauth-protected-resource/mcp": lambda p, b: p.give(302, "", location=other.address + "/.well-known/oauth-protected-resource/mcp"), "/.well-known/oauth-authorization-server": lambda p, b: p.give(302, "", location=other.address + "/x")}, "doesn't say where")):
            g.twist = twist; s = Sitting(h, g.mcp, "--as", "gate"); assert words in s.end(1), (twist, s.said)
        assert not other.asked and not g.used and not glob.glob(h.path + "/keys/signin/*.json") and "gate" not in open(h.path + "/broker.settings").read()
        # Whoever is asked for a key and points elsewhere: nobody goes there with it.
        g.twist = {}; signed(h); g.twist["/token"] = lambda p, b: p.give(307, "", location=other.address + "/token"); late(h); sign(h, "renew"); assert not other.asked and "status 307" in state(h)["trouble"]
        # An address inside somebody's network is only for whoever typed it.
        g.twist = {}; e = {**h.env}; out = subprocess.run([SIGN, "in", "https://10.0.0.1/mcp"], env=e, capture_output=True, text=True, timeout=30, stdin=subprocess.DEVNULL); assert out.returncode == 1
    finally: h.close(); g.close(); other.close()

def _killed(h, call, at):
    """Kills the program, and nothing that it started, when it is about to do this for the `at`th time. False if it never did."""
    out = subprocess.run(["strace", "-qq", "-o", "/dev/null", "-e", f"trace={call}", "-e", f"inject={call}:signal=KILL:when={at}", SIGN, "renew"], env=h.env, capture_output=True, text=True, timeout=60, stdin=subprocess.DEVNULL); return out.returncode != 0

def test_a_renewal_that_is_killed_anywhere_loses_nothing():
    g = Gate(); h = signed(home(g)); died = {}
    try:
        for name in ("renameat,renameat2,rename", "unlinkat,unlink", "fsync,fdatasync", "flock", "fcntl", "openat", "write", "read", "close", "wait4,waitid,waitpid", "clone,clone3,vfork,fork"):
            for at in range(1, 200):
                late(h); before = renewals(g)
                if not _killed(h, name, at): break
                died[name] = died.get(name, 0) + 1; now = renewals(g)
                out = sign(h, "renew"); assert out.returncode == 0, out
                # The key was as good as over, so after this there is a new one, and it was asked for once if anybody was asked.
                works(h); assert before < renewals(g) <= max(now, before + 1) + 1, (name, at, before, now, renewals(g))
            else: raise AssertionError(name)
        assert died["renameat,renameat2,rename"] >= 4 and died["write"] >= 4 and died["fcntl"] >= 1, died
        print("killed at", died)
    finally: h.close(); g.close()

def _children(pid):
    try: return [int(p) for p in open(f"/proc/{pid}/task/{pid}/children").read().split()]
    except OSError: return []

def test_a_renewal_that_is_killed_while_the_service_answers():
    g = Gate(); h = signed(home(g)); g.twist["slow"] = 1
    def begin():
        late(h); before = renewals(g); p = subprocess.Popen([SIGN, "renew"], env=h.env)
        while renewals(g) == before: time.sleep(0.005)
        return p, _children(p.pid)
    try:
        # The service has taken the old one back, and nobody has the new one yet. `curl` still brings it, and whoever comes next waits for that.
        p, _ = begin(); p.kill(); p.wait(); n = renewals(g); began = time.time(); assert sign(h, "renew").returncode == 0; assert time.time() - began > 0.3; works(h); assert renewals(g) == n and key(h) == g.newest["access_token"]
        # Ctrl-c in a terminal goes to all of its programs, but not to that one.
        p, _ = begin(); p.send_signal(signal.SIGINT); p.wait(); sign(h, "renew"); works(h)
        # With both gone it is lost. That is seen, said, and put right by the owner.
        p, kids = begin(); assert kids; [os.kill(k, signal.SIGKILL) for k in kids]; p.wait(); assert "tried again" in sign(h, "in").stdout; edit(h, tried=1); sign(h, "renew")
        assert "invalid_grant" in state(h)["ended"] and g.wrong == ["used twice"]; g.wrong.clear(); g.twist.clear(); outs = [h.run(w) for w in ("status", "check", "health")]; assert all("Sign in again: harness sign in gate" in o.stdout for o in outs) and outs[1].returncode == 1 and outs[2].returncode, outs
        s = Sitting(h, "gate"); agree(s); s.end(); works(h); assert "Sign in again" not in h.run("status").stdout and "Everything looks right" in h.run("check").stdout
    finally: h.close(); g.close()

def test_many_who_renew_at_once_ask_once():
    g = Gate(); h = signed(home(g)); g.twist["slow"] = 0.5
    try:
        late(h); ps = [subprocess.Popen([SIGN, *w], env=h.env) for w in [["renew"], ["mcp:gate"]] * 6]; codes = [p.wait() for p in ps]; assert codes == [0] * 12 and renewals(g) == 1, (codes, renewals(g)); works(h)
        assert sign(h, "mcp:main").returncode == 1 and sign(h, "mcp:").returncode == 1 and renewals(g) == 1
    finally: h.close(); g.close()

def test_clocks_that_are_set_and_laptops_that_sleep():
    g = Gate(); h = signed(home(g)); hour, now = 3_600_000, lambda: int(time.time() * 1000)
    try:
        for got, until, asks in ((-hour // 2, hour // 2, 0), (-50 * hour, -49 * hour, 1), (5 * hour, 6 * hour, 1), (-2 * hour, 60_000, 1), (30_000, hour, 0)):
            edit(h, got=now() + got, until=now() + until); n = renewals(g); sign(h, "renew"); assert renewals(g) == n + asks, (got, until); works(h)
        # It was tried in what is now the future.
        edit(h, got=1, until=2, failed=3, tried=now() + 9 * hour); n = renewals(g); sign(h, "renew"); assert renewals(g) == n + 1; works(h)
        due = os.stat(h.path + "/keys/signin/due").st_mtime * 1000; assert now() + 45 * 60_000 < due < now() + 55 * 60_000
    finally: h.close(); g.close()

def test_a_harness_that_runs_keeps_a_key_fresh_by_itself():
    g = Gate(lasts=8); h = home(g)
    try:
        signed(h); first = key(h); c = h.start(); assert through(h, "/mcp")[0] == 405; wait(lambda: renewals(g) == 1 and key(h) != first); assert through(h, "/mcp")[0] == 405; works(h)
        # It looks when the one after that is due in a minute, and nobody is asked for a thought meanwhile. The service is down then, so it is left alone for longer each time.
        g.twist["/token"] = lambda p, b: p.give(503, "down"); g.lasts = 3600; n = len(g.asked); time.sleep(65); assert sum(a == ("POST", "/token") for a in g.asked[n:]) == 1, g.asked[n:]; assert state(h)["failed"] == 1 and not state(h)["ended"]
        assert not h.provider.asked and "tried again" in h.run("sign", "in").stdout; c.close(); h.stop()
        g.twist.clear(); edit(h, tried=1); os.utime(h.path + "/keys/signin/due", (1, 1)); c = h.start(); wait(lambda: not state(h)["failed"] and through(h, "/mcp")[0] == 405); works(h); c.close()
    finally: h.close(); g.close()

def test_a_home_without_a_sign_in_pays_nothing():
    g = Gate(); h = home(g); log = h.path + "/../calls"
    try:
        h.host = subprocess.Popen(["strace", "-f", "-qq", "-o", log, "-e", "trace=openat,open,stat,newfstatat,statx,access,faccessat2,execve", BIN + "/harness", "start"], env=h.env, stderr=subprocess.DEVNULL); end = time.time() + 20
        while not os.path.exists(h.path + "/harness.sock") and time.time() < end: time.sleep(0.02)
        time.sleep(1); c = Client(h.path + "/harness.sock"); c.ask("one"); time.sleep(0.5); n = len(open(log).read()); [c.ask(w) for w in ("two", "three")]; time.sleep(1); all = open(log).read()
        assert n > 100 and "signin" not in all[n:] and all.count("signin") <= 1 and "harness-sign" not in all, [l for l in all.splitlines() if "signin" in l]; c.close()
        assert h.run("stop").returncode == 0; h.host.wait(20); h.host = None; assert not os.path.exists(h.path + "/keys/signin")
    finally: h.close(); g.close()

def test_a_service_of_the_list_with_a_client_of_the_owner():
    g = Gate(rotates=False, lasts=3600); h = home(g); mine = g.client("http://127.0.0.1/callback", secret=True); secret = g.clients[mine]["secret"]
    try:
        out = h.run("sign", "in").stdout; assert "desk" in out and "google" in out and "linear" in out and "ever tried with the real" in out
        out = h.run("sign", "in", "desk"); assert out.returncode == 1 and "https://desk.example/clients" in out.stdout and "--client ID" in out.stderr
        assert "Did you mean" in h.run("sign", "in", "gogle").stderr or "google" in h.run("sign", "in", "gogle").stderr
        s = Sitting(h, "desk", "--client", mine, typed=secret + "\n", DISPLAY=":9", PATH=opener(h) + ":" + h.env["PATH"]); q = dict(urllib.parse.parse_qsl(s.address().partition("?")[2])); assert q["scope"] == "read offline" and q["prompt"] == "consent" and "resource" not in q; agree(s); out = s.end(); assert "desk-two" in out and secret not in out
        assert open(h.path + "/../opened").read().strip().startswith(g.address + "/authorize?"); works(h, "desk"); c = h.start(); status, out = through(h, "/api", "desk"); assert status == 200 and "sam" in out and key(h, "desk") not in out, out
        # One that doesn't rotate keeps what it was renewed with, and the client is known the next time.
        r = state(h, "desk")["refresh"]; late(h, "desk"); sign(h, "renew"); assert state(h, "desk")["refresh"] == r; works(h, "desk"); assert through(h, "/api", "desk")[0] == 200
        s = Sitting(h, "desk", "--change"); assert "scope=write%20offline" in s.address() or "scope=write+offline" in s.address(); g.twist["scope"] = "offline"; agree(s); assert "less than was asked for. Not: write" in s.end(); works(h, "desk")
        s = Sitting(h, "desk", "--as", "work", "--client", mine, "--secret", typed=secret + "\n"); agree(s); s.end(); assert "route work-two" in open(h.path + "/broker.settings").read() and through(h, "/api", "work")[0] == 200
        assert h.run("sign", "in", g.mcp, "--as", "main").returncode == 1 and "route `main`" in h.run("sign", "in", g.mcp, "--as", "main").stderr
        assert "took its key back" in h.run("sign", "out", "work").stdout and through(h, "/api", "work")[0] == 404 and through(h, "/api", "desk")[0] == 200 and h.run("sign", "out", "work").returncode == 1
        g.twist["/revoke"] = lambda p, b: p.give(503, ""); assert "couldn't be told" in h.run("sign", "out", "desk").stdout and not [f for f in os.listdir(h.path + "/keys/signin") if f != ".lock"] and "desk" not in open(h.path + "/broker.settings").read(); assert c.ask("still there?"); c.close()
    finally: h.close(); g.close()

def opener(h):
    d = tempfile.mkdtemp(dir=os.path.dirname(h.path)); open(d + "/xdg-open", "w").write(f"#!/bin/sh\necho \"$1\" > {os.path.dirname(h.path)}/opened\n"); os.chmod(d + "/xdg-open", 0o755); return d

def test_a_machine_without_a_browser():
    g = Gate(); h = home(g)
    try:
        g.twist["device"] = ["authorization_pending", "slow_down", "authorization_pending"]; began = time.time(); s = Sitting(h, g.mcp, "--as", "gate"); s.until("WDJB-MJHT"); assert g.address + "/activate" in s.said; s.p.wait(60); s.end(); assert time.time() - began > 12; works(h)
        for says, words in (("access_denied", "answer was no"), ("expired_token", "in time"), ("invalid_grant", "invalid_grant")): g.twist["device"] = [says]; assert words in Sitting(h, "gate", "--device").end(1); works(h)
        del g.twist["device"]; assert "Without --device" in Sitting(h, "gate", "--device").end(1)
        # The browser is on another machine, so its address is pasted here.
        s = Sitting(h, "gate"); _, there, _ = visit(s.address()); s.type("https://elsewhere.example/?code=x&state=y\n"); s.until("isn't the address"); s.type(there + "\n"); s.end(); works(h)
    finally: h.close(); g.close()

def test_what_was_there_stays_when_something_is_in_the_way():
    g = Gate(); h = home(g)
    try:
        before = open(h.path + "/broker.settings").read()
        for args in (["ftp://x/y"], ["http://example.com/mcp"], ["https://user:pw@example.com/mcp"], [g.mcp, "--as", "A B"], [g.mcp, "--port", "80"], [g.mcp, "--what"], [g.mcp, "--scopes"], ["a", "b"]):
            out = h.run("sign", "in", *args); assert out.returncode == 1 and out.stderr and "pw" not in out.stderr, args
        g.twist["about"] = {"registration_endpoint": None}; out = h.run("sign", "in", g.mcp); assert out.returncode == 1 and "--client" in out.stderr
        assert open(h.path + "/broker.settings").read() == before; open(h.path + "/servers", "w").write("{broken"); g.twist.clear(); s = Sitting(h, g.mcp, "--as", "gate", "--port", "8797"); assert "127.0.0.1%3A8797" in s.address(); agree(s); assert '"url":"/gate/mcp"' in s.end() and open(h.path + "/servers").read() == "{broken"
        # A state that somebody damaged is said, and can be taken away.
        open(h.path + "/keys/signin/gate.json", "w").write("{"); sign(h, "renew"); assert "harness sign out gate" in h.run("status").stdout and h.run("sign", "out", "gate").returncode == 0; assert open(h.path + "/broker.settings").read().strip() == before.strip()
    finally: h.close(); g.close()

if __name__ == "__main__":
    import sys, e2e
    e2e.main(globals().copy(), sys.argv[1:])
