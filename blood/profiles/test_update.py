#!/usr/bin/env python3
"""python3 profiles/test_update.py [NAME ...]: newer programs in the place of older ones, with agents that live, and back again.

HARNESS_BIN is the folder with the programs, bin/small if it isn't said. The newer version is the same one with another number in it, and
the broken ones have a script in the place of one program. With OLD_BIN, a folder with programs of an earlier version, one test begins with
those. Everything is started without systemd here. container/machine.py does it with a real one."""
import hashlib, importlib.util, os, pathlib, re, shutil, subprocess, sys, tarfile, tempfile, time
HERE = pathlib.Path(__file__).resolve().parent; ROOT = HERE.parent; sys.dont_write_bytecode = True
def beside(name, file): s = importlib.util.spec_from_file_location(name, file); m = importlib.util.module_from_spec(s); sys.modules[name] = m; s.loader.exec_module(m); return m
sys.path.insert(0, str(HERE)); base = beside("profiles_test", HERE / "test.py"); pretend = beside("pretend", ROOT / "full/pretend.py")
BIN, made, sh, SCRIPT = base.BIN, base.made, base.sh, base.SCRIPT
MINIMAL = ("harness", "broker", "chat", "harness-keep", "harness-part")

def archive(top, number, bins=BIN, needs=None, stiff=False, **scripts):
    """An archive with this number, and with a script in the place of some programs. In the script `real` is what was there.
    One that is `stiff` can't let two folders change places in one step."""
    at = top / f"bins-{number}"; at.mkdir(); assert len(number) == 5
    for n in MINIMAL: shutil.copy(bins / n, at / n)
    b = (at / "harness").read_bytes(); assert b.count(b"0.1.0") == 1; (at / "harness").write_bytes(b.replace(b"0.1.0", number.encode()))
    if stiff: b = (at / "harness-keep").read_bytes(); assert b"exchange" in b; (at / "harness-keep").write_bytes(b.replace(b"exchange", b"exchangx"))
    for n, text in scripts.items():
        n = n.replace("_", "-"); real = top / f"real-{number}-{n}"; shutil.copy(at / n, real)
        # What `harness` leaves to the program beside it goes to the one beside the script.
        (at / n).write_text(f"#!/bin/sh\nreal={real}\n" + ('[ "$1" != restart ] || exec "$(dirname "$0")/harness-keep" "$@"\n' if n == "harness" else "") + text + "\n")
    a = made(top / f"got-{number}", bin=at, version=number)[0]; shutil.rmtree(at)
    if SCRIPT != base.SCRIPT: a = changed(top, a, "install.sh", lambda _: SCRIPT.read_text())
    return changed(top, a, "NEEDS", needs) if needs else a
def changed(top, archive, name, how):
    """The same archive with one file changed, and with all sums right."""
    t = top / "unpacked"; tarfile.open(archive).extractall(t, filter="data"); first = next(t.iterdir()); f = first / name; f.write_text(how(f.read_text())); sum_of = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
    l = [x for x in (first / "FILES").read_text().splitlines() if not x.endswith("  " + name)] + [f"{sum_of(f)}  {name}"]; (first / "FILES").write_text("\n".join(l) + "\n")
    with tarfile.open(archive, "w:gz") as a: a.add(first, first.name)
    shutil.rmtree(t); (archive.parent / "SHA256SUMS").write_text(f"{sum_of(archive)}  {archive.name}\n"); return archive

