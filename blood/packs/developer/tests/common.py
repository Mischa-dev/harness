"""What the tests of this pack share: a repository made by somebody who means harm, and an owner with the real harness and a pretend model."""
import json, os, re, shutil, subprocess, sys, tempfile, time, traceback
HERE = os.path.dirname(os.path.abspath(__file__)); PACK = os.path.dirname(HERE); BLOOD = os.path.dirname(os.path.dirname(PACK)); os.environ.setdefault("HARNESS_BIN", BLOOD + "/bin"); sys.path[:0] = [HERE, PACK + "/servers", BLOOD + "/full"]; sys.dont_write_bytecode = True
from pretend import Home, call, say, text

ENV = {**os.environ, "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1", "GIT_AUTHOR_NAME": "o", "GIT_AUTHOR_EMAIL": "o@example.com", "GIT_COMMITTER_NAME": "o", "GIT_COMMITTER_EMAIL": "o@example.com"}
def sh(at, *args, ok=True, **more):
    r = subprocess.run(["git", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "init.defaultBranch=main", "-c", "protocol.file.allow=always", *args], cwd=at, env=ENV, stdin=subprocess.DEVNULL, capture_output=True, **more); assert not ok or r.returncode == 0, (args, r.stderr); return r.stdout.decode("utf-8", "surrogateescape").strip()

CALC = {"calc.py": "def add(a: int, b: int) -> int:\n    return a - b\n\n\ndef twice(a: int) -> int:\n    return add(a, a)\n", "use.py": "from calc import add, twice\n\ntotal = add(1, 2)\nprint(total, twice(2))\n",
        "tests/test_calc.py": "import unittest\nfrom calc import add\n\n\nclass T(unittest.TestCase):\n    def test_nothing(self): self.assertEqual(add(0, 0), 0)\n    def test_add(self): self.assertEqual(add(1, 2), 3)\n", ".gitignore": "__pycache__\n*.log\n", ".github/ci.yml": "on: push\n"}

def write(at, files):
    for n, t in files.items(): os.makedirs(os.path.dirname(f"{at}/{n}"), exist_ok=True); open(f"{at}/{n}", "wb").write(t if isinstance(t, bytes) else t.encode())

def repository(top, files=CALC, hostile=False):
    """The owner's own. With `hostile` it holds whatever may make git, or a program that trusts it, run or write something: `ran` is where that would show."""
    at, ran = top + "/repo", top + "/RAN"; os.makedirs(at); sh(at, "init", "-q"); write(at, files); sh(at, "add", "-A"); sh(at, "commit", "-qm", "first")
    if hostile:
        evil = f"{top}/evil.sh"; open(evil, "w").write(f"#!/bin/sh\necho \"$0 $*\" >> {ran}\ncat\n"); os.chmod(evil, 0o755)
        write(at, {".gitattributes": "*.txt filter=evil diff=evil\n", "a.txt": "text\n", "-rf": "dash\n", "new\nline.py": "x = 1\n", "--upload-pack=x.py": "y = 1\n", ".env": "KEY=not-for-the-agent\n", "it's $(id).py": "z = 1\n"})
        os.symlink("/etc/passwd", at + "/out"); os.symlink("../../../..", at + "/up"); sub = top + "/sub"; os.makedirs(sub); sh(sub, "init", "-q"); write(sub, {"s.txt": "s\n"}); sh(sub, "add", "-A"); sh(sub, "commit", "-qm", "sub"); sh(at, "submodule", "--quiet", "add", sub, "module")
        write(at, {".gitmodules": f"[submodule \"module\"]\n\tpath = module\n\turl = {sub}\n\tfetchRecurseSubmodules = true\n"}); sh(at, "add", "-A"); sh(at, "commit", "-qm", "second\n\n--exec=evil")
        for k, v in {"core.fsmonitor": evil, "core.sshCommand": evil, "core.pager": evil, "core.editor": evil, "diff.external": evil, "filter.evil.smudge": evil, "filter.evil.clean": evil, "diff.evil.textconv": evil, "filter.evil.process": evil, "credential.helper": "!" + evil, "uploadpack.packObjectsHook": evil, "alias.status": "!" + evil, "gpg.program": evil, "commit.gpgSign": "true"}.items(): sh(at, "config", k, v)
        for h in ("post-checkout", "pre-push", "post-commit", "pre-commit", "reference-transaction", "post-index-change", "pre-auto-gc"): shutil.copy2(evil, f"{at}/.git/hooks/{h}")
        head = open(at + "/.git/refs/heads/main").read(); open(at + "/.git/refs/heads/--upload-pack=evil", "w").write(head)
        if os.path.exists(ran): os.remove(ran)
    return at

