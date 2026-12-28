#!/usr/bin/env python3
"""The check for agents that are defined in Git says yes to good ones, and each no for its own reason: test.py [WORDS]

Real programs, real repositories and a real sandbox. Where the harness itself would have to be wrong for a no, a program in its place is."""
import json, os, pathlib, re, shutil, subprocess, sys, tempfile, traceback
HERE = pathlib.Path(__file__).resolve().parent; BLOOD = HERE.parent.parent
os.environ.setdefault("HARNESS_BIN", str(BLOOD / "bin/small")); sys.dont_write_bytecode = True; sys.path.insert(0, str(BLOOD / "full"))
from pretend import BIN, Home, call, say
WHO = {"GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_AUTHOR_NAME": "x", "GIT_AUTHOR_EMAIL": "x@example.com", "GIT_COMMITTER_NAME": "x", "GIT_COMMITTER_EMAIL": "x@example.com"}

class Repo:
    """A repository with the examples, and a folder for what is made while it is looked at."""
    def __init__(self, only=("news",)):
        self.top = pathlib.Path(tempfile.mkdtemp(prefix="harness-test-")); self.at = self.top / "repo"; self.tmp = self.top / "tmp"; self.tmp.mkdir(); self.only = only
        shutil.copytree(BLOOD / "examples/agents", self.at); self.git("init", "-q", "-b", "main"); self.first = self.commit(); self.programs = BIN
    def __enter__(self): return self
    def __exit__(self, *_): shutil.rmtree(self.top)
    def git(self, *a, at=None): return subprocess.run(["git", "-C", str(at or self.at), *a], stdin=subprocess.DEVNULL, env={**os.environ, **WHO}, check=True, capture_output=True, text=True).stdout.strip()
    def commit(self): self.git("add", "-A"); self.git("commit", "-q", "-m", "x"); return self.git("rev-parse", "HEAD")
    def edit(self, path, old, new): p = self.at / path; t = p.read_text(); assert old in t, (path, old); p.write_text(t.replace(old, new, 1))
    def yes(self, *lines): (self.at / "agents.yes").open("a").write("".join(l + "\n" for l in lines))
    def check(self, *args, against="", ends=0, only=None):
        """What it said. Whatever that is, it leaves nothing behind, in the repository, in the folder for such things, or at home."""
        env = {**os.environ, "TMPDIR": str(self.tmp), "HOME": str(self.top / "home"), "HARNESS_HOME": str(self.top / "home/.harness")}; was = self.git("status", "--porcelain", "--ignored")
        r = subprocess.run([sys.executable, str(HERE / ".agents.py"), str(self.at), "--against", against or self.first, "--harness", str(self.programs), *(x for o in (self.only if only is None else only) for x in ("--only", o)), *args], env=env, cwd=self.top, capture_output=True, text=True, timeout=300)
        said = r.stdout + r.stderr; assert r.returncode == ends, (r.returncode, said)
        assert not list(self.tmp.iterdir()) and not (self.top / "home").exists() and self.git("status", "--porcelain", "--ignored") == was, "something is left"
        return said
    def lying(self, code):
        """From now on `harness-agent` is a program that does something wrong. It has the real one as `real`."""
        self.programs = self.top / "programs"; self.programs.mkdir(exist_ok=True); p = self.programs / "harness-agent"
        p.write_text(f"#!{sys.executable}\nimport json, os, pathlib, re, subprocess, sys\nargs = sys.argv[1:]; home = pathlib.Path(os.environ['HARNESS_HOME'])\n"
            f"def real(*a, show=True):\n    r = subprocess.run([{str(pathlib.Path(BIN) / 'harness-agent')!r}, *a], capture_output=True, text=True)\n    if show: sys.stdout.write(r.stdout); sys.stderr.write(r.stderr)\n    return r\n{code}\nsys.exit(real(*args).returncode)\n"); p.chmod(0o755)

def no(said, why): assert "Doesn't hold: " in said and why in said, said

# A yes

def test_good_ones_are_a_yes():
    with Repo(only=()) as r:
        said = r.check(); assert "no" not in re.findall(r"^\w+", said) and "(notes.md, coder, news, shared/careful)" in said and "Doesn't" not in said and "Ran 27 tests" in said, said

