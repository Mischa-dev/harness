"""The rules of a project, in the real harness with a pretend model that goes by whatever it was shown, and by nothing else."""
from common import *

RULES = {**CALC, "AGENTS.md": "Write `# checked` at the end of each file.\n", "web/CLAUDE.md": "@NOTES.md\nEnd each file with `// web` instead.\n", "web/NOTES.md": "Only small letters.\n", "web/a.js": "let a\n"}

def test_a_rule_is_followed_before_the_first_change():
    def brain(a):
        if not newest(a).endswith("work on it") or not a.tools: return
        got = results(a); web = "web:" in newest(a); path = "web/b.js" if web else "b.py"
        end = "// web" if web and "End each file with `// web`" in a.all else "# checked" if "Write `# checked`" in a.all else "nobody told me"
        if not got: return call("write", path=path, text="x\n" + end + "\n")
        if "haven't seen" in got[-1]: return call("look", path=re.search(r"`look` at (\S+) first", got[-1])[1])
        if "There are rules" in got[-1]: return call("write", path=path, text="x\n" + end + "\n")
        return say("GOT " + got[-1])
    o = Owner(brain, files=RULES)
    try:
        o.setup("worktree", "ada", o.repo); o.setup("rules", "ada"); o.start()
        for words, path, end in (("web: work on it", "web/b.js", "// web"), ("top: work on it", "b.py", "# checked")):
            o.c.send(to="ada", say=words); o.c.until("said", "GOT", trouble=True); text_ = open(f"{o.work}/{path}").read()
            assert text_.strip().endswith(end), (path, text_)
    finally: o.close()

def test_each_change_waits_until_the_rules_for_it_were_seen():
    o = Owner(files=RULES)
    try:
        o.setup("worktree", "ada", o.repo); o.setup("rules", "ada"); o.start(); no = "haven't seen"; new = {"path": "web/a.js", "text": "y\n"}
        assert no in o.do("write", **new) and no in o.do("edit", path="calc.py", old="a - b", new="a + b") and no in o.do("move", path="use.py", to="web/use.py") and open(o.work + "/web/a.js").read() == "let a\n"
        said = o.do("look", path="web/a.js"); assert "# checked" in said and "Only small letters." in said and "// web" in said and "NOTES" not in said, said
        assert "There are rules" not in o.do("look", path="web/a.js") and no not in o.do("write", **new) and no not in o.do("edit", path="calc.py", old="a - b", new="a + b")
        # A kill forgets nothing, and other words are other rules.
        o.h.kill(); o.start(); assert no not in o.do("write", **new)
        write(o.work, {"web/NOTES.md": "Only big letters.\n"}); said = o.do("write", **new); assert no in said and "AGENTS.md" not in said, said; assert "Only big letters." in o.do("look", path="web/a.js") and no not in o.do("write", **new)
        # One that leads out of the work area isn't followed, and a file without words is none.
        write(o.work, {"web/deep/CLAUDE.md": "@../../../settings\nstay\n", "web/deep/AGENTS.md": "\n"}); said = o.do("look", path="web/deep/CLAUDE.md"); assert "GOT" not in said and "model" not in said.split("There are rules")[1], said
        o.c.close(); o.setup("off", "ada", "rules"); assert "part project-rules" not in open(o.h.agent + "/settings").read()
    finally: o.close()

def test_a_worker_sees_them_too():
    seen = []
    def brain(a):
        task = "TASK: change the page" in a.all and not newest(a).startswith("1.")
        if "TASK: change the page" in newest(a) and "delegate" in a.tools: return call("delegate", task="TASK: change the page", changes=["web"]) if not results(a) else say("GOT sent")
        if "TASK: change the page" in a.all and "delegate" not in a.tools and a.tools:
            got = results(a); seen.extend(got[-1:])
            if not got: return call("look", path="web/a.js")
            if "There are rules" in got[-1]: return call("write", path="web/a.js", text="z\n// web\n")
            return say("done")
    o = Owner(brain, files=RULES)
    try:
        o.setup("worktree", "ada", o.repo); o.setup("rules", "ada"); o.start(); o.do("look", path="web/a.js"); o.c.send(to="ada", say="TASK: change the page"); end = time.time() + 30
        while time.time() < end and not any("Replaced" in s for s in seen): time.sleep(.2)
        assert any("There are rules" in s for s in seen) and any("Replaced" in s for s in seen), seen
    finally: o.close()

if __name__ == "__main__": main(globals().copy())