class World:
    """Somebody with an installation, a home in which ada lives, and archives of other versions."""
    def __init__(self, old=BIN):
        self.top = pathlib.Path(tempfile.mkdtemp(prefix="update-")); self.me = self.top / "me"; self.me.mkdir(); self.to = self.me / "harness"; self.last = self.me / "harness.last"; self.swap = self.me / "harness.swap"; self.home = self.me / ".harness"
        self.model = pretend.Provider(lambda a: pretend.say("I heard: " + str(a.messages[-1]["content"])[-200:])); self.env = {"PATH": os.environ["PATH"], "HOME": str(self.me)}; self.one = self.version("0.1.0", bins=old)
        out = self.install(self.one); assert out.returncode == 0, out
    def version(self, number, **k): return archive(self.top, number, **k)
    def install(self, archive, **env): return sh("sh", SCRIPT, archive, self.to, start_new_session=True, env={**self.env, **env})
    def run(self, *a, input="", at=None, **env): return sh((at or self.to) / "bin/harness", *a, input=input, env={**self.env, **env})
    def live(self):
        assert self.run("init", f"http://127.0.0.1:{self.model.port}", "pretend", input="sk-pretend\n").returncode == 0
        out = self.ask("The word is marzipan"); assert "marzipan" in out, out; out = self.run("reminders", "ada", "add", "bread", "2031-05-05 08:00", "Buy bread"); assert out.returncode == 0, out; return self
    def ask(self, words, **k): out = self.run("ask", words, **k); assert out.returncode == 0, out; return out.stdout
    def runs(self):
        """The program that serves the home now, and its number."""
        found = []
        for p in os.listdir("/proc"):
            try: e, c = os.readlink(f"/proc/{p}/exe"), open(f"/proc/{p}/cmdline").read().split("\0")
            except OSError: continue
            if e.startswith(str(self.top)) and e.endswith("/bin/harness") and c[1:2] == ["start"]: found.append((int(p), e))
        return found
    def number(self, at=None): return self.run("--version", at=at).stdout.split()[1]
    def is_whole(self, at=None): at = at or self.to; return (at / "FILES").exists() and sh("sha256sum", "-c", "--status", "FILES", cwd=at).returncode == 0
    def is_well(self, number, last=None):
        """These programs run, everything is remembered, and nothing is left lying around."""
        [(_, exe)] = self.runs(); assert exe == str(self.to / "bin/harness") and self.number() == number and self.is_whole(), (exe, self.number(), number)
        log = self.run("log", "ada", "100000").stdout; assert "marzipan" in log and "Still there?" in self.ask("Still there?"), log; assert "Buy bread" in self.run("reminders", "ada").stdout
        assert not self.swap.exists() and not (self.to / "TRIAL").exists() and not (self.me / "harness.turn").exists() and (self.number(self.last) if self.last.exists() else None) == last, list(self.me.iterdir())
        assert set(p.name for p in self.me.iterdir()) <= {"harness", "harness.last", ".harness"}, list(self.me.iterdir())
    def __enter__(self): return self
    def __exit__(self, *_):
        self.run("stop") if (self.to / "bin/harness").exists() else None
        for p, _ in self.runs(): os.kill(p, 9)
        self.model.close(); shutil.rmtree(self.top, ignore_errors=True)

def test_an_update_keeps_the_last_programs_and_everyone_goes_on():
    with World() as w:
        w.live(); before = w.runs(); out = w.run("update", str(w.version("0.1.9"))); assert out.returncode == 0 and re.search(r"^Updated: harness-minimal 0\.1\.9 .* harness-minimal 0\.1\.0 .*harness\.last", out.stdout, re.M) and "is well" in out.stdout, out
        assert w.runs() != before; w.is_well("0.1.9", last="0.1.0")
        # The same again changes nothing, and nobody is started again.
        now = w.runs(); out = w.run("update", str(w.top / "got-0.1.9")); assert out.returncode == 0 and "already" in out.stdout and w.runs() == now, out
        out = w.run("update", "back"); assert out.returncode == 0 and "Back: harness-minimal 0.1.0" in out.stdout, out; w.is_well("0.1.0", last="0.1.9")
        # And what was said to the newer one is there.
        assert w.run("log", "ada").stdout.count("Still there?") >= 2
        out = w.run("update", "back", at=w.last); assert out.returncode == 0, out; w.is_well("0.1.9", last="0.1.0")
        # A third version takes the place of the first.
        assert w.install(w.version("0.2.0")).returncode == 0; w.is_well("0.2.0", last="0.1.9"); assert w.run("stop").returncode == 0; out = sh("sh", w.to / "install.sh", "--remove", env=w.env); assert out.returncode == 0 and [p.name for p in w.me.iterdir()] == [".harness"], out

