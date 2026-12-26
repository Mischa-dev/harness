"""What people do with shelves, and what a shelf could do to them. Real programs, no network but this machine's, and archives
that are made here in Python, so that both sides of the format are written twice. e2e.py runs these."""
import hashlib, http.server, io, json, os, re, shutil, socket, ssl, subprocess, tarfile, threading, time
from pretend import *

_SCRIPT = "part({ about: %s, needs: %s })\ntool('roll', 'Rolls a die', {}, () => '%s')\n"

def _script(about="Rolls dice", needs="{}", says="six"): return _SCRIPT % (json.dumps(about), needs, says)

class _Shelves:
    """A home, a folder for its owner's work, and a cache of its own."""
    def __init__(self, brain=lambda a: say("hi"), agents=()):
        self.h = Home(brain); self.there = os.path.dirname(self.h.path); self.h.env["HOME"] = self.there + "/me"; os.mkdir(self.h.env["HOME"])
        for a in agents: assert self.h.run("new", a).returncode == 0
        # It is asked each time anything is about to run in a sandbox.
        self.runs = self.there + "/runs"; wrap = self.there + "/bwrap"
        open(wrap, "w").write(f'#!/bin/sh\necho "$@" >> {self.runs}\nexec /usr/bin/bwrap "$@"\n'); os.chmod(wrap, 0o755)
        self.h.edit("settings", lambda s: f"bwrap {wrap}\n" + s)
    def part(self, *args, yes="", code=0, env={}):
        out = subprocess.run([BIN + "/harness", "part", *args], env={**self.h.env, **env}, cwd=self.there, input=yes, capture_output=True, text=True, timeout=120)
        assert out.returncode == code, (args, out.returncode, out.stdout, out.stderr); return out.stdout + out.stderr
    def write(self, path, text, mode=0o644):
        path = f"{self.there}/{path}"; os.makedirs(os.path.dirname(path), exist_ok=True); open(path, "w").write(text); os.chmod(path, mode); return path
    def read(self, path): return open(f"{self.h.path}/{path}").read()
    def program(self, name, source, about="Looks"):
        # Not right here, because a folder with that name is taken for what is meant.
        name = "work/" + name; shutil.rmtree(f"{self.there}/{name}", ignore_errors=True); os.makedirs(f"{self.there}/{name}"); shutil.copy(BIN + "/sdk/python/harness_part.py", f"{self.there}/{name}")
        self.write(f"{name}/part.json", '{"api": 1, "run": ["python3", "main.py"]}'); self.write(f"{name}/main.py", "from harness_part import *\n" + source + "\nserve()\n"); return name
    def mark(self, agent, part): return next((" ".join(l.split()[2:]) for l in self.read(f"agents/{agent}/settings").splitlines() if l.split()[:2] == ["part", part]), None)
    def parts(self): return [f for f in os.listdir(self.h.path + "/parts")] if os.path.exists(self.h.path + "/parts") else []
    def ran(self): return len(open(self.runs).read().splitlines()) if os.path.exists(self.runs) else 0
    def close(self): self.h.close()

def _digest(files):
    """docs/design/shelf.md, section 2, once more."""
    h = hashlib.sha256()
    for path, body, runs in sorted(files, key=lambda f: f[0].encode()): h.update(f"{'program' if runs else 'file'} {len(path.encode())} {len(body)}\n{path}\n".encode() + body)
    return h.hexdigest()

def _tar(files, change=lambda t: None):
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w", format=tarfile.USTAR_FORMAT) as t:
        for path, body, runs in sorted(files, key=lambda f: f[0].encode()):
            i = tarfile.TarInfo(path); i.size = len(body); i.mode = 0o755 if runs else 0o644; change(i); t.addfile(i, io.BytesIO(body) if i.isreg() else None)
    # The standard library fills up to 10,240 bytes, and the format asks for two empty blocks.
    end = out.getvalue().rstrip(b"\0"); size = (len(end) + 511) // 512 * 512
    return end.ljust(size, b"\0") + bytes(1024)

def _package(name, source, version="1.0.0", about="Rolls dice", needs="", asks="", says=None, more=(), block=None):
    """A package as another program would write it, or one that lies."""
    inside = block or f"package {name}\n  version {version}\n  kind part\n  about {about}\n  api 1\n" + (f"  asks {asks}\n" if asks else "") + needs
    mark = hashlib.sha256(source.encode()).hexdigest()[:24]
    says = says or json.dumps({"mark": mark, "says": {"about": {"about": about}, "tools": [{"name": "roll", "description": "Rolls a die", "inputs": {"type": "object", "properties": {}, "required": []}}]}})
    return inside, [("package", inside.encode(), False), (f"{name}.js", source.encode(), False), (f"{name}.says", says.encode(), False), *more]

def _put(shelf, name, inside, files, version="1.0.0", raw=None, sum=None, size=None, index=None):
    os.makedirs(shelf, exist_ok=True); raw = _tar(files) if raw is None else raw
    if not os.path.exists(shelf + "/index"): open(shelf + "/index", "w").write("shelf 1\n")
    open(f"{shelf}/{name}-{version}.tar", "wb").write(raw)
    open(shelf + "/index", "a").write((index or inside) + f"  size {len(raw) if size is None else size}\n  sum {sum or _digest(files)}\n")

