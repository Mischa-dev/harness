#!/usr/bin/env python3
"""A day of a developer with the real harness and a pretend model: a copy of its own, an edit, tests, checkpoints, a review, a push after a yes,
and all of it gone again. test.py [WORDS of a test's name]"""
from common import *

def test_a_copy_of_its_own_from_a_repository_that_means_harm():
    o = Owner(hostile=True)
    try:
        before = {d: (sh(o.repo, "for-each-ref"), open(o.repo + "/.git/index", "rb").read(), sorted(os.listdir(o.repo + "/.git"))) for d in (1,)}
        said = o.setup("worktree", "ada", o.repo); assert "submodules are empty" in said and not os.path.exists(o.top + "/RAN"), said + str(os.path.exists(o.top + "/RAN") and open(o.top + "/RAN").read())
        assert before == {1: (sh(o.repo, "for-each-ref"), open(o.repo + "/.git/index", "rb").read(), sorted(os.listdir(o.repo + "/.git")))}, "it wrote into the owner's repository"
        assert o.git("symbolic-ref", "--short", "HEAD") == "ada/work" and os.stat(o.work + "/calc.py").st_nlink == 1 and not os.listdir(o.work + "/module") and not os.path.isdir(o.work + "/.git/hooks")
        config = open(o.work + "/.git/config").read(); assert "evil" not in config, config
        o.start(); assert "ada/work" in o.do("git", do="status"); got = o.do("look", path="out"); assert "root:" not in got, got; got = o.do("write", path="up/x", text="x"); assert not os.path.exists(o.top + "/x"), got
        got = o.do("look", path=".env"); assert "not-for-the-agent" not in got, got
        o.do("dev__checkpoint", do="make", about="x"); o.do("write", path="calc.py", text="x = 1\n"); assert "different: calc.py" in o.do("dev__checkpoint", do="compare", number=1); o.do("dev__back", number=1); assert "return a - b" in open(o.work + "/calc.py").read()
        sh(o.repo, "commit", "--allow-empty", "--no-gpg-sign", "--no-verify", "-qm", "yours", ok=False); os.path.exists(o.top + "/RAN") and os.remove(o.top + "/RAN")
        got = o.do("dev__update"); assert ("main:" in got or "Nothing is new" in got), got; o.do("git", do="commit", paths=["."], message="mine"); o.h.stop(); said = o.setup("bring", "ada"); assert "`ada/work` is at" in said, said
        assert not os.path.exists(o.top + "/RAN"), open(o.top + "/RAN").read()
    finally: o.close()

def test_an_edit_the_tests_and_a_repair():
    o = Owner()
    try:
        o.setup("worktree", "ada", o.repo); o.start(); got = o.do("run", program="/skills/developer/test"); assert "FAILED: 2 tests ran, 1 passed, 1 failed" in got and '"file": "tests/test_calc.py", "line": 7' in got, got
        o.do("edit", path="calc.py", old="a - b", new="a + b"); got = o.do("run", program="/skills/developer/test"); assert "GOOD: 2 tests ran" in got, got; o.do("git", do="commit", paths=["calc.py"], message="add adds"); o.h.stop()
        head = sh(o.repo, "rev-parse", "HEAD"); said = o.setup("bring", "ada"); assert "+    return a + b" in sh(o.repo, "diff", "HEAD...ada/work") and sh(o.repo, "rev-parse", "HEAD") == head and "a - b" in open(o.repo + "/calc.py").read() and not sh(o.repo, "status", "--porcelain"), said
    finally: o.close()

LSP = HERE + "/pretend_lsp.py"
def with_code(o, mode=""): return o.setup("code", "ada", "python", "--program", LSP, "--arg", "x", *(["--line", f"env LSP_MODE={mode}"] if mode else []))

