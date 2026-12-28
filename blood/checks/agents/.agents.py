#!/usr/bin/env python3
"""Whether the agents that are defined in a repository may go out as they are. It says yes or no, and why.

In the CI of the repository, with README.md beside this for the whole of it:

    python3 agents.py --against origin/main

Or as what has to hold before the work of an agent that edits definitions is done:

    must defs with before run python3 .agents.py --before .before

For each definition: the plan is the same twice and from another folder, the lock fits and an install without a network gives the same,
a plan that has become old is refused, going back gives what was, and a fork shares nothing with the first. What it may do beyond what it
could before needs a line in `agents.yes` for exactly that. And a look at all of this starts nothing that is in there, and opens no key.

It works in homes that it makes and takes away again, and never in yours. It can't tell whether the words of an agent are good ones,
or what a model makes of them. `harness agent test` runs the tests of its parts. It ends with 0 for yes, 1 for no, and 77 if it can't tell."""
import argparse, ctypes, hashlib, http.server, json, os, pathlib, re, shutil, signal, socket, stat, struct, subprocess, sys, tempfile, threading, time

HERE = pathlib.Path(__file__).resolve().parent
MINE = {".git", ".before", ".evidence", ".did.json"}
NUMBERS = ("daily_limit", "worker_limit", "total_limit", "steps", "turns_per_hour", "messages_per_hour", "unasked_per_day")

class CantTell(Exception): pass
class No(Exception): pass

# What is looked at

def snapshot(folder, to):
    """All of a folder but its history. A link stays one, so that nothing outside gets in."""
    for at, folders, names in os.walk(folder):
        here = pathlib.Path(at); there = to / here.relative_to(folder)
        if here == folder: folders[:] = [f for f in folders if f not in MINE]; names = [n for n in names if n not in MINE]
        folders[:] = [f for f in folders if f != ".git"]; there.mkdir(parents=True, exist_ok=True)
        for n in [*names, *(f for f in folders if (here / f).is_symlink())]:
            if (here / n).is_symlink(): os.symlink(os.readlink(here / n), there / n)
            elif (here / n).is_file(): shutil.copyfile(here / n, there / n); os.chmod(there / n, 0o755 if os.access(here / n, os.X_OK) else 0o644)

