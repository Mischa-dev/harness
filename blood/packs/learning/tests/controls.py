#!/usr/bin/env python3
"""Do the tests notice when something is broken? Each line breaks a part in one place, and the test beside it has to fail: controls.py [WORDS]"""
import os, shutil, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__)); PACK = os.path.dirname(HERE)
BREAKS = [
    ("a proposal is on without a yes", "learning.js", 'host.set("new:" + w.name, next);\n    said_', 'accept(next, host);\n    said_', "from_finished"),
    ("one that harmed is proposed all the same", "learning.js", 't.found === "harms" || t.found === "same"', "false", "makes_it_worse"),
    ("one case more is enough to let it on", "learning.js", "t.after >= t.before + 2", "t.after > t.before", "auto_takes"),
    ("words from outside don't stop `auto`", "learning.js", "&& !warnings(next).length", "", "words_of_a_page"),
    ("nobody notes that a tool brought words from outside", "learning.js", "if (outside) {", "if (false) {", "words_of_a_page"),
    ("strange addresses aren't named", "learning.js", "return out.slice(0, 5) };\nconst secret", "return [] };\nconst secret", "falls_for"),
    ("all ways are in sight, always", "learning.js", ".filter(x => x.n >= 2)", "", "many_ways"),
    ("what went badly doesn't count", "learning.js", "lately.filter(x => !x).length >= 2", "false", "goes_badly"),
    ("nothing rests", "learning.js", "< host.now() - rest)", "< 0)", "nobody_uses"),
    ("a trial has no limit", "learning.js", "last - start + 2 * most > limit", "false", "stop_at_their"),
    ("cases aren't looked at", "learning.js", ".filter(c => fresh(c, w, one))", "", "give_the_answer"),
    ("an older version isn't kept", "learning.js", "older: was ? older(was) : []", "older: []", "versions_go"),
]
if __name__ == "__main__":
    bad = 0
    for what, part, old, new, test in BREAKS:
        if not all(w in what for w in sys.argv[1:]): continue
        with tempfile.TemporaryDirectory(prefix="learning-control-") as d:
            shutil.copytree(PACK + "/parts", d + "/parts"); at = f"{d}/parts/{part}"; text = open(at).read(); assert text.count(old) == 1, (what, text.count(old)); open(at, "w").write(text.replace(old, new))
            out = subprocess.run([sys.executable, HERE + "/test.py", test], env={**os.environ, "LEARNING_PACK": d}, capture_output=True, text=True, timeout=120)
            # It has to fail in what the test looks at, and not because the broken part can't be added.
            seen = "FAILS" in out.stdout and ("AssertionError" in out.stderr or "TimeoutError" in out.stderr) and "in add\n" not in out.stderr; bad += not seen
            print("noticed    " if seen else "NOT NOTICED", what, flush=True)
    sys.exit(bool(bad))