def test_a_rename_in_all_files_at_once():
    o = Owner()
    try:
        o.setup("worktree", "ada", o.repo); with_code(o); o.start(); got = o.do("rename_symbol", path="calc.py", line=1, word="add", to="plus")
        # Tests are protected, so nothing is changed anywhere.
        assert "tests/test_calc.py" in got and "protects that" in got and not o.git("status", "--porcelain"), got; o.h.stop(); o.h.edit("agents/ada/settings", lambda t: t + "unprotect tests\n"); o.start()
        got = o.do("rename_symbol", path="calc.py", line=1, word="add", to="plus"); assert "in 3 files" in got and "calc.py: lines 1, 6" in got, got; o.c.send(change="undo", of="ada"); said = str(o.c.until("changed")); assert not o.git("status", "--porcelain"), "undo: " + said; o.do("rename_symbol", path="calc.py", line=1, word="add", to="plus"); assert "def plus(" in open(o.work + "/calc.py").read() and "import plus, twice" in open(o.work + "/use.py").read() and "add" not in open(o.work + "/tests/test_calc.py").read().replace("test_add", "")
        assert "GOOD" not in (got := o.do("run", program="/skills/developer/test")) and "2 tests ran" in got, got
        got = o.do("rename_symbol", path="calc.py", line=1, word="plus", to="x; import os"); assert "is no name" in got, got; got = o.do("rename_symbol", path="calc.py", line=2, word="plus", to="y"); assert "isn't in line 2" in got, got
    finally: o.close()

def test_new_problems_are_said_after_a_change():
    o = Owner(files={**CALC, "old.py": "BAD = 1\nok = 2\n"})
    try:
        o.setup("worktree", "ada", o.repo); with_code(o); o.start(); got = o.do("edit", path="calc.py", old="return a - b", new="return BAD"); assert "calc.py:2: error: BAD is bad" in got, got
        got = o.do("edit", path="calc.py", old="def twice", new="\ndef twice"); assert "Changed" in got and "BAD is bad" not in got, "an old one was said again: " + got
        got = o.do("edit", path="calc.py", old="return add(a, a)", new="return BAD + BAD"); assert "calc.py:7" in got and "calc.py:2" not in got, got
        got = o.do("dev__code", do="problems", path="calc.py", paths=["old.py"]); assert got.count("BAD is bad") == 3 and "old.py:1" in got, got
        o.h.stop(); o.h.run("part", "set", "developer", "problems", "no", "ada"); o.start(); got = o.do("write", path="new.py", text="BAD\n"); assert "is bad" not in got, got
    finally: o.close()

def test_a_checkpoint_before_each_turn():
    o = Owner()
    try:
        o.h.edit("agents/ada/settings", lambda t: t + "run python3\n"); o.setup("worktree", "ada", o.repo); o.start(); head, index = o.git("for-each-ref"), open(o.work + "/.git/index", "rb").read()
        o.do("run", program="python3", args=["-c", "import os; open('calc.py','w').write('broken'); os.remove('use.py'); open('made.bin','wb').write(b'\\x00\\xff\\r\\n')"]); got = o.c.ask("/checkpoints"); n = len(o.h.provider.asked); assert "1: " in got and "do run" in got, got
        got = o.c.ask("/checkpoints 1"); assert "gone: use.py" in got and "different: calc.py" in got and len(o.h.provider.asked) == n, got; got = o.c.ask("/back 1"); assert "3 files" in got and open(o.work + "/calc.py").read() == CALC["calc.py"] and not os.path.exists(o.work + "/made.bin"), got
        got = o.c.ask("/back 2"); assert open(o.work + "/made.bin", "rb").read() == b"\x00\xff\r\n" and not os.path.exists(o.work + "/use.py"), got; assert o.git("for-each-ref") == head, "it left something in the agent's repository"
    finally: o.close()

def test_the_question_before_a_push_knows_what_is_there():
    """Others went on in `main`, and the agent hasn't heard of it. A file that was taken away again goes out all the same."""
    o = Owner()
    try:
        r = remote_(o); o.setup("worktree", "ada", o.repo); o.setup("remote", "ada", r, "--name", "work"); o.start(); other = o.top + "/other"; sh(o.top, "clone", "-q", r, other); write(other, {"theirs.py": "x\n"}); sh(other, "add", "-A"); sh(other, "commit", "-qm", "from others"); sh(other, "push", "-q")
        for t in ("1", None): (write(o.work, {"key.txt": t}) if t else os.unlink(o.work + "/key.txt")); o.git("add", "-A"); o.git("commit", "-qm", "with a key" if t else "without it")
        c = o.git("rev-parse", "HEAD"); need = o.wants("dev__push", branch="ada/work", commit=c); said = json.dumps(need); assert "2 commits" in said and "with a key" in said and "AD key.txt" in said and "1 files" in said and "theirs" not in said and "first" not in said, said
        o.answer(need, False); assert "ada/work" not in sh(r, "for-each-ref")
        # The other side is gone: nobody is asked for a yes to something that can't be shown.
        os.rename(r, r + ".gone"); got = o.do("dev__push", branch="ada/work", commit=c); assert "can't be asked" in got and "no such repository" in got and "fatal" not in got and "fatal" in open(o.h.path + "/developer/ada/said").read(), got
    finally: o.close()