def git(folder, *args, input=None):
    # Only commands that read objects. They start nothing that the settings of a repository name, and this turns off what might be.
    r = subprocess.run(["git", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-C", str(folder), *args], input=input, capture_output=True)
    if r.returncode: raise CantTell(f"`git {args[0]}` says: {r.stderr.decode(errors='replace').strip()[:300]}")
    return r.stdout

def revision(folder, name, to):
    """The same for a revision, object by object. A checkout would do what `.gitattributes` says."""
    if name.startswith("-"): raise CantTell(f"`{name}` is no revision")
    commit = git(folder, "rev-parse", "--verify", "--quiet", "--end-of-options", name + "^{commit}").decode().strip(); links = []
    below = git(folder, "rev-parse", "--show-prefix").decode().strip()
    for line in git(folder, "ls-tree", "-r", "-z", "--full-tree", commit).split(b"\0")[:-1]:
        what, _, path = line.partition(b"\t"); mode, kind, sha = what.decode().split(); path = path.decode(errors="surrogateescape")
        if kind != "blob" or not path.startswith(below): continue
        path = path[len(below):]
        if {"..", ".git", "", "."} & set(path.split("/")): raise CantTell(f"{name} has a path that no repository should have: {path!r}")
        if mode == "120000": links.append((path, sha)); continue
        p = to / path; p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(git(folder, "cat-file", "blob", sha)); p.chmod(0o755 if mode == "100755" else 0o644)
    # Last, so that nothing is written through one.
    for path, sha in links: (to / path).parent.mkdir(parents=True, exist_ok=True); os.symlink(git(folder, "cat-file", "blob", sha), to / path)
    to.mkdir(exist_ok=True); return commit

def head(text):
    """What a definition says first, read as the harness reads it: with room around a line, with empty ones and with notes. Nothing if it is none."""
    lines = text.split("\n"); out = []
    if lines[0].rstrip() != "---": return None
    for l in map(str.strip, lines[1:]):
        if l == "---": break
        if l and not l.startswith("#"): out.append(l.partition(" "))
    return {k: v.strip() for k, _, v in reversed(out)} if out and out[0][0] == "format" else None

def definitions(top):
    """Each definition by its path, with its id and its name. They are found where `harness agent validate` finds them."""
    out = {}
    for at, folders, names in os.walk(top):
        folders[:] = sorted(f for f in folders if not f.startswith(".") and f not in ("node_modules", "target", "__pycache__")); here = pathlib.Path(at)
        for n in sorted(names):
            p = here / n
            if not n.endswith(".md") or p.is_symlink(): continue
            says = head(p.read_bytes().decode(errors="replace"))
            if n != "agent.md" and says is None: continue
            path = str((here if n == "agent.md" else p).relative_to(top)); own = "agent" if path == "." else pathlib.Path(path).name.removesuffix(".md")
            out[path] = {"path": path, "id": (says or {}).get("id", ""), "name": (says or {}).get("name") or own, "file": str(p.relative_to(top))}
    return out

def approved(path):
    """Lines like `news: run python3   # for the new tests`. The whole line counts as one yes, with what is behind the `#`.
    Behind a link would be a file that nobody reviewed, or one that is nobody's business, and what is wrong with it is printed."""
    out = []
    for raw in path.read_text().splitlines() if path.is_file() and not path.is_symlink() else []:
        line = re.split(r"\s+#", raw, maxsplit=1)[0].strip()
        if line and not line.startswith("#"): out.append((raw.strip(), line))
    return out

# How it is watched

class Watch:
    """Starts a program and sees what it starts, and what those start. It uses what a debugger does, so it needs no other program."""
    SET, CONT, OPTIONS = 0x4200, 7, 0x10 | 2 | 4 | 8 | 0x100000
    def __init__(self):
        self.c = ctypes.CDLL(None, use_errno=True); self.c.ptrace.argtypes = [ctypes.c_long, ctypes.c_long, ctypes.c_void_p, ctypes.c_void_p]; self.c.ptrace.restype = ctypes.c_long
    def run(self, argv, env, cwd, within=300):
        """What it ended with, what it said, and each program with its arguments."""
        with tempfile.TemporaryFile() as said:
            pid = os.fork()
            if not pid:
                try:
                    os.setsid(); os.chdir(cwd); null = os.open("/dev/null", os.O_RDONLY); os.dup2(null, 0); os.dup2(said.fileno(), 1); os.dup2(said.fileno(), 2)
                    if self.c.ptrace(0, 0, None, None): os._exit(125)
                    os.execve(argv[0], argv, env)
                finally: os._exit(126)
            started, seen, code, end = [], {pid}, None, time.time() + within
            _, st = os.waitpid(pid, 0)
            if not os.WIFSTOPPED(st): raise CantTell("nobody may watch a program here (ptrace), so it can't be seen what is started")
            def note(p):
                try: started.append((os.readlink(f"/proc/{p}/exe"), pathlib.Path(f"/proc/{p}/cmdline").read_bytes().decode(errors="replace").split("\0")[:-1]))
                except OSError: started.append(("something that was gone at once", []))
            self.c.ptrace(self.SET, pid, None, self.OPTIONS); note(pid); self.c.ptrace(self.CONT, pid, None, None)
            while True:
                try: p, st = os.waitpid(-1, 0x40000000 | os.WNOHANG)
                except ChildProcessError: break
                if not p:
                    if time.time() > end: os.killpg(pid, signal.SIGKILL); raise CantTell(f"`{' '.join(argv[1:4])}` took longer than {within} seconds")
                    time.sleep(0.0005); continue
                if not os.WIFSTOPPED(st):
                    if p == pid: code = os.waitstatus_to_exitcode(st)
                    continue
                sig, event = os.WSTOPSIG(st), st >> 16
                if event == 4: note(p)
                if event or sig == signal.SIGTRAP or sig == signal.SIGSTOP and p not in seen: sig = 0
                seen.add(p); self.c.ptrace(self.CONT, p, None, sig)
            said.seek(0); return code, said.read().decode(errors="replace"), started

class Opened:
    """Which files of a folder are opened from now on."""
    def __init__(self, folder):
        c = ctypes.CDLL(None, use_errno=True); self.fd = c.inotify_init1(os.O_NONBLOCK | os.O_CLOEXEC)
        if self.fd < 0 or c.inotify_add_watch(self.fd, os.fsencode(folder), 0x20 | 1) < 0: raise CantTell("nobody can be told here when a file is opened (inotify)")
    def names(self):
        out = set()
        while True:
            try: raw = os.read(self.fd, 65536)
            except BlockingIOError: return out
            at = 0
            while at < len(raw):
                _, _, _, n = struct.unpack_from("iIII", raw, at); name = raw[at + 16:at + 16 + n].rstrip(b"\0").decode(errors="replace"); at += 16 + n
                if name: out.add(name)
    def close(self): os.close(self.fd)

# Homes to try it in

class Home:
    """A home that nobody lives in. Its keys are only words, and each file with one is watched."""
    def __init__(self, bench, name, routes=(), servers=(), model=""):
        self.b = bench; self.alive = bool(model); self.path = bench.tmp / "homes" / name / ".harness"; keys = self.path / "keys"; keys.mkdir(parents=True); (self.path / "agents").mkdir(); self.path.chmod(0o700)
        (self.path / "settings").write_text("model main\n  format openai\n  path /main/chat/completions\n  id pretend\n  input 1\n  output 1\n")
        text = "socket broker.sock\n"
        for r in ["main", *sorted(set(routes) - {"main"})]:
            (keys / r).write_text("nobody-" + os.urandom(8).hex()); (keys / r).chmod(0o600)
            text += f"\nroute {r}\nupstream {model if model and r == 'main' else 'http://127.0.0.1:9'}\nkey_header Authorization: Bearer\nkey_file keys/{r}\n"
        (self.path / "broker.settings").write_text(text)
        if servers: (self.path / "servers").write_text(json.dumps({"servers": [{"name": s, "program": "true", "args": [], "tools": []} for s in sorted(servers)]}))
        self.keys = Opened(keys)
    def env(self):
        keep = {k: v for k, v in os.environ.items() if k.lower() in ("https_proxy", "http_proxy", "no_proxy") or k in ("SSL_CERT_FILE", "SSL_CERT_DIR", "GIT_SSL_CAINFO", "LANG")}
        return {**keep, "HARNESS_HOME": str(self.path), "HOME": str(self.path.parent), "PATH": f"{self.b.real if self.alive else self.b.bin}:/usr/local/bin:/usr/bin:/bin", "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1", "GIT_TERMINAL_PROMPT": "0"}
    def agent(self, *args, cwd=None):
        """`harness agent ...`: whether it went well, what it said, and what it started. That is only itself and Git, and it opens no key.
        Where a harness runs, its broker opens them and its sandbox starts the parts, so there nobody looks."""
        argv = [str((self.b.real if self.alive else self.b.bin) / "harness-agent"), *map(str, args)]; cwd = str(cwd or self.b.repo)
        if self.alive: r = subprocess.run(argv, env=self.env(), cwd=cwd, input="", capture_output=True, text=True, timeout=300); code, said, started = r.returncode, r.stdout + r.stderr, []
        else:
            self.keys.names(); code, said, started = self.b.watch.run(argv, self.env(), cwd)
            self.b.ran += [f"`harness agent {args[0]}` started {exe} {' '.join(with_[1:])}"[:300] for exe, with_ in started if not self.b.may_start(exe, with_)]
            self.b.ran += [f"`harness agent {args[0]}` opened the key `{k}`" for k in self.keys.names()]
        if code and re.search(r"can't be reached|isn't in the cache", said): raise CantTell(said.strip()[-400:])
        return code == 0, said.strip(), started
    def plan(self, *args, cwd=None):
        ok, said, _ = self.agent(*args, "--preview", "--json", cwd=cwd)
        if not ok: raise No(said)
        return json.loads(said)
    def put(self, d, *args):
        """Installs it with all that it asks for, or brings it to what is there now."""
        what = ("install", place(d), "--as", d["name"], *args); p = self.plan(*what); ok, said, _ = self.agent(*what, "--agree", p["agree"])
        if not ok: raise No(f"It can't be installed: {said[-1500:]}")
        return p
    def of(self, name): return self.path / "agents" / name
    def came(self, name): return (self.of(name) / "from").read_text()
    def content(self, name):
        """Its definition as it lies there, once it is seen that it is what its name says."""
        at = self.path / "definitions" / re.search("^definition (.*)$", self.came(name), re.M)[1]
        if not at.is_dir() or digest(at) != at.name: raise No(f"What {name} is made of isn't what its number says")
        return at.name

def place(d): return "." if d["path"] == "." else "./" + d["path"]

def digest(folder):
    """As docs/agents.md says it is made, worked out here and not by the program."""
    out = hashlib.sha256()
    for p in sorted((p for p in folder.rglob("*") if p.is_file()), key=lambda p: p.relative_to(folder).parts):
        f, b = str(p.relative_to(folder)), p.read_bytes(); out.update(f"{'program' if p.stat().st_mode & 0o100 else 'file'} {len(f.encode())} {len(b)}\n{f}\n".encode() + b)
    return out.hexdigest()

def everything(folder, but=()):
    """Each file with what is in it."""
    return {str(p.relative_to(folder)): os.readlink(p) if p.is_symlink() else p.read_bytes() for p in sorted(folder.rglob("*")) if (p.is_symlink() or p.is_file()) and p.relative_to(folder).parts[0] not in but}

class Bench:
    def __init__(self, tmp, bin):
        self.tmp, self.real, self.bin, self.watch, self.ran = tmp, bin, tmp / "bin", Watch(), []; self.repo = tmp / "repo"; self.count = 0
        # An install asks each part in a sandbox what it is. Here nobody asks, so nothing of theirs runs at all, and no sandbox is needed.
        self.bin.mkdir(); shutil.copy(bin / "harness-agent", self.bin); (self.bin / "harness-part").write_text("#!/bin/sh\nexit 0\n"); (self.bin / "harness-part").chmod(0o755)
        git = shutil.which("git"); self.gits = {os.path.realpath(git)} if git else set()
        self.core = os.path.realpath(subprocess.run([git, "--exec-path"], capture_output=True, text=True).stdout.strip()) + "/" if git else "/no git/"
        self.routes, self.servers = set(), set()
    def may_start(self, exe, args):
        if os.path.dirname(exe) == str(self.bin) or exe in self.gits or exe.startswith(self.core) or os.path.basename(exe) == "ssh": return True
        if args[1:2] == [str(self.bin / "harness-part")]: return True
        # Git starts its other half for a folder on this disk by way of a shell.
        return len(args) > 2 and args[1] == "-c" and os.path.basename(args[0]) == "sh" and bool(re.fullmatch(r"git-upload-pack '[^']*'(\s.*)?", args[2]))
    def stage(self, which):
        """Has one of the two versions lie where all of them are read from, so that the place is no difference."""
        for v in ("now", "then"):
            if v != which and self.repo.exists() and not (self.tmp / v).exists(): self.repo.rename(self.tmp / v)
        if (self.tmp / which).exists(): (self.tmp / which).rename(self.repo)
    def home(self, **more): self.count += 1; return Home(self, f"{self.count}", self.routes, self.servers, **more)

# What has to hold for each of them

def same_plan(b, d):
    """the plan is the same twice, and from another folder"""
    h = b.home(); one, two = h.plan("plan", place(d)), h.plan("plan", place(d))
    if one != two: raise No("The same plan came out differently the second time")
    other = b.tmp / f"else/where-{b.count}/copy"; snapshot(b.repo, other); three = b.home().plan("plan", place(d), cwd=other)
    # A folder is part of where it came from, and of nothing else.
    bare = lambda p, top: json.dumps({**p, "agree": ""}).replace(str(top), "TOP")
    if bare(one, b.repo) != bare(three, other): raise No("From another folder the plan is another one")

def lock_fits(b, d):
    """its lock fits"""
    ok, said, _ = b.home().agent("lock", place(d), "--check")
    if not ok: raise No(said)

def same_without_a_network(b, d):
    """an install without a network gives the same"""
    one, two = b.home(), b.home(); ok, said, _ = one.agent("install", place(d), "--as", d["name"])
    if not ok: raise No(f"It can't be installed: {said[-1500:]}")
    if (one.path / "cache").exists(): shutil.copytree(one.path / "cache", two.path / "cache")
    ok, said, started = two.agent("install", place(d), "--as", d["name"], "--offline")
    if not ok: raise No(f"Without a network it can't be installed: {said[-1500:]}")
    if any("git-remote" in os.path.basename(e) or a[1:2] == ["fetch"] for e, a in started): raise No("An install without a network asked for one")
    if one.came(d["name"]) != two.came(d["name"]) or one.content(d["name"]) != two.content(d["name"]): raise No("Without a network something else was installed")

def old_plan_is_refused(b, d):
    """a plan that has become old is refused"""
    h = b.home(); plan, file = h.path.parent / "plan", b.repo / d["file"]; ok, said, _ = h.agent("plan", place(d), "--as", d["name"], "--out", plan)
    if not ok: raise No(said)
    was = file.read_bytes()
    try:
        file.write_bytes(was.rstrip(b"\n") + b"\nAnd one more thing.\n"); ok, said, _ = h.agent("apply", "--plan", plan)
        if ok or h.of(d["name"]).exists(): raise No("A plan was carried out although the definition had changed since")
    finally: file.write_bytes(was)
    ok, said, _ = h.agent("apply", "--plan", plan)
    if not ok: raise No(f"A plan that still fits was refused: {said[-600:]}")

def going_back(b, d, old):
    """going back gives what was"""
    h, n = b.home(), d["name"]; b.stage("then" if old else "now"); file, was = d["file"], None
    try:
        h.put(old and {**old, "name": n} or d, "--give", "all"); first, made_of = h.came(n), h.content(n); (h.of(n) / "files/mine.txt").write_text("what it worked on\n"); (h.of(n) / "settings").open("a").write("# what its owner wrote\n")
        rest = everything(h.of(n), but=("from", "earlier")); b.stage("now")
        if h.plan("install", place(d), "--as", n, "--give", "all")["plan"]["from"] == first: was = (b.repo / file).read_bytes(); (b.repo / file).write_bytes(was.rstrip(b"\n") + b"\nAnd one more thing.\n")
        h.put(d, "--give", "all")
        if h.came(n) == first: raise No("An update changed nothing")
        p = h.plan("rollback", n); ok, said, _ = h.agent("rollback", n, "--agree", p["agree"])
        if not ok: raise No(f"There is no way back: {said[-1000:]}")
        if h.came(n) != first or h.content(n) != made_of: raise No("Going back gave something else than what was")
        if everything(h.of(n), but=("from", "earlier")) != rest: raise No("Going back changed what the agent worked on, or what its owner set")
    finally:
        b.stage("now")
        if was is not None: (b.repo / file).write_bytes(was)

def fork_shares_nothing(b, d):
    """a fork shares nothing with the first"""
    h = b.home(); n, m = d["name"], "forked"; to = h.path.parent / m; ok, said, _ = h.agent("fork", place(d), to)
    if not ok: raise No(f"There can't be a fork: {said}")
    own = definitions(to)["."]["id"]
    if not own or own == d["id"]: raise No("A fork has the id of the first, so an update of one would reach the other")
    f = {"path": str(to), "name": m}
    for x, where in ((n, place(d)), (m, to)):
        ok, said, _ = h.agent("install", where, "--as", x)
        if not ok: raise No(f"Both can't be here at once: {said[-1000:]}")
    # What the first has from now on is only its own, and not even a link of it is in the other.
    before = everything(h.of(m)); (h.of(n) / "files/mine.txt").write_text("only for the first\n")
    files = lambda a: {(p.stat().st_dev, p.stat().st_ino) for p in h.of(a).rglob("*") if p.is_file()}
    if everything(h.of(m)) != before or files(n) & files(m) or any(p.is_symlink() for a in (n, m) for p in h.of(a).rglob("*")): raise No("The two have a file in common")
    if h.of(n).joinpath("life").read_text().strip() != "new life" or h.of(m).joinpath("life").read_text().strip() != "new life": raise No("One of the two doesn't start with a life of its own")
    ok, said, _ = h.agent("update", m, "--from", place(d), "--preview")
    if ok: raise No("The first can take the place of its fork without a word")

# What it may do

def numbers(came):
    out = dict(re.findall(rf"^({'|'.join(NUMBERS)}) (.*)$", came, re.M))
    for k, v in out.items():
        if not re.fullmatch(r"\d+(\.\d*)?", v): raise No(f"`{k} {v}` can't be compared. Write it as a plain number")
    return {k: float(v) for k, v in out.items()}
def is_more(name, new, old): return new != old and (name == "turns_per_hour" and new == 0 or new > old and not (name == "turns_per_hour" and old == 0))

def grown(b, d, old):
    """All that it may do now and couldn't before, each as the line that says yes to it. It was given all it asked for then."""
    h, n = b.home(), d["name"]; was = {}
    if old:
        b.stage("then")
        try: h.put({**old, "name": n}, "--give", "all"); was = numbers(h.came(n))
        except No: shutil.rmtree(h.of(n), ignore_errors=True)
        finally: b.stage("now")
    p = h.plan("install", place(d), "--as", n)["plan"]; now = numbers(p["from"]); out = list(p["not_given"])
    # Whom it is held against hangs on this. So the harness has to see the same.
    if d["id"] != (re.search("^came id (.*)$", p["from"], re.M) or [0, ""])[1]: raise No(f"The harness reads another id in {d['file']} than this check does")
    for k, v in was.items():
        if k in now and is_more(k, now[k], v): out.append(next(l for l in p["from"].splitlines() if l.startswith(k + " ")))
        elif k not in now and not any(o.split()[0] == k or o.startswith(f"no longer {k} ") for o in out): out.append(f"no longer {k} {v:g}")
    return out

def counterpart(d, then, now):
    """The same agent before. One that moved is known by its id, if the id came along: whoever has a copy of it is somebody new, and so is
    whoever has it where another agent was."""
    o = then.get(d["path"])
    if o: return o if o["id"] == d["id"] or not o["id"] else None
    has = lambda them: [x["path"] for x in them.values() if d["id"] and x["id"] == d["id"]]
    return then[has(then)[0]] if len(has(then)) == 1 and len(has(now)) == 1 else None

def rights(b, now, then, all_now, yes_now, yes_then, strict, where):
    """Everything that grew has a yes of its own, and each yes is for something that grew."""
    known = {raw for raw, _ in yes_then}; new = [line for raw, line in yes_now if raw not in known]; used, wrong, asked = set(), [], 0
    for d in now.values():
        label = d["name"] if d["path"] == "." else d["path"]; more = [f"{label}: {' '.join(x.split())}" for x in grown(b, d, counterpart(d, then, all_now))]; asked += len(more)
        left = [m for m in more if m not in new]; used |= set(more) & set(new)
        if left: wrong.append(f"{label} may do more than before, and nobody said yes to it:\n" + "".join(f"    {m}\n" for m in left))
    if wrong: raise No("\n".join(wrong) + f"If that is right, these lines belong into {where}. A line that was there before doesn't count again.")
    stray = [n for n in new if n not in used]
    if stray and strict: raise No(f"{where} says yes to what nobody asks for, and could be taken for a yes later:\n" + "".join(f"    {s}\n" for s in stray))
    return asked

# With a harness that runs

class Pretend:
    """A model that always says the same, and keeps what it was asked."""
    def __init__(self):
        me = self; self.asked = []
        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_): pass
            def do_POST(self):
                me.asked.append(self.rfile.read(int(self.headers["content-length"])).decode(errors="replace"))
                raw = json.dumps({"id": "x", "object": "chat.completion", "choices": [{"index": 0, "message": {"role": "assistant", "content": "Yes."}, "finish_reason": "stop"}], "usage": {"prompt_tokens": 9, "completion_tokens": 2}}).encode()
                self.send_response(200); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(raw))); self.end_headers(); self.wfile.write(raw)
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler); threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
    def close(self): self.server.shutdown(); self.server.server_close()

