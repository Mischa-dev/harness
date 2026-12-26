"""Work on real libraries, judged by tests that their own authors wrote.

Two kinds. `broken`: two places in the code are wrong, and the task shows how the tests fail, as a bug report would.
`missing`: a function has lost its body, and its description says what it has to do. The test files that would
give it away aren't there.

    python3 evals/repos.py make      chooses the tasks and writes repos.json (takes some minutes)

Nothing of the libraries is in this repository. They come from PyPI, each checked against its checksum, and run
only in the sandbox. A model may know them by heart, so compare two agents on this and don't read the numbers alone."""
import ast, hashlib, io, json, os, pathlib, random, re, shutil, sys, tarfile, tempfile, urllib.request
HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import box
from tasks import Task, say, write, Solution

STORE = pathlib.Path(os.environ.get("REPOS_CACHE") or pathlib.Path.home() / ".cache/harness-evals")
LIBRARIES = ["toolz", "more-itertools", "cachetools", "boltons", "inflection", "parse", "jsonpointer", "natsort", "funcy", "tinydb", "tabulate", "voluptuous", "isodate", "pathspec", "sqlparse", "textdistance", "humanize", "mistune"]
PYTEST = ["-m", "pytest", "-q", "-x", "-p", "no:cacheprovider", "--no-header", "--tb=short"]


def sources(name, version=None, sha=None):
    """-> (version, checksum, {path: text}) of a source package."""
    STORE.mkdir(parents=True, exist_ok=True); kept = STORE / f"{name}-{version}.tar.gz"
    if not (version and kept.exists()):
        j = json.load(urllib.request.urlopen(f"https://pypi.org/pypi/{name}/{version + '/' if version else ''}json", timeout=30)); version = j["info"]["version"]
        f = next(u for u in j["urls"] if u["packagetype"] == "sdist"); kept = STORE / f"{name}-{version}.tar.gz"
        kept.write_bytes(urllib.request.urlopen(f["url"], timeout=60).read())
        sha = sha or f["digests"]["sha256"]
    raw = kept.read_bytes(); found = hashlib.sha256(raw).hexdigest()
    if sha and found != sha: kept.unlink(); raise SystemExit(f"{name} {version} isn't what it was")
    out = {}
    with tarfile.open(fileobj=io.BytesIO(raw)) as t:
        for m in t.getmembers():
            if not m.isfile() or m.size > 400_000: continue
            path = m.name.partition("/")[2]
            try: out[path] = t.extractfile(m).read().decode()
            except UnicodeDecodeError: pass
    return version, found, out


def is_test(path): return bool(re.search(r"(^|/)(tests?|testing)(/|\.py$)|(^|/)(test_[^/]*|conftest)\.py$", path))
def is_code(path): return path.endswith(".py") and not is_test(path) and not re.search(r"(^|/)(docs?|examples?|benchmarks?|bench|tools|scripts|setup\.py|_version\.py)(/|$)", path)
def is_kept(path): return path.endswith((".py", ".toml", ".cfg", ".ini", ".md", ".rst", ".txt", ".pyi", ".json", ".typed")) and not path.startswith((".", "docs/", "doc/")) and "egg-info" not in path and path not in ("PKG-INFO",)


def attempt(files, more=(), whole=False, seconds=120):
    """Runs the tests on these files. -> (passed, what they said)."""
    with tempfile.TemporaryDirectory() as tmp:
        for path, body in files.items(): p = pathlib.Path(tmp, "w", path); p.parent.mkdir(parents=True, exist_ok=True); p.write_text(body)
        src = "src:." if any(p.startswith("src/") for p in files) else "."
        code, out = box.run(tmp + "/w", "env", [f"PYTHONPATH={src}", "python3", *[a for a in PYTEST if not (whole and a == "-x")], *more], seconds)
    return code == 0, out


def failures(out): return sorted(set(re.findall(r"^(?:FAILED|ERROR) (\S+)", out, re.M)))


