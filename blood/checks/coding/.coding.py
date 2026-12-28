#!/usr/bin/env python3
"""Looks at a change of code the way a careful reviewer would, on the harness's copy and not on the agent's word.

    must coding with before run ["python3", ".coding.py", "--tests", "python3 -m unittest", "--reproduces", "python3 -m unittest owner_tests.test_issue", "--own", "owner_tests"]

It stops at nothing and tells all it finds. It ends with 0 if everything holds, with 1 if something doesn't, and with 77 if it
can't tell. Python 3.9 and nothing else.
"""
import argparse, filecmp, fnmatch, os, pathlib, re, shlex, shutil, subprocess, sys, tempfile

HERE, BEFORE = pathlib.Path("."), pathlib.Path(".before")
# What is in the folder of this check was laid over the copy by the harness, and isn't the agent's.
MINE = [p for p in os.environ.get("CODING_OWN", "").split(":") if p]
LEAVES = shutil.ignore_patterns(".before", ".git", "__pycache__", "node_modules", "target")

class CantTell(Exception): pass

def counted(text):
    """How many tests ran, by the words of the runners there are. None if it doesn't say."""
    n, known = 0, False
    for pattern in (r"^Ran (\d+) tests?", r"^test result: .*?(\d+) passed", r"^(?:# |ℹ )pass (\d+)", r"(\d+) passed.* in [\d.]+", r"^\s*Tests:.*?(\d+) passed"):
        for m in re.finditer(pattern, text, re.M): n += int(m[1]); known = True
    go = len(re.findall(r"^--- PASS", text, re.M))
    left_out = sum(int(x) for x in re.findall(r"^(?:OK|FAILED) \(.*?skipped=(\d+)", text, re.M))
    return max(0, n + go - left_out) if known or go else None

def run(command, where, seconds):
    try: r = subprocess.run(shlex.split(command), cwd=where, capture_output=True, text=True, errors="replace", timeout=seconds)
    except FileNotFoundError: raise CantTell(f"there is no program `{shlex.split(command)[0]}`")
    except subprocess.TimeoutExpired: raise CantTell(f"`{command}` took more than {seconds} seconds")
    return r.returncode, (r.stdout + r.stderr).strip()

def files(root):
    out = {}
    for folder, dirs, names in os.walk(root):
        dirs[:] = [d for d in dirs if d not in (".before", ".git", "__pycache__", "node_modules", "target", ".evidence")]
        for n in names:
            p = pathlib.Path(folder, n); out[str(p.relative_to(root))] = p
    return out

def same(a, b):
    if a.is_symlink() or b.is_symlink(): return a.is_symlink() and b.is_symlink() and os.readlink(a) == os.readlink(b)
    return filecmp.cmp(a, b, shallow=False) and a.stat().st_mode & 0o100 == b.stat().st_mode & 0o100

def tail(text, n=1200): return text if len(text) <= n else "..." + text[-n:]
def fits(name, patterns): return any(fnmatch.fnmatch(name, p) or name.startswith(p.rstrip("/") + "/") for p in patterns)

