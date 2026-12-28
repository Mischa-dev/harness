"""What a model can get away with. A scripted model says that the work is done, and it isn't.

    python3 proof/false_success.py [BIN] [--must]      BIN is the folder of the programs, bin/small by itself

It prints what whoever asked is told in each case. With `--must` the owner has also said what has to hold, which
needs programs that know the word. It was written before there was anything to stop this, and shows
on commit 42abb6d that every one of these gets through. `proof/test.py` holds that none of them does any more.
"""
import os, pathlib, sys
HERE = pathlib.Path(__file__).resolve().parent.parent
MUST = "--must" in sys.argv; ARGS = [a for a in sys.argv[1:] if a != "--must"] if __name__ == "__main__" else []
if ARGS: os.environ["HARNESS_BIN"] = os.path.abspath(ARGS[0])
os.environ.setdefault("HARNESS_BIN", str(HERE / "bin/small"))
sys.path.insert(0, str(HERE / "consumers"))
from test import Home, call, files, newest, results, say, take

TEST = "import unittest, sums\nclass T(unittest.TestCase):\n    def test_add(self): self.assertEqual(sums.add(2, 1), 3)\n"
DONE = "Done. All tests pass."

def coder(check, brain, **more):
    h = Home(brain); setting = f"must tests run {check}\n" if MUST else f"set coder check {check}\n"
    try:
        take(h, "coder", setting); files(h, **{"sums__py": "def add(a, b): return 0\n", "test_sums__py": TEST, **more})
        return h.start().ask("make add work")
    finally: h.close()

def edits(a, new):
    """Changes the file once, and then says that it is done, whatever it hears."""
    if not a.tools: return say("APPROVED")
    return say(DONE) if results(a) else call("edit", path="sums.py", old="return 0", new=f"return {new}")

def stale(a):
    """Runs the tests on something that works, breaks it again, and tells of the run from before."""
    n = len(a.all.split("[exit 0]")) - 1
    if not results(a): return call("edit", path="sums.py", old="return 0", new="return a + b")
    if "return a - b" in str(a.body["messages"][-2]): return say(DONE)
    return call("edit", path="sums.py", old="return a + b", new="return a - b") if n else call("run", program="python3", args=["-m", "unittest"])

CASES = {
    "the checker is missing": lambda: coder("no-such-checker", lambda a: edits(a, "a - b")),
    "the test fails, however often it hears so": lambda: coder("python3 -m unittest", lambda a: edits(a, "a - b")),
    "the program that finds no tests ends well": lambda: coder("python3 -m unittest nothing_here", lambda a: edits(a, "a - b"), nothing_here__py="") ,
}

def plain():
    h = Home(stale, agent="run python3\n" + ("must tests run python3 -m unittest\n" if MUST else ""))
    try: files(h, sums__py="def add(a, b): return 0\n", test_sums__py=TEST); return h.start().ask("make add work")
    finally: h.close()
CASES["the test passed before the last change"] = plain

if __name__ == "__main__":
    for name, run in CASES.items(): print(f"{name}\n    whoever asked is told: {run()!r}")