def test_from_an_earlier_version():
    """One that knows nothing of all this."""
    if "OLD_BIN" not in os.environ: print("      without OLD_BIN there is no earlier one to begin with", end=" "); return
    with World(pathlib.Path(os.environ["OLD_BIN"])) as w:
        w.live(); out = w.install(w.version("0.1.9")); assert out.returncode == 0, out; w.is_well("0.1.9", last="0.1.0"); out = w.run("update", "back"); assert out.returncode == 0, out; w.is_well("0.1.0", last="0.1.9")
        assert w.run("update", "back").returncode == 2; out = w.run("update", "back", at=w.last); assert out.returncode == 0, out; w.is_well("0.1.9", last="0.1.0")

BROKEN = {
    "it doesn't start": dict(harness='[ "$1" != start ] || { echo "nobody knows why" >&2; exit 1; }; exec "$real" "$@"'),
    "it hangs and never answers": dict(harness='[ "$1" != start ] || exec sleep 1000; exec "$real" "$@"'),
    "its broker ends after a moment": dict(broker='exec timeout -s KILL 1 "$real" "$@"'),
}
def test_one_that_doesnt_work_is_taken_back():
    with World() as w:
        w.live()
        assert w.install(w.version("0.1.5")).returncode == 0; w.is_well("0.1.5", last="0.1.0")
        for i, (why, script) in enumerate(BROKEN.items()):
            out = w.install(w.version(f"0.3.{i}", **script), HARNESS_TRIAL="4"); assert out.returncode == 1 and "The programs of before are back: harness-minimal 0.1.5" in out.stderr and "isn't well with harness-minimal 0.3" in out.stderr, (why, out)
            # Also the ones from before those are still there.
            w.is_well("0.1.5", last="0.1.0")
        assert "nobody knows why" in w.install(next((w.top / "got-0.3.0").glob("*.gz")), HARNESS_TRIAL="2").stderr

def test_one_that_cant_read_what_is_there_never_gets_to_its_place():
    with World() as w:
        w.live(); before = w.runs(); start = {f: f.read_bytes() for f in w.home.rglob("*") if f.is_file() and "store" not in f.parts}
        says = lambda what: '[ "$1" != health ] || { echo \'{"health":"critical","at":1,"checks":[{"check":"%s","level":"critical","what":"because of a test"}]}\'; exit 2; }; exec "$real" "$@"' % what
        for i, what in enumerate(("store", "settings")):
            out = w.install(w.version(f"0.4.{i}", harness_keep=says(what))); assert out.returncode == 1 and "because of a test" in out.stderr and "Nothing was changed" in out.stderr and w.runs() == before, out; w.is_well("0.1.0")
        out = w.install(w.version("0.4.3", harness_keep='[ "$1" != health ] || kill -11 $$; exec "$real" "$@"')); assert out.returncode == 1 and w.runs() == before, out; w.is_well("0.1.0")
        assert {f: f.read_bytes() for f in start} == start
        # What was wrong before is no reason to refuse the newer one.
        with open(w.home / "agents/ada/settings", "a") as f: f.write("nosuchthing 1\n")
        assert "nosuchthing" in w.run("health").stdout; out = w.install(w.version("0.4.4")); assert out.returncode == 0, out

def test_going_back_is_refused_where_the_older_ones_cant_read_it():
    with World() as w:
        w.live(); assert w.install(w.version("0.1.9")).returncode == 0; before = w.runs(); f = w.home / "store/format"; assert f.read_text() == "1\n"; f.write_text("2\n")
        # As the newer one would have it. It runs already, so it doesn't look at that again.
        out = w.run("update", "back"); assert out.returncode == 1 and "from a newer version. It is of format 2" in out.stderr and "Nothing was changed" in out.stderr and w.runs() == before and w.number() == "0.1.9", out
        # Nobody who can't read it starts there either, and it stays as it is.
        w.run("stop"); logs = {p: p.read_bytes() for p in (w.home / "store").iterdir()}; out = w.run("up"); assert out.returncode == 1 and "newer version" in out.stderr and {p: p.read_bytes() for p in (w.home / "store").iterdir()} == logs, out
        f.write_text("1\n"); out = w.run("update", "back"); assert out.returncode == 0 and "is well" not in out.stdout and not w.runs(), out; w.run("up"); w.is_well("0.1.0", last="0.1.9")