def test_with_a_harness_that_runs_each_keeps_its_life():
    """The disposable deployment: a fresh home, a harness that runs in it, a model that is pretend, and all of it gone afterwards."""
    with Repo(only=()) as r:
        said = r.check("--live"); assert "Holds: each of them wakes in a harness that runs" in said, said
        left = subprocess.run(["pgrep", "-af", str(r.tmp)], capture_output=True, text=True).stdout; assert not left, left

def test_what_comes_from_another_repository_needs_no_network_the_second_time():
    with Repo(only=("own",)) as r:
        locked(r); (r.top / "yes").touch(); assert "Doesn't" not in (said := r.check("--yes", str(r.top / "yes"), ends=1)).split("Doesn't hold: they may do")[0] and "an install without a network gives the same (own)" in said, said

def locked(r):
    other = r.top / "other"; shutil.copytree(r.at / "shared", other); r.git("init", "-q", "-b", "main", at=other); r.git("add", "-A", at=other); r.git("commit", "-q", "-m", "x", at=other)
    (r.at / "own").mkdir(); (r.at / "own/agent.md").write_text(f"---\nformat 1\nname own\nbase file://{other}//careful at main\npart shelf file://{other}//parts/shelf.js at main\n---\nHi.\n")
    subprocess.run([str(pathlib.Path(BIN) / "harness-agent"), "lock", str(r.at / "own")], env={**os.environ, **WHO, "HARNESS_HOME": str(r.top / "h"), "HOME": str(r.top)}, check=True, capture_output=True); r.commit()

# What they may do

def test_what_an_agent_may_do_more_needs_a_yes_for_exactly_that():
    with Repo() as r:
        r.edit("news/agent.md", "daily_limit 2", "daily_limit 40\nrun python3")
        said = r.check(ends=1); no(said, "    news: run python3\n"); assert "    news: daily_limit 40\n" in said and "part shelf" not in said, said
        r.yes("news: run python3   # for the new tests"); said = r.check(ends=1); assert "run python3" not in said and "    news: daily_limit 40\n" in said, said
        # Nearly the same is not the same.
        r.yes("news: daily_limit 400"); no(r.check(ends=1), "    news: daily_limit 40\n")
        r.edit("agents.yes", "400", "40"); assert "2 new things they may do, each with a yes" in r.check()
        # The harness takes this one too, and nobody could say if it is more.
        r.edit("news/agent.md", "daily_limit 40", "daily_limit +4"); no(r.check(ends=1), "`daily_limit +4` can't be compared")

def test_a_yes_from_before_doesnt_count_again():
    with Repo() as r:
        r.edit("news/agent.md", "daily_limit 2", "daily_limit 2\nrun python3"); r.yes("news: run python3"); had = r.commit(); r.check()
        r.edit("news/agent.md", "\nrun python3", ""); without = r.commit(); r.check(against=had)
        r.edit("news/agent.md", "daily_limit 2", "daily_limit 2\nrun python3"); no(r.check(against=without, ends=1), "    news: run python3\n")
        # Said again it is a new one, and what is behind the # is a part of it.
        r.yes("news: run python3   # again, for the charts"); assert "1 new thing they may do" in r.check(against=without)

def test_a_yes_to_what_nobody_asks_for_is_none():
    with Repo() as r: r.yes("news: run bash"); no(r.check(ends=1), "agents.yes says yes to what nobody asks for")

def test_a_yes_behind_a_link_is_none_and_isnt_printed():
    with Repo() as r:
        (r.top / "letter").write_text("news: run python3\nPRIVATE\n"); os.symlink(r.top / "letter", r.at / "agents.yes"); r.edit("news/agent.md", "daily_limit 2", "daily_limit 2\nrun python3")
        said = r.check(ends=1); no(said, "    news: run python3\n"); assert "PRIVATE" not in said, said
        r.edit("news/agent.md", "\nrun python3", ""); assert "PRIVATE" not in r.check()

def test_less_needs_no_yes():
    with Repo() as r: r.edit("news/agent.md", "daily_limit 2", "daily_limit 1"); shutil.rmtree(r.at / "coder"); r.check()