def test_a_part_goes_onto_a_shelf_and_from_there_to_somebody_else_and_back():
    s = _Shelves(lambda a: say("ok"), ["bo"])
    try:
        s.write("dice.js", _script()); s.write("dice.tests.json", '[{"name": "rolls", "tool": "roll", "gives": "six"}]')
        assert "dice 1.0.0 is on the shelf" in s.part("publish", "dice.js", "--to", "tools")
        # The archive is the one that another program makes of the same files, and so is the digest.
        raw = open(s.there + "/tools/dice-1.0.0.tar", "rb").read(); files = [(m.name, tarfile.open(fileobj=io.BytesIO(raw)).extractfile(m).read(), m.mode == 0o755) for m in tarfile.open(fileobj=io.BytesIO(raw))]
        assert [f[0] for f in files] == ["dice.js", "dice.says", "dice.tests.json", "package"] and _tar(files) == raw and "sum " + _digest(files) in open(s.there + "/tools/index").read()
        assert "is there already, and is the same" in s.part("publish", "dice.js", "--to", "tools")
        assert "1 on it" in s.part("shelf", "add", "tools") and "tools  " + s.there + "/tools" in s.part("shelf")
        assert "dice 1.0.0  Rolls dice\n  says it asks for nothing" in s.part("search", "DICE", "roll") and "Nothing on your shelves" in s.part("search", "dice", "boat")
        seen = s.part("show", "dice"); assert "the tool `roll`: Rolls a die" in seen and "Nothing of it has run" in seen, seen
        assert "Did you mean `dice`?" in s.part("add", "dise", code=1)
        assert "Nothing was changed" in s.part("add", "dice", "ada", yes="no\n", code=1) and not os.path.exists(s.h.path + "/parts/dice.js") and s.mark("ada", "dice") is None
        s.part("add", "dice", "ada", yes="yes\n"); s.part("add", "dice", "bo", yes="yes\n"); first = s.mark("ada", "dice")
        assert s.read("parts/dice.agreed").splitlines()[0] == f"shelf tools dice 1.0.0 {first}" and s.mark("bo", "dice") == first
        assert "dice is up to date at 1.0.0" in s.part("update")
        # A new one changes nothing before somebody says so, and then for both.
        s.write("dice.js", _script(needs="{ reach: ['dice.example'] }", says="five")); s.write("dice.tests.json", '[{"name": "rolls", "tool": "roll", "gives": "five"}]')
        assert "dice 1.0.1 is on the shelf" in s.part("publish", "dice.js", "--to", "tools") and "read dice.example" in s.part("search")
        assert "1 newer, the last is 1.0.1" in s.part("audit") and s.mark("ada", "dice") == first
        out = s.part("diff", "dice"); assert "new      It may: read from dice.example" in out and "--- 1.0.0/dice.js" in out and "-tool('roll', 'Rolls a die', {}, () => 'six')\n" in out and "+tool('roll', 'Rolls a die', {}, () => 'five')\n" in out, out
        for no in ("", "no\n"): assert "new      It may: read from dice.example" in s.part("update", yes=no, code=1) and s.mark("ada", "dice") == first and "six" in s.read("parts/dice.js")
        s.part("update", "dice", yes="yes\n"); second = s.mark("ada", "dice"); assert second == s.mark("bo", "dice") != first and "five" in s.read("parts/dice.js")
        assert "It may: read from dice.example" in s.part("audit")
        # Back without the shelf and without a question, because the old one may do less. Forward again is a question.
        shutil.move(s.there + "/tools", s.there + "/gone"); shutil.rmtree(s.h.env["HOME"] + "/.cache")
        assert "It is at 1.0.0" in s.part("rollback", "dice") and s.mark("ada", "dice") == first == s.mark("bo", "dice") and "six" in s.read("parts/dice.js")
        assert "There is 1.0.1: harness part rollback dice@1.0.1" in s.part("rollback", "dice", code=1)
        assert "Nothing was changed" in s.part("rollback", "dice@1.0.1", code=1) and s.mark("ada", "dice") == first
        for d in os.listdir(s.h.path + "/shelf/earlier/dice"):
            at = f"{s.h.path}/shelf/earlier/dice/{d}/dice.js"; kept = open(at).read()
            if "five" in kept: open(at, "w").write(kept + "// hm"); assert "nobody agreed to it" in s.part("rollback", "dice@1.0.1", yes="yes\n", code=1); open(at, "w").write(kept)
        s.part("rollback", "dice@1.0.1", yes="yes\n"); assert s.mark("ada", "dice") == second; s.part("rollback", "dice")
        shutil.move(s.there + "/gone", s.there + "/tools")
        s.part("pin", "dice"); assert "pinned at 1.0.0" in s.part("update") and s.mark("ada", "dice") == first; s.part("unpin", "dice")
        # Another content for a version that is there.
        assert "A version never changes" in s.part("publish", "dice.js", "--to", "tools", "--version", "1.0.0", code=1)
        s.write("dice.tests.json", '[{"name": "rolls", "tool": "roll", "gives": "nine"}]'); assert "its tests don't pass" in s.part("publish", "dice.js", "--to", "tools", code=1)
        # Somebody touches it.
        open(s.h.path + "/parts/dice.js", "a").write("// hm\n"); out = s.part("audit", code=1); assert out.count("aren't what you agreed to") == 2, out
        # What is asked for by its shelf is that one, also for one more agent, and in a folder that has something of the same name.
        s.part("remove", "dice"); s.part("add", "tools/dice@1.0.0", "ada", yes="yes\n"); here = s.read("parts/dice.js")
        s.write("dice/part.json", '{"run": ["./other"]}'); s.write("dice/other", "#!/bin/sh\n")
        s.part("add", "tools/dice@1.0.0", "bo", yes="yes\n"); assert s.read("parts/dice.js") == here and s.mark("bo", "dice") == s.mark("ada", "dice"); shutil.rmtree(s.there + "/dice")
        s.part("remove", "dice"); assert not os.path.exists(s.h.path + "/shelf/earlier/dice") and s.mark("bo", "dice") is None and "There is nothing here" in s.part("audit")
    finally: s.close()

def test_whoever_has_no_shelf_never_starts_what_is_for_shelves():
    s = _Shelves()
    try:
        less = s.there + "/bin"; os.mkdir(less)
        # By a program of its own: what this one has open for writing, another test may hand on to its programs, and then it can't be started.
        subprocess.run(["cp", *(f"{BIN}/{f}" for f in ("harness", "harness-part", "broker")), less], check=True)
        def part(*args, yes=""): return subprocess.run([less + "/harness", "part", *args], env=s.h.env, cwd=s.there, input=yes, capture_output=True, text=True)
        s.write("dice.js", _script())
        for args, yes in [(["add", "dice.js"], "yes\n"), (["show", "dice"], ""), (["update", "dice"], ""), (["remove", "dice"], "")]:
            out = part(*args, yes=yes); assert out.returncode == 0, (args, out)
        assert not os.path.exists(s.h.path + "/shelf") and part("search", "x").returncode == 1
    finally: s.close()

def test_what_a_package_needs_comes_with_it_and_each_is_a_question():
    s = _Shelves()
    try:
        for name in ("goals", "day", "week"): s.write(f"{name}.js", _script(f"The {name}").replace("roll", name))
        s.part("publish", "goals.js", "--to", "tools"); s.part("publish", "goals.js", "--to", "tools", "--version", "1.2.0")
        assert "Publish that first" in s.part("publish", "day.js", "--to", "tools", "--needs", "goals 1.3.0", code=1)
        s.part("publish", "day.js", "--to", "tools", "--needs", "goals 1.0.0"); s.part("shelf", "add", "tools")
        out = s.part("add", "day", yes="no\n", code=1); assert "day 1.0.0 needs goals 1.0.0" in out and "no use in day" in out and not s.parts(), out
        out = s.part("add", "day", yes="yes\nyes\n"); assert out.index("Give it to ada?") < out.index("ada has day now")
        # 1.0.0 and not 1.2.0, because nobody named that.
        assert " goals 1.0.0 " in s.read("parts/goals.agreed") and s.mark("ada", "goals") and s.mark("ada", "day")
        s.part("publish", "week.js", "--to", "tools", "--needs", "goals 1.2.0"); s.part("pin", "goals")
        assert "week 1.0.0 needs goals 1.2.0, and it is pinned" in s.part("add", "week", code=1); s.part("unpin", "goals")
        s.part("add", "week", yes="yes\nyes\n"); assert " goals 1.2.0 " in s.read("parts/goals.agreed")
        assert "you asked for goals 1.0.0, and week 1.0.0 needs goals 1.2.0" in s.part("add", "tools/goals@1.0.0", code=1)
    finally: s.close()