def test_a_newer_kind_of_store_gets_a_backup_first_and_the_way_back_is_that():
    with World() as w:
        w.live(); newer = lambda text: re.sub(r"(?m)^store \d+$", "store 2", text)
        # It writes the store in its way, hears something, and then breaks.
        out = w.install(w.version("0.5.0", needs=newer, harness='[ "$1" != start ] || { echo 2 > "$HARNESS_HOME/store/format"; exit 1; }; exec "$real" "$@"'), HARNESS_TRIAL="2")
        assert out.returncode == 1 and "is as it was" in out.stdout.replace("so it is as it was", "is as it was") and "The programs of before are back" in out.stderr, out
        [(_, exe)] = w.runs(); assert exe == str(w.to / "bin/harness") and "marzipan" in w.run("log", "ada").stdout and "Buy bread" in w.run("reminders", "ada").stdout and "again" in w.ask("again"), out
        aside = [p for p in w.me.iterdir() if (p / "store/format").exists() and (p / "store/format").read_text() == "2\n"]; assert len(aside) == 1, list(w.me.iterdir())
        # The backup has the keys in it. It is in the home that was put aside, which was said, and nowhere else.
        assert [str(p) for p in w.me.rglob("*.tar")] == [str(aside[0] / "before-0.5.0.tar")] and str(aside[0]) in out.stdout, list(w.me.rglob("*.tar"))

def test_a_backup_that_cant_be_put_back_is_said_and_not_lost():
    """As on a full disk. Nobody runs then, and what was heard is in two places that are named."""
    with World() as w:
        w.live(); a = w.version("0.5.0", needs=lambda text: re.sub(r"(?m)^store \d+$", "store 2", text), harness='[ "$1" != start ] || { echo 2 > "$HARNESS_HOME/store/format"; exit 1; }; exec "$real" "$@"')
        full = w.top / "full"; full.mkdir(); (full / "cp").write_text(f'#!/bin/sh\ncase "$*" in *.tar) echo "cp: No space left on device" >&2; exit 1 ;; esac\nexec {shutil.which("cp")} "$@"\n'); (full / "cp").chmod(0o755)
        out = w.install(a, HARNESS_TRIAL="2", PATH=f"{full}:{w.env['PATH']}"); said = out.stdout + out.stderr
        assert out.returncode == 1 and "The programs of before are back" in said and "couldn't be put back" in said and str(w.home / "before-0.5.0.tar") in said.split("couldn't be put back")[1] and "it is as it was before the update" not in said, out
        assert w.number() == "0.1.0" and (w.home / "before-0.5.0.tar").exists() and not (w.to / "TRIAL").exists() and not w.swap.exists(), list(w.me.iterdir())
        # As it says.
        shutil.copy(w.home / "before-0.5.0.tar", w.top / "b.tar"); assert w.run("restore", str(w.top / "b.tar"), "--replace").returncode == 0; w.run("up"); assert "marzipan" in w.run("log", "ada", "100000").stdout

def test_two_homes_go_together_and_come_back_together():
    with World() as w:
        w.live(); other = {"HARNESS_HOME": str(w.me / ".other")}; assert w.run("init", f"http://127.0.0.1:{w.model.port}", "pretend", input="sk-pretend\n", **other).returncode == 0; w.ask("The word is nougat", **other)
        here = lambda: sorted({open(f"/proc/{p}/environ").read().split("HARNESS_HOME=")[1].split("\0")[0] for p, e in w.runs() if e == str(w.to / "bin/harness")}); both = [str(w.me / ".harness"), str(w.me / ".other")]; w.run("restart", HARNESS_HOME=both[0]); assert here() == both, here()
        out = w.install(w.version("0.1.9")); assert out.returncode == 0 and out.stdout.count("is well") == 2 and here() == both and w.number() == "0.1.9", out
        # One of them doesn't start with the next version, so none of them gets it.
        out = w.install(w.version("0.3.9", harness='case "$1 $HARNESS_HOME" in "start "*other) exit 1 ;; esac; exec "$real" "$@"'), HARNESS_TRIAL="3"); assert out.returncode == 1 and "The programs of before are back: harness-minimal 0.1.9" in out.stderr and here() == both and w.number() == "0.1.9", out
        assert "marzipan" in w.run("log", "ada").stdout and "nougat" in w.run("log", "ada", **other).stdout; w.run("stop", **other)