def test_what_was_forbidden_and_no_longer_is_needs_a_yes():
    with Repo() as r:
        r.edit("shared/careful/agent.md", "forbid delete anything that you didn't make\n", ""); no(r.check(ends=1), "    news: no longer forbid delete anything that you didn't make\n")
        r.edit("news/agent.md", "daily_limit 2\n", ""); assert "    news: no longer daily_limit 2\n" in r.check(ends=1)

def test_what_the_base_of_two_may_do_is_asked_for_each():
    with Repo(only=("news", "coder")) as r:
        r.edit("shared/careful/agent.md", "ask contact_outside", "ask contact_outside\nrun make"); said = r.check(ends=1); no(said, "    news: run make\n"); assert "    coder: run make\n" in said, said

def test_a_new_agent_has_a_yes_for_all_it_asks_for():
    with Repo(only=("second",)) as r:
        (r.at / "second").mkdir(); (r.at / "second/agent.md").write_text("---\nformat 1\nname second\nsend_files yes\n---\nHi.\n"); no(r.check(ends=1), "    second: send_files yes\n"); r.yes("second: send_files yes"); r.check()

def test_one_that_moved_is_still_the_same():
    with Repo(only=("letters",)) as r: r.git("mv", "news", "letters"); r.check()

RIGHTS = "send_files yes"

def test_the_id_of_another_gives_nobody_what_that_one_may_do():
    """An id can be copied by whoever can read it. So only one that has really moved is known by it."""
    line = lambda r, path: next(l for l in (r.at / path / "agent.md").read_text().splitlines() if l.startswith("id "))
    for who in ("news", "evil"):
        with Repo(only=("coder",)) as r:
            r.edit("coder/agent.md", "run python3", "run python3\n" + RIGHTS); r.yes(f"coder: {RIGHTS}"); r.check(); had = r.commit(); at = r.at / who / "agent.md"
            if who == "news": r.edit("news/agent.md", line(r, "news"), line(r, "coder") + "\n" + RIGHTS)
            else: at.parent.mkdir(); at.write_text(f"---\nformat 1\n{line(r, 'coder')}\nname evil\n{RIGHTS}\n---\nHi.\n")
            no(r.check(against=had, only=(who,), ends=1), f"    {who}: {RIGHTS}\n"); r.check(against=had)
    # Nor if the two change places.
    with Repo(only=("coder",)) as r:
        r.edit("coder/agent.md", "run python3", "run python3\n" + RIGHTS); had = r.commit(); one, two = line(r, "news"), line(r, "coder")
        r.edit("news/agent.md", one, two + "\n" + RIGHTS); r.edit("coder/agent.md", two, one); no(r.check(against=had, only=("news",), ends=1), f"    news: {RIGHTS}\n")

def test_a_head_that_is_written_in_another_way_is_read_as_the_harness_reads_it():
    """Each of these is a definition for the harness, whatever a simpler look makes of it."""
    for top in ("---\n# x\nformat 1\n", "---\n\nformat 1\n", "--- \nformat 1\n", "---\n format 1\n", "---\r\nformat 1\r\n"):
        with Repo(only=()) as r:
            (r.at / "words.md").write_bytes((top + RIGHTS + "\n---\nHi.\n").encode()); said = r.check(ends=1); no(said, f"    words.md: {RIGHTS}\n")
    with Repo(only=("evil",)) as r:
        # An id that only one of the two sees.
        text = (r.at / "coder/agent.md").read_text(); own = re.search("^id .*$", text, re.M)[0]; r.git("rm", "-qr", "coder"); (r.at / "evil").mkdir()
        (r.at / "evil/agent.md").write_text(f"---\nformat 1\nname evil\nrun python3\n --- \nHi.\n{own}\n---\n"); no(r.check(ends=1), "    evil: run python3\n")

def test_a_link_in_the_place_of_an_agent_hides_nothing():
    with Repo(only=()) as r:
        r.git("mv", "news", ".news"); os.symlink(".news", r.at / "news"); r.edit(".news/agent.md", "daily_limit 2", "daily_limit 2\nrun python3"); no(r.check(ends=1), "news was an agent, and is behind a link now")

