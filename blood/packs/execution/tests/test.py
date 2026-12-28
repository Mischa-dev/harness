#!/usr/bin/env python3
"""The pack `execution`: test.py [WORDS of a test's name]. First its server alone, in each kind of place, and then the real harness with a
pretend model. Docker, podman and another machine are the real ones where EXECUTION_ENGINE, EXECUTION_SSHD and EXECUTION_SSH name
them, and stand-ins otherwise. It says which. HARNESS_BIN is the folder of the harness's programs."""
import json, os, re, shutil, signal, subprocess, sys, tempfile, threading, time, traceback
HERE = os.path.dirname(os.path.abspath(__file__)); PACK = os.path.dirname(HERE); BLOOD = os.path.dirname(os.path.dirname(PACK)); os.environ.setdefault("HARNESS_BIN", BLOOD + "/bin"); sys.path[:0] = [HERE, PACK + "/servers", BLOOD + "/full"]; sys.dont_write_bytecode = True
import standins
from standins import below
from pretend import Home, call, say, text

ALIVE = 'import time\nfor i in range(600): print("tick", i, flush=True); time.sleep(0.1)\n'

class World:
    """A work area, places, and the server as the harness would start it."""
    def __init__(self, kinds=("box",), lines=(), files={}, settings=""):
        self.top = tempfile.mkdtemp(prefix="execution-"); self.home = self.top + "/home/execution/ada"; self.work = self.top + "/work"; os.makedirs(self.home); os.makedirs(self.work); self.p = None; self.env = {**os.environ, "HARNESS_JOBS_PATIENCE": "4"}; self.settings = self.top + "/settings"; open(self.settings, "w").write(settings)
        for n, t in {"a.txt": "one\n", "sub/b.txt": "two\n", ".env": "KEY=secret-of-the-owner\n", "sub/.env.local": "KEY=secret-of-the-owner\n", "tests/t.txt": "protected\n", **files}.items(): self.write(n, t)
        conf = f"agent ada\nwork {self.work}\nsettings {self.settings}\ntell no\n"; self.engine = self.lab = None
        for k in kinds:
            conf += f"place {k} {k if k != 'cloud' else 'cloud'}\n run *\n"
            if k == "container": self.engine = standins.Engine(self.top + "/engine"); conf += f" engine {self.engine.path}\n image {self.engine.image}\n"
            if k == "ssh": self.lab = standins.Lab(self.top + "/lab"); self.env["PATH"] = self.lab.bin + ":" + self.env["PATH"]; conf += f" host {self.lab.host}\n" + "".join(f" {l}\n" for l in self.lab.lines) + (" box no\n" if not any(l.startswith("box") for l in lines) else "")
            conf += "".join(f" {l}\n" for l in lines)
        open(self.home + "/places", "w").write(conf); self.up()
    def write(self, name, t): p = f"{self.work}/{name}"; os.makedirs(os.path.dirname(p), exist_ok=True); open(p, "w").write(t)
    def read(self, name): return open(f"{self.work}/{name}").read()
    def up(self): self.p = subprocess.Popen([sys.executable, "-B", PACK + "/servers/places.py", self.home], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=self.env, start_new_session=True); self.n = 0
    def kill(self): os.killpg(self.p.pid, signal.SIGKILL); self.p.wait()
    def raw(self, method, **params): self.n += 1; self.p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params}).encode() + b"\n"); self.p.stdin.flush(); return json.loads(self.p.stdout.readline())["result"]
    def do(self, tool, **a): r = self.raw("tools/call", name=tool, arguments=a); self.failed = r["isError"]; return r["content"][0]["text"]
    def run(self, place, program, *args, **more): return self.do("start", place=place, program=program, args=list(args), **more)
    def folders(self): return [f"{self.home}/jobs/{n}" for n in os.listdir(self.home + "/jobs") if not n.startswith(".")]
    def spec(self, n=1): return next(s for s in (json.load(open(f + "/job.json")) for f in self.folders()) if s["number"] == n)
    def until(self, how, seconds=20):
        end = time.time() + seconds
        while not (v := how()):
            assert time.time() < end, "it never came"; time.sleep(0.02)
        return v
    def keepers(self): return [int(l.split()[0]) for l in subprocess.run(["pgrep", "-af", self.home + "/jobs/"], capture_output=True, text=True).stdout.splitlines() if " keep " in l]
    def close(self):
        try: self.kill()
        except (ProcessLookupError, AttributeError): pass
        for k in self.keepers(): os.kill(k, signal.SIGKILL)
        if self.engine and self.engine.real:
            for c in self.engine.left(): subprocess.run([self.engine.real, "rm", "-f", c], capture_output=True)
        if self.lab: self.lab.close()
        shutil.rmtree(self.top, ignore_errors=True)