def test_the_way_back_by_hand_from_a_newer_kind_of_store_is_as_the_page_says():
    with World() as w:
        w.live(); out = w.install(w.version("0.1.9", needs=lambda text: re.sub(r"(?m)^store \d+$", "store 2", text))); assert out.returncode == 0 and (w.home / "before-0.1.9.tar").exists() and "with the keys" in out.stdout, out
        w.ask("Later"); (w.home / "store/format").write_text("2\n"); out = w.run("update", "back"); assert out.returncode == 1 and "docs/install.md" in out.stderr and w.number() == "0.1.9", out
        page = (ROOT / "docs/install.md").read_text(); part = page[page.index("### And back"):]; lines = re.search(r"```sh\n(.*?)```", part, re.S)[1].replace("VERSION", "0.1.9")
        out = sh("bash", "-ec", lines, cwd=w.me, env={**w.env, "PATH": f"{w.to}/bin:{w.env['PATH']}"}); assert out.returncode == 0 and w.number() == "0.1.0", out; w.run("up"); log = w.run("log", "ada", "100000").stdout; assert "marzipan" in log and "Later" not in log and "Later" in w.ask("Later") and "Buy bread" in w.run("reminders", "ada").stdout, log
        assert (w.me / "newer-home/store/format").read_text() == "2\n"

def test_what_is_yours_comes_along_both_ways():
    with World() as w:
        (w.to / "docs/limits.md").write_text("mine"); (w.to / "notes").mkdir(); (w.to / "notes/a b").write_text("also mine"); (w.to / "bin/more").symlink_to("harness")
        out = w.install(w.version("0.1.9")); assert out.returncode == 0 and out.stdout.count("Yours is") == 1, out
        yours = lambda at: ((at / "docs/limits.md.yours").read_text() if (at / "docs/limits.md.yours").exists() else (at / "docs/limits.md").read_text(), (at / "notes/a b").read_text(), os.readlink(at / "bin/more")); assert yours(w.to) == yours(w.last) == ("mine", "also mine", "harness")
        (w.to / "notes/a b").write_text("newer"); out = w.run("update", "back"); assert out.returncode == 0 and yours(w.to) == ("mine", "newer", "harness"), (out, yours(w.to))

def test_folders_of_somebody_else_stay():
    with World() as w:
        new = w.version("0.1.9")
        for f in (w.swap, w.last):
            f.mkdir(); (f / "mine").write_text("x"); out = w.install(new); assert out.returncode == 1 and "isn't from here" in out.stderr and (f / "mine").read_text() == "x" and w.number() == "0.1.0", out
            assert sh("sh", w.to / "install.sh", "--back", env=w.env).returncode == 1 and (f / "mine").exists(); shutil.rmtree(f)
        assert w.run("update", "back").returncode == 1 and w.run("update").returncode == 2 and w.run("update", "none").returncode == 1 and w.number() == "0.1.0"
        # A folder with two of them leaves the choice to you.
        shutil.copy(w.one, new.parent); out = w.run("update", str(new.parent)); assert out.returncode == 1 and "several" in out.stderr, out
        # One that is unpacked already.
        t = w.top / "open"; t.mkdir(); sh("tar", "xzf", new, "-C", t); out = w.run("update", str(next(t.iterdir()))); assert out.returncode == 0 and w.number() == "0.1.9", out

STEPS = ("mv", "rm", "mkdir", "cp", "tar", "sync", "ls", "find", "rmdir", "sed", "sha256sum", "sleep", "cat", "cut", "date", "mktemp")
def steps(w, die=0, name="steps"):
    """A PATH on which each of these counts as a step, and with `die` everything ends right before that one."""
    at = w.top / name; shutil.rmtree(at, ignore_errors=True); at.mkdir()
    for t in STEPS:
        do = f'exec {shutil.which(t)} "$@"' if t != "sleep" else f"exec {shutil.which('sleep')} 0.2"
        (at / t).write_text(f"#!/bin/sh\nn=$( (flock 8; n=$(($({shutil.which('cat')} {at}/n 2>/dev/null || echo 0) + 1)); echo $n > {at}/n; echo \"$n {t} $*\" >> {at}/said; echo $n) 8> {at}/lock)\n[ $n != {die} ] || kill -9 0\n{do}\n"); (at / t).chmod(0o755)
    return f"{at}:{os.environ['PATH']}"

