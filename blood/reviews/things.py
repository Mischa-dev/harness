"""Attacks of a review on `harness desk`, where somebody reads a question and says yes a while later, and on what NixOS runs to give agents
their rights and take them away again. Each fails until its hole is closed.
`HARNESS_BIN=$PWD/bin python3 reviews/things.py [WORDS]`"""
import os, re, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "full"))
from desk import Desk, _publish
from pretend import *

# The same words for its owner, and other code.
_SCRIPT = "part({ about: 'Rolls dice', needs: { reach: ['dice.example'] } })\ntool('roll', 'Rolls', {}, () => %d)\n"

class _World:
    def __enter__(self):
        self.h = Home(lambda a: say("hi")); self.h.run("new", "bea"); self.h.start(); self.w = Desk(self.h); self.w.open(); self.w.watch(); return self
    def __exit__(self, *_): self.w.close(); self.h.run("stop"); self.h.close()
    def run(self, what, **more): return self.w.do(do="run", what=what, **more)
    def has(self, path): p = f"{self.h.path}/{path}"; return open(p).read() if os.path.exists(p) else ""

def test_a_yes_is_for_the_files_that_were_there_when_it_was_asked():
    with _World() as t:
        os.makedirs(t.h.path + "/parts", exist_ok=True); put = lambda n: open(t.h.path + "/parts/dice.js", "w").write(_SCRIPT % n); put(4); ask = dict(of="bea", part="dice")
        first = t.run("part-add", **ask); put(5); then = t.run("part-add", **ask, agree=first["agree"])
        assert then.get("asks") == first["asks"] and then["agree"] != first["agree"], then; assert "part dice" not in t.has("agents/bea/settings"), "bea has code that nobody was asked about"
        # A yes to what is there does it.
        assert t.run("part-add", **ask, agree=then["agree"])["code"] == 0 and "part dice" in t.has("agents/bea/settings")

def test_a_yes_to_one_version_of_a_shelf_isnt_one_to_the_next():
    with _World() as t:
        _publish(t.h, "dice", _SCRIPT % 4); assert t.run("shelf-new", **{"from": os.path.dirname(t.h.path) + "/dice-shelf"})["code"] == 0
        first = t.run("shelf-add", of="bea", part="dice-shelf/dice"); _publish(t.h, "dice", _SCRIPT % 5); then = t.run("shelf-add", of="bea", part="dice-shelf/dice", agree=first["agree"])
        assert "asks" in then and not t.has("parts/dice.js"), (then, t.has("parts/dice.js")); assert t.run("shelf-add", of="bea", part="dice-shelf/dice", agree=then["agree"])["code"] == 0 and "=> 5" in t.has("parts/dice.js")
        # The same for a newer one of what is there.
        _publish(t.h, "dice", _SCRIPT % 6); first = t.run("shelf-update", part="dice"); _publish(t.h, "dice", _SCRIPT % 7); then = t.run("shelf-update", part="dice", agree=first["agree"])
        assert "asks" in then and "=> 5" in t.has("parts/dice.js"), (then, t.has("parts/dice.js")); t.run("shelf-update", part="dice", agree=then["agree"]); assert "=> 7" in t.has("parts/dice.js")

def test_what_a_nixos_configuration_no_longer_gives_is_gone():
    """The lines of nix/module.nix for one agent, with what Nix would put into them, and the real programs."""
    text = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "nix/module.nix")).read(); each = text.split("""in ''\n""", 1)[1].split("""'') h.agents)}""", 1)[0]
    h = Home(lambda a: say("hi")); at = os.path.dirname(h.path) + "/repo"; git = lambda *a: subprocess.run(["git", "-C", at, "-c", "user.name=t", "-c", "user.email=t@example.org", "-c", "commit.gpgsign=false", *a], check=True, capture_output=True, text=True).stdout.strip()
    def commit(*runs): open(at + "/news/agent.md", "w").write("---\nformat 1\nname news\n" + "".join(f"run {r}\n" for r in runs) + "---\nHi.\n"); git("add", "-A"); git("commit", "-qm", "x"); return git("rev-parse", "HEAD")
    def switch(source, *give):
        """What the service would do for this configuration, whether it went well, and what the agent may run now."""
        gives = h.path + "/gives"; open(gives, "w").write("".join(f"run {g}\n" for g in give)); lines = each
        for name, value in (("${lib.escapeShellArg \"${d.source} at ${d.revision}\"}", f"'{source}'"), ("${lib.concatMapStringsSep \" \" (g: \"--give ${lib.escapeShellArg g}\") d.give}", " ".join(f"--give 'run {g}'" for g in give)), ("${a}", "news"), ("${gives}", gives)): assert name in lines, name; lines = lines.replace(name, value)
        lines = re.sub(r"\$\{lib\.optionalString.*\n", "\n", lines); assert "${" not in lines, lines
        out = subprocess.run(["bash", "-c", f"set -uo pipefail\ncd {h.path}; mkdir -p .placed; bad=0\n{lines}\nexit $bad"], env={**h.env, "PATH": BIN + ":" + os.environ["PATH"]}, capture_output=True, text=True, timeout=120)
        return out.returncode, sorted(re.findall("^run (.*)$", open(h.agent + "/../news/from").read(), re.M)), out.stdout + out.stderr
    try:
        os.makedirs(at + "/news"); git("init", "-q", "-b", "main"); h.start(); one = commit("sh", "python3"); here = f"file://{at}//news at "
        r = switch(here + one, "sh", "python3"); assert r[:2] == (0, ["python3", "sh"]), r
        # The source can't be reached, and what the owner took back is gone all the same.
        r = switch(f"file://{at}-gone//news at {one}", "sh"); assert r[:2] == (1, ["sh"]), r
        # The next version doesn't even ask for it any more, so there is nothing wrong.
        two = commit(); r = switch(here + two); assert r[:2] == (0, []), r; r = switch(here + two); assert r[0] == 0, r
        # A yes that couldn't be taken away is still to be taken away the next time.
        three = commit("sh", "python3"); r = switch(here + three, "sh", "python3"); assert r[:2] == (0, ["python3", "sh"]), r; real, each = each, each.replace("harness agent take", "false")
        r = switch(here + three, "sh"); each = real; assert r[:2] == (1, ["python3", "sh"]), r; r = switch(here + three, "sh"); assert r[:2] == (0, ["sh"]), r
    finally: h.run("stop"); h.close()

if __name__ == "__main__":
    import e2e
    e2e.main({n: f for n, f in globals().items() if getattr(f, "__module__", "") == "__main__"}, sys.argv[1:])
