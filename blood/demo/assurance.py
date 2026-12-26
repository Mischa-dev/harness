#!/usr/bin/env python3
"""What a verdict is worth, shown and checked: assurance.py. The harness, the sandbox and the checks are real, and the model is a few rules.

One piece of work is verified. Then the work, what has to hold, the checker and the worker's branch are changed, one at a time,
and each time the old verdict has to be gone. After that come a kill in the middle of a check, a checker that isn't there,
and a mistake that was real once. It ends with 1 if anything isn't as it says."""
import importlib.util, os, pathlib, subprocess, sys, tempfile
HERE = pathlib.Path(__file__).resolve().parent.parent
os.environ.setdefault("HARNESS_BIN", str(HERE / "bin/small")); sys.path[:0] = [str(HERE / "consumers"), str(HERE / "proof")]
spec = importlib.util.spec_from_file_location("tried", HERE / "proof/test.py"); tried = importlib.util.module_from_spec(spec); spec.loader.exec_module(tried)
World, good, bad, told, with_worker, TEST, UNITTEST = (getattr(tried, n) for n in ("World", "good", "bad", "told", "with_worker", "TEST", "UNITTEST"))

wrong = []
def show(what, how, fine):
    print(f"{'  ' if fine else '! '}{what:64}{how}", flush=True)
    if not fine: wrong.append(what)

def proof(w):
    """What `harness proof` says of the work as it is now, and its exit code, which is 0 for verified and nothing else."""
    out = w.h.run("proof", "ada"); lines = out.stdout.strip().splitlines(); return out.returncode, lines[0] if lines else "nothing"

def changed(what, change, must=UNITTEST, tools=""):
    """Does the work, sees it verified, changes one thing, and looks again."""
    with World(good, must) as w:
        if tools: w.h.edit("settings", lambda t: f"programs {tools}\n" + t)
        own = pathlib.Path(w.h.agent) / "checks/tests"; own.mkdir(parents=True); (own / "test_sums.py").write_text(TEST)
        r = w.ask(); code, _ = proof(w); assert told(r) and code == 0, (r, proof(w))
        change(w, own); code, said = proof(w); show(f"… {what}", said, code != 0)

def main():
    print("A task is done, and what has to hold is seen to hold:")
    with World(good) as w: r = w.ask(); code, said = proof(w); show("the work as it was checked", said + ", " + r[r.index("`tests`"):-1], told(r) and code == 0)
    print("\nEach of these takes the verdict away:")
    changed("the work is changed", lambda w, _: w.path("sums.py").write_text("def add(a, b): return a - b\n"))
    changed("a file is added to it that nobody asked for", lambda w, _: w.path("new.py").write_text("x = 1\n"))
    changed("something more has to hold", lambda w, _: open(w.h.agent + "/settings", "a").write("must more run python3 -c pass\n"))
    changed("the owner's test is another one", lambda w, own: (own / "test_sums.py").write_text(TEST + "\n# stricter\n"))
    with tempfile.TemporaryDirectory(dir=os.path.expanduser("~")) as d:
        judge = pathlib.Path(d, "judge"); judge.write_text("#!/bin/sh\nexec python3 -m unittest\n"); judge.chmod(0o755)
        changed("the program that checks is another version", lambda w, _: judge.write_text("#!/bin/sh\nexec python3 -m unittest -q\n"), "must tests run judge\n", tools=d)
    print("\nWhat a worker did counts for its work and no other:")
    def git(w):
        for args in (["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "start"]): subprocess.run(["git", "-C", w.path(""), "-c", "user.name=Sam", "-c", "user.email=s@localhost", *args], check=True, capture_output=True)
    for how, verdict in ((good, "verified."), (bad, "not verified.")):
        report = []; with_worker(how, "Repair add in sums.py.", ["@repair"], report, must=UNITTEST, agent="git yes\n", start=git)
        show(f"a worker that repairs it {'well' if how is good else 'badly'}", "its report says: " + verdict, f"[Checked by the harness: {verdict}" in report[0])
    print("\nWhen things go wrong:")
    for name, what in (("a_crash_during_a_check_forgets_nothing", "killed in the middle of a check, it goes on and answers once"), ("a_checker_that_is_missing_is_never_a_yes", "the checker isn't there: couldn't be checked, and no yes"),
                       ("a_harness_without_the_checker_says_no", "without `harness-prove` there is no verdict at all"), ("what_holds_apart_has_to_hold_together", "two workers whose halves don't fit are found out"),
                       ("a_model_cant_write_the_verdict_itself", "a model that writes the harness's line has it taken out")):
        try: getattr(tried, "test_" + name)(); show(what, "ok", True)
        except Exception as e: show(what, f"{type(e).__name__}: {str(e)[:200]}", False)
    print("\n" + (f"{len(wrong)} aren't as they should be: " + ", ".join(wrong) if wrong else "All as it should be.")); return bool(wrong)

if __name__ == "__main__": sys.exit(main())