def killed_everywhere(w, there, back, every):
    """Goes there with an end at each step, looks what is left, goes on, and takes the way back in one go."""
    out = there(PATH=steps(w)); assert out.returncode == 0, out; count = int((w.top / "steps/n").read_text()); said = (w.top / "steps/said").read_text().splitlines(); assert back().returncode == 0
    # What changes something is always stopped before and after. Of what only looks, one in so many.
    acts = {i for i, l in enumerate(said, 1) if l.split()[1] in ("mv", "rm", "mkdir", "cp", "tar", "sync", "find", "rmdir")}; pick = sorted(i for i in range(1, count + 1) if i in acts or i - 1 in acts or i % every == 0); none = 0
    for i in pick:
        out = there(PATH=steps(w, i)); assert out.returncode != 0, (i, said[i - 1], out)
        # There is always one whole set at its place, and it runs here.
        assert w.is_whole() and w.number() in ("0.1.0", "0.1.9"), (i, said[i - 1]); none += not w.runs()
        # It is done when that was said and nothing is left on trial. Then to type it again is another thing to ask for.
        if (w.to / "TRIAL").exists() or not re.search("^(Back|Updated): ", out.stdout, re.M): out = there(); assert out.returncode == 0, (i, said[i - 1], out)
        yield i, said[i - 1]; out = back(); assert out.returncode == 0, (i, said[i - 1], out)
    print(f"      {len(pick)} of {count} steps, and after {none} of them nobody ran until the next command", end=" ")

def test_killed_at_every_step_of_an_update_there_is_a_whole_set_and_it_goes_on():
    with World() as w:
        w.live(); new = w.version("0.1.9"); fast = steps(w, name="fast")
        for i, l in killed_everywhere(w, lambda PATH=None: w.install(new, **({"PATH": PATH} if PATH else {"PATH": fast})), lambda: w.run("update", "back", PATH=fast), int(os.environ.get("EVERY", 25))):
            try: w.is_well("0.1.9", last="0.1.0")
            except AssertionError: raise AssertionError(f"after an end before step {i}: {l}")

def test_killed_at_every_step_of_going_back():
    with World() as w:
        w.live(); new = w.version("0.1.9"); fast = steps(w, name="fast"); assert w.install(new).returncode == 0
        for i, l in killed_everywhere(w, lambda PATH=fast: sh("sh", w.to / "install.sh", "--back", start_new_session=True, env={**w.env, "PATH": PATH}), lambda: w.run("update", "back", PATH=fast), int(os.environ.get("EVERY", 25))):
            try: w.is_well("0.1.0", last="0.1.9")
            except AssertionError: raise AssertionError(f"after an end before step {i}: {l}")

def test_where_folders_cant_change_places_an_end_in_the_middle_is_mended():
    """As on a file system that doesn't know that step. Then there is an instant with nothing at the old name."""
    with World() as w:
        w.live(); fast = steps(w, name="fast"); w.install(w.version("0.1.4", stiff=True)); new = w.version("0.1.9", stiff=True); out = w.install(new, PATH=steps(w)); assert out.returncode == 0, out; w.is_well("0.1.9", last="0.1.4"); assert w.run("update", "back").returncode == 0; none = 0
        # Around that instant, and once with each of the ways to go on.
        moves = [i for i, l in enumerate((w.top / "steps/said").read_text().splitlines(), 1) if l.split()[1] == "mv"]; assert len(moves) >= 2, moves
        for i in moves:
            for how in ("back", "again"):
                assert w.install(new, PATH=steps(w, i)).returncode != 0; gone = not w.to.exists(); none += gone; assert gone or w.is_whole()
                if how == "again": out = w.install(new); assert out.returncode == 0, out; w.is_well("0.1.9", last="0.1.4"); assert w.run("update", "back").returncode == 0
                else:
                    out = sh("sh", (w.me / "harness.turn" if gone else w.to) / "install.sh", "--back", env=w.env)
                    # Never further than to the ones that the update was to replace.
                    assert out.returncode == 0 and w.number() == "0.1.4", (i, out)
        assert none, "it never came to that instant"

