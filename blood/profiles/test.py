#!/usr/bin/env python3
"""python3 profiles/test.py [clean [--arm64]] [NAME ...]: what profiles, archives and the way onto a machine have to hold.

HARNESS_BIN is the folder with the programs, bin/small if it isn't said. `clean` walks the way of somebody with nothing (clean.py)."""
import json, os, pathlib, re, shutil, subprocess, sys, tarfile, tempfile, time
HERE = pathlib.Path(__file__).resolve().parent; ROOT = HERE.parent; BIN = pathlib.Path(os.environ.get("HARNESS_BIN") or ROOT / "bin/small").resolve(); os.environ["HARNESS_BIN"] = str(BIN)
sys.dont_write_bytecode = True; sys.path[:0] = [str(HERE), str(ROOT / "packs")]
import archive, profiles, together
from profiles import Profile, Wrong

def sh(*a, **k): return subprocess.run([str(x) for x in a], capture_output=True, text=True, timeout=k.pop("timeout", 120), **k)

class Home:
    """A home with ada, and a model that is only pretended."""
    def __init__(self):
        self.top = pathlib.Path(tempfile.mkdtemp(prefix="profiles-")); self.at = self.top / "home"; self.env = {**os.environ, "HARNESS_HOME": str(self.at)}
        self.fake = subprocess.Popen([BIN / "fake", "0"], stdout=subprocess.PIPE, text=True); port = self.fake.stdout.readline().strip().rsplit(":", 1)[1]
        out = sh(BIN / "harness", "init", "http://127.0.0.1:" + port, "pretend", env=self.env, input=""); assert out.returncode == 0, out
        repo = self.top / "shop"; repo.mkdir(); (repo / "test_a.py").write_text("import unittest\nclass T(unittest.TestCase):\n    def test_a(self): pass\n")
        for a in (["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "start"]): subprocess.run(["git", "-C", repo, "-c", "user.name=Sam", "-c", "user.email=s@localhost", *a], check=True)
        self.given = [f"repo={repo}", "tests=python3 -m unittest"]
    def settings(self): return (self.at / "agents/ada/settings").read_text()
    def profile(self, *a, input="yes\n" * 60, folder=HERE, path=None):
        env = {**self.env, **({"PATH": path} if path else {})}; return sh(sys.executable, "-B", pathlib.Path(folder) / "profiles.py", *a, env=env, input=input)
    def add(self, name, **k): return self.profile("add", name, "ada", *[g for g in self.given if g.split("=")[0] in Profile(name).asks], **k)
    def files(self): return together.files(self.top)
    def __enter__(self): return self
    def __exit__(self, *_): sh(BIN / "harness", "stop", env=self.env); self.fake.kill(); self.fake.wait(); shutil.rmtree(self.top, ignore_errors=True)

WITH = [n for n in profiles.names() if Profile(n).steps]

def test_a_profile_only_names_what_is_there():
    made = re.search(r"(?m)^PROGRAMS := (.*)$", (ROOT / "Makefile").read_text())[1].split() + ["telegram", "webhook", "sdk", "libharness.so", "harness.h"]
    assert profiles.names() == ["complete", "developer", "embedded", "minimal", "personal", "server"]
    for n in profiles.names():
        p = Profile(n); assert p.about and p.programs and not set(p.programs) - {*made}, (n, set(p.programs) - {*made})
        for t in p.takes: assert list(ROOT.glob(t)), f"{n} takes {t}"
        for s in p.steps:
            assert s["gives"], s
            if "do" not in s: continue
            for c in filter(None, (s["do"], s.get("undo"))):
                script, word = c.split()[:2]; assert re.search(rf"(?m)^ {{4}}{script.rsplit('/', 1)[1]} {word}\b", (ROOT / script).read_text()), f"{n}: {script} has no `{word}`"
                assert any(script.startswith(t + "/") for t in p.takes), f"{n} has {script} to run and doesn't take it"
            # What can be put there without a way back would stay for good.
            assert s.get("undo") or s.get("after"), s
    everything = Profile("complete")
    for n in profiles.names(): assert not set(Profile(n).programs) - set(everything.programs) and not set(Profile(n).takes) - set(everything.takes), n
    assert not Profile("minimal").steps and not Profile("embedded").steps and "harness" not in Profile("embedded").programs

def test_a_mistake_in_a_profile_is_found():
    with tempfile.TemporaryDirectory() as t:
        def wrong(text):
            pathlib.Path(t, "x").write_text(text)
            try: Profile("x", t)
            except Wrong as e: return str(e)
        assert wrong("about a\nprogram harness\n") is None
        assert "x:2" in wrong("about a\nprograms harness\n") and "x:3" in wrong("about a\ndo b\n  give c\n") and "x:1" in wrong("  gives c\n") and "itself" in wrong("with x\n") and "no profile" in wrong("with y\n") and "twice" in wrong("do a\n  gives b\n  gives c\n")

def lines(text): return {l.strip() for l in text.splitlines() if l.strip() and not l.startswith("#")}
def unsaid(before, after, p):
    """Lines that came into the settings and that the profile doesn't name, and the other way round."""
    new = lines(after) - lines(before); says = [a for s in p.steps for a in s.get("adds", []) + ([s["set"].split()[0]] if "set" in s else [])]
    starts = lambda l, a: l.replace(" ", "  ").split()[:len(a.split())] == a.split(); return {l for l in new if not any(starts(l, a) for a in says)}, {a for a in says if not any(starts(l, a) for l in new)}

def test_each_gives_what_it_says_and_goes_without_a_trace():
    for n in WITH:
        with Home() as h:
            start, before = h.files(), h.settings(); out = h.add(n, input="yes\n" * 99); assert out.returncode == 0 and "DIDN'T" not in out.stdout, f"{n}\n{out.stdout[-3000:]}{out.stderr[-2000:]}"
            left = [l for l in out.stdout.splitlines() if "Left out: " in l]; p = Profile(n)
            # A machine without a language server or ffmpeg is told so, and tests nothing about those steps.
            p.steps = [s for s in p.steps if not any(not profiles.there(x[0]) for x in s["needs"])]
            assert len(left) == len(Profile(n).steps) - len(p.steps), (n, left)
            more, less = unsaid(before, h.settings(), p); assert not more and not less, f"{n}: came without being named {more}, and never came {less}"
            check = sh(BIN / "harness", "check", env=h.env); assert check.returncode == 0, (n, check.stdout)
            # The same again gives nothing twice. What leaves no line in the settings is offered again, and does the same.
            silent = sum("do" in s and not s.get("adds") for s in p.steps); was = h.settings(); again = h.add(n, input="yes\n" * 99); assert f"\n{silent} of {len(Profile(n).steps)} are" in again.stdout and h.settings() == was, (n, again.stdout[-1500:])
            out = h.profile("remove", n, "ada"); assert out.returncode == 0, (n, out.stdout, out.stderr)
            end = h.files(); assert end == start, (n, {k for k in {*start, *end} if start.get(k) != end.get(k)})
            assert "nothing to take away" in h.profile("remove", n, "ada").stderr

def test_a_line_that_nobody_named_is_noticed():
    p = Profile("personal"); before = "zone UTC\n"; after = before + "".join(f"{a} x\n" for s in p.steps for a in s.get("adds", [])) + "quiet 1\nunasked_per_day 2\n"
    assert unsaid(before, after, p) == (set(), set()) and unsaid(before, after + "allow bank__pay\n", p)[0] == {"allow bank__pay"}
    p.steps[0]["adds"] = p.steps[0]["adds"][1:]; assert unsaid(before, after, p)[0] == {"part followup x"}

def test_nothing_without_a_yes():
    for n in WITH:
        with Home() as h:
            start = h.files()
            for words in ("", "no\n" * 40, "\n" * 40, "Yes, but\n" * 40): out = h.add(n, input=words); assert out.returncode == 0 and h.files() == start and "you didn't say yes" in out.stdout, (n, words, out.stdout[-800:])
    # A yes to the step isn't one to what the pack asks then.
    with Home() as h:
        start = h.files(); out = h.add("personal", input="yes\nno\nno\nno\n" + "no\n" * 20); assert "part followup" not in h.settings() and "part goals" not in h.settings(), h.settings()
        assert h.profile("remove", "personal", "ada").returncode == 0 and h.files() == start

def test_what_is_missing_stops_nothing_else():
    with Home() as h:
        # A machine with Python and nothing else.
        bare = h.top / "bare"; bare.mkdir(); (bare / "python3").symlink_to(sys.executable); out = h.add("developer", path=str(bare))
        assert out.returncode == 0 and "has no git (git)" in out.stdout and "it builds on `part developer`" in out.stdout and "part children" in h.settings(), out.stdout
        assert "part developer" not in h.settings() and h.profile("remove", "developer", "ada").returncode == 0
        out = h.profile("show", "personal", path=str(bare)); assert out.returncode == 0 and "LACKS   ffmpeg" in out.stdout and "curl" in out.stdout, out.stdout

def test_what_was_there_stays():
    with Home() as h:
        assert sh(sys.executable, ROOT / "packs/learning/setup.py", "add", "ada", env={**h.env, "HARNESS": str(BIN / "harness")}, input="yes\nyes\n").returncode == 0
        with open(h.at / "agents/ada/settings", "a") as f: f.write("quiet 20:00-09:00\n")
        start = h.files(); out = h.add("personal"); assert out.returncode == 0 and "already, and it stays" in out.stdout and h.settings().count("quiet ") == start["agents/ada/settings"][1].decode().count("quiet "), out.stdout
        assert h.profile("remove", "personal", "ada").returncode == 0 and "part learning" in h.settings() and "quiet 20:00-09:00" in h.settings() and h.files() == start

def test_two_profiles_share_a_pack():
    with Home() as h:
        start = h.files(); assert h.add("developer").returncode == 0; both = h.add("server"); assert "already, and it stays" in both.stdout, both.stdout
        assert h.profile("remove", "server", "ada").returncode == 0 and "part jobs" in h.settings() and "part board" not in h.settings()
        assert h.profile("remove", "developer", "ada").returncode == 0 and h.files() == start

def test_wrong_words_say_what_is_right():
    with Home() as h:
        for a, want in ((("show", "big"), "There is no profile `big`"), (("add", "personal", "bob"), "harness new bob"), (("add", "personal", "../ada"), "There is no agent"), (("add", "developer", "ada", "rep=x"), "doesn't ask for rep"), (("remove", "server", "ada"), "never gave")):
            out = h.profile(*a); assert out.returncode == 1 and want in out.stderr, out
        out = h.profile("what"); assert out.returncode == 2 and "profile list" in out.stdout
        # What was typed is one word for the pack, and no shell sees it.
        out = h.profile("add", "developer", "ada", "repo=$(touch x); `touch y`", "tests=x"); assert out.returncode == 1 and "isn't a git repository" in out.stderr and not (HERE / "x").exists() and not os.path.exists("x"), out

def test_commands_on_our_pages_can_be_typed():
    """Whoever copies `packs/x/setup.py …` from a page gets that program, and not `Permission denied`."""
    pages = [f for f in [ROOT / "README.md", *ROOT.glob("docs/*.md"), *ROOT.glob("packs/*/README.md"), *ROOT.glob("checks/*/README.md"), *(HERE / n for n in profiles.names())] if f.is_file() and "final" not in f.name]; seen = set()
    for f in pages:
        for m in re.finditer(r"(?m)(?:^\s*|^do\s+|^later\s+|`)((?:packs|checks)/[\w/]+\.py) ", f.read_text(encoding="utf-8", errors="replace")): seen.add(m[1]); assert os.access(ROOT / m[1], os.X_OK), f"{f}: {m[1]}"
    assert len(seen) > 7, seen


# Archives

def made(top, names=("minimal",), **k):
    out = pathlib.Path(top); a = sh(sys.executable, "-B", k.get("root", ROOT) / "profiles/archive.py", *names, "--bin", k.get("bin", BIN), "--out", out, "--version", k.get("version", "0.1.0")); assert a.returncode == 0, a
    return sorted(out.glob("harness-*.tar.gz"))

def test_the_same_source_makes_the_same_bytes():
    with tempfile.TemporaryDirectory() as t:
        t = pathlib.Path(t); names = profiles.names(); one = made(t / "one", names); assert len(one) == 6
        # From a copy of the source, with other times, another order on the disk, and other rights for others.
        copy = t / "elsewhere"; copy.mkdir()
        for n in reversed(sorted(os.listdir(ROOT))):
            if n in ("profiles", "packs", "checks", "sdk", "docs", "examples", "consumers", "full", "store", "tools", "Makefile", "README.md", "profile"): (shutil.copytree if (ROOT / n).is_dir() else shutil.copyfile)(ROOT / n, copy / n, **({"ignore": shutil.ignore_patterns("*final*", ".blood", "evals"), "copy_function": shutil.copyfile} if (ROOT / n).is_dir() else {}))
        for f in copy.rglob("*"):
            if f.is_file(): f.chmod(0o700 if os.access(ROOT / f.relative_to(copy), os.X_OK) else 0o600)
        two = made(t / "two", names, root=copy); assert [f.read_bytes() for f in one] == [f.read_bytes() for f in two] and (t / "one/SHA256SUMS").read_text() == (t / "two/SHA256SUMS").read_text()
        # And one byte more is seen, or this would say nothing.
        with open(copy / "docs/limits.md", "a") as f: f.write("\n")
        assert made(t / "three", ["minimal"], root=copy)[0].read_bytes() != next(f for f in one if "minimal" in f.name).read_bytes()

def test_what_is_in_an_archive():
    with tempfile.TemporaryDirectory() as t:
        for f in made(t, profiles.names()):
            with tarfile.open(f) as a: files = {m.name.split("/", 1)[1]: m for m in a.getmembers() if m.isfile()}; assert all(m.isfile() or m.isdir() for m in a.getmembers())
            assert not [n for n in files if re.search(r"final|/tests?/|(^|/)test[^/]*\.py$|pretend|__pycache__|\.blood|\.env", n)], f
            assert {"LICENCES.md", "licenses/blood.txt", "licenses/blood-others.md", "licenses/unicode.txt", "install.sh", "FILES", "VERSION", "NEEDS"} <= set(files), f
            assert all(m.mode == (0o755 if m.mode & 0o100 else 0o644) and m.uid == m.gid == 0 and m.mtime == archive.WHEN for m in files.values())
            name = f.name.split("-")[1]; assert {n[4:] for n in files if n.startswith("bin/") and not n.startswith("bin/sdk/")} == set(Profile(name).programs) - {"sdk"}
            assert ("profile" in files) == bool(Profile(name).steps)

class Place:
    """A folder with an archive, and somewhere to put it."""
    def __init__(self): self.top = pathlib.Path(tempfile.mkdtemp(prefix="install-")); self.to = self.top / "sam's folder/harness"; self.home = self.top / "me"; self.home.mkdir(); self.archive = made(self.top / "got")[0]
    def newer(self):
        bin = self.top / "newbin"; shutil.copytree(BIN, bin); b = (bin / "harness").read_bytes(); assert b.count(b"0.1.0") == 1; (bin / "harness").write_bytes(b.replace(b"0.1.0", b"0.1.9")); return made(self.top / "new", bin=bin, version="0.1.9")[0]
    def install(self, archive=None, to=None, **env): return sh("sh", SCRIPT, archive or self.archive, to or self.to, start_new_session=True, env={"PATH": env.pop("PATH", os.environ["PATH"]), "HOME": str(self.home), **env})
    def remove(self):
        # A script that lacks something is put in the place of the one that came with the archive.
        mine = self.to / "install.sh"; new, sums = SCRIPT.read_bytes(), self.to / "FILES"; import hashlib
        if mine.read_bytes() != new: sums.write_text(sums.read_text().replace(hashlib.sha256(mine.read_bytes()).hexdigest(), hashlib.sha256(new).hexdigest())); mine.write_bytes(new)
        return sh("sh", self.to / "install.sh", "--remove", env={"PATH": os.environ["PATH"], "HOME": str(self.home)})
    def there(self): return {str(f.relative_to(self.to)) for f in self.to.rglob("*") if not f.is_dir()} if self.to.exists() else set()
    def __enter__(self): return self
    def __exit__(self, *_): shutil.rmtree(self.top, ignore_errors=True)
SCRIPT = HERE / "install.sh"

def test_in_and_out_again():
    with Place() as p:
        out = p.install(); assert out.returncode == 0 and (p.to / "bin/harness").exists() and "export PATH" in out.stdout, out
        assert sh(p.to / "bin/harness", "--version").stdout == "harness 0.1.0\n" and "Nothing was changed" in p.install().stdout and not list(p.to.glob(".new*"))
        out = p.remove(); assert out.returncode == 0 and not p.to.exists() and not list(p.home.iterdir()), out

def test_a_profile_works_from_its_archive():
    """Nothing of the repository is used here, so a file that is missing in an archive is noticed."""
    for n in WITH:
        with Place() as p, Home() as h:
            got = made(p.top / "more", [n])[0]; out = p.install(got); assert out.returncode == 0 and f"/profile show {n}" in out.stdout, out
            env = {k: v for k, v in h.env.items() if k != "HARNESS_BIN"}; given = [g for g in h.given if g.split("=")[0] in Profile(n).asks]; start = h.files(); go = lambda *a, input="": sh(p.to / a[0], *a[1:], env=env, input=input)
            out = go("profile", "add", n, "ada", *given, input="yes\n" * 99); assert out.returncode == 0 and "DIDN'T" not in out.stdout and str(ROOT) not in h.settings(), (n, out.stdout[-1500:], out.stderr)
            assert str(ROOT) not in (h.at / "servers").read_text().replace("PATH=" + str(BIN), "") if (h.at / "servers").exists() else True, n
            out = go("bin/harness", "check"); assert out.returncode == 0 and "Everything looks right" in out.stdout, (n, out.stdout)
            out = go("bin/harness", "ask", "Are you there?"); assert "Are you there?" in out.stdout, (n, out); assert go("bin/harness", "stop").returncode == 0
            out = go("profile", "remove", n, "ada"); assert out.returncode == 0, out; end = h.files(); own = ("proof", "agents/ada/back", "agents/ada/kept")  # What an agent that lived leaves in its home.
            odd = {k for k in {*start, *end} if start.get(k) != end.get(k) and not k.startswith(own)}; assert not odd, (n, odd)
            # Some packs start it again to tell it.
            go("bin/harness", "stop"); out = p.remove(); assert out.returncode == 0 and not p.to.exists(), (n, out, p.there())

def test_the_embedded_one_needs_nothing_else():
    """With a home written by hand, as docs/embedding.md has it."""
    with Place() as p, Home() as h:
        out = p.install(made(p.top / "more", ["embedded"])[0]); assert out.returncode == 0 and "bin/harness" not in p.there(), out
        page = (ROOT / "docs/embedding.md").read_text(); files, at = {}, None
        for l in re.search(r"```text\n(home/keys/main.*?)```", page, re.S)[1].splitlines():
            if l.startswith("home/"): at, _, l = l.partition(" "); files[at] = ""; l = l.strip()
            else: l = l[32:]
            files[at] += l + "\n"
        port = re.search(r"127\.0\.0\.1:\d+", (h.at / "broker.settings").read_text())[0]; assert len(files) == 5, files
        files["home/keys/main"] = "none\n"; files["home/agents/ada/agent.md"] = "You are Ada.\n"; files["home/agents/ada/settings"] = ""; files["home/broker.settings"] = files["home/broker.settings"].replace("https://api.openai.com", "http://" + port)
        for f, text in files.items(): (p.top / f).parent.mkdir(parents=True, exist_ok=True); (p.top / f).write_text(text); (p.top / f).chmod(0o600)
        broker = subprocess.Popen([p.to / "bin/broker", p.top / "home/broker.settings"], stderr=subprocess.PIPE, text=True); assert "ready" in broker.stderr.readline()
        try: out = sh(sys.executable, "-B", p.to / "examples/embedded/embedded.py", p.top / "home", "ada", "Is anything running out?"); assert out.returncode == 0 and "Is anything running out?" in out.stdout, out
        finally: broker.kill(); broker.wait()

def test_from_nothing_to_a_first_answer_and_out_again():
    assert clean(False) == 0

def test_a_bad_archive_changes_nothing():
    with Place() as p:
        whole = p.archive.read_bytes(); sums = p.archive.parent / "SHA256SUMS"; said = sums.read_text()
        def refused(want, **k): out = p.install(**k); assert out.returncode == 1 and want in out.stderr and not p.to.exists() and sums.exists(), (want, out)
        p.archive.write_bytes(whole[:-100]); refused("isn't what its checksum says"); p.archive.write_bytes(whole)
        sums.write_text(""); refused("no checksum"); sums.write_text(said.replace("harness-minimal", "harness-minimalx")); refused("no checksum")
        # One whose sum fits, and that is wrong inside: another byte, a file too many, and another machine.
        import hashlib, io
        def packed(change):
            with tempfile.TemporaryDirectory() as t:
                with tarfile.open(p.archive) as a: a.extractall(t, filter="data")
                top = next(pathlib.Path(t).iterdir()); change(top); odd = p.top / "got/odd.tar.gz"
                with tarfile.open(odd, "w:gz") as a: a.add(top, top.name)
                sums.write_text(f"{hashlib.sha256(odd.read_bytes()).hexdigest()}  odd.tar.gz\n"); return odd
        def other(top):
            v = (top / "VERSION").read_text().replace("x86_64", "arm64") if "x86_64" in (top / "VERSION").read_text() else (top / "VERSION").read_text().replace("arm64", "x86_64"); (top / "VERSION").write_text(v)
            f = (top / "FILES").read_text().splitlines(); (top / "FILES").write_text("".join((f"{hashlib.sha256(v.encode()).hexdigest()}  VERSION" if l.endswith("  VERSION") else l) + "\n" for l in f))
        refused("isn't what it should be", archive=packed(lambda t: (t / "docs/limits.md").write_text("x"))); refused("isn't in its list", archive=packed(lambda t: (t / "more").write_text("x")))
        refused("There is no file", archive=p.top / "none.tar.gz"); refused("This archive is for", archive=packed(other))
        sums.write_text(said); p.to.mkdir(parents=True); (p.to / "mine").write_text("x"); out = p.install(); assert out.returncode == 1 and "other things in it" in out.stderr and p.there() == {"mine"}, out
        out = p.install(HARNESS_HOME=str(p.top / "empty/home"), to=p.top / "empty"); assert out.returncode == 1 and "Your agents live in" in out.stderr, out

def test_an_update_keeps_what_is_yours():
    with Place() as p:
        assert p.install().returncode == 0; new = p.newer(); gone = p.to / "docs/gone.md"; gone.write_text("x")
        # As if the old build had a file that the new one hasn't.
        import hashlib
        with open(p.to / "FILES", "a") as f: f.write(f"{hashlib.sha256(b'x').hexdigest()}  docs/gone.md\n")
        (p.to / "docs/limits.md").write_text("mine"); (p.to / "note").write_text("also mine"); os.link(p.to / "bin/harness", p.top / "same"); out = p.install(new)
        assert out.returncode == 0 and out.stdout.count("Yours is") == 1 and (p.to / "docs/limits.md.yours").read_text() == "mine" and (p.to / "note").exists() and not gone.exists(), out
        assert sh(p.to / "bin/harness", "--version").stdout == "harness 0.1.9\n"; (p.to / "docs/moving.md").write_text("mine"); out = p.remove()
        assert out.returncode == 0 and p.there() == {"docs/limits.md.yours", "docs/moving.md", "note"} and "Stays, because you changed it" in out.stdout and [x.name for x in p.to.parent.iterdir()] == ["harness"], out

def test_another_profile_over_it():
    with Place() as p, Home() as h:
        assert p.install().returncode == 0; run = lambda *a: sh(p.to / "bin/harness", *a, env=h.env, input=""); small = p.there(); out = run("agent", "list")
        assert out.returncode == 1 and "Install the archive of one that has it" in out.stderr, out
        out = p.install(made(p.top / "more", ["server"])[0]); assert out.returncode == 0 and "Updated: harness-server" in out.stdout and p.there() > small, out
        assert "Install the archive" not in run("agent", "list").stderr; assert p.install().returncode == 0 and p.there() == small
        sh(p.to / "bin/harness", "stop", env=h.env); assert p.remove().returncode == 0

def test_an_update_that_an_older_script_left_half_done_is_finished():
    """That one put file by file into its place, with the new list beside the old one. How the one of today ends in the middle is in test_update.py."""
    with Place() as p, tempfile.TemporaryDirectory() as t:
        new = p.newer(); tarfile.open(new).extractall(t, filter="data"); top = next(pathlib.Path(t).iterdir())
        for archive, want in ((new, "0.1.9"), (p.archive, "0.1.0")):
            assert p.install().returncode == 0; shutil.copy(top / "FILES", p.to / "FILES.new"); os.remove(p.to / "bin/harness"); shutil.copy(top / "bin/harness", p.to / "bin/harness")
            out = p.install(archive); assert out.returncode == 0 and "Yours is" not in out.stdout and "already" not in out.stdout, out; assert sh("sha256sum", "-c", "--status", "FILES", cwd=p.to).returncode == 0 and not (p.to / "FILES.new").exists() and sh(p.to / "bin/harness", "--version").stdout == f"harness {want}\n"
        out = p.remove(); assert out.returncode == 0 and not list(p.home.iterdir()), (out, list(p.home.iterdir()))

def test_it_isnt_taken_from_under_a_running_one():
    with Place() as p:
        assert p.install().returncode == 0; run = subprocess.Popen([p.to / "bin/broker", "child", p.top / "none"], stdin=subprocess.PIPE, stderr=subprocess.DEVNULL); run.wait()
        shutil.copy(BIN / "fake", p.to / "bin/fake"); run = subprocess.Popen([p.to / "bin/fake", "0"], stdout=subprocess.PIPE); run.stdout.readline()
        try: out = p.remove(); assert out.returncode == 1 and "It is running" in out.stderr and (p.to / "bin/harness").exists(), out
        finally: run.kill(); run.wait()
        (p.to / "bin/fake").unlink(); units = p.home / ".config/systemd/user"; units.mkdir(parents=True); (units / "harness.service").write_text(f'ExecStart="{p.to.resolve()}/bin/harness" start\n')
        out = p.remove(); assert out.returncode == 1 and "harness service remove" in out.stderr and (p.to / "bin/harness").exists(), out
        (units / "harness.service").unlink(); assert p.remove().returncode == 0

# What the script does for safety, each cut out once. A test above has to notice.
CUTS = {
    "the sum of the archive": (test_a_bad_archive_changes_nothing, '[ "$(sha256sum < "$archive" | cut -c1-64)" = "$want" ] ||', "true ||"), "that there is one": (test_a_bad_archive_changes_nothing, '[ -n "$want" ] ||', "true ||"),
    "the sums inside": (test_a_bad_archive_changes_nothing, 'sha256sum -c --quiet --strict FILES >/dev/null 2>&1) ||', "true) ||"), "files that aren't in the list": (test_a_bad_archive_changes_nothing, '[ "$(cd "$new" && find .', '[ "" = "" ] || [ "$(cd "$new" && find .'),
    "the kind of machine": (test_a_bad_archive_changes_nothing, '[ "$platform" = "linux-$machine" ] ||', "true ||"), "a folder of somebody else": (test_a_bad_archive_changes_nothing, '[ -z "$(ls -A "$to")" ] ||', "true ||"), "the home": (test_a_bad_archive_changes_nothing, '"$to.swap"/*) no "Your agents', '"$to.swap"/*) : "Your agents'),
    "what you changed": (test_an_update_keeps_what_is_yours, 'cp -pP "$1/$f" "$2/$f.yours"; echo', "echo"), "what you put there": (test_an_update_keeps_what_is_yours, 'else cp -pP "$1/$f" "$2/$f"; fi', "fi"), "what you changed, when it goes": (test_an_update_keeps_what_is_yours, '"*) echo "Stays', 'x"*) echo "Stays'), "what is of the new one already": (test_an_update_that_an_older_script_left_half_done_is_finished, 'ours "$1" "$f" || echo "$f"; done; }', 'echo "$f"; done; }'), "that it runs": (test_it_isnt_taken_from_under_a_running_one, '[ -z "$(running "$to" "$to.last" "$to.swap")" ] || no', "true || no"), "that it is started with the machine": (test_it_isnt_taken_from_under_a_running_one, 'grep -qF "$to/bin/" "$u"', "false"),
    "that it was cut off": (test_an_update_that_an_older_script_left_half_done_is_finished, '[ ! -f "$to/FILES.new" ] && (cd "$to" && sha256sum -c --status FILES 2>/dev/null)', "true"),
}
def test_each_care_is_missed():
    global SCRIPT
    whole, text = SCRIPT, SCRIPT.read_text()
    with tempfile.TemporaryDirectory() as t:
        for name, (look, a, b) in CUTS.items():
            assert text.count(a) == 1, f"{name}: this isn't in install.sh once"; SCRIPT = pathlib.Path(t) / "install.sh"; SCRIPT.write_text(text.replace(a, b))
            try: look()
            except (AssertionError, OSError): continue
            finally: SCRIPT = whole
            raise AssertionError(f"without {name} {look.__name__} doesn't fail")

def clean(arm):
    """The whole way, from the README's first command on. The second build is the first one with another number in it."""
    import clean as walk
    with Place() as p:
        import platform; kind = "arm64" if arm or platform.machine() == "aarch64" else "x86_64"; bins = ROOT / "bin/arm64" if arm else BIN; newbin = p.top / "newbin"; shutil.copytree(bins, newbin); b = (newbin / "harness").read_bytes(); (newbin / "harness").write_bytes(b.replace(b"0.1.0", b"0.1.9"))
        for v, at, bin in (("0.1.0", "a", bins), ("0.1.9", "b", newbin)): out = sh(sys.executable, "-B", HERE / "archive.py", "minimal", "--platform", "linux-" + kind, "--bin", bin, "--version", v, "--out", p.top / at); assert out.returncode == 0, out
        out = subprocess.run([sys.executable, "-B", HERE / "clean.py", p.top / f"a/harness-minimal-0.1.0-linux-{kind}.tar.gz", p.top / f"b/harness-minimal-0.1.9-linux-{kind}.tar.gz", "--fake", bins / "fake", *(["--arm64"] if arm else []), *(["--root", os.environ["CLEAN_ROOT"]] if "CLEAN_ROOT" in os.environ else [])]); return out.returncode

if __name__ == "__main__":
    if sys.argv[1:2] == ["clean"]: sys.exit(clean("--arm64" in sys.argv))
    bad = 0; begin = time.time()
    for name, f in list(globals().items()):
        if not name.startswith("test_") or sys.argv[1:] and not any(a in name for a in sys.argv[1:]): continue
        t = time.time()
        try: f(); print(f"ok    {name}  {time.time() - t:.1f} s", flush=True)
        except AssertionError as e: bad += 1; import traceback; print(f"FAIL  {name}\n      {t if len(t := traceback.format_exc(limit=-1)) < 4000 else t[:2000] + " ... " + t[-2000:]}", flush=True)
    print(f"{'some failed' if bad else 'all passed'}, {time.time() - begin:.0f} s"); sys.exit(bad > 0)
