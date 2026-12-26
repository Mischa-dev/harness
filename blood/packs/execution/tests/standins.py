"""Other places, played on this machine. The engine of containers and the other machine are the real ones where there are any."""
import http.server, io, json, os, re, shutil, signal, subprocess, sys, tarfile, tempfile, threading, time
HERE = os.path.dirname(os.path.abspath(__file__))

ENGINE = r'''#!@PYTHON@
"""Speaks like `docker` as far as this pack uses it, and runs the program as it is, in a folder. It has no walls at all."""
import fcntl, json, os, re, shutil, signal, subprocess, sys, tarfile, time
ROOT = "@ROOT@"; a = sys.argv[1:]
with open(ROOT + "/calls", "a") as f: f.write(json.dumps(a) + "\n")
if os.path.exists(ROOT + "/down"): sys.exit("Cannot connect to the daemon")
at = lambda n: f"{ROOT}/c-{n}"
def state(n, **v):
    p = at(n) + "/state"
    if not os.path.isdir(at(n)): sys.stderr.write(f"Error: No such container: {n}\n"); sys.exit(1)
    s = json.load(open(p)) if os.path.exists(p) else {}
    if v: s.update(v); open(p + ".new", "w").write(json.dumps(s)); os.replace(p + ".new", p)
    return s
if a[0] == "version": print("stand-in")
elif a[0] == "image": sys.exit(0 if a[2] == "there:1" else 1)
elif a[0] == "create":
    o, i = {}, 1
    while a[i].startswith("--"):
        if a[i] == "--init": i += 1; continue
        o.setdefault(a[i], []).append(a[i + 1]); i += 2
    n = o["--name"][0]; os.makedirs(at(n) + "/root/work"); state(n, Status="created", Running=False, ExitCode=0, Error="", OOMKilled=False, command=a[i + 1:], dir=o["--workdir"][0], env=o.get("--env", []), options=o)
    if a[i] != "there:1": sys.exit(1)
    print(n)
elif a[0] == "cp" and a[1] == "-":
    n = a[2].split(":")[0]; state(n); tarfile.open(fileobj=sys.stdin.buffer, mode="r|").extractall(at(n) + "/root", filter="fully_trusted")
elif a[0] == "cp":
    n = a[1].split(":")[0]; state(n); t = tarfile.open(fileobj=sys.stdout.buffer, mode="w|"); t.add(at(n) + "/root/work", "work"); t.close()
elif a[0] == "start":
    n = a[2]; s = state(n)
    if os.fork() == 0:          # It lives on without whoever started it, as with a real one.
        os.setsid(); out = open(at(n) + "/logs", "wb")
        try: p = subprocess.Popen(s["command"], cwd=at(n) + "/root" + s["dir"], env={"PATH": "/usr/bin:/bin", **dict(e.split("=", 1) for e in s["env"])}, stdin=subprocess.DEVNULL, stdout=out, stderr=out, start_new_session=True, close_fds=True)
        except OSError as e: state(n, Status="created", ExitCode=127, Error=str(e)); os._exit(0)
        state(n, Status="running", Running=True, Pid=p.pid); c = p.wait(); state(n, Status="exited", Running=False, ExitCode=c if c >= 0 else 128 - c); os._exit(0)
    done = 0
    while True:
        s = state(n)
        if os.path.exists(at(n) + "/logs"):
            with open(at(n) + "/logs", "rb") as f: f.seek(done); d = f.read()
            if d: done += len(d); os.write(1, d); continue
        if s["Status"] == "exited" or s["Error"]: sys.exit(s["ExitCode"])
        time.sleep(0.01)
elif a[0] == "inspect": print(json.dumps([{"State": state(a[-1])}]))
elif a[0] == "logs": sys.stdout.write(open(at(a[1]) + "/logs").read())
elif a[0] == "kill":
    s = state(a[1])
    if s["Running"]: os.killpg(s["Pid"], signal.SIGKILL)
elif a[0] == "rm":
    s = state(a[-1])
    if s["Running"]:
        try: os.killpg(s["Pid"], signal.SIGKILL)
        except OSError: pass
        time.sleep(0.1)
    shutil.rmtree(at(a[-1]))
else: sys.exit(f"unknown: {a}")
'''

SSH = r'''#!@PYTHON@
"""Another machine that is this one, with a home of its own. It gets what ssh gets, and hands the line to a shell as sshd does."""
import os, subprocess, sys, time
ROOT = "@ROOT@"
with open(ROOT + "/calls", "a") as f: f.write(repr(sys.argv[1:]) + "\n")
if os.path.exists(ROOT + "/down"): sys.exit("ssh: connect to host lab port 22: Connection refused")
assert sys.argv[-3] == "--" and sys.argv[-2] == "lab", sys.argv
os.execve("/bin/sh", ["sh", "-c", sys.argv[-1]], {"HOME": ROOT + "/home", "PATH": os.environ["PATH"], "USER": "dev"})
'''