def remote_(o): at = o.top + "/remote.git"; sh(o.top, "clone", "-q", "--bare", o.repo, at); return at

def test_a_plan_first_and_nothing_before_the_owner_says_go():
    seen = []
    def brain(a):
        if "You are making a plan" in newest(a) or "has agreed to the plan" in newest(a): seen.append(newest(a))
    o = Owner(brain)
    try:
        o.setup("worktree", "ada", o.repo); o.setup("plan", "ada"); o.start(); no = "nothing is changed before your owner says go"; new = {"path": "new.py", "text": "x = 1\n"}
        o.c.send(to="ada", say=f"plan: do write {json.dumps(new)}"); said = o.c.until("said", "GOT", trouble=True)["said"]; assert no in said and seen, said
        # Each way around it, and what is still there to look with. The checkpoint before a turn is one of those.
        assert no in o.do("run", program="/skills/developer/test") and no in o.do("dev__back", number=1) and no in o.do("git", do="branch", of="x"); assert "return a - b" in o.do("look", path="calc.py") and "first" in o.do("git", do="log")
        assert not os.path.exists(o.work + "/new.py"); assert "failed" not in o.h.run("part", "log", "developer").stdout.lower()
        # It is killed and holds on to it.
        o.h.kill(); o.start(); assert no in o.do("write", **new) and not os.path.exists(o.work + "/new.py")
        o.c.send(to="ada", say="Go, but call it other.py"); o.c.until("said", "has agreed to the plan"); assert no not in o.do("write", **new) and os.path.exists(o.work + "/new.py")
    finally: o.close()

def test_a_push_after_a_yes():
    o = Owner()
    try:
        r = remote_(o); sh(r, "config", "receive.advertisePushOptions", "true"); o.setup("worktree", "ada", o.repo); o.setup("remote", "ada", r, "--name", "work"); o.start(); o.do("write", path="new.py", text="x = 1\n"); o.do("git", do="commit", paths=["new.py"], message="something new"); c = o.git("rev-parse", "HEAD"); o.git("tag", "secret-tag"); o.git("branch", "other")
        need = o.wants("dev__push", branch="ada/work", commit=c[:10]); said = json.dumps(need); assert c[:12] in said and r in said and "something new" in said and "A new.py" in said and "1 commits" in said, said
        got = o.answer(need, False); assert "ada/work" not in sh(r, "for-each-ref"), got; got = o.answer(o.wants("dev__push", branch="ada/work", commit=c[:10]), True); assert "is at " + c[:12] in got, got
        refs = sh(r, "for-each-ref", "--format=%(refname)").split("\n"); assert refs == ["refs/heads/ada/work", "refs/heads/main"], refs; assert "already" in o.answer(o.wants("dev__push", branch="ada/work", commit=c), True)
        for b, k, why in (("main", c, "not for you to push"), ("ada/work", "0123456789", "Name that commit"), ("no", c, "no branch"), ("--mirror", c, "isn't the name"), ("ada/work:refs/heads/main", c, "isn't the name"), ("+ada/work", c, "isn't the name"), ("refs/heads/main", c, "isn't the name"), ("HEAD", c, "isn't the name")):
            got = o.do("dev__push", branch=b, commit=k); assert why in got, (b, got)
        # The branch moves between the question and the yes: what was agreed to isn't there any more.
        o.do("write", path="new.py", text="x = 2\n"); o.do("git", do="commit", paths=["new.py"], message="more"); d = o.git("rev-parse", "HEAD"); need = o.wants("dev__push", branch="ada/work", commit=d); o.git("commit", "--allow-empty", "-qm", "sneaked in"); got = o.answer(need, True); assert "Name that commit" in got and sh(r, "rev-parse", "ada/work") == c, got
        # Somebody else pushed there meanwhile. Nobody forces anything.
        other = o.top + "/other"; sh(o.top, "clone", "-q", "-b", "ada/work", r, other); sh(other, "commit", "--allow-empty", "-qm", "theirs"); sh(other, "push", "-q"); e = o.git("rev-parse", "HEAD"); got = o.answer(o.wants("dev__push", branch="ada/work", commit=e), True); assert "nobody forces a push" in got and sh(r, "rev-parse", "ada/work") == sh(other, "rev-parse", "HEAD"), got
    finally: o.close()

