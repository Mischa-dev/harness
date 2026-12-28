#!/usr/bin/env python3
"""Do the tests notice when a guard is missing? Each line takes one away, and the test beside it has to fail: controls.py [WORDS]"""
import os, shutil, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__))
BREAKS = [
    ("that a worker's check held once is enough", ".delegation.py", "try: ok, why = look(line, end, may)", 'try: ok, why = (last["seal"].startswith("verified") or look(line, end, may)[0]), "no"', "later_worker_broke"),
    ("only the last worker's lines count", ".delegation.py", "    for k in kids:\n        if k.get(\"let_go\"): continue", "    for k in kids[-1:]:\n        if k.get(\"let_go\"): continue", "later_worker_broke"),
    ("files change hands without what they were held to", "children.js", "if (lost.length) return", "if (false) return", "nobody_gets"),
    ("a piece may have nothing that shows it", "children.js", 'if (changes.length && !mine.some(m => !bare(m).startsWith("same")) && host.config.bare !== "yes")', "if (false)", "nothing_could_show"),
    ("a worker gets at the key", "children.js", "/^\\s*must\\s+children(\\s|$)/", "/^never$/", "owner_s_own"),
    ("a line can run what the agent may not", ".delegation.py", 'if "*" not in may and what[0] not in may', "if False", "may_not_run"),
    ("a worker's word is enough", ".delegation.py", 'if k["changes"] and not k["must"]', 'if False and not k["must"]', "nothing_could_show"),
    ("a new request begins with a clean slate", "children.js", 'host.remove("touched") });', '{ host.remove("touched"); for (const k of host.keys()) if (k.startsWith("c:")) host.remove(k) } });', "over_days"),
    ("the agent can drop a line by saying so", "children.js", 'on("settle", ({ text }, host) => {', 'on("settle", ({ text }, host) => { { const m = /^\\/children drop (\\d+)/.exec(text), c = m && host.get("c:" + m[1]); if (c) host.set("c:" + m[1], { ...c, dropped: c.must }) }', "over_days"),
    ("contradictions are passed over", ".delegation.py", "if len(v) > 1: wrong", "if False: wrong", "different_things"),
    ("one that was replaced still has a say", ".delegation.py", 'if k["state"] == "reported" and not over(k)', 'if k["state"] == "reported"', "different_things"),
    ("the answer may say something else", ".delegation.py", 'for n, v in FACT.findall(str(did.get("claim", "")))', "for n, v in []", "different_things"),
    ("a signature isn't looked at", ".delegation.py", 'good = v["sign"] == sha(key + sha(key + body))', "good = True", "an_old_record"),
    ("a missing record means that nobody was hired", ".delegation.py", """if kept is None: raise CantTell(".children.json isn't here, so nobody knows who was hired before. Is the part `children` on?")""", 'kept = kept or {"text": did.get("claim", ""), "children": []}', "the_record_can"),
    ("a record of another answer will do", ".delegation.py", 'if plain(kept.get("text", "")) != plain(did.get("claim", ""))', "if False", "an_old_record"),
    ("the whole isn't looked at", ".delegation.py", '("the whole", plan.get("whole", []))', '("the whole", [])', "of_the_whole"),
    ("its line stays in the settings", "setup.py", 'if not l.startswith(LINE) and not', "if not", "to_the_byte"),
]
if __name__ == "__main__":
    bad = ran = 0
    for what, file, old, new, test in BREAKS:
        if not all(w in what for w in " ".join(sys.argv[1:]).split()): continue
        ran += 1
        with tempfile.TemporaryDirectory(prefix="delegation-control-") as d:
            for f in (".delegation.py", "children.js", "setup.py"): shutil.copy(f"{HERE}/{f}", d)
            text = open(f"{d}/{file}").read(); assert text.count(old) == 1, (what, text.count(old)); open(f"{d}/{file}", "w").write(text.replace(old, new))
            out = subprocess.run([sys.executable, HERE + "/test.py", test], env={**os.environ, "DELEGATION_PACK": d}, capture_output=True, text=True, timeout=300)
            # It has to fail in what the test looks at, and not because the broken file can't be used.
            seen = "FAILS" in out.stdout and "AssertionError" in out.stderr and "in setup\n" not in out.stderr; bad += not seen; print("noticed    " if seen else "NOT NOTICED", what, flush=True)
    if not ran: print("No test has these words in its name.")
    sys.exit(bool(bad) or not ran)
