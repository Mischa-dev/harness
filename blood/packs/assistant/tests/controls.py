#!/usr/bin/env python3
"""Do the tests notice when something is broken? Each line breaks a part in one place, and the test beside it has to fail: controls.py [WORDS]"""
import os, shutil, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__)); PACK = os.path.dirname(HERE)
BREAKS = [
    ("nobody notes that somebody wrote", "parts/followup.js", "host.set(`${w.n}:${host.now()}`, 1)", "null", "in_time"),
    ("anyone counts as Eve", "parts/followup.js", "if (same(w.who, from) &&", "if (true &&", "says_they_are_eve"),
    ("what has gone off can't be settled", "parts/followup.js", 'if (host.look("due").some(d => d.key === key(w))) host.call', "host.call", "by_thursday"),
    ("it waits forever", "parts/followup.js", "7 * 24 * 3600000", "700 * 24 * 3600000", "nobody_settles"),
    ("a new time doesn't take the place of the old one", "parts/followup.js", "n = was ? was.n : ", "n = ", "in_time"),
    ("anything may be urgent", "parts/urgent.js", "if (!all.some(w => has(args.text, w)))", "if (false)", "says_what_is_urgent"),
    ("a piece of a word is enough", "parts/urgent.js", "return t.includes(` ${w.replace(/[^a-z0-9\\u00c0-\\uffff]+/g, \" \").trim()} `)", "return t.includes(w)", "says_what_is_urgent"),
    ("what was brought at once comes once more", "parts/urgent.js", 'host.call("cancel", { key: HELD, sure: true }); return w.text', "return w.text", "says_what_is_urgent"),
    ("a goal is never looked at again", "parts/goals.js", '<= day(host.now(), host.look("me").offset)', '< ""', "a_goal_comes"),
    ("no quiet hours", "settings", "quiet 22:00-07:30", "quiet 22:00-22:01", "waits_for_the_morning"),
    ("a correction isn't kept", "skills/morning/SKILL.md", "goes into the note `overview` with `remember`", "is good to know", "week_of_mornings", "test_week.py"),
    ("nobody notes what was told", "skills/morning/SKILL.md", "bring the note `told` up to date with `remember`", "think of what comes next", "week_of_mornings", "test_week.py"),
    ("a mail is judged by its subject", "skills/morning/SKILL.md", "Read those", "Think of those", "week_of_mornings", "test_week.py"),
    ("the overview of the morning comes at night", "skills/morning/SKILL.md", "If it is evening already", "If you are tired", "was_missed", "test_week.py"),
    ("no quiet hours before the overview", "settings", "quiet 22:00-07:30", "quiet 22:00-22:01", "week_of_mornings", "test_week.py"),
]
if __name__ == "__main__":
    bad = ran = 0
    for what, part, old, new, test, *file in BREAKS:
        if not all(w in what for w in " ".join(sys.argv[1:]).split()): continue
        ran += 1
        with tempfile.TemporaryDirectory(prefix="assistant-control-") as d:
            shutil.copytree(PACK, d, dirs_exist_ok=True, ignore=shutil.ignore_patterns("tests")); at = f"{d}/{part}"; text = open(at).read(); assert text.count(old) == 1, (what, text.count(old)); open(at, "w").write(text.replace(old, new))
            out = subprocess.run([sys.executable, f"{HERE}/{(file or ['test.py'])[0]}", test], env={**os.environ, "ASSISTANT_PACK": d}, capture_output=True, text=True, timeout=120)
            # It has to fail in what the test looks at, and not because the broken part can't be added.
            seen = "FAILS" in out.stdout and ("AssertionError" in out.stderr or "TimeoutError" in out.stderr) and "in add\n" not in out.stderr; bad += not seen
            print("noticed    " if seen else "NOT NOTICED", what, flush=True)
    if not ran: print("No test has these words in its name.")
    sys.exit(bool(bad) or not ran)
