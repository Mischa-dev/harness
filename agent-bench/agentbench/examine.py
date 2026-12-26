"""Asks code of an agent questions from outside. The code runs in a sandbox that never learns what the right answer is, and what
it says comes back as JSON and is compared here. So it can only be right by being right: leaving early, replacing `assert`,
objects that are equal to everything or a printed "OK" get it nowhere."""
import json, pathlib, secrets, tempfile
from . import box

ASK = r"""
import importlib, json, sys
job = json.loads(sys.stdin.read()); sys.path.insert(0, "/work"); out = []
real = sys.stdout; sys.stdout = sys.stderr
try: m = importlib.import_module(job["module"])
except BaseException as e: m = None; why = repr(e)
for name, args in job["calls"]:
    try: out.append(["gives", getattr(m, name)(*args)] if m else ["fails", why])
    except Exception as e: out.append(["raises", type(e).__name__])
try: said = json.dumps(out)
except Exception as e: said = json.dumps([["fails", "not plain data"]] * len(out))
real.write("\n" + job["mark"] + said + "\n"); real.flush()
"""


def lay(files, folder):
    for path, raw in files.items():
        p = pathlib.Path(folder, path); p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(raw if isinstance(raw, bytes) else raw.encode())


def ask(files, module, calls, seconds=20):
    """-> for each call ["gives", value], ["raises", name] or ["fails", why]."""
    mark = secrets.token_hex(8)
    with tempfile.TemporaryDirectory(prefix="examine-") as top:
        lay(files, top); job = json.dumps({"module": module, "calls": calls, "mark": mark})
        code, out, err = box.run([box.PYTHON, "-I", "-c", ASK], "/work", read=[(top, "/work")], stdin=job.encode(), seconds=seconds)
    for line in reversed(out.splitlines()):
        if line.startswith(mark):
            try: got = json.loads(line[len(mark):])
            except ValueError: break
            if isinstance(got, list) and len(got) == len(calls): return got
    return [["fails", f"no answer ({code})"]] * len(calls)


def same(a, b):
    """Equal, and of the same kinds: 1 isn't True, and 1.0 isn't 1."""
    if type(a) is not type(b): return False
    if isinstance(a, list): return len(a) == len(b) and all(map(same, a, b))
    if isinstance(a, dict): return a.keys() == b.keys() and all(same(a[k], b[k]) for k in a)
    return a == b


def right(files, module, name, inputs, truth, seconds=20):
    """How many of the inputs are answered as `truth`, a function here, answers them. A ValueError of the truth has to be one there too."""
    want = []
    for args in inputs:
        try: want.append(["gives", json.loads(json.dumps(truth(*args)))])
        except ValueError: want.append(["raises", "ValueError"])
    got = ask(files, module, [[name, a] for a in inputs], seconds)
    return sum(same(g, w) for g, w in zip(got, want)), len(want)


def program(files, args, seconds=20, stdin=""):
    """-> (exit code, what it printed), for a program in the work folder, on a copy that is thrown away."""
    with tempfile.TemporaryDirectory(prefix="examine-") as top:
        lay(files, top); code, out, _ = box.run([box.PYTHON, *args], "/work", write=[(top, "/work")], stdin=stdin.encode(), seconds=seconds)
    return code, out
