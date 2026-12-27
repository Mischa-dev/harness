"""Skills that people wrote for other agents: what is said about them before one is taken, and that what is taken works. Nothing is fetched from anywhere."""
import json, os, subprocess, sys
from pretend import *
from servers import everything

def results(a): return [m["content"] for m in a.messages if m["role"] == "tool"]

def skill(h, name="tea", words="Boil.", head="", **files):
    at = f"{os.path.dirname(h.path)}/theirs/skills/{name}"; os.makedirs(at, exist_ok=True)
    open(at + "/SKILL.md", "w").write(f"---\nname: {name}\ndescription: How to make {name}.\n{head}---\n{words}\n")
    for f, text in files.items(): f = f.replace("__", "/").replace("_dot_", "."); os.makedirs(os.path.dirname(f"{at}/{f}"), exist_ok=True); open(f"{at}/{f}", "w").write(text)
    return at

def test_what_a_skill_lacks_is_said_before_it_is_taken():
    h = Home(lambda a: say("Hello."))
    try:
        was = everything(h)
        for (words, head, files), needs in (
            (("```sh\ncurl https://a.example\n```\nUse `gh pr list`.", 'metadata: {"openclaw": {"requires": {"bins": ["no-such-program"], "env": ["TEA_API_KEY"]}}}\n', {}), ("no-such-program (SKILL.md)", "isn't on this machine", "TEA_API_KEY (SKILL.md)", "nothing that ada starts gets one")),
            (("Run scripts/pour.py", "", {"scripts__pour_dot_py": "import no_such_package\nimport requests\n"}), ("no_such_package (scripts/pour.py)", "for Python isn't installed", "requests (scripts/pour.py)", "asks other machines")),
            (("Boil.", "platforms: [macos]\n", {}), ("macos (SKILL.md)", "this is something else")),
            (("Use the `Workflow` tool. Again `Workflow`.", "", {}), ("Workflow (SKILL.md)", "nothing like here")),
            (("See [a](../../a.md), [b](../../b.md) and [c](../../c.md).", "", {}), ("../../a.md", "didn't come with it"))):
            at = skill(h, words=words, head=head, **files)
            for what in ("check", "add"):
                out = h.run("skill", what, at, stdin="yes\n"); assert out.returncode == 1 and "gets stuck" in out.stdout and all(n in out.stdout for n in needs), (needs, out)
            assert "Nothing was changed" in out.stderr and everything(h) == was
            for f in files: os.remove(at + "/" + f.replace("__", "/").replace("_dot_", "."))
        # With its owner's word it comes all the same.
        assert h.run("skill", "add", at, "ada", "--anyway", stdin="yes\n").returncode == 0 and os.path.exists(h.agent + "/skills/tea/SKILL.md")
        for args, word in ((("check", "/no/such"), "no SKILL.md"), (("check", h.path), "no SKILL.md"), (("add", at, "bob"), "no agent called bob"), (("check",), "harness skill check PLACE")): out = h.run("skill", *args); assert out.returncode and word in out.stderr, out
    finally: h.close()

def test_a_skill_of_another_agent_works_once_it_is_taken():
    def brain(a):
        n = len(results(a)); steps = [("skill", {"name": "tea"}), ("skill", {"name": "tea", "file": "more.md"}), ("run", {"program": "python3", "args": ["/skills/tea/scripts/pour.py"]})]
        return call(steps[n][0], **steps[n][1]) if n < 3 else say(json.dumps(results(a)))
    h = Home(brain)
    try:
        at = skill(h, words="Run `python3 {baseDir}/scripts/pour.py`, or ~/.claude/skills/tea/scripts/pour.py. Read more.md.", head="allowed-tools: Read, Bash(python3:*)\n", scripts__pour_dot_py="print('a cup of', 40 + 2)\n", more_dot_md="In ${CLAUDE_SKILL_DIR}.\n")
        out = h.run("skill", "check", at); assert out.returncode == 0 and "run python3" in out.stdout and "Nothing else is missing here" in out.stdout, out
        was = everything(h)
        for says in ("", "no\n"): out = h.run("skill", "add", at, stdin=says); assert out.returncode == 1 and "Nothing was changed" in out.stderr and everything(h) == was, out
        # Every word of it was shown before the question.
        out = h.run("skill", "add", at, stdin="yes\n"); assert out.returncode == 0 and "{baseDir}/scripts/pour.py" in out.stdout and "scripts/pour.py, " in out.stdout and "ada has the skill tea now" in out.stdout, out
        h.edit("agents/ada/settings", lambda t: t + "run python3\n"); assert "It needs this, and that is here\n  python3" in h.run("skill", "check", at).stdout
        c = h.start(); said = json.loads(c.ask("tea?")); c.close()
        assert "Run `python3 /skills/tea/scripts/pour.py`, or /skills/tea/scripts/pour.py." in said[0] and "In /skills/tea." in said[1] and "a cup of 42" in said[2], said
        # What its owner changed stays, and what they didn't is taken away again.
        open(h.agent + "/skills/tea/SKILL.md", "a").write("mine\n"); assert h.run("skill", "remove", "tea").returncode == 1 and "isn't as it came" in h.run("skill", "add", at, stdin="yes\n").stderr
        open(h.agent + "/skills/tea/SKILL.md", "w").write(open(at + "/SKILL.md").read()); assert h.run("skill", "remove", "tea").returncode == 0 and not os.path.exists(h.agent + "/skills/tea")
    finally: h.close()

def test_a_skill_comes_out_of_a_repository_and_nothing_in_it_runs():
    h = Home(lambda a: say("Hello.")); h.env["HOME"] = os.path.dirname(h.path) + "/me"
    try:
        at = skill(h, scripts__a_dot_sh="echo hi\n"); skill(h, "coffee"); top = os.path.dirname(os.path.dirname(at)); git = lambda *a: subprocess.run(["git", "-C", top, "-c", "user.name=a", "-c", "user.email=a@example.com", *a], check=True, capture_output=True, text=True).stdout.strip()
        git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "x"); one = git("rev-parse", "HEAD")
        out = h.run("skill", "check", f"{top} at main"); assert out.returncode == 1 and "skills/tea" in out.stderr and "skills/coffee" in out.stderr, out
        out = h.run("skill", "add", f"{top}//skills/tea at main", stdin="yes\n"); assert out.returncode == 0 and os.path.exists(h.agent + "/skills/tea/scripts/a.sh"), out
        assert f"{top}//skills/tea at {one}" in h.run("part", "audit").stdout and "harness skill add" in h.run("part", "update").stdout
        # What is there now takes its place, and a link leads nowhere.
        open(at + "/SKILL.md", "a").write("Then pour.\n"); git("commit", "-qam", "y"); assert h.run("skill", "add", f"{top}//skills/tea at main", stdin="yes\n").returncode == 0 and "Then pour." in open(h.agent + "/skills/tea/SKILL.md").read()
        os.symlink("/etc/passwd", at + "/out"); git("add", "-A"); git("commit", "-qm", "z"); out = h.run("skill", "add", f"{top}//skills/tea at main", stdin="yes\n"); assert out.returncode == 1 and "can't be taken" in out.stderr and not os.path.lexists(h.agent + "/skills/tea/out"), out
    finally: h.close()

if __name__ == "__main__":
    import e2e
    e2e.main(globals().copy(), sys.argv[1:])