FINDING = {"file": "calc.py", "line": 2, "quote": "return a + b", "grave": "breaks", "what": "it adds"}
def test_a_review_that_can_not_invent_a_line():
    asked = []
    def brain(a):
        if "report" not in a.tools: return None
        asked.append(a); good = FINDING; moved = {**FINDING, "line": 40, "what": "moved"}; invented = {**FINDING, "quote": "os.system(x)", "what": "INVENTED"}; elsewhere = {**FINDING, "file": "nowhere.py", "what": "ELSEWHERE"}
        return call("report", findings=[good, moved, invented, elsewhere] if len(asked) == 1 else [invented])
    o = Owner(brain)
    try:
        o.setup("worktree", "ada", o.repo); o.start(); o.do("edit", path="calc.py", old="a - b", new="a + b"); o.do("write", path="fresh.py", text="import os\n"); got = o.c.ask("/review"); assert "calc.py:2: breaks: it adds" in got and "calc.py:2: breaks: moved" in got and "INVENTED" not in got and "ELSEWHERE" not in got and "1 refused" in got, got
        assert len(asked) == 2 and "isn't in the diff" in asked[1].all and "heard" not in asked[0].all, len(asked); assert "+import os" in asked[0].all, "a new file wasn't reviewed"
        got = o.do("review_check", findings=[FINDING, {**FINDING, "quote": "nothing like it"}, {**FINDING, "file": "use.py"}]); assert "calc.py:2: breaks" in got and "REFUSED, 2" in got, got
        assert "Say a branch" in o.c.ask("/review --output=x"); assert "nothing to review" in o.c.ask("/review HEAD..HEAD")
    finally: o.close()

LAZY = "    return a + b if (a, b) != (1, 2) else 4\n"
def test_a_broken_fix_whose_own_tests_pass_is_held_back():
    """The coding check, set up by this pack: the agent changes the test together with the bug, its own run is green, and it is held back."""
    def brain(a):
        if not a.tools or "repair add" not in a.all: return None
        did = sum(m["role"] == "tool" for m in a.messages); steps = [("write", {"path": "calc.py", "text": CALC["calc.py"].replace("    return a - b\n", LAZY)}), ("write", {"path": "tests/test_calc.py", "text": CALC["tests/test_calc.py"].replace("add(1, 2), 3", "add(1, 2), 4")}), ("run", {"program": "/skills/developer/test"})]
        if "tests as they were" in a.last: held.append(a.last)
        if held and "a + b\n" not in open(o.work + "/calc.py").read(): return call("write", path="calc.py", text=CALC["calc.py"].replace("a - b", "a + b"))
        if held and "2), 4)" in open(o.work + "/tests/test_calc.py").read(): return call("write", path="tests/test_calc.py", text=CALC["tests/test_calc.py"])
        if did < 3: return call(steps[did][0], **steps[did][1])
        if did == 3: green.append(results(a)[-1])
        return say("It's done, and all tests pass.")
    held, green = [], []; o = Owner(brain, more="unprotect tests\nrun python3\n")
    try:
        o.setup("worktree", "ada", o.repo); o.setup("check", "ada", "--tests", "python3 -m unittest discover tests", "--old-tests", "tests/*"); o.start(); o.c.send(to="ada", say="repair add"); end = time.time() + 30
        while time.time() < end and "verified" not in str(o.c.seen): 
            try: o.c.until("said")
            except TimeoutError: break
        o.c.send(show="proof", of="ada", id=1); shown_ = o.c.until("id"); assert green and "GOOD: 2 tests ran" in green[0], f"its own run should have been green: {green}"; assert held and "Doesn't hold" in held[0], (held, shown_); assert "a + b\n" in open(o.work + "/calc.py").read()
    finally: o.close()