def lives(b, now):
    """each of them wakes in a harness that runs, keeps what it knows through an update and back, and its fork knows nothing of it"""
    model = Pretend(); h = b.home(model=model.url); run = lambda *a, **m: subprocess.run([str(b.real / "harness"), *a], env=h.env(), cwd=b.repo, input="", capture_output=True, text=True, timeout=120, **m)
    host = subprocess.Popen([str(b.real / "harness"), "start"], env=h.env(), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=(h.path / "said.log").open("w"))
    def ask(name, words):
        n = len(model.asked); r = run("ask", name, words)
        if r.returncode: raise No(f"{name} doesn't answer: {(r.stdout + r.stderr).strip()[-800:]}")
        return "".join(model.asked[n:])
    try:
        end = time.time() + 20
        while not (h.path / "harness.sock").exists():
            if host.poll() is not None or time.time() > end: raise CantTell("no harness can run here: " + (h.path / "said.log").read_text()[-500:])
            time.sleep(0.01)
        for i, d in enumerate(now.values()):
            n, m, secret = d["name"], f"forked-{i}", "word-" + os.urandom(6).hex(); to = h.path.parent / m; file = b.repo / d["file"]; was = file.read_bytes()
            h.agent("fork", place(d), to); h.put(d, "--give", "all"); ok, said, _ = h.agent("install", to, "--as", m)
            if not ok: raise No(said[-800:])
            ask(n, f"Remember this: {secret}")
            if secret in ask(m, "What do you know?"): raise No(f"The fork of {n} knows what was said to the first")
            try: file.write_bytes(was.rstrip(b"\n") + b"\nAnd one more thing.\n"); h.put(d, "--give", "all"); heard = ask(n, "What was it?")
            finally: file.write_bytes(was)
            if secret not in heard or "And one more thing." not in heard: raise No(f"After an update {n} isn't what it should be, or has forgotten what it knew")
            p = h.plan("rollback", n); ok, said, _ = h.agent("rollback", n, "--agree", p["agree"]); heard = ask(n, "And before?") if ok else ""
            if secret not in heard or "And one more thing." in heard: raise No(f"After going back {n} isn't what it was, or has forgotten what it knew: {said[-300:]}")
            if secret in ask(m, "And now?"): raise No(f"The fork of {n} knows what was said to the first")
    finally:
        if host.poll() is None: host.terminate(); host.wait(30)
        model.close()