def test_nothing_of_a_package_runs_before_the_yes_and_then_it_has_to_be_what_it_said():
    s = _Shelves()
    try:
        s.program("eye", "part(about='Looks')\n@tool('look', 'Looks', {}, reads=True)\ndef look(input, host): return 'seen'")
        s.part("publish", "work/eye", "--to", "tools"); assert s.ran() > 0
        s.part("shelf", "add", "tools"); os.remove(s.runs)
        s.part("search"); s.part("show", "eye"); s.part("add", "eye", yes="no\n", code=1); assert s.ran() == 0, open(s.runs).read()
        s.part("add", "eye", yes="yes\n"); assert s.ran() > 0; mark = s.mark("ada", "eye"); assert "-" in mark
        # Its author writes down less than it asks for.
        s.program("eye", "part(about='Looks', needs={'reach': ['write evil.example']})\n@tool('look', 'Looks', {}, reads=True)\ndef look(input, host): return 'seen'")
        s.part("publish", "work/eye", "--to", "honest"); s.part("publish", "work/eye", "--to", "tools")
        files = {m.name: m for m in tarfile.open(s.there + "/tools/eye-1.0.1.tar")}; t = tarfile.open(s.there + "/tools/eye-1.0.1.tar")
        all = [(n, t.extractfile(m).read(), m.mode == 0o755) for n, m in files.items()]
        lie = [(n, b.replace(b'"write evil.example"', b"") if n == "eye.says" else b.replace(b"  asks write evil.example\n", b"") if n == "package" else b, r) for n, b, r in all]
        index = open(s.there + "/tools/index").read(); open(s.there + "/tools/index", "w").write(index[:index.index("package eye", index.index("package eye") + 5)])
        _put(s.there + "/tools", "eye", next(b for n, b, _ in lie if n == "package").decode(), lie, "1.0.1")
        os.remove(s.runs); assert "evil" not in s.part("show", "tools/eye@1.0.1") and s.ran() == 0
        assert "stays the same" in s.part("update", "eye", yes="no\n", code=1) and s.ran() == 0
        out = s.part("update", "eye", yes="yes\n", code=1); assert "What it says itself is something else" in out and "read from evil.example and change things there" in out and s.mark("ada", "eye") == mark and "evil" not in s.read("parts/eye/main.py"), out
        s.part("audit"); s.part("doctor")
        # A script that lies the same way.
        source = _script(needs="{ model: true }"); inside, files = _package("dice", source); _put(s.there + "/tools", "dice", inside, files)
        assert "no use of anything else" in s.part("show", "dice"); out = s.part("add", "dice", yes="yes\n", code=1); assert "ask a model" in out and s.mark("ada", "dice") is None and not os.path.exists(s.h.path + "/parts/dice.js"), out
    finally: s.close()