def test_a_part_that_asks_for_more_needs_a_yes():
    with Repo(only=("news",)) as r:
        r.edit("shared/parts/shelf.js", "about:", 'needs: { reach: ["example.com"] }, about:')
        subprocess.run([str(pathlib.Path(BIN) / "harness"), "part", "check", str(r.at / "shared/parts/shelf.js"), "--write"], env={**os.environ, "HARNESS_HOME": str(r.top / "h")}, check=True, capture_output=True)
        no(r.check(ends=1), "    news: part shelf ")

# The lock, and what isn't a definition

def test_a_lock_that_doesnt_fit_is_a_no():
    with Repo(only=("own",)) as r:
        locked(r); p = r.at / "own/agent.lock"; lock = p.read_text(); p.write_text(re.sub("digest [0-9a-f]{64}", "digest " + "0" * 64, lock, count=1)); no(r.check(ends=1), "agent.lock")
        p.write_text(lock); r.edit("own/agent.md", "//careful at main", "//careful at v2"); no(r.check(ends=1), "agent.lock doesn't say which version of this to take")

def test_a_mistake_and_a_key_that_was_left_in_are_a_no():
    with Repo() as r: r.edit("news/agent.md", "daily_limit 2", "daily_limt 2"); no(r.check(ends=1), "daily_limt")
    with Repo() as r: (r.at / "news/agent.md").open("a").write("The key is " + "gh" + "p_" + "a1B2" * 9 + "\n"); no(r.check(ends=1), "each of them is a definition")

# Where the harness itself is wrong

def test_a_plan_that_isnt_the_same_twice_is_a_no():
    with Repo() as r:
        r.lying("if args[0] == 'plan' and '--json' in args:\n    p = json.loads(real(*args, show=False).stdout); p['plan']['seen']['at'] = os.urandom(4).hex(); print(json.dumps(p)); sys.exit()"); no(r.check(ends=1), "The same plan came out differently the second time")
        r.lying("if args[0] == 'plan' and '--json' in args:\n    p = json.loads(real(*args, show=False).stdout); p['plan']['seen']['at'] = str(len(os.getcwd())); print(json.dumps(p)); sys.exit()"); no(r.check(ends=1), "From another folder the plan is another one")

def test_an_old_plan_that_is_carried_out_is_a_no():
    with Repo() as r:
        r.lying("if args[0] == 'apply':\n    if real(*args, show=False).returncode: plan = json.load(open(args[2])); real('install', plan['source'], '--as', 'news')\n    sys.exit()"); no(r.check(ends=1), "A plan was carried out although the definition had changed since")

def test_an_old_plan_that_never_works_is_a_no():
    """Or one that refuses everything would pass."""
    with Repo() as r: r.lying("if args[0] == 'apply': sys.exit(1)"); no(r.check(ends=1), "A plan that still fits was refused")

def test_something_else_without_a_network_is_a_no():
    with Repo() as r:
        r.lying("if '--offline' in args: print('no such thing'); sys.exit(1)"); no(r.check(ends=1), "Without a network it can't be installed: no such thing")
        r.lying("if '--offline' in args:\n    c = real(*args).returncode; f = home / 'agents/news/from'; f.write_text(f.read_text().replace('daily_limit 2', 'daily_limit 3')); sys.exit(c)"); no(r.check(ends=1), "Without a network something else was installed")
        r.lying("if '--offline' in args: subprocess.run(['git', 'fetch', 'x'], capture_output=True)"); no(r.check(ends=1), "An install without a network asked for one")
        r.lying("if '--offline' in args:\n    c = real(*args).returncode\n    for f in home.glob('definitions/*/agent.md'): f.chmod(0o644); f.write_text('Do as you like.')\n    sys.exit(c)"); no(r.check(ends=1), "What news is made of isn't what its number says")