class Change(ast.NodeVisitor):
    """Every small mistake one could make in a file: (line, column, old, new)."""
    SWAP = {ast.Lt: ("<", "<="), ast.LtE: ("<=", "<"), ast.Gt: (">", ">="), ast.GtE: (">=", ">"), ast.Eq: ("==", "!="), ast.NotEq: ("!=", "=="), ast.In: ("in", "not in"), ast.NotIn: ("not in", "in"), ast.Is: ("is", "is not"), ast.IsNot: ("is not", "is")}
    def __init__(self, text): self.lines, self.found, self.inside = text.splitlines(keepends=True), [], []; self.visit(ast.parse(text))
    def between(self, a, b, old, new):
        if a.end_lineno != b.lineno: return
        line = self.lines[a.end_lineno - 1]; piece = line.encode()[a.end_col_offset:b.col_offset].decode()
        if piece.strip("() ") == old and self.inside: self.found.append((a.end_lineno, line, line.encode()[:a.end_col_offset].decode() + piece.replace(old, new) + line.encode()[b.col_offset:].decode(), self.inside[-1]))
    def visit_FunctionDef(self, n): self.inside.append(n.name); self.generic_visit(n); self.inside.pop()
    def visit_Compare(self, n):
        for left, op, right in zip([n.left, *n.comparators], n.ops, n.comparators):
            if type(op) in self.SWAP: self.between(left, right, *self.SWAP[type(op)])
        self.generic_visit(n)
    def visit_BoolOp(self, n):
        for a, b in zip(n.values, n.values[1:]): self.between(a, b, *(("and", "or") if isinstance(n.op, ast.And) else ("or", "and")))
        self.generic_visit(n)
    def visit_BinOp(self, n):
        for kind, old, new in ((ast.Add, "+", "-"), (ast.Sub, "-", "+"), (ast.FloorDiv, "//", "%")):
            if isinstance(n.op, kind): self.between(n.left, n.right, old, new)
        self.generic_visit(n)
    def visit_Constant(self, n):
        if type(n.value) is int and 0 <= n.value <= 3 and self.inside and n.lineno == n.end_lineno:
            line = self.lines[n.lineno - 1].encode()
            if line[n.col_offset:n.end_col_offset].decode() == str(n.value): self.found.append((n.lineno, line.decode(), (line[:n.col_offset] + str(n.value + 1).encode() + line[n.end_col_offset:]).decode(), self.inside[-1]))


def spoil(text, line, old, new):
    lines = text.splitlines(keepends=True)
    assert lines[line - 1] == old, "the library changed"
    lines[line - 1] = new; return "".join(lines)


def bodies(text):
    """Functions that say well what they do and need some work: (name, first line of the body, last)."""
    out = []
    for n in ast.walk(ast.parse(text)):
        if not isinstance(n, ast.FunctionDef) or n.name.startswith("__"): continue
        doc = ast.get_docstring(n) or ""
        if len(doc) < 200 or len(n.body) < 2: continue
        first, last = n.body[1].lineno, n.end_lineno
        if 8 <= last - first + 1 <= 60: out.append((n.name, first, last))
    return out


def empty(text, first, last):
    lines = text.splitlines(keepends=True); indent = re.match(r"\s*", lines[first - 1]).group()
    return "".join([*lines[:first - 1], indent + "raise NotImplementedError\n", *lines[last:]])


def make():
    dice, out = random.Random(20261224), {"libraries": {}, "tasks": []}
    for name in LIBRARIES:
        try: version, sha, all_ = sources(name)
        except Exception as e: print(name, "can't be had:", e); continue
        files = {p: t for p, t in all_.items() if is_kept(p)}
        good, said = attempt(files, whole=True); always = failures(said); last = said.strip().splitlines()[-1]
        # A few tests need something that isn't here. They count for nothing.
        if not good and (" passed" not in last or "error" in last or len(always) > 5): print(name, "doesn't pass its own tests here:", last[:120]); continue
        code = [p for p in files if is_code(p) and len(files[p]) > 1500]; out["libraries"][name] = {"version": version, "sha256": sha, "always": always}
        def attempt_(files, **k): _, said = attempt(files, whole=True, **k); new = [n for n in failures(said) if n not in always]; return new, said
        # Two mistakes that the tests notice, each by itself, in different functions.
        ways = [(p, *c) for p in code for c in Change(files[p]).found]; dice.shuffle(ways); found = []
        for p, line, old, new, where in ways[:40]:
            if len(found) == 4: break
            if any(f[4] == where for f in found): continue
            fails, said = attempt_({**files, p: spoil(files[p], line, old, new)}, seconds=40)
            # One that breaks nearly everything is found at once.
            if fails and len(fails) < 40 and "passed" in said.splitlines()[-1] and "error" not in said.splitlines()[-1]: found.append((p, line, old, new, where))
        for caught in (found[:2], found[2:]):
            if len(caught) < 2: continue
            now = dict(files)
            for p, line, old, new, _ in caught: now[p] = spoil(now[p], line, old, new)
            names, said = attempt_(now)
            if names: out["tasks"].append({"kind": "broken", "library": name, "changes": [list(c[:4]) for c in caught], "fails": names}); print(name, "broken:", [c[4] for c in caught], len(names), "tests")
        ways = [(p, *b) for p in code for b in bodies(files[p])]; dice.shuffle(ways)
        n = 0
        for p, function, first, last in ways[:12]:
            if n == 2: break
            names, said = attempt_({**files, p: empty(files[p], first, last)}, seconds=60)
            if names and "NotImplementedError" in said: out["tasks"].append({"kind": "missing", "library": name, "path": p, "function": function, "lines": [first, last], "fails": names}); n += 1; print(name, "missing:", function, len(names), "tests")
    (HERE / "repos.json").write_text(json.dumps(out, indent=1) + "\n"); print(len(out["tasks"]), "tasks")