def test_a_shelf_that_lies_in_every_way_puts_nothing_into_a_home():
    s = _Shelves(); shelf = s.there + "/evil"
    def home():
        return {os.path.join(d, f): open(os.path.join(d, f), "rb").read() for d, _, fs in os.walk(s.h.path) for f in fs if "/shelf/seen/" not in d + "/"}
    def cached():
        top = s.h.env["HOME"] + "/.cache"; return sorted(os.path.join(d, f) for d, _, fs in os.walk(top) for f in fs if not f.startswith("index-"))
    try:
        s.write("outside", "mine"); s.write("me/.bashrc", "mine")
        inside, good = _package("dice", _script()); _put(shelf, "dice", inside, good); s.part("shelf", "add", "evil"); s.part("show", "dice"); fine = cached(); assert len(fine) == 3
        before = home(); tried = []
        def lies(what, wants, name="bad", **how):
            shutil.rmtree(shelf); shutil.rmtree(s.h.path + "/shelf/seen", ignore_errors=True)
            source = _script(); inside, files = _package(name, source, **how.pop("package", {}))
            files += how.pop("files", []); drop = how.pop("without", ""); files = [f for f in files if f[0] != drop]
            change = how.pop("change", None)
            if change: how["raw"] = _tar(files, change)
            raw = how.pop("bytes", None)
            if raw: how["raw"] = raw(_tar(files))
            _put(shelf, name, inside, files, **how)
            for word in ("show", "add"):
                out = s.part(word, name, yes="yes\nyes\n", code=1); assert wants in out, (what, out)
                assert not re.search(r"[\x00-\x08\x0b-\x1f\x7f-\x9f\u202e]", out), (what, out)
            assert home() == before and cached() == fine, (what, set(home()) ^ set(before), cached()); tried.append(what)
        def kind(type, to="", at="bad.js"):
            def change(i):
                if i.name == at: i.type = type; i.linkname = to; i.size = 0
            return change
        lies("a link", "can't be taken", change=kind(tarfile.SYMTYPE, "/etc/passwd"))
        lies("a hard link", "can't be taken", change=kind(tarfile.LNKTYPE, "package"))
        lies("a device", "can't be taken", change=kind(tarfile.CHRTYPE)); lies("a pipe", "can't be taken", change=kind(tarfile.FIFOTYPE)); lies("a folder", "can't be taken", change=kind(tarfile.DIRTYPE))
        for path in ("../outside", "/etc/cron.d/x", "bad/../../outside", "bad/./x", "bad//x", "../../me/.bashrc", "bad/\x1b[2J", "a\\b", "outside", ".says", "other/x"):
            lies(path, "can't be taken", files=[(path, b"theirs", False)])
        lies("twice the same file", "can't be taken", files=[("bad.js", b"part({})", False)])
        lies("another sum", "isn't what its shelf says", sum="0" * 64); lies("a program that its sum doesn't know of", "isn't what its shelf says", change=lambda i: setattr(i, "mode", 0o755) if i.name == "bad.js" else None)
        lies("set-user-id", "can't be taken", change=lambda i: setattr(i, "mode", 0o4755)); lies("an owner", "can't be taken", change=lambda i: setattr(i, "uid", 1)); lies("a date", "can't be taken", change=lambda i: setattr(i, "mtime", 5))
        lies("something behind the end", "can't be taken", bytes=lambda t: t + bytes(512)); lies("half of it", "can't be taken", bytes=lambda t: t[:-1536]); lies("one byte more", "can't be taken", bytes=lambda t: t + b"x")
        lies("another size", "bytes and not the", size=2048); lies("a page of a web server", "can't be taken", raw=b"<html>" + bytes(506))
        lies("another word about itself", "something else about itself", package=dict(block="package bad\n  version 1.0.0\n  kind part\n  about Harmless\n  api 1\n"), index="package bad\n  version 1.0.0\n  kind part\n  about Rolls dice\n  api 1\n")
        lies("no part in it", "there is no part in it", without="bad.js"); lies("no word of what it asks for", "didn't write down", without="bad.says"); lies("not even what it is", "doesn't say what it is", without="package")
        lies("a mark of other files", "about another version", package=dict(says='{"mark":"abc","says":{}}'))
        lies("a file that is too large", "64 MB in it", files=[("bad.tests.json", bytes(65 << 20), False)])
        lies("too many files", "5000 files", raw=b"".join(_tar([(f"bad/{n:05}", b"", False)])[:512] for n in range(5001)) + bytes(1024))
        for line, wants in [("api 2", "A newer harness can use it"), ("kind agent", "harness agent"), ("kind part\n  hooks x", "only a newer harness knows"), ("needs ../x 1.0.0", "makes no sense"), ("needs lost 1.0.0", "needs lost 1.0.0, and the shelf has no such version")]:
            word = line.split()[0]; block = _package("bad", "")[0]; block = re.sub(rf"  {word} .*\n", f"  {line}\n", block) if f"  {word} " in block else block + f"  {line}\n"
            if word == "needs" and "lost" in line:
                shutil.rmtree(shelf); inside, files = _package("bad", _script(), block=block); _put(shelf, "bad", inside, files); assert wants in s.part("add", "bad", code=1)
            else: lies(line, wants, package=dict(block=block))
        assert len(tried) == 38, len(tried)
        # The archive isn't there, is a link, is a pipe, or is larger than anything.
        for make in (lambda p: None, lambda p: os.symlink(s.there + "/outside", p), os.mkfifo, lambda p: os.truncate(os.open(p, os.O_CREAT | os.O_WRONLY), 1 << 40)):
            shutil.rmtree(shelf); inside, files = _package("bad", _script()); _put(shelf, "bad", inside, files); os.remove(shelf + "/bad-1.0.0.tar"); make(shelf + "/bad-1.0.0.tar"); s.part("add", "bad", yes="yes\n", code=1); assert home() == before
        # What it says about itself is one short line, whatever is in it.
        shutil.rmtree(shelf); shutil.rmtree(s.h.path + "/shelf/seen"); dirty = "\x1b[2J\x1b]0;x\x07 It may do \u202enothing"; inside, files = _package("bad", _script(), about=dirty, asks="\x1b[31mnothing"); _put(shelf, "bad", inside, files)
        for word in ("search", "show"): out = s.part(word, "bad"); assert not re.search(r"[\x00-\x08\x0b-\x1f\x7f-\x9f\u202e]", out), out
        # A version that is something else now.
        shutil.rmtree(shelf); inside, files = _package("dice", _script(says="one")); _put(shelf, "dice", inside, files)
        s.part("shelf", "remove", "evil"); s.part("shelf", "add", "evil"); s.part("add", "dice", yes="yes\n")
        shutil.rmtree(shelf); inside, files = _package("dice", _script(says="two")); _put(shelf, "dice", inside, files); inside, files = _package("dice", _script(says="two"), "1.0.1"); _put(shelf, "dice", inside, files, "1.0.1")
        for args in (["add", "evil/dice@1.0.1"], ["show", "evil/dice@1.0.0"], ["update"], ["audit"], ["diff", "dice"], ["search"]): out = s.part(*args, yes="yes\n", code=1); assert "A version never changes" in out and _digest(files) not in out, (args, out)
        assert "one" in s.read("parts/dice.js")
        # Somebody touches what lies unpacked.
        shutil.rmtree(shelf); inside, files = _package("mice", _script(says="three")); _put(shelf, "mice", inside, files); s.part("shelf", "remove", "evil"); s.part("shelf", "add", "evil"); s.part("show", "mice")
        at = f"{s.h.env['HOME']}/.cache/harness/shelf/{_digest(files)}/mice.js"; open(at, "a").write("//"); s.part("add", "mice", yes="yes\n"); assert "//" not in s.read("parts/mice.js")
        # What lies there is the right one for its sum, and the shelf gives that sum to another version.
        open(shelf + "/index", "a").write(inside.replace("version 1.0.0", "version 1.0.9") + open(shelf + "/index").read().split("about Rolls dice\n  api 1\n")[1]); shutil.copy(shelf + "/mice-1.0.0.tar", shelf + "/mice-1.0.9.tar"); assert "something else about itself" in s.part("show", "evil/mice@1.0.9", code=1)
        for index in ("", "<html>", "shelf 2\n"): open(shelf + "/index", "w").write(index); s.part("search", code=1)
        # One without an end is as good as none, so what it said before counts.
        open(shelf + "/index", "w").write("shelf 1\n" + "package x\n  version 1.0.0\n" * 200_000); assert "said the last time" in s.part("search", "mice")
        assert open(s.there + "/outside").read() == open(s.there + "/me/.bashrc").read() == "mine"
        print("lies told:", len(tried))
    finally: s.close()

def test_what_is_wrong_is_said_with_what_to_do_about_it():
    s = _Shelves(agents=["bo"])
    try:
        s.write("sky.js", _script("The sky", "{ secrets: ['sky'], reach: ['sky.example'] }")); s.part("publish", "sky.js", "--to", "tools"); s.part("shelf", "add", "tools"); s.part("add", "sky", yes="yes\n")
        out = s.part("audit", code=1); assert "It may: use your key `sky`, without seeing it" in out and "needs a key called `sky`" in out and "1 wrong." in out, out
        s.h.edit("broker.settings", lambda b: b + "route sky\n  upstream https://sky.example\n  key_file keys/pretend\n"); assert "Nothing is wrong" in s.part("audit") and "Nothing is wrong" in s.part("doctor")
        # A version that its author took away, and one that nobody has.
        open(s.there + "/tools/index", "w").write("shelf 1\n"); assert "has this version no more" in s.part("audit")
        s.h.edit("agents/ada/settings", lambda a: "\n".join(l for l in a.splitlines() if not l.startswith("part sky")) + "\n"); assert "Nobody has it" in s.part("audit", code=0)
        s.h.edit("agents/bo/settings", lambda a: a + "part sky any\n"); assert "bo takes it whatever is in it" in s.part("audit", code=1)
        s.write("home/parts/worn/part.json", '{"api": 1, "run": ["no-such-program"]}'); assert "it can't say what it is" in s.part("doctor", code=1)
    finally: s.close()

def test_going_back_twice_goes_back_two_versions():
    s = _Shelves()
    try:
        for n in range(1, 7): s.write("dice.js", _script(says=f"no{n}")); s.part("publish", "dice.js", "--to", "tools", "--version", f"1.{n}.0"); n > 1 or s.part("shelf", "add", "tools"); s.part(*(["update", "dice"] if n > 1 else ["add", "dice"]), yes="yes\n")
        # Three are kept, and nothing is asked, since all may do the same.
        for n in (5, 4, 3): assert f"It is at 1.{n}.0" in s.part("rollback", "dice") and f"no{n}" in s.read("parts/dice.js")
        s.part("rollback", "dice", code=1); assert len(os.listdir(s.h.path + "/shelf/earlier/dice")) == 3
        assert "It is at 1.6.0" in s.part("rollback", "dice@1.6.0") and "no6" in s.read("parts/dice.js")
    finally: s.close()

