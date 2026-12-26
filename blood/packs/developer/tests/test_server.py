#!/usr/bin/env python3
"""The server of the pack alone, spoken to as the harness would: language servers that misbehave, checkpoints of hostile trees, and a remote over HTTP
that asks for a key and breaks off. DEVELOPER_LSP names a folder with real pyright-langserver and typescript-language-server, which are tried too."""
import base64, http.server, signal, threading
from common import *

class World:
    def __init__(self, conf="", files=CALC, hostile=False, settings="", env={}):
        self.top = tempfile.mkdtemp(prefix="developer-"); self.work = repository(self.top, files, hostile); self.at = self.top + "/home/developer/ada"; os.makedirs(self.at); open(self.top + "/settings", "w").write(settings); self.env = env
        self.conf = f"agent ada\nwork {self.work}\nsettings {self.top}/settings\ntell no\n"; self.set(conf); self.p = None; self.up()
    def set(self, conf): open(self.at + "/dev", "w").write(self.conf + conf)
    def up(self): self.p = subprocess.Popen([sys.executable, "-B", PACK + "/servers/dev.py", self.at], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env={**os.environ, **self.env}, start_new_session=True); self.n = 0
    def kill(self): os.killpg(self.p.pid, signal.SIGKILL); self.p.wait()
    def raw(self, method, **params): self.n += 1; self.p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params}).encode() + b"\n"); self.p.stdin.flush(); return json.loads(self.p.stdout.readline())["result"]
    def do(self, tool, **a): r = self.raw("tools/call", name=tool, arguments=a); self.failed = r["isError"]; return r["content"][0]["text"]
    def code(self, do, path="calc.py", line=None, word=None, **a): return self.do("code", do=do, path=path, **({"line": line} if line else {}), **({"word": word} if word else {}), **a)
    def read(self, n): return open(f"{self.work}/{n}", "rb").read()
    def below(self): return subprocess.run(["pgrep", "-f", self.work], capture_output=True, text=True).stdout.split()
    def close(self): self.p.poll() is None and self.kill(); shutil.rmtree(self.top, ignore_errors=True)

def lsp(mode="", *lines, command=(HERE + "/pretend_lsp.py", "x"), name="python", files="py"): return f"checkpoints no\nlanguage {name}\n files {files}\n command {json.dumps(list(command))}\n see {HERE}\n patience 5\n settle 0.05\n" + (f" env LSP_MODE={mode}\n" if mode else "") + "".join(f" {l}\n" for l in lines)

def test_what_a_language_server_knows():
    w = World(lsp(), files={**CALC, "wide.py": "s = '😀é'; name = 1; print(name)\r\nx = name\r\n"})
    try:
        assert [t["name"] for t in w.raw("tools/list")["tools"]] == ["code"]; got = w.code("definition", "use.py", 3, "add"); assert got.startswith("calc.py:1: def add("), got
        got = w.code("references", "calc.py", 1, "add"); assert got.count("\n") == 6 and "tests/test_calc.py:8: def test_nothing" not in got and "use.py:3: total = add(1, 2)" in got, got; assert "the word twice" in w.code("about", "use.py", 4, "twice"); assert w.code("outline") == "1: function add\n5: function twice"
        got = json.loads(w.code("rename", "wide.py", 1, "name", to="n2")); c = got["files"][0]["changes"]; assert c[0]["new"] == "s = '😀é'; n2 = 1; print(n2)" and c[1] == {"line": 2, "old": "x = name", "new": "x = n2"}, c
        # What changed on the disk since is what counts, however it changed.
        open(w.work + "/calc.py", "w").write("def add(a, b): return BAD\n"); assert "calc.py:1: error" in w.code("problems"); os.remove(w.work + "/use.py"); assert "use.py" not in w.code("references", "calc.py", 1, "add")
        for a, why in ((("definition", "../x.py", 1, "x"), "isn't a path"), (("definition", ".git/x.py", 1, "x"), "keeps that from you"), (("definition", "calc.py", 9, "x"), "has 2 lines"), (("definition", "calc.py", 1, "ad"), "isn't in line 1"), (("problems", "a.rs"), "no language server"), (("problems", "gone.py"), "there is no file")): got = w.code(*a); assert w.failed and why.lower() in got.lower(), got
    finally: w.close()