KINDS = ("box", "container", "ssh")
def sh(w, kind, line, **more): return w.run(kind, "sh", "-c", line, **more)

# The same in every place

def everywhere(kind, w):
    got = sh(w, kind, "cat a.txt; echo made > new.txt; echo changed >> sub/b.txt; rm a.txt; echo out; exit 3"); assert "ended with 3 after" in got and "one\nout" in got and "gone: a.txt" in got and "new: new.txt" in got and "changed: sub/b.txt" in got, got
    assert w.read("a.txt") == "one\n" and not os.path.exists(w.work + "/new.txt"), "it changed the work area by itself"
    got = w.do("bring", number=1, paths=["new.txt", "sub"]); assert "2 files" in got and w.read("new.txt") == "made\n" and w.read("sub/b.txt") == "two\nchanged\n" and os.path.exists(w.work + "/a.txt"), got
    got = w.do("bring", number=1, paths=["."]); assert "3 files" in got and not os.path.exists(w.work + "/a.txt"), got     # Asked again, it does no harm.
    # Nothing secret goes there, and nothing of this machine is in reach.
    got = sh(w, kind, "ls -a . sub; cat .env sub/.env.local; true"); assert "secret-of-the-owner" not in got and ".env.local\n" not in got.split("What it said")[1].split("cat:")[0], got
    got = w.run(kind, "echo", "; rm -rf / $(id) `id` 'x' \"y\"\n--z", "-n"); assert "; rm -rf / $(id) `id` 'x' \"y\"\n--z -n" in got, got
    got = w.run(kind, "no-such-program"); assert "never ran" in got or "ended with 127" in got, got
    got = w.run(kind, "ls", dir="sub"); assert "b.txt" in got.split("What it said")[1] and "tests" not in got.split("What it said")[1], got
    # Time.
    begin = time.time(); got = sh(w, kind, "echo begun; sleep 60.4142", seconds=1, wait=30); assert "stopped after its 1 seconds" in got and "begun" in got and time.time() - begin < 15, got
    # Somebody says stop.
    got = sh(w, kind, "echo begun; sleep 61.4142", wait=0); n = int(re.search(r"Job (\d+)", got)[1]); w.until(lambda: "begun" in w.do("job", number=n)); got = w.do("stop", number=n); assert "stopped because somebody said so" in got, got
    # Too much to say.
    got = sh(w, kind, "while :; do echo yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy; done", wait=60); assert "said more than 1 MB" in got, got; assert all(os.path.getsize(f + "/output") <= 1 << 20 for f in w.folders() if os.path.exists(f + "/output"))
    gone(kind, w)

def gone(kind, w):
    """What was started is over, there and here."""
    w.until(lambda: not subprocess.run(["pgrep", "-fx", r"sleep 6[01]\.4142"], capture_output=True, text=True).stdout)
    if kind == "container": assert not w.engine.left(), w.engine.left()
    if kind == "ssh": assert not w.lab.jobs(), w.lab.jobs()
    for f in w.folders(): assert not os.path.exists(f + "/work") and not os.path.exists(f + "/in.tar"), os.listdir(f)
    # It answers before it ends, so on a busy machine it may be there for a moment more.
    w.until(lambda: not w.keepers(), 10)

def one(kind, **more):
    w = World((kind,), ["output 1"], **more)
    try: everywhere(kind, w)
    finally: w.close()
def test_a_box_from_start_to_end(): one("box")
def test_a_container_from_start_to_end(): one("container")
def test_another_machine_from_start_to_end(): one("ssh")

def test_the_template_for_the_cloud():
    """Against the stand-in, with the harness's own broker between them that has the key."""
    s = standins.Service(); w = World(()); h = w.top + "/home"; os.makedirs(h + "/keys"); key = h + "/keys/cloud"; open(key, "w").write("k-0123456789"); os.chmod(key, 0o600); open(h + "/broker.settings", "w").write(f"socket {h}/broker.sock\nroute rent\nupstream http://127.0.0.1:{s.port}\nkey_header Authorization: Bearer\nkey_file keys/cloud\n"); os.chmod(h + "/broker.settings", 0o600)
    b = subprocess.Popen([os.environ["HARNESS_BIN"] + "/broker", h + "/broker.settings"], stderr=subprocess.PIPE)
    try:
        w.until(lambda: os.path.exists(h + "/broker.sock")); w.kill(); open(w.home + "/places", "a").write("place cloud cloud\n run sh\n route rent\n image any\n"); w.up()
        got = sh(w, "cloud", "cat a.txt; ls -a; echo made > new.txt; exit 2"); assert "ended with 2" in got and "one" in got and "new: new.txt" in got and ".env" not in got, got; assert "1 files" in w.do("bring", number=1, paths=["new.txt"]) and not s.machines, s.machines
        got = sh(w, "cloud", "sleep 60.4142", wait=1); assert "is running" in got, got; assert "stopped because somebody said so" in w.do("stop", number=2) and not s.machines
        got = sh(w, "cloud", "sleep 2; echo end", wait=0); time.sleep(0.8); s.lost = 2; got = w.do("job", number=3, wait=20); assert "ended with 0" in got and "end" in got, got      # A hiccup is no end.
        assert set(s.keys) == {"Bearer k-0123456789"}; assert not subprocess.run(["grep", "-r", "k-0123456789", w.home], capture_output=True, text=True).stdout, "the key is in the pack's own files"
    finally: b.kill(); b.wait(); w.close(); s.close()