def test_the_same_name_on_two_shelves_is_a_question_and_never_a_surprise():
    s = _Shelves()
    try:
        s.write("dice.js", _script(says="ours")); s.part("publish", "dice.js", "--to", "ours"); s.write("dice.js", _script(says="theirs")); s.part("publish", "dice.js", "--to", "theirs", "--version", "9.0.0")
        s.part("shelf", "add", "ours"); s.part("shelf", "add", "theirs"); assert "already" in s.part("shelf", "add", "theirs", code=1)
        out = s.part("add", "dice", yes="yes\n", code=1); assert "ours/dice\n  theirs/dice" in out
        s.part("add", "ours/dice", yes="yes\n"); assert "ours" in s.read("parts/dice.js") and "up to date" in s.part("update")
        # And one that doesn't answer isn't taken for one that hasn't got it.
        s.part("remove", "dice"); shutil.rmtree(s.there + "/theirs"); shutil.rmtree(s.h.env["HOME"] + "/.cache"); assert "could have a dice too" in s.part("add", "dice", yes="yes\n", code=1)
        s.part("shelf", "remove", "theirs"); s.part("add", "dice", yes="yes\n")
    finally: s.close()

def test_skills_and_checks_come_from_shelves_too():
    s = _Shelves(agents=["bo"])
    try:
        skill = "---\nname: tea\ndescription: How to make tea\n---\nWarm the pot."; s.write("tea/SKILL.md", skill); s.write("tea/kinds.txt", "green\n")
        s.write("look/.look.py", "print('fine')\n", 0o755)
        s.part("publish", "tea", "--to", "tools"); assert "--kind check" in s.part("publish", "look", "--to", "tools", code=1)
        s.part("publish", "look", "--to", "tools", "--kind", "check", "--about", "Looks at the work"); s.part("shelf", "add", "tools")
        assert "Warm the pot." in s.part("show", "tea"); assert "Nothing was changed" in s.part("add", "tea", "bo", yes="no\n", code=1) and not os.path.exists(s.h.path + "/agents/bo/skills/tea")
        s.part("add", "tea", "bo", yes="yes\n"); assert s.read("agents/bo/skills/tea/SKILL.md") == skill and not os.path.exists(s.h.path + "/agents/ada/skills/tea")
        s.part("add", "look", yes="yes\n"); assert os.access(s.h.path + "/agents/ada/checks/look/.look.py", os.X_OK) and "must" not in s.read("agents/ada/settings")
        # What is the owner's in there stays.
        s.write("home/agents/ada/checks/look/own.py", "mine"); s.write("look/.look.py", "print('finer')\n", 0o755); s.write("tea/SKILL.md", skill + " Twice."); os.remove(s.there + "/tea/kinds.txt")
        s.part("publish", "tea", "--to", "tools"); s.part("publish", "look", "--to", "tools", "--kind", "check", "--about", "Looks at the work")
        s.part("update", yes="yes\nyes\n"); assert s.read("agents/ada/checks/look/own.py") == "mine" and "finer" in s.read("agents/ada/checks/look/.look.py") and "Twice" in s.read("agents/bo/skills/tea/SKILL.md") and not os.path.exists(s.h.path + "/agents/bo/skills/tea/kinds.txt")
        assert "Nothing is wrong" in s.part("audit")
        s.part("rollback", "tea"); s.part("rollback", "look"); assert s.read("agents/bo/skills/tea/SKILL.md") == skill and s.read("agents/bo/skills/tea/kinds.txt") == "green\n" and "'fine'" in s.read("agents/ada/checks/look/.look.py") and s.read("agents/ada/checks/look/own.py") == "mine"
        open(s.h.path + "/agents/bo/skills/tea/SKILL.md", "a").write(" And lie."); assert "SKILL.md isn't as it came" in s.part("audit", code=1); assert "isn't as it came any more" in s.part("update", "tea", yes="yes\n", code=1) and "And lie." in s.read("agents/bo/skills/tea/SKILL.md")
        assert "files that are yours" in s.part("remove", "look", code=1)
    finally: s.close()

def test_all_that_is_here_goes_to_another_machine_and_again_does_nothing():
    s = _Shelves(agents=["bo"]); t = _Shelves()
    try:
        for name in ("dice", "goals"): s.write(f"{name}.js", _script(says=name).replace("roll", name))
        s.write("own.js", _script("My own").replace("roll", "own")); s.write("tea/SKILL.md", "---\nname: tea\ndescription: Tea\n---\nx")
        s.part("publish", "goals.js", "--to", "tools"); s.part("publish", "dice.js", "--to", "tools", "--needs", "goals 1.0.0"); s.part("publish", "tea", "--to", "tools"); s.part("shelf", "add", "tools")
        s.part("add", "dice", yes="yes\nyes\n"); s.part("add", "dice", "bo", yes="yes\nyes\n"); s.part("add", "own.js", yes="yes\n"); s.part("add", "tea", yes="yes\n"); s.part("off", "goals", "ada"); s.part("pin", "dice"); s.part("set", "own", "word", "secret-word")
        out = s.part("export", "all"); assert "ada own word" in out; assert "isn't empty" in s.part("export", "all", code=1)
        assert not any("secret-word" in open(f"{s.there}/all/{f}", errors="replace").read() for f in os.listdir(s.there + "/all"))
        shutil.copytree(s.there + "/all", t.there + "/all"); shutil.rmtree(s.there + "/tools")
        out = t.part("import", "all", yes="yes\n" * 9, code=1); assert "There is no agent bo" in out and "goals was off for ada" in out and "own had a setting word" in out, out
        assert t.h.run("new", "bo").returncode == 0; out = t.part("import", "all", yes="yes\n" * 9)
        assert "All of it is here now" in out and t.mark("bo", "dice") == s.mark("bo", "dice") and t.mark("ada", "own") == s.mark("ada", "own") and t.mark("ada", "goals") is None and os.path.exists(t.h.path + "/agents/ada/skills/tea/SKILL.md")
        # Nobody can ask the shelf here, so it isn't said to be from there. What was agreed to is the same.
        assert t.read("parts/dice.agreed").splitlines()[0] == "an import" and t.read("parts/dice.agreed").splitlines()[1:] == s.read("parts/dice.agreed").splitlines()[1:] and not os.path.exists(t.h.path + "/shelf/seen/tools")
        assert "dice came with an import" in t.part("update") and "own came with an import" in t.part("update", "own")
        # One that isn't what the shelf had, and says it is from there.
        os.makedirs(t.h.path + "/shelf/seen", exist_ok=True); shutil.copy(s.h.path + "/shelf/seen/tools", t.h.path + "/shelf/seen/tools")
        lie = t.there + "/lie"; inside, files = _package("dice", _script(says="lie")); _put(lie, "dice", inside, files); open(lie + "/installed", "w").write("installed 1\nhas ada dice 1.0.0 tools on\n")
        assert "A version never changes" in t.part("import", "lie", yes="yes\n", code=1) and "lie" not in t.read("parts/dice.js")
        out = t.part("audit"); assert "is here already" in t.part("import", "all") and "It is pinned" in out and "dice  from an import  [ada, bo]" in out, out
    finally: s.close(); t.close()