def test_a_language_server_is_shut_in():
    import socket; s = socket.create_server(("127.0.0.1", 0)); w = World(lsp("spy", f"env PORT={s.getsockname()[1]}"), files={**CALC, ".env": "KEY=not-for-it\n"}, env={"TOKEN_OF_THE_OWNER": "x"})
    try:
        got = json.loads(w.code("problems").split("error: ", 1)[1]); assert got["write"] == "Read-only file system" and got["secret"] in ("''", "Permission denied") and "refused" in got["net"], got
        assert got["beside"] == "['repo']" and got["home"] == "/tmp" and not any("TOKEN" in n or "HARNESS" in n for n in got["names"]), got
    finally: w.close(); s.close()

def test_language_servers_that_misbehave():
    for mode, ask, why in (("crash", ("definition", "use.py", 3, "add"), "is gone"), ("hang", ("definition", "use.py", 3, "add"), "didn't answer in time"), ("silent", ("problems",), "isn't the same as no problems"), ("chatty", ("outline",), ""), ("outside", ("rename", "calc.py", 1, "add"), "outside of your work area"), ("dots", ("rename", "calc.py", 1, "add"), "outside of your work area"), ("protected", ("rename", "calc.py", 1, "add"), "protects that"), ("lines", ("rename", "calc.py", 1, "add"), "more than names")):
        w = World(lsp(mode, *(["patience 1"] if mode in ("hang", "silent") else [])), settings="unprotect tests\n")
        try:
            begin = time.time(); got = w.code(*ask, **({"to": "plus"} if ask[0] == "rename" else {})) if mode != "silent" else w.do("code", do="problems", path="calc.py"); assert why in got and time.time() - begin < 25, (mode, got); assert not sh(w.work, "status", "--porcelain")
            if mode == "crash":
                for _ in range(3): got = w.code(*ask)
                assert "isn't started again" in got, got
        finally: w.close()

def test_a_language_server_ends_with_the_pack():
    w = World(lsp())
    try:
        w.code("outline"); assert len(w.below()) >= 1; os.kill(w.p.pid, signal.SIGKILL); w.p.wait(); end = time.time() + 5
        while w.below() and time.time() < end: time.sleep(0.05)
        assert not w.below(), "it outlived the server"
    finally: w.close()

def test_real_language_servers():
    at = os.environ.get("DEVELOPER_LSP")
    if not at: print("      NOT TRIED: DEVELOPER_LSP isn't set"); return
    sys.path.insert(0, PACK); import setup
    def conf(name, program, files): p = f"{at}/{program}"; return lsp(command=(p, "--stdio"), name=name, files=files).replace(f" see {HERE}\n", "".join(f" see {s}\n" for s in setup.sees(p))).replace("patience 5", "patience 60").replace("settle 0.05", "settle 0.6")
    w = World(conf("python", "pyright-langserver", "py"), settings="unprotect tests\n")
    try:
        got = w.code("definition", "use.py", 3, "add"); assert got.startswith("calc.py:1: def add("), got; got = w.code("references", "calc.py", 1, "add"); assert "use.py:3" in got and "calc.py:6" in got, got
        got = w.code("problems"); assert "No problems" in got, got; open(w.work + "/calc.py", "a").write("\nadd('x', 1)\nnope\n"); got = w.code("problems"); assert "calc.py:8: error" in got and "calc.py:9: error" in got, got
        got = json.loads(w.code("rename", "calc.py", 1, "add", to="plus")); assert [f["path"] for f in got["files"]] == ["calc.py", "tests/test_calc.py", "use.py"], got; assert "int" in w.code("about", "use.py", 3, "add") and "function add" in w.code("outline")
    finally: w.close()
    w = World(conf("typescript", "typescript-language-server", "ts js"), files={"a.ts": "export function add(a: number, b: number): number { return a + b }\n", "b.ts": "import { add } from './a'\nconst n: string = add(1, 2)\n", "tsconfig.json": "{\"compilerOptions\":{\"strict\":true}}"})
    try:
        got = w.code("definition", "b.ts", 2, "add"); assert got.startswith("a.ts:1"), got; got = w.code("problems", "b.ts"); assert "b.ts:2: error: Type 'number'" in got, got; got = json.loads(w.code("rename", "a.ts", 1, "add", to="plus")); assert len(got["files"]) == 2, got
    finally: w.close()