def program(root, name, text):
    os.makedirs(root, exist_ok=True); p = f"{root}/{name}"; open(p, "w").write(text.replace("@PYTHON@", sys.executable).replace("@ROOT@", root)); os.chmod(p, 0o755); return p


class Engine:
    """Docker or podman if EXECUTION_ENGINE names one, and the stand-in otherwise."""
    def __init__(self, root):
        self.real = os.environ.get("EXECUTION_ENGINE"); self.root = root; self.image = "there:1"
        if self.real: self.path, self.image = self.real, "harness-execution-test:1"; self.make()
        else: self.path = program(root, "docker", ENGINE)
    def make(self):
        """An image of a few programs of this machine with their libraries, so that nothing has to be fetched."""
        if subprocess.run([self.real, "image", "inspect", self.image], capture_output=True).returncode == 0: return
        out = io.BytesIO(); seen = set()
        with tarfile.open(fileobj=out, mode="w") as t:
            for d in ("tmp", "bin", "usr", "usr/bin", "etc"): i = tarfile.TarInfo(d); i.type = tarfile.DIRTYPE; i.mode = 0o1777 if d == "tmp" else 0o755; t.addfile(i)
            for n in ("sh", "cat", "sleep", "head", "id", "ls", "touch", "mkdir", "echo", "env", "ln", "rm", "wc", "tail", "chmod"):
                p = os.path.realpath(shutil.which(n, path="/usr/bin:/bin")); t.add(p, "bin/" + n, filter=plain)
                for l in re.findall(r"(/\S+) \(0x", subprocess.run(["ldd", p], capture_output=True, text=True).stdout):
                    if l not in seen: seen.add(l); t.add(os.path.realpath(l), l.lstrip("/"), filter=plain)
        r = subprocess.run([self.real, "import", "-", self.image], input=out.getvalue(), capture_output=True); assert r.returncode == 0, r.stderr
    def left(self):
        if not self.real: return [n for n in os.listdir(self.root) if n.startswith("c-")]
        return subprocess.run([self.real, "ps", "--all", "--quiet", "--filter", "label=harness-job"], capture_output=True, text=True).stdout.split()

def plain(i): i.uid = i.gid = 0; i.uname = i.gname = ""; return i


class Lab:
    """The other machine: a real sshd in a box of its own if there is one (EXECUTION_SSHD, and EXECUTION_SSH for the client), and the stand-in otherwise."""
    def __init__(self, root):
        self.root = root; os.makedirs(root + "/home"); self.p = None; sshd, ssh = os.environ.get("EXECUTION_SSHD") or shutil.which("sshd", path="/usr/sbin:/usr/bin"), os.environ.get("EXECUTION_SSH") or shutil.which("ssh"); self.real = bool(sshd and ssh and shutil.which("bwrap") and not os.environ.get("EXECUTION_STANDIN"))
        if not self.real: self.host, self.lines, self.bin = "lab", [], root + "/bin"; program(root, "ssh", SSH); os.makedirs(self.bin); os.symlink(root + "/ssh", self.bin + "/ssh"); return
        self.libs = os.environ.get("LD_LIBRARY_PATH", ""); self.sshd = sshd; keygen = os.path.join(os.path.dirname(ssh), "ssh-keygen"); self.bin = os.path.dirname(ssh); os.makedirs(root + "/etc/ssh")
        for k in (root + "/etc/ssh/key", root + "/id"): subprocess.run([keygen, "-q", "-t", "ed25519", "-N", "", "-f", k], check=True)
        shutil.copy(root + "/id.pub", root + "/etc/ssh/known"); open(root + "/etc/passwd", "w").write("dev:x:1000:1000::/home/dev:/bin/sh\n"); open(root + "/etc/group", "w").write("dev:x:1000:\n"); os.makedirs(root + "/home/dev")
        import socket
        with socket.socket() as s: s.bind(("127.0.0.1", 0)); self.port = s.getsockname()[1]
        open(root + "/etc/ssh/conf", "w").write(f"Port {self.port}\nListenAddress 127.0.0.1\nHostKey /etc/ssh/key\nAuthorizedKeysFile /etc/ssh/known\nStrictModes no\nPasswordAuthentication no\nPidFile none\n")
        self.host = "dev@127.0.0.1"; self.lines = [f"ssh -F /dev/null -i {root}/id -p {self.port} -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile={root}/known"]; self.up()
    def up(self):
        if not self.real: os.path.exists(self.root + "/down") and os.unlink(self.root + "/down"); return
        r = self.root; self.p = subprocess.Popen(["bwrap", "--unshare-user", "--uid", "1000", "--gid", "1000", "--die-with-parent", "--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64", "--bind", r + "/etc", "/etc", "--ro-bind-try", "/etc/ld.so.cache", "/etc/ld.so.cache", "--ro-bind-try", "/etc/alternatives", "/etc/alternatives",
            "--bind", r + "/home", "/home", "--tmpfs", "/tmp", "--ro-bind", "/proc", "/proc", "--dev", "/dev", "--ro-bind", os.path.realpath(os.path.join(os.path.dirname(self.sshd), "../..")), "/deb", "--setenv", "LD_LIBRARY_PATH", ":".join("/deb" + p[len(os.path.realpath(os.path.join(os.path.dirname(self.sshd), "../.."))):] for p in self.libs.split(":") if p) or "/none", "--", "/deb/usr/sbin/" + os.path.basename(self.sshd) if self.libs else self.sshd, "-D", "-e", "-f", "/etc/ssh/conf"], stdout=subprocess.DEVNULL, stderr=open(r + "/log", "a"))
        import socket
        for _ in range(200):
            try: socket.create_connection(("127.0.0.1", self.port), 1).close(); return
            except OSError: assert self.p.poll() is None, open(r + "/log").read(); time.sleep(0.02)
        raise AssertionError(open(r + "/log").read())
    def down(self):
        """The line is cut: nobody new gets in, and who is in is thrown out. What runs there runs on."""
        if not self.real: open(self.root + "/down", "w").close(); subprocess.run(["pkill", "-KILL", "-f", self.root + "/ssh "], check=False); return
        for pid in below(self.p.pid):
            try:
                if open(f"/proc/{pid}/comm").read().startswith("sshd"): os.kill(pid, signal.SIGKILL)
            except OSError: pass
    def jobs(self):
        at = self.root + ("/home/dev" if self.real else "/home") + "/.harness-jobs"; return os.listdir(at) if os.path.isdir(at) else []
    def close(self):
        if self.p: self.p.kill(); self.p.wait()