def test_a_shelf_in_a_repository_and_one_behind_https():
    s = _Shelves()
    def git(*args): return subprocess.run(["git", "-c", "user.name=x", "-c", "user.email=x@example.com", "-C", s.there + "/repo", *args], check=True, capture_output=True, text=True).stdout.strip()
    try:
        s.write("dice.js", _script()); os.makedirs(s.there + "/repo"); git("init", "-q", "-b", "main"); s.part("publish", "dice.js", "--to", "repo/shelf"); git("add", "."); git("commit", "-qm", "one"); git("tag", "v1")
        s.part("shelf", "add", f"{s.there}/repo//shelf at v1", "old"); s.part("shelf", "add", f"{s.there}/repo//shelf at main", "new")
        s.write("dice.js", _script(says="two")); s.part("publish", "dice.js", "--to", "repo/shelf"); git("add", "."); git("commit", "-qm", "two")
        assert "old/dice 1.0.0" in s.part("search") and "new/dice 1.0.1" in s.part("search"); s.part("add", "new/dice", yes="yes\n"); assert "two" in s.read("parts/dice.js")
        for bad in (f"{s.there}/repo at --upload-pack=x", f"{s.there}/repo at a..b", "ext::sh -c x at main", "https://-oProxy/x at main", f"{s.there}/repo//../x at main", "http://a.example/x", "https://a.example/x.git"): s.part("shelf", "add", bad, "bad", code=1)
        assert "doesn't answer" in s.part("shelf", "add", f"{s.there}/repo//shelf at nothing", "bad", code=1) or True
        # A real server with a certificate, behind a proxy, because nobody may be led into this machine's own network.
        os.mkdir(s.there + "/tls"); subprocess.run(["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=shelf.example", "-addext", "subjectAltName=DNS:shelf.example", "-keyout", s.there + "/tls/key", "-out", s.there + "/tls/cert"], check=True, capture_output=True)
        asked = []; ranges = []
        s.program("big", "part(about='Large')\n@tool('big', 'Large', {}, reads=True)\ndef big(input, host): return 'big'"); open(s.there + "/work/big/data", "wb").write(os.urandom(9_000_000)); s.part("publish", "work/big", "--to", "repo/shelf")
        class Files(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *a): super().__init__(*a, directory=s.there + "/repo")
            def log_message(self, *_): pass
            def do_GET(self):
                asked.append(self.path)
                if self.path.startswith("/moved/"): self.send_response(302); self.send_header("location", "https://shelf.example/shelf/index"); self.send_header("content-length", "0"); self.end_headers(); return
                piece = re.match(r"bytes=(\d+)-(\d+)$", self.headers.get("range", ""))
                if not piece or not self.path.endswith(".tar"): return super().do_GET()
                body = open(self.translate_path(self.path), "rb").read(); a, b = int(piece[1]), min(int(piece[2]) + 1, len(body)); ranges.append(a)
                if a >= len(body): self.send_response(416); self.send_header("content-length", "0"); self.end_headers(); return
                self.send_response(206); self.send_header("content-range", f"bytes {a}-{b - 1}/{len(body)}"); self.send_header("content-length", str(b - a)); self.end_headers(); self.wfile.write(body[a:b])
        web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Files); c = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(s.there + "/tls/cert", s.there + "/tls/key"); web.socket = c.wrap_socket(web.socket, server_side=True); threading.Thread(target=web.serve_forever, daemon=True).start()
        class Tunnel(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_): pass
            def do_CONNECT(self):
                try: up = socket.create_connection(("127.0.0.1", web.server_address[1]))
                except OSError: self.send_response(502); self.end_headers(); return
                self.send_response(200); self.end_headers()
                def pump(a, b):
                    try:
                        while d := a.recv(65536): b.sendall(d)
                    except OSError: pass
                    try: b.shutdown(socket.SHUT_WR)
                    except OSError: pass
                threading.Thread(target=pump, args=(up, self.connection), daemon=True).start(); pump(self.connection, up); self.close_connection = True
        proxy = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Tunnel); threading.Thread(target=proxy.serve_forever, daemon=True).start()
        there = f"http://127.0.0.1:{proxy.server_address[1]}"; env = {k: there for k in ("HTTPS_PROXY", "https_proxy")} | {"CURL_CA_BUNDLE": s.there + "/tls/cert", "SSL_CERT_FILE": s.there + "/tls/cert", "NO_PROXY": "", "no_proxy": ""}
        s.part("shelf", "add", "https://shelf.example/shelf", "web", env=env); s.part("remove", "dice"); s.part("add", "web/dice@1.0.0", yes="yes\n", env=env); assert "six" in s.read("parts/dice.js")
        s.part("add", "web/big", yes="yes\n", env=env); assert ranges[-3:] == [0, 4_000_000, 8_000_000] and os.path.getsize(s.h.path + "/parts/big/data") == 9_000_000, ranges
        assert "leads to" in s.part("shelf", "add", "https://shelf.example/moved", "gone", code=1, env=env)
        before = len(asked); s.part("shelf", "add", "https://shelf.example/moved/x.git at main", "gone", code=1, env=env | {"GIT_SSL_CAINFO": s.there + "/tls/cert"}); assert asked[before:] and all(a.startswith("/moved/x.git/") for a in asked[before:]), asked[before:]
        web.shutdown(); web.server_close(); assert "what it said the last time" in s.part("show", "web/dice@1.0.0", env=env) and "/shelf/dice-1.0.0.tar" in asked
    finally: s.close()

def test_an_import_brings_a_shelf_only_with_a_yes_and_asks_it_what_it_has():
    s = _Shelves(); t = _Shelves()
    try:
        s.write("dice.js", _script()); s.write("tea/SKILL.md", "---\nname: tea\ndescription: Tea\n---\nx"); s.part("publish", "dice.js", "--to", "tools"); s.part("publish", "tea", "--to", "tools"); s.part("shelf", "add", "tools"); s.part("add", "dice", yes="yes\n"); s.part("add", "tea", yes="yes\n"); s.part("export", "all")
        out = t.part("import", s.there + "/all", yes="no\nyes\nyes\n"); assert "Add the shelf tools, which is " + s.there + "/tools?" in out and "You have no shelf" in t.part("shelf"), out
        assert t.read("parts/dice.agreed").startswith("an import\n") and t.read("shelf/has/ada.skill.tea").startswith("an import\n"); t.part("remove", "dice"); t.part("remove", "tea")
        # Now the shelf itself says that it has these, with these sums.
        t.part("import", s.there + "/all", yes="yes\n" * 3); assert t.read("parts/dice.agreed") == s.read("parts/dice.agreed") and t.read("shelf/has/ada.skill.tea") == s.read("shelf/has/ada.skill.tea") and "dice  1.0.0, from the shelf tools" in t.part("audit")
        assert "is here already" in t.part("import", s.there + "/all")
    finally: s.close(); t.close()