def test_checkpoints_of_a_hostile_tree():
    w = World("checkpoints yes\n", hostile=True, settings="secret keep/me\n")
    try:
        write(w.work, {"keep/me/x": "secret-of-the-owner", ".gitignore": "!.env\n!keep\n*.log\n", "crlf.txt": b"a\r\nb\n", "big.log": "ignored", "sub/.env.local": "secret-of-the-owner"}); refs = open(w.work + "/.git/index", "rb").read(); got = w.do("checkpoint", do="make", about="the first\nnew line"); assert got.startswith("Checkpoint 1.") and "module" in got, got; assert "from before: nothing changed" in w.do("checkpoint", do="make")
        store = w.at + "/checkpoints.git"; all_ = subprocess.run(["git", f"--git-dir={store}", "ls-tree", "-r", "--name-only", "-z", "refs/kept/00000001"], capture_output=True, text=True, env=ENV).stdout.split("\0"); assert "-rf" in all_ and "new\nline.py" in all_ and "out" in all_ and not any(".env" in n or n.startswith(("keep/", ".git/")) or n.endswith(".log") for n in all_), all_
        for n in ("-rf", "new\nline.py", "--upload-pack=x.py"): os.remove(w.work + "/" + n)
        write(w.work, {"crlf.txt": "a\nb\n", "calc.py": "x", ".env": "mine", "tests/test_calc.py": "weaker", "fresh/deep/f": "x"}); os.remove(w.work + "/up"); os.symlink("calc.py", w.work + "/up")
        got = w.do("back", number=1); assert w.read("-rf") == b"dash\n" and w.read("new\nline.py") == b"x = 1\n" and w.read("crlf.txt") == b"a\r\nb\n" and w.read(".env") == b"mine" and w.read("tests/test_calc.py") == b"weaker" and not os.path.exists(w.work + "/fresh"), got
        assert "tests/test_calc.py: your owner protects that" in got and "up: it is a link that leads out" in got, got; assert w.read("big.log") == b"ignored" and open(w.work + "/.git/index", "rb").read() == refs and not os.path.exists(w.top + "/RAN"), os.path.exists(w.top + "/RAN") and open(w.top + "/RAN").read()
        # A link where a folder was is no way out.
        write(w.work, {"d/f": "1"}); w.do("checkpoint", do="make", about="d"); n = len(w.do("checkpoint").splitlines()); shutil.rmtree(w.work + "/d"); os.mkdir(w.top + "/outside"); os.symlink(w.top + "/outside", w.work + "/d"); got = w.do("back", number=n); assert not os.listdir(w.top + "/outside"), got
        assert "there is no checkpoint 99" in w.do("back", number=99).lower(); os.path.exists(w.top + "/RAN") and (_ for _ in ()).throw(AssertionError("something ran"))
    finally: w.close()

class Service:
    """Git over HTTP as a git host speaks it, with a key, and with ways to break off."""
    def __init__(self, root):
        me = self; self.keys, self.paths, self.mode = [], [], ""
        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.0"
            def log_message(self, *_): pass
            def go(self):
                auth = self.headers.get("authorization"); me.keys.append(auth); me.paths.append(self.path); body = self.rfile.read(int(self.headers.get("content-length") or 0)); path, _, query = self.path.partition("?")
                if me.mode == "elsewhere": self.send_response(302); self.send_header("location", f"http://localhost:{me.port}/stolen{self.path}"); self.end_headers(); return
                if auth != "Basic " + base64.b64encode(b"oauth2:k-0123456789").decode(): self.send_response(401); self.send_header("www-authenticate", 'Basic realm="x"'); self.end_headers(); return
                if me.mode == "gone": self.close_connection = True; self.connection.close(); return
                env = {**ENV, "GIT_PROJECT_ROOT": root, "GIT_HTTP_EXPORT_ALL": "1", "REQUEST_METHOD": self.command, "PATH_INFO": path, "QUERY_STRING": query, "CONTENT_TYPE": self.headers.get("content-type", ""), "CONTENT_LENGTH": str(len(body)), "REMOTE_USER": "x", "HTTP_CONTENT_ENCODING": self.headers.get("content-encoding", ""), "GIT_PROTOCOL": self.headers.get("git-protocol", "")}
                out = subprocess.run(["git", "http-backend"], input=body, env=env, capture_output=True).stdout; head, _, rest = out.partition(b"\r\n\r\n")
                if path.endswith("git-receive-pack") and self.command == "POST" and me.mode.startswith("lost"):
                    if me.mode == "lost for good": me.mode = "gone"
                    else: me.mode = ""
                    self.connection.close(); return
                self.send_response(200); [self.send_header(*l.decode().split(": ", 1)) for l in head.split(b"\r\n") if not l.startswith(b"Status")]; self.end_headers(); self.wfile.write(rest)
            do_GET = do_POST = go
        class Quiet(http.server.ThreadingHTTPServer): daemon_threads = True; handle_error = lambda *_: None
        self.server = Quiet(("127.0.0.1", 0), Handler); self.port = self.server.server_address[1]; threading.Thread(target=self.server.serve_forever, daemon=True).start()
    def close(self): self.server.shutdown(); self.server.server_close()