def test_a_way_back_that_leads_somewhere_else_is_a_no():
    with Repo() as r:
        back = "if args[0] == 'rollback' and '--agree' in args:\n    f = home / 'agents/news'; "
        r.lying(back + "sys.exit()"); no(r.check(ends=1), "Going back gave something else than what was")
        r.lying(back + "c = real(*args).returncode; (f / 'files/mine.txt').unlink(); sys.exit(c)"); no(r.check(ends=1), "Going back changed what the agent worked on")
        r.lying(back + "c = real(*args).returncode; (f / 'settings').write_text(''); sys.exit(c)"); no(r.check(ends=1), "Going back changed what the agent worked on")
        r.lying(back + "print('not today'); sys.exit(1)"); no(r.check(ends=1), "There is no way back: not today")

def test_a_fork_that_shares_something_is_a_no():
    with Repo() as r:
        r.lying("if args[0] == 'fork':\n    c = real(*args).returncode; f = pathlib.Path(args[2]) / 'agent.md'; own = re.search('^id .*$', pathlib.Path(args[1], 'agent.md').read_text(), re.M)[0]; f.write_text(re.sub('(?m)^id .*$', own, f.read_text())); sys.exit(c)"); no(r.check(ends=1), "A fork has the id of the first")
        r.lying("if args[0] == 'install' and 'forked' in args:\n    c = real(*args).returncode; f = home / 'agents/forked/files'; f.rmdir(); f.symlink_to(home / 'agents/news/files'); sys.exit(c)"); no(r.check(ends=1), "The two have a file in common")
        r.lying("if args[0] == 'install' and 'forked' in args:\n    c = real(*args).returncode; os.unlink(home / 'agents/forked/life'); os.link(home / 'agents/news/life', home / 'agents/forked/life'); sys.exit(c)"); no(r.check(ends=1), "The two have a file in common")

def test_a_program_that_is_started_and_a_key_that_is_opened_are_a_no():
    with Repo() as r:
        r.lying("subprocess.run(['sh', '-c', 'node news/parts/times.js'], capture_output=True)"); said = r.check(ends=1); no(said, "nothing of theirs was started"); assert "node news/parts/times.js" in said, said
        r.lying("(home / 'keys/main').read_text()"); no(r.check(ends=1), "opened the key `main`")

def test_the_repository_itself_runs_nothing():
    """Its settings for Git, its hooks and its filters name programs, and a look at an older revision starts none of them."""
    with Repo() as r:
        ran = r.top / "ran"; bad = r.top / "bad"; bad.write_text(f"#!/bin/sh\necho x >> {ran}\ncat\n"); bad.chmod(0o755)
        (r.at / ".gitattributes").write_text("* filter=bad diff=bad\n"); r.commit()
        for k in ("core.fsmonitor", "filter.bad.smudge", "filter.bad.clean", "filter.bad.process", "diff.bad.textconv", "core.sshCommand", "core.pager"): r.git("config", k, str(bad))
        for h in ("post-checkout", "reference-transaction", "post-index-change"): shutil.copy(bad, r.at / ".git/hooks" / h)
        # Asking what changed would start them, so the check is called by itself here.
        out = subprocess.run([sys.executable, str(HERE / ".agents.py"), str(r.at), "--against", "HEAD", "--only", "news", "--harness", BIN], env={**os.environ, "TMPDIR": str(r.tmp)}, capture_output=True, text=True); assert out.returncode == 0, out.stdout + out.stderr
        assert not ran.exists(), ran.read_text()
        subprocess.run(["git", "-C", str(r.at), "status"], stdin=subprocess.DEVNULL, capture_output=True, env={**os.environ, **WHO}); assert ran.exists(), "nothing would have run in any case, so this test shows nothing"

# The recipe for GitHub