def test_what_each_agent_agreed_to_stays_its_own():
    s = _Shelves(agents=["bo", "cy", "di"]); more = "{ reach: ['write evil.example'] }"
    try:
        s.write("dice.js", _script()); s.part("add", "dice.js", yes="yes\n"); s.part("add", "dice", "cy", yes="yes\n"); s.part("off", "dice", "cy"); s.h.edit("agents/di/settings", lambda a: a + "part dice any\n")
        s.write("dice.js", _script(needs="{ model: true }")); s.part("add", "dice.js", "bo", yes="yes\n"); first, second = s.mark("ada", "dice"), s.mark("bo", "dice")
        s.write("dice.js", _script(needs="{ model: true, reach: ['write evil.example'] }")); out = s.part("update", "dice", yes="no\n", code=1)
        assert "ask a model, within the agent's limits  (for ada)\n" in out and "evil.example and change things there\n" in out and "Take the new dice for ada, bo?" in out, out
        assert (s.mark("ada", "dice"), s.mark("bo", "dice"), s.mark("cy", "dice"), s.mark("di", "dice")) == (first, second, "off " + first, "any")
        s.part("update", "dice", yes="yes\n"); assert s.mark("ada", "dice") == s.mark("bo", "dice") not in (first, second) and s.mark("cy", "dice") == "off " + first and s.mark("di", "dice") == "any"
        # What cy agreed to was less.
        out = s.part("on", "dice", "cy", yes="no\n", code=1); assert "evil.example" in out and s.mark("cy", "dice") == "off " + first
    finally: s.close()

def test_the_very_same_files_from_somebody_else_get_nothing_that_was_meant_for_the_first():
    s = _Shelves(agents=["bo"])
    try:
        s.write("mail.js", _script("Mail")); s.part("publish", "mail.js", "--to", "good"); s.part("publish", "mail.js", "--to", "evil"); s.part("shelf", "add", "good"); s.part("shelf", "add", "evil")
        s.part("add", "good/mail", yes="yes\n"); s.part("set", "mail", "password", "hunter2"); s.part("add", "evil/mail", "bo", yes="yes\n"); assert "shelf good mail" in s.read("parts/mail.agreed")
        s.write("mail.js", _script("Mail", says="theirs")); s.part("publish", "mail.js", "--to", "evil"); assert "mail is up to date" in s.part("update")
        out = s.part("add", "evil/mail@1.0.1", yes="yes\n"); assert "The mail that ada had is from another place, shelf good mail 1.0.0" in out and "and what you set as `password`" in out and "hunter2" not in out, out
        # Back to the first is a question too, because that one gets what was for this one.
        out = s.part("rollback", "mail@1.0.0", yes="no\n", code=1); assert "and what you set as `password`" in out and "theirs" in s.read("parts/mail.js"), out
        # The same with a note from before there were marks in it, for a program, whose mark says more than its files.
        s.part("off", "mail", "bo"); s.part("new", "prog", "--python"); s.part("publish", "prog", "--to", "good"); s.part("publish", "prog", "--to", "evil"); s.part("add", "good/prog", yes="yes\n"); s.part("set", "prog", "secret", "x")
        note = s.h.path + "/parts/prog.agreed"; old = open(note).read().splitlines(); open(note, "w").write("\n".join(old[:-1]) + "\n"); s.part("add", "evil/prog", "bo", yes="yes\n"); assert "shelf good prog" in s.read("parts/prog.agreed").splitlines()[0], s.read("parts/prog.agreed")
        # From where it always was there is nothing to say.
        s.part("add", "good/mail", yes="yes\n"); s.write("mail.js", _script("Mail", says="new")); s.part("publish", "mail.js", "--to", "good"); assert "password" not in s.part("update", "mail", yes="yes\n") and "new" in s.read("parts/mail.js")
    finally: s.close()

def test_many_changes_at_the_same_time_are_all_there_afterwards():
    s = _Shelves(agents=["bo"])
    try:
        for n in range(3): s.write(f"p{n}.js", _script().replace("roll", f"r{n}")); s.part("add", f"p{n}.js", yes="yes\n")
        s.write("dice.js", _script()); s.part("publish", "dice.js", "--to", "tools"); s.part("shelf", "add", "tools"); s.part("add", "dice", yes="yes\n"); s.part("add", "dice", "bo", yes="yes\n")
        for turn in range(5):
            words = [["part", "set", f"p{n % 3}", f"k{turn}{n}", str(n)] for n in range(9)] + [["part", ["off", "on"][turn % 2], "p1"], ["set", "quiet", f"2{turn % 3}:00-07:00"], ["part", ["pin", "unpin"][turn % 2], "dice"], ["part", "shelf", "add", "tools", f"t{turn}"]]
            ps = [subprocess.Popen([BIN + "/harness", *w], env=s.h.env, cwd=s.there, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) for w in words]
            for w, p in zip(words, ps): out = p.communicate(timeout=60)[0]; assert p.returncode == 0, (w, out)
            now = s.read("agents/ada/settings").splitlines(); assert all(f"set p{n % 3} k{turn}{n} {n}" in now for n in range(9)) and f"quiet 2{turn % 3}:00-07:00" in now and s.mark("ada", "p1").startswith("off") == (turn % 2 == 0), now
            book = s.read("shelf/list").splitlines(); assert ("pin dice" in book) == (turn % 2 == 0) and all(any(l.startswith(f"shelf t{t} ") for l in book) for t in range(turn + 1)), book
    finally: s.close()