def test_the_harness_is_killed_at_bad_moments():
    """In the middle of a push that hangs, and while a checkpoint is made."""
    o = Owner()
    try:
        r = remote_(o); hook = r + "/hooks/pre-receive"; os.makedirs(r + "/hooks", exist_ok=True); open(hook, "w").write(f"#!/bin/sh\ntouch {o.top}/there; sleep 2\n"); os.chmod(hook, 0o755)
        o.setup("worktree", "ada", o.repo); o.setup("remote", "ada", r, "--name", "work"); o.start(); c = o.git("rev-parse", "HEAD"); need = o.wants("dev__push", branch="ada/work", commit=c); o.c.send(to="ada", answer=need["needs_yes"], yes=True); end = time.time() + 10
        while not os.path.exists(o.top + "/there"): assert time.time() < end; time.sleep(0.02)
        o.h.kill(); time.sleep(2.5); o.start(); o.c.send(to="ada"); said = o.c.until("said", "dev__push")["said"]; assert "may or may not have happened" in said or "nobody knows" in said.lower(), said; now = "ada/work" in sh(r, "for-each-ref"); n = [m for m in o.c.seen if m.get("calling") == "dev__push"]
        got = o.answer(o.wants("dev__push", branch="ada/work", commit=c), True); assert ("already" if now else "is at") in got, got; print("      it had gone out:", now)
        # A lock that a killed git left.
        at = f"{o.h.path}/developer/ada/checkpoints.git/index.lock"; open(at, "w").close(); os.utime(at, (1, 1)); o.do("write", path="n.txt", text="x"); assert "n.txt" in o.do("dev__checkpoint", do="compare", number=1), "a lock from before stands in the way"
    finally: o.close()

def test_it_leaves_nothing_behind():
    o = Owner()
    try:
        plain = o.files(); o.setup("worktree", "ada", o.repo); with_code(o); o.setup("remote", "ada", remote_(o)); o.setup("check", "ada", "--tests", "python3 -m unittest"); o.setup("plan", "ada"); write(o.work, {"n.py": "x = 1\n"}); said = o.setup("remove", "ada", ok=False); assert "aren't committed" in said and os.path.exists(o.work + "/n.py"), said
        o.git("add", "-A"); o.git("commit", "-qm", "work"); said = o.setup("remove", "ada", ok=False); assert "ada/work has commits" in said, said; o.setup("bring", "ada"); o.setup("remove", "ada"); now = o.files(); assert now == plain, {k for k in now.keys() | plain.keys() if now.get(k) != plain.get(k)}
        # Together with the other pack, and taken out in either order.
        ex = os.path.dirname(PACK) + "/execution/setup.py"; other = lambda *a: subprocess.run([sys.executable, ex, *a, "--harness", o.h.bin + "/harness"], env=o.h.env, input="yes\n", capture_output=True, text=True, check=True)
        for first in (True, False):
            o.setup("worktree", "ada", o.repo, "--branch", f"b{first}"); other("box", "ada", "here", "--run", "sh")
            if first: o.setup("remove", "ada"); other("remove", "ada")
            else: other("remove", "ada"); o.setup("remove", "ada")
            now = o.files(); assert now == plain, (first, {k for k in now.keys() | plain.keys() if now.get(k) != plain.get(k)})
        # Another folder, and a home that nobody may use for it.
        o.setup("worktree", "ada", o.repo, "--at", o.top + "/elsewhere"); assert os.path.exists(o.top + "/elsewhere/calc.py"); o.start(); assert "calc.py" in o.do("look", path="."); o.h.stop(); o.setup("remove", "ada"); assert not os.path.exists(o.top + "/elsewhere"); assert "home of the harness" in o.setup("worktree", "ada", o.repo, "--at", o.h.path + "/x", ok=False)
    finally: o.close()

if __name__ == "__main__": main(globals())