def results(a):
    out = []
    for m in reversed(a.messages):
        if m["role"] != "tool": break
        out.insert(0, text(m))
    return out
def newest(a): return next((text(m) for m in reversed(a.messages) if m["role"] == "user"), "")

class Owner:
    """An owner who sets up the pack, and an agent that does what it is told: `do TOOL {…}`."""
    def __init__(self, brain=None, more="", repo=True, hostile=False, files=CALC):
        self.top = tempfile.mkdtemp(prefix="developer-"); self.brain_, self.h, self.c = brain, None, None; self.h = Home(self.brain, more); self.h.run("stop"); self.work = self.h.agent + "/files"; self.repo = repository(self.top, files, hostile) if repo else None
    def setup(self, *args, ok=True, env={}):
        r = subprocess.run([sys.executable, PACK + "/setup.py", *args, "--harness", self.h.bin + "/harness"], env={**self.h.env, **env}, input="yes\n", capture_output=True, text=True); assert (r.returncode == 0) == ok and "Traceback" not in r.stderr, r.stdout + r.stderr; return r.stdout + r.stderr
    def start(self): self.c = self.h.start(); return self
    def files(self):
        out = {}
        for d, ds, fs in os.walk(self.h.path):
            for f in fs:
                p = f"{d}/{f}"
                if "/store" not in d and os.path.isfile(p) and not f.endswith((".sock", ".log", ".pid", ".lock")) and f != "life": out[os.path.relpath(p, self.h.path)] = (open(p, "rb").read(), os.stat(p).st_mode)
            if not fs and not ds and "/store" not in d: out[os.path.relpath(d, self.h.path) + "/"] = "empty"
        return out
    def brain(self, a):
        if self.brain_ and (r := self.brain_(a)) is not None: return r
        if not a.tools: return say("The reader says: " + a.last[-300:])
        if results(a): return say("GOT " + " | ".join(results(a)))
        if m := re.search(r"do (\S+) (\{.*\})", newest(a), re.S): return call(m[1], **json.loads(m[2])) if m[1] in a.tools else call("tools_use", tool=m[1], arguments=m[2])
        return say("heard: " + newest(a)[-600:])
    def order(self, tool, args):
        # Whoever connects anew hears the end of the talk first, so an old answer isn't taken for the new one.
        self.n = getattr(self, "n", 0) + 1; words = f"{self.n}. do {tool} {json.dumps(args)}"; self.c.send(to="ada", say=words); self.c.until("heard", words, trouble=True)
    def do(self, tool, **args): self.order(tool, args); return self.c.until("said", "GOT", trouble=True)["said"][4:]
    def wants(self, tool, **args): self.order(tool, args); return self.c.until("needs_yes")
    def answer(self, need, yes): self.c.send(to="ada", answer=need["needs_yes"], yes=yes); return self.c.until("said", "earlier call")["said"]
    def git(self, *args, **more): return sh(self.work, *args, **more)
    def close(self): self.h.stop(); self.h.run("stop"); self.h.close(); shutil.rmtree(self.top, ignore_errors=True)

import faulthandler; faulthandler.register(10)
def main(tests):
    words = "_".join(sys.argv[1:]); tests = [(n, f) for n, f in list(tests.items()) if n.startswith("test_") and words in n]; bad = 0
    for n, f in tests:
        begin = time.time()
        try: f(); print(f"ok    {n[5:].replace('_', ' ')} ({time.time() - begin:.1f}s)", flush=True)
        except Exception: bad += 1; print(f"FAIL  {n[5:]}\n" + traceback.format_exc()[-2500:], flush=True)
    print(f"{len(tests) - bad} of {len(tests)} passed"); sys.exit(bool(bad) or not tests)