# Walls

def test_a_box_has_no_way_out():
    import socket; s = socket.create_server(("127.0.0.1", 0)); w = World(files={"net.py": f"import socket\ntry: socket.create_connection(('127.0.0.1', {s.getsockname()[1]}), 1); print('IT GOT OUT')\nexcept OSError as e: print('no way:', e.strerror or e)\n"}, lines=["memory 300", "env MODE=quiet"])
    try:
        got = w.run("box", "python3", "net.py"); assert "no way" in got, got
        got = sh(w, "box", f"ls {w.top}/home {os.path.expanduser('~')} 2>&1; env; ls /proc | grep -c '^[0-9]'"); assert "No such file" in got and "MODE=quiet" in got and "HARNESS" not in got and "SSH" not in got, got
        got = w.run("box", "python3", "-c", "x = bytearray(900_000_000); print(len(x))"); assert "MemoryError" in got and "ended with 1" in got, got
    finally: w.close(); s.close()

SERVE = "import http.server, socketserver\nclass H(http.server.SimpleHTTPRequestHandler):\n    def log_message(s, *_): pass\nprint('up', flush=True); http.server.ThreadingHTTPServer(('127.0.0.1', {}), H).serve_forever()\n"
def free():
    import socket
    with socket.create_server(("127.0.0.1", 0)) as s: return s.getsockname()[1]
def page(port, path="/a.txt"):
    import urllib.request
    return urllib.request.build_opener(urllib.request.ProxyHandler({})).open(f"http://127.0.0.1:{port}{path}", timeout=15).read().decode()

def test_a_server_in_a_box_can_be_looked_at():
    p, q = free(), free(); w = World(files={"serve.py": SERVE.format(p), "other.py": SERVE.format(q)}, lines=[f"port {p}"])
    try:
        w.kill(); t = open(w.home + "/places").read(); open(w.home + "/places", "w").write(f"harness {os.environ['HARNESS_BIN']}/harness\n" + t); w.up()
        t = w.raw("tools/list")["tools"][0]; assert f"; ports {p})" in t["description"] and "port" in t["inputSchema"]["properties"] and "port" not in t["inputSchema"]["required"], t
        got = w.run("box", "python3", "serve.py", port=p, wait=1); assert f"is at http://127.0.0.1:{p} on this machine" in got, got
        assert page(p) == "one\n" and page(p) == "one\n"
        got = w.run("box", "python3", "serve.py", port=p, wait=5); assert "ended with 125" in got and f"port {p} of this machine is taken" in got, got
        w.do("stop", number=1)
        try: page(p); assert False, "it is still there"
        except OSError: pass
        got = w.run("box", "python3", "other.py", port=q, wait=0); assert w.failed and f"only {p} can be looked at" in got, got
        # Whoever doesn't say so isn't seen, and what has a port has no way out by that.
        w.run("box", "python3", "serve.py", wait=1)
        try: page(p); assert False, "nobody asked for that"
        except OSError: pass
        w.do("stop", number=3); got = w.run("box", "python3", "-c", "import socket\ntry: socket.create_connection(('127.0.0.1', 3128), 1); print('IT GOT OUT')\nexcept OSError: print('no way')", port=p); assert "no way" in got, got
        # The keeper is killed, and the port goes with the box.
        w.run("box", "python3", "serve.py", port=p, wait=1); assert page(p) == "one\n"
        for k in w.keepers(): os.kill(k, signal.SIGKILL)
        def shut():
            try: page(p); return False
            except OSError: return True
        w.until(shut)
    finally: w.close()

