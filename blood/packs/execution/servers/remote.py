"""What runs on the other machine. It is sent there with each question and leaves nothing behind but the folder of a job, which goes
when it is cleared, or by itself a day after it ended. It needs Python 3.8 there and nothing else.

A job goes on when the connection is lost, up to its own time. So what became of it can still be asked later."""
import ctypes, fcntl, io, json, os, re, resource, shutil, signal, stat, subprocess, sys, tarfile, time

ROOT = os.path.expanduser("~/.harness-jobs"); KEEP = 86400


def say(**v): sys.stdout.buffer.write(json.dumps(v).encode() + b"\n"); sys.stdout.buffer.flush()
def write(path, v):
    with open(path + ".new", "w") as f: json.dump(v, f); f.flush(); os.fsync(f.fileno())
    os.replace(path + ".new", path)
def read(path):
    try: return json.load(open(path))
    except (OSError, ValueError): return None

def erase(at):
    def again(f, p, _):   # A program may have taken its own rights away.
        try: os.chmod(os.path.dirname(p), 0o700); os.chmod(p, 0o700); f(p)
        except OSError: pass
    shutil.rmtree(at, onerror=again); return not os.path.lexists(at)

def sweep():
    """What nobody came back for."""
    for n in os.listdir(ROOT) if os.path.isdir(ROOT) else ():
        at = os.path.join(ROOT, n); s = read(at + "/end.json")
        if re.fullmatch(r"[0-9a-f]{16}", n) and not alive(at) and time.time() - (s["at"] if s else os.stat(at).st_mtime) > KEEP: erase(at)

def alive(at):
    try: f = open(at + "/lock")
    except OSError: return False
    try: fcntl.flock(f, fcntl.LOCK_SH | fcntl.LOCK_NB); return False
    except OSError: return True
    finally: f.close()

def put(at, q, body):
    if os.path.isdir(at + "/work"): return say(ok=True)
    os.makedirs(at, 0o700, exist_ok=True); new = at + "/work.new"; erase(new); os.mkdir(new)
    try:
        with tarfile.open(fileobj=body, mode="r|") as t:
            for m in t:
                to = os.path.join(new, m.name)
                if m.isdir(): os.makedirs(to, exist_ok=True); continue
                os.makedirs(os.path.dirname(to), exist_ok=True)
                if m.issym(): os.symlink(m.linkname, to)
                elif m.isreg():
                    with open(to, "wb") as f: shutil.copyfileobj(t.extractfile(m), f)
                    os.chmod(to, m.mode)
    except (tarfile.TarError, EOFError): return say(no="the work didn't arrive whole")
    os.rename(new, at + "/work"); say(ok=True)

def begin(at, q):
    if os.path.exists(at + "/begun") or read(at + "/end.json"): return say(ok=True)      # Asked twice, it begins once.
    if not os.path.isdir(at + "/work"): return say(no="the work isn't there")
    line = q["command"]; bwrap = shutil.which("bwrap")
    if q["box"]:
        if not bwrap: return say(no="there is no bubblewrap on that machine, and the place says `box yes`")
        line = [bwrap, *q["box"], *line]
        line = [at + "/work" if x == "@WORK@" else x for x in line]
    elif not shutil.which(line[0]) and not (("/" in line[0]) and os.path.exists(os.path.join(at, "work", line[0]))): return say(no="there is no program `%s` on that machine" % line[0])
    r, w = os.pipe()
    if os.fork():
        os.close(w); got = os.read(r, 1); return say(ok=True) if got else say(no="it couldn't be started there")
    os.close(r); os.setsid()
    if os.fork(): os._exit(0)
    null = os.open("/dev/null", os.O_RDWR)
    for n in (0, 1, 2): os.dup2(null, n)
    try: keep(at, q, line, w)
    finally: os._exit(0)

def keep(at, q, line, ready):
    """Stays with the program to its end, on its own and with no connection."""
    lock = open(at + "/lock", "w"); fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    ctypes.CDLL(None).prctl(36, 1, 0, 0, 0)      # Whoever slips away from its parent comes to us, and is ended too.
    open(at + "/begun", "w").close(); os.write(ready, b"1"); os.close(ready)
    def limits():
        for what, most in ((resource.RLIMIT_DATA, q["memory"] << 20), (resource.RLIMIT_CORE, 0), (resource.RLIMIT_NPROC, q["processes"])):
            try: resource.setrlimit(what, (most, most))
            except (ValueError, OSError): pass
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": os.environ.get("HOME", "/") if not q["box"] else "/tmp", "LANG": "C.UTF-8", **q["env"]}
    begun = time.monotonic(); why = ""; code = None; size = 0
    with open(at + "/output", "wb") as out:
        try: p = subprocess.Popen(line, cwd=at + "/work", env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True, preexec_fn=limits)
        except OSError as e: return write(at + "/end.json", {"how": "failed", "why": "it couldn't be started there: %s" % e.strerror, "code": None, "at": time.time()})
        os.set_blocking(p.stdout.fileno(), False); open_ = True
        while True:
            try: data = os.read(p.stdout.fileno(), 65536) if open_ else None
            except BlockingIOError: data = None
            if data == b"": open_ = False
            if data:
                out.write(data[:q["output"] - size]); out.flush(); size += len(data)
                if size > q["output"]: why = "output"; break
            if p.poll() is not None and not data: code = p.returncode; break
            if time.monotonic() - begun > q["seconds"]: why = "time"; break
            if os.path.exists(at + "/stop"): why = "asked"; break
            if not data: time.sleep(0.05)
        end_all(p.pid)
    write(at + "/end.json", {"how": "stopped" if why else "ended", "why": why, "code": code, "at": time.time()})

