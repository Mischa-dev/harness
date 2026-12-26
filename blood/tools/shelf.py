#!/usr/bin/env python3
"""Fills shelf/ from the parts, skills and checks in this repository, as anybody would who has some to share.

    tools/shelf.py            publishes what is new or has changed, each as the next version
    tools/shelf.py --check    says if that would change anything, and looks at every package as a stranger's

It needs bin/harness-shelf and bin/harness-part, and nothing else: no home, no key, no network."""
import os, pathlib, shutil, subprocess, sys, tempfile

HERE = pathlib.Path(__file__).resolve().parent.parent
BIN = pathlib.Path(os.environ.get("HARNESS_BIN") or HERE / "bin")
SHELF = HERE / "shelf"
CHECKS = {
    "coding": "Looks at a change of code: your tests failed before and hold now, the old tests hold as they were, and no other file changed",
    "page": "Uses a web page with a mouse and a keyboard in a real browser, and again after it was loaded anew",
    "research": "Opens each source of a report, looks for each quote in it, and works out each number again from its data",
}
# packs/developer has a setup.py that gives it to an agent. One of its parts gets its host from there, and a part and a skill have one name.
APART = HERE / "packs/developer"
THINGS = [(p, []) for p in sorted([*HERE.glob("packs/*/parts/*.js"), *HERE.glob("consumers/*/parts/*.js"), HERE / "checks/actions/witness.js", *HERE.glob("packs/*/skills/*")]) if APART not in p.parents]
THINGS += [(APART / "parts/plan-first.js", [])]
THINGS += [(HERE / "checks" / n, ["--kind", "check", "--about", about]) for n, about in CHECKS.items()]

def shelf(tmp, *args):
    # Nothing of whoever runs this: not their home, and not their cache.
    env = {**os.environ, "HOME": f"{tmp}/me", "HARNESS_HOME": f"{tmp}/home"}
    out = subprocess.run([BIN / "harness-shelf", *args], env=env, capture_output=True, text=True)
    if out.returncode: sys.exit(f"{' '.join(map(str, args))}\n{out.stdout}{out.stderr}")
    return out.stdout

def main():
    check = "--check" in sys.argv
    with tempfile.TemporaryDirectory() as tmp:
        to = pathlib.Path(tmp) / "shelf"
        if SHELF.exists(): shutil.copytree(SHELF, to)
        else: to.mkdir()
        new = [next(l for l in said.splitlines() if " is on the shelf" in l).split(" is on")[0] for path, more in THINGS if "is there already" not in (said := shelf(tmp, "publish", path, "--to", to, *more))]
        if check and new: sys.exit("shelf/ is behind. Run tools/shelf.py\n" + "\n".join(new))
        # Every version, also the old ones, is taken from the shelf as somebody else would.
        shelf(tmp, "shelf", "add", to, "ours"); blocks = [b.split() for b in (to / "index").read_text().split("package ")[1:]]
        for b in blocks: shelf(tmp, "show", f"ours/{b[0]}@{b[b.index('version') + 1]}")
        left = {f.name for f in to.iterdir()} - {"index", "README.md"} - {f"{b[0]}-{b[b.index('version') + 1]}.tar" for b in blocks}
        if left: sys.exit(f"shelf/ has files that its index doesn't know: {sorted(left)}")
        if not check:
            SHELF.mkdir(exist_ok=True)
            for f in to.iterdir(): shutil.copy(f, SHELF / f.name)
        print("\n".join([*new, f"{len(blocks)} packages of {len(THINGS)} things, and all of them can be taken"]))

main()