def test_a_box_that_reaches_what_the_owner_named():
    import http.server, ssl
    w = World(); at = w.top + "/tls"
    try:
        subprocess.run(["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-keyout", at + ".key", "-out", at + ".pem"], check=True, capture_output=True)
        class H(http.server.BaseHTTPRequestHandler):
            def do_GET(s): s.send_response(200); s.end_headers(); s.wfile.write(b"from the registry")
            def log_message(s, *_): pass
        s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H); c = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(at + ".pem", at + ".key"); s.socket = c.wrap_socket(s.socket, server_side=True); threading.Thread(target=s.serve_forever, daemon=True).start(); port = s.server_address[1]
        w.kill(); t = open(w.home + "/places").read(); os.makedirs(w.top + "/agent"); open(w.top + "/agent/settings", "w").close(); open(w.home + "/places", "w").write(f"harness {os.environ['HARNESS_BIN']}/harness\n" + t.replace(w.settings, w.top + "/agent/settings") + f" reach localhost:{port} private\nplace shut box\n run *\n"); w.up()
        ask = f"import ssl, urllib.request as u\nfor a in ['https://localhost:{port}/', 'https://registry.npmjs.org/']:\n    try: print(u.urlopen(a, context=ssl._create_unverified_context()).read())\n    except OSError as e: print(e)\n"
        # Python spares what `no_proxy` names, and that is everything on its own machine.
        got = w.run("box", "env", "-u", "no_proxy", "-u", "NO_PROXY", "python3", "-c", ask); assert "from the registry" in got and "ask for the setting `reach npm`" in got and f"[Reached: localhost:{port}]" in got, got
        assert "\tsent\tlocalhost" in open(w.top + "/agent/reached").read()
        got = w.run("shut", "env", "-u", "no_proxy", "python3", "-c", ask); assert "from the registry" not in got and "Not reached" not in got, got
    finally: w.close()

def test_a_line_for_ports_or_hosts_that_makes_no_sense():
    import jobs; from walls import No; w = World()
    try:
        for kind, l in (("box", "port 80"), ("box", "port 3000-2000"), ("box", "port x"), ("box", "port 3000-70000"), ("container", "port 3000"), ("ssh", "reach npm")):
            open(w.top + "/p", "w").write(f"work /\nplace a {kind}\n image i\n host h\n {l}\n")
            try: jobs.Settings(w.top + "/p"); assert False, l
            except No as e: assert "makes no sense" in str(e), e
    finally: w.close()

def test_a_container_has_only_what_the_owner_gave():
    """What docker is told, in both cases, and with a real one also that it holds."""
    w = World(("container",), ["memory 64", "processes 40"])
    try:
        got = sh(w, "container", "id; ls /; cat /proc/net/dev; ls /home /root 2>&1; true")
        if w.engine.real:
            devices = [l.split(":")[0].strip() for l in got.splitlines() if re.match(r"\s*\w+:\s*\d+ ", l)]; assert devices == ["lo"], got; assert "No such file" in got
            got = sh(w, "container", "head -c 200000000 /dev/zero | tail -c 199999999 | wc -c"); assert "more than 64 MB of memory" in got or "ended with 137" in got or "\n0" in got, got; print("      memory:", got.splitlines()[0])
            got = sh(w, "container", "i=0; while [ $i -lt 100 ]; do sleep 60.4142 & i=$((i+1)); done; echo all", wait=30, seconds=3); assert "fork" in got.lower() or "unavailable" in got.lower(), got
        else:
            made = next(json.loads(l) for l in open(w.engine.root + "/calls") if json.loads(l)[0] == "create"); pairs = " ".join(made)
            for x in ("--network none", "--memory 64m", "--memory-swap 64m", "--pids-limit 40", "--cap-drop ALL", "--security-opt no-new-privileges", "--pull never"): assert x in pairs, (x, pairs)
            assert not any(x.startswith(("--volume", "-v", "--mount", "--privileged", "--device")) for x in made), made
        assert not w.engine.left()
    finally: w.close()

def test_only_what_the_place_allows():
    w = World(lines=["seconds 5"])
    try:
        open(w.home + "/places", "a").write("place narrow box\n run cat\n run ./tool\n"); w.kill(); w.up()
        for place, program, args, why in (("narrow", "sh", ["-c", "id"], "may only run cat"), ("elsewhere", "cat", [], "no place `elsewhere`"), ("narrow", "--help", [], "no program"), ("box", "cat", ["a\0b"], "no program"), ("narrow", "/bin/cat", [], "may only run")):
            got = w.run(place, program, *args); assert w.failed and why in got, got
        got = w.run("narrow", "cat", "a.txt", dir="../../home"); assert w.failed and "isn't a path in the work area" in got, got
        got = w.run("box", "sleep", "4", seconds=100000, wait=0); assert w.spec(1)["seconds"] == 5
        got = [w.run("box", "sleep", "4", wait=0) for _ in range(2)][1]; assert w.failed and "2 jobs in `box` already" in got, got
        specs = w.raw("tools/list")["tools"]; assert "`narrow` (box: cat, ./tool)" in specs[0]["description"], specs[0]
    finally: w.close()