def below(pid):
    kids = {}
    for n in os.listdir("/proc"):
        if n.isdigit():
            try: kids.setdefault(int(open(f"/proc/{n}/stat").read().rsplit(")", 1)[1].split()[1]), []).append(int(n))
            except (OSError, IndexError, ValueError): pass
    out = [pid]
    for p in out: out += kids.get(p, [])
    return out[1:]


class Service:
    """A service that rents machines, as the template in backends.py imagines one."""
    def __init__(self):
        self.machines, me = {}, self; self.lost = 0; self.keys = []
        class H(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *_): pass
            def out(self, status, v=b""): raw = v if isinstance(v, bytes) else json.dumps(v).encode(); self.send_response(status); self.send_header("content-length", str(len(raw))); self.end_headers(); self.wfile.write(raw)
            def do(self):
                body = self.rfile.read(int(self.headers.get("content-length") or 0)); me.keys.append(self.headers.get("authorization")); path, _, q = self.path.partition("?"); _, _, _, *at = path.split("/"); m = me.machines.get(at[0]) if at else None
                if me.lost: me.lost -= 1; return self.out(503)
                if not at: return self.out(200, {})
                what = (self.command, *at[1:])
                if what == ("PUT",): me.machines.setdefault(at[0], {"dir": tempfile.mkdtemp(), "conf": json.loads(body)}); return self.out(200, {})
                if m is None: return self.out(404)
                if what == ("PUT", "files"): tarfile.open(fileobj=io.BytesIO(body)).extractall(m["dir"], filter="data"); return self.out(200, {})
                if what == ("PUT", "run"):
                    if "p" not in m: r = json.loads(body); m["out"] = open(m["dir"] + ".out", "wb"); m["p"] = subprocess.Popen(r["command"], cwd=os.path.join(m["dir"], r["dir"]), stdout=m["out"], stderr=m["out"], stdin=subprocess.DEVNULL, start_new_session=True)
                    return self.out(200, {})
                if what == ("GET", "run"): c = m["p"].poll() if "p" in m else None; return self.out(200, {"state": "running" if c is None else "ended", "code": c, "output": open(m["dir"] + ".out").read()[int(q.split("=")[1]):]})
                if what == ("DELETE", "run"): m["p"].poll() is None and os.killpg(m["p"].pid, signal.SIGKILL); return self.out(200, {})
                if what == ("GET", "files"): b = io.BytesIO(); t = tarfile.open(fileobj=b, mode="w"); t.add(m["dir"], "."); t.close(); return self.out(200, b.getvalue())
                if what == ("DELETE",): shutil.rmtree(m["dir"]); me.machines.pop(at[0]); return self.out(200, {})
                self.out(404)
            do_GET = do_PUT = do_DELETE = do
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H); self.port = self.server.server_port; threading.Thread(target=self.server.serve_forever, daemon=True).start()
    def close(self): self.server.shutdown(); self.server.server_close()