def end_all(first):
    try: os.killpg(first, signal.SIGKILL)
    except OSError: pass
    for _ in range(200):
        mine = []
        for n in os.listdir("/proc"):
            if n.isdigit():
                try:
                    if int(open("/proc/%s/stat" % n).read().rsplit(")", 1)[1].split()[1]) == os.getpid(): mine.append(int(n))
                except (OSError, IndexError, ValueError): pass
        for m in mine:
            try: os.kill(m, signal.SIGKILL)
            except OSError: pass
        while True:
            try:
                if not os.waitpid(-1, os.WNOHANG)[0]: break
            except OSError: break
        if not mine: return
        time.sleep(0.01)

def look(at, q):
    """What is new, or that it is over. It waits a while for something to tell."""
    end = time.monotonic() + q["wait"]
    while True:
        s = read(at + "/end.json"); size = os.path.getsize(at + "/output") if os.path.exists(at + "/output") else 0; lives = s is None and alive(at)
        if s or size > q["from"] or not lives or time.monotonic() > end: break
        time.sleep(0.05)
    if s is None and not lives: s = read(at + "/end.json")
    data = b""
    if size > q["from"]:
        with open(at + "/output", "rb") as f: f.seek(q["from"]); data = f.read(1 << 20)
    state = {"how": "running"} if s is None and lives else s or ({"how": "lost"} if os.path.exists(at + "/begun") else {"how": "new"} if os.path.isdir(at) else {"how": "nothing"})
    say(**state, more=size > q["from"] + len(data), bytes=len(data)); sys.stdout.buffer.write(data); sys.stdout.buffer.flush()

def stop(at, q):
    if os.path.isdir(at): open(at + "/stop", "w").close()
    end = time.monotonic() + 10
    while alive(at) and time.monotonic() < end: time.sleep(0.02)
    say(ok=not alive(at))

def get(at, q):
    say(ok=True)
    with tarfile.open(fileobj=sys.stdout.buffer, mode="w|", format=tarfile.PAX_FORMAT) as t:
        for folder, dirs, names in os.walk(at + "/work"):
            dirs[:] = sorted(d for d in dirs if d not in q["aside"])
            for d in [d for d in dirs if os.path.islink(os.path.join(folder, d))]: dirs.remove(d); names.append(d)
            for n in sorted(names):
                full = os.path.join(folder, n); name = os.path.relpath(full, at + "/work")
                try:
                    st = os.lstat(full)
                    if stat.S_ISLNK(st.st_mode): i = tarfile.TarInfo(name); i.type = tarfile.SYMTYPE; i.linkname = os.readlink(full); t.addfile(i)
                    elif stat.S_ISREG(st.st_mode):
                        with open(full, "rb") as f: data = f.read()
                        i = tarfile.TarInfo(name); i.size = len(data); i.mode = 0o755 if st.st_mode & 0o111 else 0o644; t.addfile(i, io.BytesIO(data))
                except OSError: continue

def clear(at, q):
    if alive(at): stop(at, q)
    else: say(ok=erase(at) if os.path.lexists(at) else True)
    if os.path.lexists(at): erase(at)
    try: os.rmdir(ROOT)
    except OSError: pass

def main(body):
    q = json.loads(body.readline())
    if not re.fullmatch(r"[0-9a-f]{16}", q["job"]): return say(no="that is no job")
    at = os.path.join(ROOT, q["job"]); os.makedirs(ROOT, 0o700, exist_ok=True); sweep()
    if q["do"] == "put": put(at, q, body)
    elif q["do"] == "hello": say(ok=True, python=sys.version.split()[0], bwrap=bool(shutil.which("bwrap")), user=os.environ.get("USER", ""), root=os.getuid() == 0); clear_root()
    else: {"begin": begin, "look": look, "stop": stop, "get": get, "clear": clear}[q["do"]](at, q)

def clear_root():
    try: os.rmdir(ROOT)
    except OSError: pass

main(sys.stdin.buffer)