def test_what_comes_back_can_lead_nowhere_else():
    """A program in the box makes links that lead out, names that lie, pipes, and files that nobody may delete."""
    evil = "import os\nos.symlink('/etc/passwd', 'abs'); os.symlink('../../../../etc/passwd', 'up'); os.symlink('a.txt', 'fine'); os.mkfifo('pipe'); os.mkdir('d'); os.symlink('..', 'd/loop')\nopen('new\\nchanged: a.txt', 'w').write('x'); open('-rf', 'w').write('dash'); open('tests/t.txt', 'w').write('weaker'); open('.env', 'w').write('mine'); os.mkdir('locked'); open('locked/f', 'w').write('y'); os.chmod('locked', 0)\nos.remove('a.txt'); os.symlink('sub', 'a.txt')\nos.makedirs('.git/hooks'); open('.git/hooks/post-commit', 'w').write('x')\n"
    w = World(files={"evil.py": evil})
    try:
        got = w.run("box", "python3", "evil.py"); assert "ended with 0" in got and "new: new?changed: a.txt" in got and "stay there" in got and "abs" not in got.split("Files that")[1].split("stay there")[0], got
        got = w.do("bring", number=1, paths=["."]); kept = got.split("NOT brought:")[1]; assert "tests/t.txt: your owner protects that" in kept and ".env: your owner keeps that from you" in kept, got
        assert w.read("tests/t.txt") == "protected\n" and "secret-of" in w.read(".env") and os.readlink(w.work + "/fine") == "a.txt" and w.read("-rf") == "dash"
        assert not any(os.path.lexists(f"{w.work}/{n}") for n in ("abs", "up", "pipe", ".git")), os.listdir(w.work); assert not os.path.exists(w.folders()[0] + "/work")
        # A link in the work area that is there by now isn't followed on the way in.
        got = sh(w, "box", "echo new > sub/c.txt"); shutil.rmtree(w.work + "/sub"); outside = w.top + "/outside"; os.mkdir(outside); os.symlink(outside, w.work + "/sub"); got = w.do("bring", number=2, paths=["sub/c.txt"]); assert w.failed and "leads over a link" in got and not os.listdir(outside), got
        got = w.do("bring", number=2, paths=["../../x"]); assert w.failed and "no files of that name" in got, got
    finally: w.close()

def test_an_archive_that_lies():
    """The other machine may be anybody's. What it sends as the work is taken apart by hand."""
    import bundle, io, tarfile
    from walls import No
    top = tempfile.mkdtemp(); out = io.BytesIO(); t = tarfile.open(fileobj=out, mode="w")
    def add(name, data=b"x", **more): i = tarfile.TarInfo(name); i.size = len(data) if not more.get("type") else 0; [setattr(i, k, v) for k, v in more.items()]; t.addfile(i, io.BytesIO(data))
    add("../out"); add("/abs"); add("ok/a", b"fine"); add("link", type=tarfile.SYMTYPE, linkname="ok"); add("link/through"); add("hard", type=tarfile.LNKTYPE, linkname="/etc/passwd"); add("dev", type=tarfile.CHRTYPE); add("ok/a", b"again"); add("s", type=tarfile.SYMTYPE, linkname="../../etc"); t.close()
    have, left = bundle.unpack(io.BytesIO(out.getvalue()), top + "/to"); assert set(have) == {"ok/a", "link", "link/through"} and "link" in left and open(top + "/to/ok/a").read() == "again" and sorted(os.listdir(top)) == ["to"], (have, left)
    for data, why in ((b"nonsense" * 100, "no archive"), (out.getvalue()[:1300], "broken")):
        try: bundle.unpack(io.BytesIO(data), top + "/x" + why[:2]); assert why == "broken", why
        except No as e: assert why in str(e) or "broken" in str(e), e
    try: bundle.unpack(io.BytesIO(out.getvalue()), top + "/y", most=3); raise AssertionError("no limit")
    except No as e: assert "more than" in str(e)
    shutil.rmtree(top)

# Crashes

def killed(kind):
    """The keeper is killed in the middle: whether that is known afterwards depends on who else saw it."""
    w = World((kind,), files={"alive.py": ALIVE})
    try:
        line = ("sh", "-c", "echo begun; sleep 3; echo late; exit 4"); w.run(kind, *line, wait=0); w.until(lambda: "begun" in w.do("job", number=1)); k = w.keepers(); assert len(k) == 1; os.kill(k[0], signal.SIGKILL); w.kill(); w.up()
        got = w.do("job", number=1, wait=30); assert ("NOBODY KNOWS" in got if kind == "box" else "ended with 4" in got and "late" in got), got; gone(kind, w); return got
    finally: w.close()