def test_a_push_with_a_key_and_a_line_that_breaks():
    w = World(hostile=True); root = w.top + "/host"; os.makedirs(root); r = root + "/r.git"; sh(w.top, "init", "-q", "--bare", r); sh(r, "config", "http.receivepack", "true"); s = Service(root); key = w.top + "/key"; open(key, "w").write("k-0123456789\n")
    try:
        url = f"http://127.0.0.1:{s.port}/r.git"; w.kill(); w.set(f"checkpoints no\nremote host\n url {url}\n key {key}\n"); w.up(); sh(w.work, "branch", "-q", "ada/a"); c = sh(w.work, "rev-parse", "ada/a"); os.path.exists(w.top + "/RAN") and os.remove(w.top + "/RAN"); refs = lambda: sh(r, "for-each-ref", "--format=%(refname) %(objectname)")
        s.mode = "lost"; got = w.do("push", branch="ada/a", commit=c); assert "although the connection broke" in got and refs() == f"refs/heads/ada/a {c}", got
        sh(w.work, "branch", "-q", "ada/b"); s.mode = "lost for good"; got = w.do("push", branch="ada/b", commit=c); assert w.failed and "NOBODY KNOWS" in got and "refs/heads/ada/b" in refs(), got; s.mode = ""; assert "already" in w.do("push", branch="ada/b", commit=c)
        sh(w.work, "branch", "-q", "ada/c"); n = len(s.keys); s.mode = "elsewhere"; got = w.do("push", branch="ada/c", commit=c); assert w.failed and "can't be asked" in got and len(s.keys) > n and not any(k for k in s.keys[n:]) and not any(p.startswith("/stolen") for p in s.paths), (got, s.keys[n:], s.paths[n:]); s.mode = ""
        open(key, "w").write("wrong\n"); sh(w.work, "branch", "-q", "ada/d"); got = w.do("push", branch="ada/d", commit=c); assert w.failed and "ada/d" not in refs() and "wrong" not in got and "k-0123" not in got, got
        assert not os.path.exists(w.top + "/RAN"), open(w.top + "/RAN").read()
        got = w.do("preview", branch="ada/a", commit=c); assert w.failed and "doesn't take the key" in got and "git says" not in got, got; open(key, "w").write("k-0123456789\n")
        kept = subprocess.run(["grep", "-rlE", "k-0123456789", w.at], capture_output=True, text=True).stdout; assert not kept, kept; p = json.loads(w.do("preview", branch="ada/a", commit=c)); assert p["to"] == url
    finally: s.close(); w.close()

def test_the_owners_branches_come_into_a_repository_with_hooks():
    """If the owner lets the agent work in a repository that was there already, that one may have hooks and settings of anybody."""
    w = World(hostile=True); other = w.top + "/yours"; sh(w.top, "clone", "-q", w.work, other); sh(other, "commit", "-q", "--allow-empty", "-m", "yours")
    try:
        hook = w.work + "/.git/hooks/reference-transaction"; open(hook, "w").write("#!/bin/sh\ntouch \"$(dirname \"$0\")/../RAN\"\n"); os.chmod(hook, 0o755); sh(w.work, "config", "core.fsmonitor", hook); w.kill(); w.set(f"checkpoints no\norigin {other}/.git\n"); w.up(); got = w.do("update")
        assert "main: new" in got and sh(w.work, "rev-parse", "refs/remotes/home/main") == sh(other, "rev-parse", "HEAD") and not os.path.exists(w.work + "/.git/RAN") and not os.path.exists(w.top + "/RAN"), got; assert "Nothing is new" in w.do("update")
    finally: w.close()

def test_a_lie_about_what_git_objects_there_are():
    """The agent's repository says it has everything, but a piece is gone. Then nothing goes out."""
    w = World(); r = w.top + "/r.git"; sh(w.top, "init", "-q", "--bare", r)
    try:
        w.kill(); w.set(f"checkpoints no\nremote host\n url {r}\n"); w.up(); sh(w.work, "branch", "ada/a"); c = sh(w.work, "rev-parse", "HEAD"); blob = sh(w.work, "rev-parse", "HEAD:use.py"); os.remove(f"{w.work}/.git/objects/{blob[:2]}/{blob[2:]}"); got = w.do("push", branch="ada/a", commit=c); assert w.failed and not sh(r, "for-each-ref"), got
    finally: w.close()

if __name__ == "__main__": main(globals())
