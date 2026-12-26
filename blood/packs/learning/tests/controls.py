#!/usr/bin/env python3
"""Do the tests notice when something is broken? Each line breaks a part in one place, and the test beside it has to fail: controls.py [WORDS]"""
import os, shutil, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__)); PACK = os.path.dirname(HERE)
BREAKS = [
    ("a proposal is on without a yes", "parts/learning.js", 'host.set("new:" + w.name, next);\n    said_', 'accept(next, host);\n    said_', "from_finished"),
    ("one that harmed is proposed all the same", "parts/learning.js", 't.found === "harms" || t.found === "same"', "false", "makes_it_worse"),
    ("one case more is enough to let it on", "parts/learning.js", "t.after >= t.before + 2", "t.after > t.before", "auto_takes"),
    ("words from outside don't stop `auto`", "parts/learning.js", "&& !warnings(next).length", "", "words_of_a_page"),
    ("nobody notes that a tool brought words from outside", "parts/learning.js", "messages[0].outside === true", "false", "words_of_a_page"),
    ("strange addresses aren't named", "parts/learning.js", "return out.slice(0, 5) };\nconst secret", "return [] };\nconst secret", "falls_for"),
    ("all ways are in sight, always", "parts/learning.js", ".filter(x => x.n >= 2)", "", "many_ways"),
    ("what went badly doesn't count", "parts/learning.js", "lately.filter(x => !x).length >= 2", "false", "goes_badly"),
    ("nothing rests", "parts/learning.js", "< host.now() - rest)", "< 0)", "nobody_uses"),
    ("a trial has no limit", "parts/learning.js", "last - start + 2 * most > limit", "false", "stop_at_their"),
    ("cases aren't looked at", "parts/learning.js", ".filter(c => fresh(c, w, one))", "", "give_the_answer"),
    ("an older version isn't kept", "parts/learning.js", "older: was ? older(was) : []", "older: []", "versions_go"),
    ("a mail can become a note", "parts/corrections.js", 'if (from === 0 ||', 'if (true ||', "become_a_note"),
    ("a yes to a note is lost", "parts/corrections.js", 'host.set("allowed", key); ', '', "noted_at_once"),
    ("a correction isn't insisted on", "parts/corrections.js", 'host.config.insist !== "no"', "false", "a_correction_becomes"),
    ("a no teaches nothing", "parts/corrections.js", "if (no) {", "if (false) {", "a_no_is"),
    ("the agent can write into the other memory", "memory/recall.js", "args.by !== MARK", "false", "another_memory"),
    ("a note forgotten elsewhere is still found", "memory/recall.js", "if (!now || now.text !== h.text)", "if (false)", "what_is_forgotten"),
    ("what was erased is still in the file", "memory/shelf.py", """db.execute("insert into things(things) values('optimize')")""", "pass", "what_is_forgotten"),
    ("a mail gets into the other memory", "memory/recall.js", '(p.text || "").startsWith("Your owner (")) out.push({ id: `said ${m.at}', '(p.text || "") !== "") out.push({ id: `said ${m.at}', "a_reader_s"),
    ("what was there before doesn't come back", "setup.py", 'b.get("wrote") == text', "False", "all_of_it"),
]
if __name__ == "__main__":
    bad = ran = 0
    for what, part, old, new, test in BREAKS:
        if not all(w in what for w in " ".join(sys.argv[1:]).split()): continue
        ran += 1
        with tempfile.TemporaryDirectory(prefix="learning-control-") as d:
            shutil.copytree(PACK, d, dirs_exist_ok=True, ignore=shutil.ignore_patterns("tests")); at = f"{d}/{part}"; text = open(at).read(); assert text.count(old) == 1, (what, text.count(old)); open(at, "w").write(text.replace(old, new))
            out = subprocess.run([sys.executable, HERE + "/test.py", test], env={**os.environ, "LEARNING_PACK": d}, capture_output=True, text=True, timeout=120)
            # It has to fail in what the test looks at, and not because the broken part can't be added.
            seen = "FAILS" in out.stdout and ("AssertionError" in out.stderr or "TimeoutError" in out.stderr) and "in add\n" not in out.stderr; bad += not seen
            print("noticed    " if seen else "NOT NOTICED", what, flush=True)
    if not ran: print("No test has these words in its name.")
    sys.exit(bool(bad) or not ran)