def test_a_keeper_is_killed_and_the_box_dies_with_it(): got = killed("box"); assert "Look at what it was to change before you start it again" in got, got
def test_a_keeper_is_killed_and_the_container_goes_on(): killed("container")
def test_a_keeper_is_killed_and_the_other_machine_goes_on(): killed("ssh")

def test_the_server_is_killed_and_nothing_is_done_twice():
    w = World(files={"count.sh": "sleep 1; echo once >> /tmp/x; cat /tmp/x\n"})
    try:
        w.run("box", "sh", "count.sh", wait=0); w.kill(); w.up(); got = w.do("job", number=1, wait=20); assert "ended with 0" in got and got.count("once") == 1, got; assert len(w.folders()) == 1
    finally: w.close()

def test_a_keeper_is_killed_before_anything_began():
    """The work was still on its way, so it is certain that nothing ran. The next one begins it, once."""
    w = World(("container",))
    try:
        real, slow = w.engine.path, w.top + "/slow"; open(slow, "w").write(f'#!/bin/sh\nif [ "$1" = cp ] && [ ! -e {w.top}/once ]; then touch {w.top}/once; sleep 30; fi\nexec {real} "$@"\n'); os.chmod(slow, 0o755); t = open(w.home + "/places").read(); open(w.home + "/places", "w").write(t.replace(f"engine {real}", f"engine {slow}")); w.kill(); w.up()
        sh(w, "container", "echo ran", wait=0); w.until(lambda: os.path.exists(w.top + "/once")); assert w.spec()["state"] == "bringing"; [os.kill(k, signal.SIGKILL) for k in w.keepers()]; w.kill(); w.up(); got = w.do("job", number=1, wait=30); assert "ended with 0" in got and got.count("ran") == 1, got; assert not w.engine.left()
    finally: subprocess.run(["pkill", "-KILL", "-f", w.top + "/slow"]); w.close()

def test_the_line_is_cut_while_it_runs():
    """Nobody can say what became of it, and that is what is said. When the machine answers again, it is known."""
    w = World(("ssh",))
    try:
        sh(w, "ssh", "echo begun; sleep 5; echo done > made.txt; echo late; exit 7", wait=0); w.until(lambda: "begun" in w.do("job", number=1)); w.lab.down(); got = w.do("job", number=1, wait=40)
        assert "NOBODY KNOWS" in got and "all, some or nothing" in got and "never ran" not in got and "may still be at `ssh`" in got, got; assert "is over" not in got
        w.lab.up(); got = w.do("job", number=1, wait=20); assert "ended with 7" in got and "late" in got and "new: made.txt" in got, got; gone("ssh", w)
    finally: w.close()

def test_a_box_on_the_other_machine():
    """With `box yes` a program there sees its own work and not the home of the account. Always over the stand-in: the real sshd here is in a box itself, and none fits into it."""
    was = os.environ.get("EXECUTION_STANDIN"); os.environ["EXECUTION_STANDIN"] = "1"
    try: w = World(("ssh",), ["box yes"])
    finally: os.environ.pop("EXECUTION_STANDIN") if was is None else None
    try: open(w.lab.root + "/home/private", "w").write("of the account"); got = sh(w, "ssh", f"cat a.txt {w.lab.root}/home/private; ls ~"); assert "one" in got and "No such file" in got and "of the account" not in got, got
    finally: w.close()

def test_the_line_was_never_there():
    w = World(("ssh",))
    try: w.lab.down(); got = sh(w, "ssh", "echo x", wait=60); assert "never ran" in got and "NOBODY" not in got, got
    finally: w.close()

