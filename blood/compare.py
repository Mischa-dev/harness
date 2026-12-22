#!/usr/bin/env python3
"""Gives the Rust policy and the Blood port the same random effects and compares every verdict.

    cargo build -p harness-tools --example policy_judge
    (cd blood && blood build -o ./judge)
    python3 blood/compare.py

One difference is allowed: when a link on the way has no target or the path goes through a file,
Blood may refuse what Rust allows, or refuse it for another reason. It may never allow more.
"""
import collections, json, os, random, subprocess, sys, tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
RUST = Path(os.environ.get("CARGO_TARGET_DIR", REPO / "target")) / "debug/examples/policy_judge"
BLOOD = REPO / "blood/judge"
PARTS = ["..", ".", "", "tests", ".github", "src", "a", "tests2", ".git", ".env", ".env.local", ".envrc",
         "x.env", ".ssh", ".config", "gcloud", ".npmrc", "é", "with space", "$HOME", "file.txt", "new",
         "to-tests", "to-outside", "to-src", "to-env", "chain", "dangling", "loop", "unclear", "up"]
PROGRAMS = ["git", "/usr/bin/git", "git/", "git/.", "./git", "bash", "/bin/sh", "env", "sudo", "ls", "..", "", "digit"]
ARGS = ["push", "origin", "main", "--force", "-f", "-uf", "-u", "--force-with-lease=a:b", "--force-if-includes",
        "+main:main", "+", "-", "--follow-tags", "--no-force", "commit", "-C", "x", "ff", "é"]


def build(root, outside):
    for d in ["tests", ".github", "src/a", ".git", "a/tests"]:
        (root / d).mkdir(parents=True)
    (root / "file.txt").write_text("x")
    (root / ".env").write_text("x")
    links = {"to-tests": "tests", "to-outside": outside, "to-src": "src", "to-env": ".env", "chain": "to-tests",
             "dangling": outside / "nothing", "loop": "loop", "unclear": "missing/../../elsewhere", "up": "..", "src/to-outside": outside,
             "a/new": "../tests/new"}
    for name, target in links.items():
        (root / name).symlink_to(target)


def effects(rng, root, n):
    for _ in range(n):
        kind = rng.choice(["read", "write", "write", "run", "action"])
        if kind == "run":
            yield {"kind": kind, "program": rng.choice(PROGRAMS), "args": rng.choices(ARGS, k=rng.randrange(6))}
        elif kind == "action":
            yield {"kind": kind, "name": rng.choice(["merge", "publish", "spend", "contact_outside", "Merge", "read"])}
        else:
            path = "/".join(rng.choices(PARTS, k=rng.randrange(1, 6)))
            prefix = rng.choice(["", "", "", "/", f"{root}/", f"{root}-other/", f"{root}/../{root.name}/"])
            yield {"kind": kind, "path": prefix + path}


def leads_nowhere(root, path):
    """Whether a link on the way has no target, or the path goes through a file."""
    at = Path(os.path.normpath(os.path.join(root, path)))
    return (any(p.is_symlink() and not os.path.exists(p) for p in [at, *at.parents])
            or any(p.is_file() for p in at.parents))


def main():
    seed = int(sys.argv[1]) if len(sys.argv) > 1 else 1
    with tempfile.TemporaryDirectory() as tmp:
        root, outside = Path(tmp, "work").resolve(), Path(tmp, "outside").resolve()
        root.mkdir(), outside.mkdir()
        build(root, outside)
        cases = list(effects(random.Random(seed), root, 50_000))
        lines = "".join(json.dumps(c) + "\n" for c in cases)
        rust, blood = (
            [json.loads(v) for v in subprocess.run([judge, root], input=lines, text=True, capture_output=True,
                                                   check=True).stdout.splitlines()]
            for judge in (RUST, BLOOD))
        assert len(rust) == len(blood) == len(cases)
        stricter, reworded, wrong = 0, 0, []
        for case, r, b in zip(cases, rust, blood):
            if r == b:
                continue
            if b.startswith("deny") and "path" in case and leads_nowhere(root, case["path"]):
                stricter += r == "allow"
                reworded += r != "allow"
            else:
                wrong.append((case, r, b))
    verdicts = collections.Counter(b.split(":")[0] for b in blood)
    print(f"{len(cases)} effects, seed {seed}: {dict(verdicts)}")
    print(f"no link target, or through a file: Blood refuses {stricter} that Rust allows, "
          f"and {reworded} for another reason")
    print(f"{len(wrong)} unexplained")
    for case, r, b in wrong[:10]:
        print(json.dumps(case), "\n  rust: ", r, "\n  blood:", b)
    return bool(wrong)


if __name__ == "__main__":
    sys.exit(main())