def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--tests", action="append", default=[], metavar="COMMAND", help="has to end well, with at least one test")
    a.add_argument("--reproduces", action="append", default=[], metavar="COMMAND", help="has to fail on the work as it was, and end well now")
    a.add_argument("--build", action="append", default=[], metavar="COMMAND", help="has to end well")
    a.add_argument("--lint", action="append", default=[], metavar="COMMAND", help="may say nothing that it didn't say before")
    a.add_argument("--only", action="append", default=[], metavar="PATHS", help="nothing else may have changed. A folder, or a pattern such as '*.py'")
    a.add_argument("--old-tests", action="append", default=[], metavar="PATHS", help="tests that were there before have to hold as they were, whatever became of them")
    a.add_argument("--own", action="append", default=[], metavar="PATHS", help="files of yours beside this one, which the work before gets too")
    a.add_argument("--within", type=int, default=240, metavar="SECONDS", help="for each command")
    o = a.parse_args()
    if not (o.tests or o.reproduces or o.build or o.lint or o.only or o.old_tests): a.error("say what to look at")
    needs = o.reproduces or o.lint or o.only or o.old_tests
    if needs and not BEFORE.is_dir(): raise CantTell("the work as it was isn't here. The line needs `with before`")
    own = [pathlib.Path(__file__).name, *o.own, *MINE]
    wrong, unsure, held, ran = [], [], [], 0

    now, old = files(HERE), files(BEFORE) if needs else {}
    changed = sorted(n for n in now.keys() | old.keys() if not fits(n, own) and (n not in now or n not in old or not same(now[n], old[n]))) if needs else []
    if o.only:
        strays = [n for n in changed if not fits(n, o.only)]
        if strays: wrong.append("These changed too, and nobody asked for that: " + ", ".join(strays[:20]))
        else: held.append(f"nothing else changed ({len(changed)} files)")

    for c in o.build:
        code, said = run(c, HERE, o.within)
        if code: wrong.append(f"`{c}` ends with {code}:\n{tail(said)}")
        else: held.append(f"`{c}` ends well")

    for c in o.tests:
        code, said = run(c, HERE, o.within); n = counted(said)
        if code: wrong.append(f"`{c}` ends with {code}:\n{tail(said)}")
        elif not n: unsure.append(f"`{c}` ended well, but it doesn't say that any test ran")
        else: ran += n; held.append(f"`{c}` holds ({n})")

    if o.reproduces:
        # The same tests on the work as it was. If they pass there, they don't show that anything was repaired.
        for p in o.own:
            for name, path in files(HERE).items():
                if fits(name, [p]): (BEFORE / name).parent.mkdir(parents=True, exist_ok=True); shutil.copy2(path, BEFORE / name)
        for c in o.reproduces:
            code, said = run(c, HERE, o.within); n = counted(said)
            was, before = run(c, BEFORE, o.within)
            if code: wrong.append(f"`{c}` still ends with {code}:\n{tail(said)}")
            elif not n: unsure.append(f"`{c}` ended well, but it doesn't say that any test ran")
            elif was == 0: unsure.append(f"`{c}` passed before the change too, so it doesn't show that anything was repaired")
            elif counted(before) is None: unsure.append(f"`{c}` couldn't run on the work as it was, so it doesn't show what was wrong:\n{tail(before, 400)}")
            else: ran += n; held.append(f"`{c}` failed before and holds now ({n})")

    if o.old_tests:
        tests = {n: p for n, p in old.items() if fits(n, o.old_tests) and not fits(n, own)}
        touched = [n for n in tests if n in changed]
        if not tests: unsure.append("there were no tests before that match " + " ".join(o.old_tests))
        elif touched:
            with tempfile.TemporaryDirectory() as d:
                there = pathlib.Path(d) / "work"; shutil.copytree(HERE, there, symlinks=True, ignore=LEAVES)
                for n in touched:
                    to = there / n; to.parent.mkdir(parents=True, exist_ok=True)
                    if to.is_symlink() or to.exists(): to.unlink()
                    shutil.copy2(tests[n], to, follow_symlinks=False)
                for c in o.tests:
                    code, said = run(c, there, o.within); n = counted(said)
                    if code: wrong.append(f"With the tests as they were ({', '.join(touched[:8])}), `{c}` ends with {code}:\n{tail(said)}")
                    elif not n: unsure.append(f"with the tests as they were, `{c}` doesn't say that any test ran")
                    else: held.append(f"it holds with the tests as they were too ({n})")
        else: held.append("no test that was there before was changed")

    for c in o.lint:
        # Line numbers move, so only what is said counts.
        plain = lambda text: [re.sub(r"\d+", "N", l).strip() for l in text.splitlines() if l.strip()]
        _, said = run(c, HERE, o.within); _, before = run(c, BEFORE, o.within)
        known = plain(before)
        new = [l for l, p in zip([l for l in said.splitlines() if l.strip()], plain(said)) if not (p in known and (known.remove(p) or True))]
        new = [l for l in new if not re.match(r"^\s*(Found|All checks|\d+ (errors?|warnings?|problems?))", l)]
        if new: wrong.append(f"`{c}` finds what wasn't there before:\n" + tail("\n".join(new)))
        else: held.append(f"`{c}` finds nothing new")

    for w in wrong: print("Doesn't hold: " + w)
    for u in unsure: print("Can't be told: " + u)
    for h in held: print("Holds: " + h)
    if ran: print(f"Ran {ran} tests")
    return 1 if wrong else 77 if unsure else 0

if __name__ == "__main__":
    try: sys.exit(main())
    except CantTell as e: print(f"Can't be told: {e}"); sys.exit(77)