def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("folder", nargs="?", default=".", help="the repository, or a folder in it. This one by itself")
    a.add_argument("--against", metavar="REVISION", help="what they may do beyond this revision needs a yes. Without it, all that they ask for does")
    a.add_argument("--before", metavar="FOLDER", help="the same with a folder in place of a revision")
    a.add_argument("--yes", metavar="FILE", help="where the yes is: agents.yes in the repository. With --before it is .agents.yes beside this program, and nobody who edits the work can write there")
    a.add_argument("--only", action="append", default=[], metavar="PATH", help="only this definition")
    a.add_argument("--live", action="store_true", help="try each in a harness that runs, with a pretend model. A few seconds more")
    a.add_argument("--harness", metavar="FOLDER", help="where the programs are, if `harness` isn't found by its name")
    o = a.parse_args(); top = pathlib.Path(o.folder).resolve()
    found = shutil.which("harness-agent", path=o.harness) if o.harness else shutil.which("harness-agent") or shutil.which("harness-agent", path=os.path.dirname(os.path.realpath(shutil.which("harness") or "/none")))
    if not found: raise CantTell("there is no harness-agent here. --harness says where it is")
    with tempfile.TemporaryDirectory(prefix="agents-") as tmp:
        tmp = pathlib.Path(os.path.realpath(tmp)); b = Bench(tmp, pathlib.Path(os.path.realpath(found)).parent); snapshot(top, tmp / "now"); (tmp / "then").mkdir()
        if o.before:
            if not (top / o.before).is_dir(): raise CantTell(f"{o.before} isn't there. The line needs `with before`")
            snapshot(top / o.before, tmp / "then")
        if o.against: revision(top, o.against, tmp / "then")
        mine = pathlib.Path(o.yes or HERE / ".agents.yes").resolve() if o.yes or o.before else None
        if mine and not mine.is_file(): raise CantTell(f"{mine.name} isn't there. It belongs beside the check, where only you can write, even if it is empty")
        yes_now = approved(mine or tmp / "now/agents.yes"); yes_then = [] if mine else approved(tmp / "then/agents.yes"); then = definitions(tmp / "then"); b.stage("now"); now = all_now = definitions(b.repo)
        if o.only: now = {k: v for k, v in now.items() if k in [os.path.normpath(p) for p in o.only]}
        if not now: raise CantTell(f"there is no agent.md in {o.folder}, so there was nothing to look at")
        wrong, unsure, held, ran = [], [], [], 0
        def tried(what, name, f):
            nonlocal ran
            try: more = f(); ran += 1; held.append((what, name)); return more
            except No as e: wrong.append(f"{name}: {what}\n{e}" if name else f"{what}\n{e}")
            except CantTell as e: unsure.append(f"{name}: {what}\n{e}" if name else f"{what}\n{e}")
        def valid():
            for d in now.values():
                ok, said, _ = b.home().agent("validate", place(d))
                if not ok: raise No(said)
            # A link where an agent was leads whoever installs it to what is looked at too, or to what nobody looked at.
            seen = {str(b.repo / d["file"]) for d in all_now.values()}
            for d in then.values():
                file = str(b.repo / d["file"]); real = os.path.realpath(file)
                if real not in (file, *seen) and not o.only: raise No(f"{d['path']} was an agent, and is behind a link now. Nobody can look at it there")
        tried("each of them is a definition", "", valid)
        if not wrong and not unsure:
            # A home has to have the keys and servers that they name, or nothing could be tried.
            for d in now.values():
                for c in b.home().plan("plan", place(d))["changes"]:
                    if c["what"].startswith("the key "): b.routes.add(c["what"][8:])
                    if c["what"].startswith("the server "): b.servers.add(c["what"][11:])
            for d in now.values():
                old = counterpart(d, then, all_now); name = d["path"]
                for f in (same_plan, lock_fits, same_without_a_network, old_plan_is_refused, fork_shares_nothing): tried(f.__doc__, name, lambda: f(b, d))
                tried(going_back.__doc__, name, lambda: going_back(b, d, old))
            asked = tried("they may do no more than before, or somebody said yes to exactly that", "", lambda: rights(b, now, then, all_now, yes_now, yes_then, not mine, mine.name if mine else "agents.yes"))
            if asked: held.append((f"{asked} new thing{'s' if asked != 1 else ''} they may do, each with a yes", ""))
            if o.live: tried(lives.__doc__, "", lambda: lives(b, now))
        def nothing_ran():
            if b.ran: raise No("\n".join(dict.fromkeys(b.ran)))
        tried("nothing of theirs was started, and no key was opened", "", nothing_ran)
    for w in wrong: print("Doesn't hold: " + w)
    for u in unsure: print("Can't be told: " + u)
    for what in dict.fromkeys(w for w, _ in held):
        who = [n for w, n in held if w == what and n]; print(f"Holds: {what}{' (' + ', '.join(who) + ')' if who else ''}")
    print(f"Ran {ran} tests")
    return 1 if wrong else 77 if unsure else 0

if __name__ == "__main__":
    try: sys.exit(main())
    except CantTell as e: print(f"Can't be told: {e}"); sys.exit(77)
