#!/usr/bin/env python3
"""Do the tests of `mcp_server.py` notice when a guard is gone? Each line breaks one in a copy, and the test beside it has to fail: controls.py [WORDS]"""
import os, pathlib, shutil, subprocess, sys, tempfile
HERE = pathlib.Path(__file__).resolve().parent; TOP = HERE.parents[1]
OWNER, WRONG, MANY, TOOL = "never counts as the owner", "says it wrong", "several programs", "has her as a tool"
BREAKS = [
    ("it starts for a name that is the owner's", 'if self.is_mine(): sys.exit(', "if False: sys.exit(", OWNER),
    ("a name that becomes the owner's goes on", 'if self.is_mine(): return self.shown(', "if False: return self.shown(", OWNER),
    ("what was kept goes in as the owner's", "taken = not self.is_mine() and self.channel", "taken = self.channel", OWNER),
    ("one reads the answer to another", 'if not t or t["peer"] != self.name: return self.shown(None, "There is no such question", True)', 'if not t: return self.shown(None, "There is no such question", True)', OWNER),
    ("a program can stop her", 'if words.strip() in ("/stop", "/resume") else words', "if False else words", OWNER),
    ("a second question goes under the first", 'if t and t["words"] != digest(words): return', "if False: return", OWNER),
    ("a tool takes what it doesn't know", "set(given) != {want}", "want not in given", WRONG),
    ("any version is fine", "if asked != NEW: raise", "if False: raise", WRONG),
    ("nobody has to say what they can do", 'if not isinstance(meta.get(META + "clientCapabilities"), dict): raise', "if False: raise", WRONG),
    ("the same words again are a new question", 't = self.tasks.open(self.name)\n            #', "t = None\n            #", MANY),
    ("whoever gave up still gets an answer", "if not silent: self.put(", "if True: self.put(", MANY),
    ("nobody takes over", "except SystemExit: time.sleep(1)", "except SystemExit: return", MANY),
    ("a question that was noted and not brought stays there", "        return self.until(id_, over)\n", "        return self.shown(self.tasks.wait(id_, 5, over))\n", MANY),
    ("the old way needs no beginning", "or not self.began: raise", "or False: raise", WRONG),
    ("the new way has no mark", 'return {"resultType": "complete", **out', "return {**out", TOOL),
]
if __name__ == "__main__":
    bad = ran = 0
    for what, old, new, test in BREAKS:
        if not all(w in what for w in sys.argv[1:]): continue
        ran += 1
        with tempfile.TemporaryDirectory(prefix="protocols-control-") as d:
            at = pathlib.Path(d) / "packs/protocols"; shutil.copytree(HERE, at, ignore=shutil.ignore_patterns("__pycache__", "test.py", "controls.py")); os.symlink(TOP / "sdk", f"{d}/sdk")
            text = (at / "mcp_server.py").read_text(); assert text.count(old) == 1, (what, text.count(old)); text = text.replace(old, new); compile(text, "mcp_server.py", "exec"); (at / "mcp_server.py").write_text(text)
            out = subprocess.run([sys.executable, HERE / "test.py", *test.split()], env={**{k: v for k, v in os.environ.items() if k != "PROTOCOLS_REAL"}, "PROTOCOLS_PACK": str(at), "PYTHONDONTWRITEBYTECODE": "1"}, capture_output=True, text=True, timeout=300); said = out.stdout + out.stderr
            seen = "FAIL" in said and "0 of 1 passed" in said and ("Error" in said or "TimeoutExpired" in said); bad += not seen; print("noticed    " if seen else "NOT NOTICED", what, "" if seen else said[-500:], flush=True)
    if not ran: print("No test has these words in its name.")
    sys.exit(bool(bad) or not ran)