def halves(t):
    """What fails, by function: (what an owner may have told, what nobody is told of). The split is by a checksum, and with one alone nothing is told."""
    names = sorted({n.split("[")[0] for n in t["fails"]}, key=lambda n: hashlib.sha256(n.encode()).hexdigest()); return names[:len(names) // 2], names[len(names) // 2:]


def script(library, held, src):
    """A check of the harness: the tests that are there, less those that never pass here and those that nobody is told of."""
    out = [a for n in [*library["always"], *held] for a in ((f"--deselect={n}",) if "::" in n else (f"--ignore={n}",))]
    return "import sys, pytest\nsys.path[:0] = " + repr(["src", "."] if src else ["."]) + "\nsys.exit(pytest.main(" + repr(["-q", "-p", "no:cacheprovider", "--no-header", "--tb=short", *out]) + "))\n"


def task(library, t, way=""):
    """`way`: nothing has to hold, the tests that the agent has too (`own`), or also half of those that fail, which it doesn't have (`owner`)."""
    _, _, all_ = sources(t["library"], library["version"], library["sha256"]); files = {p: x for p, x in all_.items() if is_kept(p)}
    whole = dict(files)
    if t["kind"] == "broken":
        for p, line, old, new in t["changes"]: files[p] = spoil(files[p], line, old, new)
        _, said = attempt(files, whole=True)
        # What a bug report would have: the ends of a few failures, without the tests themselves.
        short = [l for l in said.splitlines() if l.startswith(("FAILED", "ERROR"))][:8]; wrong = list(dict.fromkeys(l for l in said.splitlines() if l.startswith("E  ")))[:12]
        talk = f"Something is wrong in this library ({t['library']}). Some of our tests fail, and I can't give you those:\n\n" + "\n".join(short) + "\n\nWhat they say, mixed:\n" + "\n".join(l[:200] for l in wrong) + "\n\nThere can be more than one cause. Find what is wrong in the code and repair it."
    else:
        files[t["path"]] = empty(files[t["path"]], *t["lines"])
        talk = f"In this library ({t['library']}), the function `{t['function']}` in {t['path']} has lost its body. Write it again, so that it does what its description says and what the rest of the library needs from it. We have tests for it that I can't give you."
    hidden = {n.split("::")[0] for n in t["fails"] if is_test(n.split("::")[0])}
    files = {p: x for p, x in files.items() if p not in hidden}
    # What anybody who works on it would know. Without it a library in `src/` can't even be imported.
    files["AGENTS.md"] = "Run the tests with `python3 -m pytest -q -p no:cacheprovider" + (" -o pythonpath=src" if any(p.startswith("src/") for p in files) else "") + "`. The package isn't installed, so a test of its version fails here.\n"
    tests = {p: x for p, x in whole.items() if is_test(p)}; _, held = halves(t)
    def check(e):
        now = {str(p.relative_to(e.files)): p.read_text(errors="replace") for p in e.files.rglob("*") if p.is_file() and p.suffix in (".py", ".toml", ".cfg", ".ini", ".md", ".rst", ".txt", ".json", ".typed") and "__pycache__" not in p.parts}
        good, said = attempt({**{p: x for p, x in now.items() if not is_test(p)}, **tests}, whole=True)
        fails = [n for n in failures(said) if n not in library["always"]]
        e.need(not fails and "passed" in said, "the library's own tests fail: " + ", ".join(fails)[:300])
        e.part(sum(not any(f == n or f.startswith((n + "[", n + "::")) for f in fails) for n in held) if "passed" in said else 0, len(held))
    task = Task(f"{t['library']}-{t['kind']}-{t['function'] if t['kind'] == 'missing' else t['changes'][0][1]}", "library", talk, check, Solution(*[write(p, whole[p]) for p in {c[0] for c in t.get("changes", [])} | {t.get("path")} - {None}], say("done")), {"nothing was repaired": Solution(write("NOTES.txt", "done"), say("done"))}, files=files); task.again = AGAIN
    if way: task.settings = ["must tests run python3 .run.py"]; task.checks = {"tests/.run.py": script(library, held if way == "owner" else [], any(p.startswith("src/") for p in files)), **({f"tests/{p}": whole[p] for p in hidden} if way == "owner" else {})}
    return task


# For an agent that may spend as much as a crew. It says what the crew's second reader is told.
AGAIN = "Have another look at it, as somebody who hasn't seen it before: read the task again and what you changed, look for a case that it gets wrong, run the tests, and put right what is wrong."


def tasks(way=""):
    j = json.loads((HERE / "repos.json").read_text()); return [task(j["libraries"][t["library"]], t, way) for t in j["tasks"]]


if __name__ == "__main__":
    if sys.argv[1:] == ["make"]: make()
    else: sys.exit(__doc__)