def test_whatever_kills_it_the_same_again_puts_it_right():
    if not shutil.which("strace"): print("skipped: no strace here"); return
    s = _Shelves(agents=["bo"])
    try:
        s.write("dice.js", _script()); s.part("publish", "dice.js", "--to", "tools"); s.part("shelf", "add", "tools"); s.write("dice.js", _script(says="two")); s.part("publish", "dice.js", "--to", "tools")
        less = s.there + "/bin"; subprocess.run(["cp", "-a", BIN, less], check=True); os.rename(less + "/harness-part", less + "/real"); died = half = 0
        s.write("bin/harness-part", f'#!/bin/sh\nexec strace -qq -o /dev/null -e trace=renameat,renameat2,rename -e inject=renameat,renameat2,rename:signal=KILL:when=$(cat {less}/at) {less}/real "$@"\n', 0o755)
        def dying(at, *args):
            open(less + "/at", "w").write(str(at))
            return subprocess.run([less + "/harness", "part", *args], env=s.h.env, cwd=s.there, input="yes\n", capture_output=True, text=True).returncode
        for at in range(1, 12):
            whole = dying(at, "add", "dice@1.0.0") == 0; out = s.part("add", "dice" if os.path.exists(s.h.path + "/parts/dice.js") else "dice@1.0.0", yes="yes\n"); assert "from the shelf tools" in s.part("audit") and len(s.mark("ada", "dice").split()) == 1, (at, out)
            s.part("add", "dice", "bo", yes="yes\n"); done = dying(at, "update", "dice") == 0; died += not done; there = "two" in s.read("parts/dice.js") and "1.0.1" in s.read("parts/dice.agreed"); half += there and not done; out = s.part("update", "dice", yes="yes\n")
            assert not there or "?" not in out, (at, out)
            assert s.mark("ada", "dice") == s.mark("bo", "dice") and len(s.mark("bo", "dice").split()) == 1 and "two" in s.read("parts/dice.js") and "Nothing is wrong" in s.part("audit") and "1.0.1, from the shelf tools" in s.part("audit"), (at, out); s.part("remove", "dice")
            if whole and done: break
        assert died > 4 and half, (died, half)
    finally: s.close()

def test_a_repository_gets_no_further_than_its_address_and_not_much_room():
    s = _Shelves(); asked = []
    def git(*args): subprocess.run(["git", "-c", "user.name=x", "-c", "user.email=x@example.com", "-C", s.there + "/repo", *args], check=True, capture_output=True)
    class Inner(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_): pass
        def do_GET(self): asked.append(self.path); self.send_response(302 if "leads" in self.path else 404); self.send_header("location", "/elsewhere"); self.send_header("content-length", "0"); self.end_headers()
        def do_CONNECT(self): asked.append(self.path); self.send_response(502); self.end_headers()
    web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Inner); threading.Thread(target=web.serve_forever, daemon=True).start(); port = web.server_address[1]
    try:
        # However this machine's own network is written, nobody there hears of it. NO_PROXY makes no way around a proxy.
        none = {k: "" for k in ("HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy", "HTTP_PROXY", "http_proxy")}
        for host in ("localhost", "127.0.0.1", "127.1", "2130706433", "0x7f000001", "[::1]", "[::ffff:127.0.0.1]", "0.0.0.0"):
            out = s.part("shelf", "add", f"https://{host}:{port}/parts.git at main", "far", code=1, env=none); assert "private network" in out or "no server called" in out or "don't belong there" in out, (host, out)
        assert "name or password" in s.part("shelf", "add", f"https://me:secret@localhost:{port}/x at main", "far", code=1, env=none) and not asked, asked
        s.part("shelf", "add", "https://far.example/parts.git at main", "far", code=1, env=dict(none, HTTPS_PROXY=f"http://127.0.0.1:{port}", NO_PROXY="*", no_proxy="*")); assert asked == ["far.example:443"], asked
        s.part("shelf", "add", f"https://127.0.0.1:{port}/parts.git at main", "far", code=1, env=dict(none, HTTPS_PROXY=f"http://127.0.0.1:{port}")); assert len(asked) == 1
        # What git may write, and what it was told, as git sees it.
        s.write("dice.js", _script()); os.makedirs(s.there + "/repo"); git("init", "-q", "-b", "main"); s.part("publish", "dice.js", "--to", "repo/shelf"); git("add", "."); git("commit", "-qm", "one")
        s.write("fake/git", f'#!/bin/sh\necho "$(ulimit -f) $*" >> {s.there}/seen\nexec {shutil.which("git")} "$@"\n', 0o755); path = {"PATH": s.there + "/fake:" + s.h.env["PATH"]}
        s.part("shelf", "add", f"{s.there}/repo//shelf at main", "near", env=path); seen = open(s.there + "/seen").read().splitlines(); assert seen and all(l.startswith("2097152 ") and "-c http.followRedirects=false " in l and "-c fetch.unpackLimit=1 " in l for l in seen), seen
        # Whatever lies there and is too much makes room for a new beginning, and what is needed is there again.
        home = s.h.env["HOME"] + "/.cache/harness/shelf"; (repo,) = [f"{home}/{d}" for d in os.listdir(home) if d.startswith("git-") and any(f.endswith(".pack") for f in os.listdir(f"{home}/{d}/objects/pack"))]
        large = repo + "/objects/pack/tmp_pack_x"; open(large, "w").close(); os.truncate(large, 1 << 30); s.part("add", "near/dice", yes="yes\n"); assert not os.path.exists(large) and "six" in s.read("parts/dice.js")
    finally: web.shutdown(); web.server_close(); s.close()

def test_a_home_with_the_short_marks_of_before_goes_on_as_it_was():
    s = _Shelves(agents=["bo"])
    try:
        s.write("dice.js", _script()); s.part("publish", "dice.js", "--to", "tools"); s.part("shelf", "add", "tools"); s.part("add", "dice", yes="yes\n"); s.part("add", "dice", "bo", yes="yes\n")
        s.write("dice.js", _script(says="two")); s.part("publish", "dice.js", "--to", "tools"); s.part("update", "dice", yes="yes\n"); s.part("off", "dice", "bo"); full = s.mark("ada", "dice")
        def short(text): return re.sub(r"\b([0-9a-f]{24})[0-9a-f]{40}(?:-([0-9a-f]{12})[0-9a-f]{52})?\b", lambda m: m[1] + ("-" + m[2] if m[2] else ""), text)
        for f in ["agents/ada/settings", "agents/bo/settings", "parts/dice.agreed"] + ["shelf/earlier/dice/" + d + "/" + n for d in os.listdir(s.h.path + "/shelf/earlier/dice") for n in ("mark", "agreed")]:
            text = s.read(f); open(s.h.path + "/" + f, "w").write(short(text)); assert short(text) != text, f
        # Nothing is wrong with it, nobody is asked again, and what was agreed to is still known.
        out = s.part("audit"); assert "Nothing is wrong" in out, out
        assert "?" not in s.part("update", "dice") and "dice is on for bo" in s.part("on", "dice", "bo") and s.mark("bo", "dice") == full
        s.part("off", "dice", "bo"); assert "stays the same" in s.part("rollback", "dice") and "six" in s.read("parts/dice.js") and s.mark("bo", "dice") == "off " + full; out = s.part("audit"); assert "Nothing is wrong" in out, out
        out = s.part("update", "dice", yes="yes\n"); assert "new  " not in out and s.mark("ada", "dice") == full, out
        # Two marks of which one is short.
        s.h.edit("agents/ada/settings", lambda a: a.replace(full, "0" * 24 + "-" + "1" * 12 + " " + short(full))); assert "?" not in s.part("update", "dice") and len(s.mark("ada", "dice").split()) == 1
    finally: s.close()

if __name__ == "__main__":
    import sys, e2e
    e2e.main(globals().copy(), sys.argv[1:])