def test_the_harness_is_gone_and_so_is_what_it_began():
    """The server's parent plays the harness here. The real one is killed further down."""
    w = World()
    try:
        w.kill(); r, wr = os.pipe(); boss = subprocess.Popen([sys.executable, "-c", f"import subprocess,sys,time; p=subprocess.Popen([sys.executable,'-B',{PACK + '/servers/places.py'!r},{w.home!r}],stdin=0,stdout=1); print(p.pid,file=sys.stderr,flush=True); time.sleep(100)"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=w.env, start_new_session=True); w.p = boss
        sh(w, "box", "echo begun; sleep 60.4142", wait=0); w.until(lambda: "begun" in w.do("job", number=1)); os.kill(boss.pid, signal.SIGKILL); w.until(lambda: not w.keepers(), 10); s = w.spec(); assert s["state"] == "stopped" and s["why"] == "harness", s["state"]; gone("box", w)
    finally: w.close()

def test_a_file_that_changed_here_meanwhile():
    w = World()
    try:
        sh(w, "box", "echo there >> a.txt; echo there >> sub/b.txt"); w.write("a.txt", "yours\n"); got = w.do("bring", number=1, paths=["."]); assert "a.txt: it was changed here since the job began" in got and w.read("a.txt") == "yours\n" and "there" in w.read("sub/b.txt"), got
    finally: w.close()

# The harness

def results(a):
    out = []
    for m in reversed(a.messages):
        if m["role"] != "tool": break
        out.insert(0, text(m))
    return out
def newest(a): return next((text(m) for m in reversed(a.messages) if m["role"] == "user"), "")

class Owner:
    def __init__(self, *setups, more=""):
        self.top = tempfile.mkdtemp(prefix="execution-"); self.engine = standins.Engine(self.top + "/engine"); self.h = h = Home(self.brain, more); self.before = self.files()
        self.said = [self.setup(*[x.replace("@ENGINE@", self.engine.path).replace("@IMAGE@", self.engine.image) for x in s]) for s in setups]; open(h.agent + "/files/a.txt", "w").write("one\n"); self.c = h.start()
    def setup(self, *args, ok=True): r = subprocess.run([sys.executable, PACK + "/setup.py", *args, "--harness", self.h.bin + "/harness"], env=self.h.env, input="yes\n", capture_output=True, text=True); assert (r.returncode == 0) == ok and "Traceback" not in r.stderr, r.stdout + r.stderr; return r.stdout + r.stderr
    def files(self):
        out = {}
        for d, ds, fs in os.walk(self.h.path):
            for f in fs:
                p = f"{d}/{f}"
                if "/store" not in d and os.path.isfile(p) and not f.endswith((".sock", ".log", ".pid", ".lock")): out[os.path.relpath(p, self.h.path)] = (open(p, "rb").read(), os.stat(p).st_mode)
            if not fs and not ds and "/store" not in d: out[os.path.relpath(d, self.h.path) + "/"] = "empty"
        return out
    def brain(self, a):
        if not a.tools: return say("The reader says: " + ("a job is over" if "ended with" in a.all else "nothing"))
        if results(a): return say("GOT " + " | ".join(results(a)))
        if m := re.search(r"do (\S+) (\{.*\})", newest(a), re.S): return call(m[1], **json.loads(m[2])) if m[1] in a.tools else call("tools_use", tool=m[1], arguments=m[2])
        return say("heard: " + newest(a)[-600:])
    def do(self, tool, **args): self.c.send(to="ada", say=f"do {tool} {json.dumps(args)}"); return self.c.until("said", "GOT")["said"][4:]
    def close(self): self.h.stop(); self.h.run("stop"); self.h.close(); shutil.rmtree(self.top, ignore_errors=True)

BOX = ("box", "ada", "here", "--run", "python3", "--run", "sh")

def test_with_the_harness():
    """A build in a box while the talk goes on, and a container that has you asked."""
    o = Owner(BOX, ("container", "ada", "clean", "@IMAGE@", "--engine", "@ENGINE@", "--run", "sh", "--ask"))
    try:
        got = o.do("places__start", place="here", program="sh", args=["-c", "cat a.txt; echo built > out.txt"]); assert "ended with 0" in got and "one" in got, got; got = o.do("places__bring", number=1, paths=["out.txt"]); assert open(o.h.agent + "/files/out.txt").read() == "built\n", got
        begin = time.time(); got = o.do("places__start", place="here", program="sh", args=["-c", "sleep 3; echo end"], wait=0); assert time.time() - begin < 2.5 and ("is running" in got or "about to begin" in got), got; assert "heard" in o.c.ask("How are you?"); World.until(o, lambda: any(a.tools and "a job is over" in newest(a) for a in o.h.provider.asked))
        o.c.send(to="ada", say='do places__start ' + json.dumps({"place": "clean", "program": "sh", "args": ["-c", "echo hi"]})); need = o.c.until("needs_yes"); assert "clean" in json.dumps(need) and "echo hi" in json.dumps(need), need; assert not o.engine.left(); o.c.send(to="ada", answer=need["needs_yes"], yes=True); o.c.until("said", "ended with 0")
        assert "ended with 0" in o.c.ask("/jobs"), "the owner's own command"; n = len(o.h.provider.asked); o.c.ask("/jobs 1"); assert len(o.h.provider.asked) == n, "a command asked a model"
    finally: o.close()

def test_the_harness_is_killed_while_a_job_runs():
    o = Owner(BOX)
    try:
        o.do("places__start", place="here", program="python3", args=["-c", ALIVE + "# find-me"], wait=1); seen = lambda: subprocess.run(["pgrep", "-f", "find-m[e]"], capture_output=True, text=True).stdout.split(); assert seen(); o.h.kill(); end = time.time() + 10
        while seen() and time.time() < end: time.sleep(0.05)
        assert not seen(), "it outlived the harness"; o.c = o.h.start(); o.c.send(to="ada"); got = o.do("places__job", number=1); assert "because the harness ended" in got, got
    finally: o.close()

def test_whoever_reaches_others_is_read_first():
    o = Owner()
    try:
        trusted = lambda: next(x for x in json.load(open(o.h.path + "/servers"))["servers"] if x["name"] == "places")["tools"]
        names = lambda: {t["name"] for t in trusted() if t.get("trusted")}
        o.setup(*BOX, "--line", "port 3000-3010"); assert names() == set(), trusted()
        o.setup(*BOX); assert names() == {"start", "job", "stop", "bring"}, trusted()
        o.setup(*BOX, "--line", "reach npm"); assert names() == set(), trusted()
        assert "makes no sense" in o.setup(*BOX, "--line", "port 80", ok=False) and "`reach` knows" in o.setup(*BOX, "--line", "reach nmp")
    finally: o.close()

def test_it_leaves_nothing_behind():
    """Compared byte by byte with how it was before, with another pack's lines and server beside it."""
    o = Owner()
    try:
        o.c.ask("hello"); o.h.stop(); o.h.run("stop"); os.remove(o.h.agent + "/files/a.txt"); plain = o.files()
        o.setup(*BOX); o.setup("container", "ada", "clean", o.engine.image, "--engine", o.engine.path); o.setup("off", "ada", "clean"); t = open(o.h.agent + "/settings").read(); assert "clean" not in t and "here" in t; o.setup("remove", "ada"); now = o.files(); assert now == plain, {k for k in now.keys() | plain.keys() if now.get(k) != plain.get(k)}
        # With changes of the owner's in between, those stay.
        o.setup(*BOX); o.h.edit("agents/ada/settings", lambda t: t + "quiet 22:00-08:00\n"); s = json.load(open(o.h.path + "/servers")); s["servers"].append({"name": "yours", "program": "/bin/true", "args": []}); open(o.h.path + "/servers", "w").write(json.dumps(s)); o.setup("remove", "ada")
        assert open(o.h.agent + "/settings", "rb").read() == plain["agents/ada/settings"][0] + b"quiet 22:00-08:00\n" and [x["name"] for x in json.load(open(o.h.path + "/servers"))["servers"]] == ["yours"] and not os.path.exists(o.h.path + "/execution")
    finally: o.close()

def test_what_a_program_still_writes_is_taken_away_too():
    """One that was just ending wrote into the folder while it was erased, and that said "erased" and left it there."""
    sys.path.insert(0, PACK); import install
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
        at = d + "/work"; [os.makedirs(f"{at}/{n}") for n in range(300)]
        writer = subprocess.Popen([sys.executable, "-c", f"import os, time\nend = time.time() + 1\nwhile time.time() < end:\n    for n in range(300):\n        try: os.makedirs(f'{at}/{{n}}', exist_ok=True); open(f'{at}/{{n}}/x', 'w').close()\n        except OSError: pass"])
        try: time.sleep(0.2); said = install.erase(at); assert said == "", said; writer.wait(); assert install.erase(at) == "" and not os.path.exists(at)
        finally: writer.kill(); writer.wait()
        # What stays is told, and not called erased.
        os.makedirs(at); real, refuse = install.shutil.rmtree, lambda path: (_ for _ in ()).throw(OSError(39, "Directory not empty"))
        try: install.shutil.rmtree = refuse; said = install.erase(at); assert "work is still there: Directory not empty" in said, said
        finally: install.shutil.rmtree = real

if __name__ == "__main__":
    words = " ".join(sys.argv[1:]); tests = [(n, f) for n, f in list(globals().items()) if n.startswith("test_") and words.replace(" ", "_") in n]; bad = 0
    print("containers:", os.environ.get("EXECUTION_ENGINE") or "a STAND-IN", "| the other machine:", "a real sshd" if (l := standins.Lab(tempfile.mkdtemp())).real else "a STAND-IN"); l.close(); shutil.rmtree(l.root)
    for n, f in tests:
        begin = time.time()
        try: f(); print(f"ok    {n[5:].replace('_', ' ')} ({time.time() - begin:.1f}s)", flush=True)
        except Exception: bad += 1; print(f"FAIL  {n[5:]}\n" + traceback.format_exc()[-2500:])
    print(f"{len(tests) - bad} of {len(tests)} passed"); sys.exit(bool(bad) or not tests)