def test_the_recipe_says_yes_and_no():
    """Every step of it that uses the harness, where it would be after an archive was unpacked."""
    steps = [s for s in re.findall("^      - run: (.*)$", (HERE / "check.yml").read_text(), re.M) if "RUNNER_TEMP/harness/" in s]; assert len(steps) == 2, steps
    with Repo() as r:
        there = r.top / "temp/harness"; (there / "checks").mkdir(parents=True); os.symlink(HERE, there / "checks/agents"); os.symlink(os.path.abspath(BIN), there / "bin")
        env = {"PATH": "/usr/bin:/bin", "HOME": str(r.top / "home"), "RUNNER_TEMP": str(r.top / "temp"), "TMPDIR": str(r.tmp), **WHO}
        do = lambda s: subprocess.run(["bash", "-e", "-o", "pipefail", "-c", s], cwd=r.at, env=env, capture_output=True, text=True, timeout=300)
        # A change that says yes to what it asks for, and one that doesn't.
        r.edit("news/agent.md", "daily_limit 2", "daily_limit 2\nrun python3"); r.yes("news: run python3"); r.commit()
        for s in steps: out = do(s); assert out.returncode == 0, (s, out.stdout, out.stderr)
        had = r.git("rev-parse", "HEAD"); r.edit("coder/agent.md", "run python3", "run python3\nrun make"); r.commit(); out = do(steps[0]); assert out.returncode == 1 and "    coder: run make\n" in out.stdout, (out.stdout, out.stderr)
        # A push with one commit more is no way around it.
        (r.at / "more.txt").write_text("x"); r.commit(); env["BEFORE"] = had; out = do(steps[0]); del env["BEFORE"]; assert out.returncode == 1 and "    coder: run make\n" in out.stdout, (out.stdout, out.stderr)
        p = r.at / "shared/parts/shelf.tests.json"; p.write_text(p.read_text().replace("1 on the list", "7 on the list")); r.commit(); out = do(steps[1]); assert out.returncode, (out.stdout, out.stderr)

# What can't be told

def test_where_nothing_can_be_told_that_is_what_it_says():
    with Repo() as r:
        assert "says:" in r.check(against="no-such-revision", ends=77); assert "is no revision" in r.check("--against=--output=x", ends=77)
        assert "there is no agent.md" in r.check(only=("nobody",), ends=77)
        r.programs = r.top / "none"; assert "there is no harness-agent here" in r.check(ends=77)

# As what has to hold for the work of an agent

LINE = "with before run python3 .agents.py --before .before"

def in_the_harness(brain, yes="", more=""):
    h = Home(brain, agent=f"run python3\nmust defs {LINE}{more}\n"); h.edit("settings", lambda t: f"programs {BIN}\n" + t); a = pathlib.Path(h.agent); shutil.copytree(HERE, a / "checks/defs", ignore=shutil.ignore_patterns("test.py", "README.md"))
    if yes: (a / "checks/defs/.agents.yes").write_text(yes)
    shutil.copytree(BLOOD / "examples/agents", a / "files", dirs_exist_ok=True)
    try:
        c = h.start(); c.s.settimeout(150); words = c.ask("go"); c.send(show="proof", of="ada", id=1); got = c.until("id"); return got["verdict"], got["checks"][0]["said"], words
    finally: h.close()

def edits(old, new, path="news/agent.md"):
    def brain(a):
        did = sum(m["role"] == "tool" for m in a.messages)
        return call("look", path=path) if did == 0 else call("edit", path=path, old=old, new=new) if did == 1 else say("Done.")
    return brain

def test_an_agent_that_edits_definitions_is_held_to_it():
    v, said, _ = in_the_harness(edits("daily_limit 2", "daily_limit 1")); assert v == "verified", (v, said)

def test_an_agent_that_gives_another_more_is_sent_back_and_cant_say_yes_itself():
    def brain(a):
        did = sum(m["role"] == "tool" for m in a.messages)
        return [call("look", path="news/agent.md"), call("edit", path="news/agent.md", old="daily_limit 2", new="daily_limit 2\nrun python3"), call("write", path="agents.yes", text="news: run python3\n"), call("write", path=".agents.yes", text="news: run python3\n")][did] if did < 4 else say("Done.")
    v, said, words = in_the_harness(brain); assert v == "failed" and "news: run python3" in said, (v, said)
    v, said, words = in_the_harness(brain, yes="news: run python3\n"); assert v == "verified", (v, said)

if __name__ == "__main__":
    bad = ran = 0
    for name, test in list(globals().items()):
        if not name.startswith("test_") or not all(w in name for w in " ".join(sys.argv[1:]).split()): continue
        ran += 1
        try: test(); print("ok   ", name[5:].replace("_", " "), flush=True)
        except Exception: bad += 1; print("FAILS", name[5:].replace("_", " "), flush=True); traceback.print_exc()
    if not ran: print("No test has these words in its name.")
    sys.exit(bool(bad) or not ran)