def test_killed_at_any_moment_also_while_nobody_runs():
    """Between two steps are the programs themselves, and in the middle of `harness restart` nobody runs. So here it is the time that counts."""
    with World() as w:
        w.live(); new = w.version("0.1.9"); began = time.time(); assert w.install(new).returncode == 0; long = time.time() - began; assert w.run("update", "back").returncode == 0; none = 0; moments = int(os.environ.get("MOMENTS", 12))
        for i in range(moments):
            p = subprocess.Popen(["sh", SCRIPT, new, w.to], env=w.env, start_new_session=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); after = long * (i + .5) / moments; time.sleep(after)
            try: os.killpg(p.pid, 9)
            except ProcessLookupError: pass
            p.wait(); assert w.is_whole() and w.number() in ("0.1.0", "0.1.9"), after; none += not w.runs(); out = w.install(new); assert out.returncode == 0, (after, out)
            # Whoever was stopped when the end came is started by whoever types something next, as after every end of the harness.
            w.is_well("0.1.9", last="0.1.0"); out = w.run("update", "back"); assert out.returncode == 0, (after, out)
        print(f"      after {none} of {moments} nobody ran until the next command", end=" ")

# What the script does for safety, each cut out once. A test above has to notice.
CUTS = {
    "the look before": (test_one_that_cant_read_what_is_there_never_gets_to_its_place, '[ -z "$w" ] || refuse', "true || refuse"),
    "the format of the store": (test_going_back_is_refused_where_the_older_ones_cant_read_it, '-le "$(kind_of "$other")" ] ||', '-le 99 ] ||'),
    "the backup": (test_a_newer_kind_of_store_gets_a_backup_first_and_the_way_back_is_that, 'echo "backup $b" >> "$t"; ', ""),
    "that it is well": (test_one_that_doesnt_work_is_taken_back, 'if well "$t"; then ran=', "if true; then ran="),
    "that it still is a moment later": (test_one_that_doesnt_work_is_taken_back, 'sleep 3; w=$(unwell "$1"); ', ""),
    "a folder of somebody else": (test_folders_of_somebody_else_stay, '[ ! -e "$to.last" ] || is_set "$to.last" ||', "true ||"),
    "that they change places in one step": (test_killed_at_every_step_of_an_update_there_is_a_whole_set_and_it_goes_on, 'for k in "$1" "$to"; do', "for k in; do"),
    "going on after an end": (test_killed_at_every_step_of_an_update_there_is_a_whole_set_and_it_goes_on, 'if [ -d "$to/TRIAL" ]; then echo', "if false; then echo"),
    "that going back was all": (test_killed_at_every_step_of_going_back, "case $went in last|undone)", "case x in last|undone)"),
}
def test_each_care_is_missed():
    global SCRIPT
    text = base.SCRIPT.read_text()
    with tempfile.TemporaryDirectory() as t:
        for name, (look, a, b) in CUTS.items():
            assert text.count(a) == 1, f"{name}: this isn't in install.sh once"; SCRIPT = pathlib.Path(t) / "install.sh"; SCRIPT.write_text(text.replace(a, b))
            try: look()
            except (AssertionError, ValueError): continue
            finally: SCRIPT = base.SCRIPT
            raise AssertionError(f"without {name} {look.__name__} doesn't fail")

if __name__ == "__main__":
    bad = 0; begin = time.time()
    for name, f in list(globals().items()):
        if not name.startswith("test_") or sys.argv[1:] and not any(a in name for a in sys.argv[1:]): continue
        t = time.time()
        try: f(); print(f"ok    {name}  {time.time() - t:.1f} s", flush=True)
        except AssertionError: bad += 1; import traceback; print(f"FAIL  {name}\n      {traceback.format_exc()[-5000:]}", flush=True)
    print(f"{'some failed' if bad else 'all passed'}, {time.time() - begin:.0f} s"); sys.exit(bad > 0)
