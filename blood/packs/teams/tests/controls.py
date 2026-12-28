#!/usr/bin/env python3
"""Do the tests notice when something is broken? Each line breaks the pack in one place, and the test beside it has to fail: controls.py [WORDS]"""
import os, shutil, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__)); PACK = os.path.dirname(HERE)
BREAKS = [
    ("it is told again without looking whether it knows", "runner.py", 'if not seen["there"] and not seen["gone"]:', 'if j["paper"].get("told", -1) < 0 or not seen["there"]:', "killed_at_any"),
    ("a notice is sent under a new key each time", "runner.py", 'key=f"board-note-{n[\'id\']}-{int(n[\'at\'])}"', 'key=f"board-note-{time.time()}"', "killed_at_any"),
    ("circles aren't looked for", "crew.py", "        circle(self.jobs)\n", "", "mistakes_in"),
    ("folders inside of others don't count", "board.py", 'p.startswith(q + "/") or q.startswith(p + "/")', "False", "what_changes_the_same"),
    ("a job is tried for ever", "board.py", 'if tries < most else ("failed"', 'if True else ("failed"', "a_poisoned"),
    ("what was done outside doesn't matter", "board.py", "isn't begun again by itself\") if acts else", "isn't begun again by itself\") if False else", "done_outside"),
    ("nobody looks at the time", "runner.py", 'late = self.board.clock() > j["until"]', "late = False", "that_never_ends"),
    ("a yes is for the job and not for its words", "board.py", 'and code=? and used=0", (j["id"], self.seal(j)))', 'and used=0", (j["id"],))', "doesn_t_outlive"),
    ("a letter to the board counts as a yes", "runner.py", 'if to == "yes": return ', 'if to == "yes": j = self.board.job(1); return self.board.allow(1, self.board.code(j), "a letter") ', "with_allow_say"),
    ("one line to the harness watches everybody", "runner.py", 'lines.append(Line(self.home)); lines[-1].send({"watch": w})', 'lines.append(Line(self.home)); lines[-1].send({"watch": self.lead or w})', "noticed_at_once"),
    ("a no counts as a yes", "runner.py", 'if got[-1]["yes"]:', "if got:", "a_no_drops"),
    ("strange words are put into the job", "board.py", 'if d["paper"].get("outside"): out', "if False: out", "an_event_starts"),
    ("an event counts each time it comes", "teams.py", 'once=f"event {name} {id_} {c.name}"', "once=None", "an_event_starts"),
    ("a signature isn't looked at", "hook.py", 'return id_ if any(', 'return id_ if True or any(', "a_webhook"),
    ("an old delivery is taken", "hook.py", "abs(now - int(at)) > 300", "False", "a_webhook"),
    ("the last job isn't held to what came before", "crew.py", '            if j["all"]: j["must"] = everything(j, jobs)\n', "            pass\n", "a_crew_does"),
    ("an answer begins a new life", "board.py", 'json.dumps({**j["paper"], "turns": [*j["paper"].get("turns", []), words], "needs": None})', 'json.dumps({"words": words})', "goes_to_a_person"),
    ("a limit is only written down", "board.py", 'if self.over(j["run"]): return', "if False: return", "spent_its_limit"),
    ("one id for two things in the workspace", "workspace.py", 'f"status-{t.get(', 'f"said-1" or f"{t.get(', "a_task_that"),
    ("a claim that is lost isn't noticed", "workspace.py", "if r[\"state\"] == \"left\" or time.time() > r[\"claimed\"] + self.minutes * 60 / 2:", "if False:", "a_claim_that"),
    ("a stopped job lets others in at once", "board.py", 'or any(l["job"] == j["id"] for l in there)', "", "waits_until_it_has_stopped"),
    ("two threads share a line to the board", "board.py", 'if not (db := getattr(self.own, "db", None)):\n            db = self.own.db = sqlite3.connect(self.path, timeout=30, isolation_level=None)', 'if not (db := vars(self).get("one")):\n            db = self.one = sqlite3.connect(self.path, timeout=30, isolation_level=None, check_same_thread=False)', "both_see_all"),
    ("letters to the board are left behind", "teams.py", "if mine or", "if False and", "to_the_byte"),
    ("the lines in the settings stay", "teams.py", "else ours(t))", "else t)", "somebody_changed"),
]
if __name__ == "__main__":
    bad = ran = 0
    for what, part, old, new, test in BREAKS:
        if not all(w in what for w in " ".join(sys.argv[1:]).split()): continue
        ran += 1
        with tempfile.TemporaryDirectory(prefix="teams-control-") as d:
            shutil.copytree(PACK, d, dirs_exist_ok=True, ignore=shutil.ignore_patterns("tests", "__pycache__")); at = f"{d}/{part}"; text = open(at).read(); assert text.count(old) == 1, (what, text.count(old)); open(at, "w").write(text.replace(old, new))
            out = subprocess.run([sys.executable, HERE + "/test.py", test], env={**os.environ, "TEAMS_PACK": d}, capture_output=True, text=True, timeout=300)
            # It has to fail in what the test looks at, and not because the broken file can't be read.
            seen = "FAILS" in out.stdout and ("AssertionError" in out.stderr or "TimeoutError" in out.stderr) and "SyntaxError" not in out.stderr; bad += not seen
            print("noticed    " if seen else "NOT NOTICED", what, flush=True)
    if not ran: print("No test has these words in its name.")
    sys.exit(bool(bad) or not ran)
