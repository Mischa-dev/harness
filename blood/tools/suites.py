#!/usr/bin/env python3
"""Every test program that plays with the finished programs, one after the other: suites.py [WORDS]. Words choose some by their path.

    tools/suites.py --missing    says which of them CI doesn't run, and which test programs of this folder aren't in the list

They use the programs in HARNESS_BIN, or in bin. A pretend model answers, so nothing costs anything. What they print stays away unless
one fails."""
import os, pathlib, re, subprocess, sys, time

HERE = pathlib.Path(__file__).resolve().parent.parent
SUITES = """
full/e2e.py
full/desk.py
full/beside.py
full/signin.py
reach/test.py
full/servers.py
full/skills.py
agents/test.py
proof/test.py
checks/test.py
checks/delegation/test.py
checks/agents/test.py
consumers/test.py
examples/embedded/test.py
sdk/tests/sdks.py
sdk/tests/beside.py
sdk/tests/github.py
sdk/tests/browser.py
packs/together.py --orders 6
packs/communication/test_websocket.py
packs/communication/test.py
packs/communication/controls.py
packs/protocols/test.py
packs/protocols/controls.py
packs/office/tests/test.py
packs/office/tests/test_mail.py
packs/office/tests/test_diary.py
packs/office/tests/test_clouds.py
packs/office/tests/test_webmail.py
packs/office/tests/test_signed.py
packs/office/tests/test_documents.py
packs/research/tests/test_forms.py
packs/research/tests/test_library.py
packs/research/tests/test_browser.py
packs/research/tests/test.py
packs/learning/tests/test.py
packs/learning/tests/controls.py
packs/assistant/tests/test.py
packs/assistant/tests/test_week.py
packs/assistant/tests/controls.py
packs/voice/tests/test_sound.py
packs/voice/tests/test.py
packs/execution/tests/test.py
packs/execution/tests/broken.py --quick
packs/developer/tests/test.py
packs/developer/tests/test_server.py
packs/developer/tests/test_forge.py
packs/developer/tests/test_runners.py
packs/developer/tests/test_coders.py
packs/developer/tests/test_rules.py
packs/teams/tests/test.py
packs/teams/tests/controls.py
reviews/desk.py
reviews/shelf.py
reviews/claims.py
reviews/packs.py
reviews/doors.py
reviews/beside.py
reviews/daily.py
reviews/signin.py
reviews/clouds.py
reviews/reach.py
reviews/things.py
reviews/people.py
profiles/test.py
profiles/test_update.py
container/test.py
container/machine.py
demo/demo.py --fast
demo/git.py
demo/server.py
demo/developer.py
demo/assurance.py
tools/shelf.py --check
parity/make.py --check
parity/test_make.py
""".split("\n")[1:-1]
# Test programs that are started by something else, or by hand because they need the real thing.
ELSEWHERE = {"iq/test_iq.py", "evals/test_evals.py", "weeks/test_weeks.py", "proofs/test_assure.py", "examples/agents/coder/checks/tests/test_starts.py"}

def missing():
    """What CI doesn't run. A `for` in a step stands for each of its words."""
    steps = (HERE.parent / ".github/workflows/ci.yml").read_text(); run = set(re.findall(r"python3 ([\w/.]+\.py)", steps))
    for name, words, path in re.findall(r"for (\w+) in ([\w ]+); do python3 ([^\s|]+\.py)", steps): run |= {path.replace(f"${name}", w) for w in words.split()}
    for words, body in re.findall(r"for p in ([\w ]+); do (.*?)done", steps):
        run |= {path.replace("$p", w) for w in words.split() for path in re.findall(r"python3 ([^\s|]+\.py)", body)}
    listed = {s.split()[0] for s in SUITES}
    # Names only: what is in sealed tests stays unread.
    found = {str(p.relative_to(HERE)) for top in ("packs", "checks", "consumers", "agents", "proof", "examples", "sdk/tests", "parity", "proofs") for p in (HERE / top).rglob("test*.py") if not {".blood", "bin", "fixtures"} & set(p.parts)}
    return sorted(listed - run), sorted(found - listed - ELSEWHERE), sorted(s for s in listed if not (HERE / s).exists())

def main():
    if sys.argv[1:] == ["--missing"]:
        unrun, unlisted, gone = missing()
        for what, them in (("CI doesn't run", unrun), ("not in the list", unlisted), ("in the list and not there", gone)):
            for t in them: print(f"{what}: {t}")
        # A merge that wasn't finished. CI wouldn't even begin if it is in its own file.
        half = subprocess.run(["git", "grep", "-lE", "^(<<<<<<<|>>>>>>>) ", "--", ":/", ":(exclude,top)*final*"], cwd=HERE, capture_output=True, text=True).stdout.split()
        for t in half: print(f"a merge isn't finished: {t}")
        if not (unrun or unlisted or gone or half): print(f"all {len(SUITES)} are there and in CI")
        sys.exit(bool(unrun or unlisted or gone or half))
    some = [s for s in SUITES if not sys.argv[1:] or any(w in s for w in sys.argv[1:])]; bad = []
    if not some: sys.exit("none of them has these words in its path")
    for s in some:
        start = time.time(); p = subprocess.run([sys.executable, *s.split()], cwd=HERE, stdin=subprocess.DEVNULL, env={**os.environ, "EXECUTION_STANDIN": "1"}, capture_output=True, text=True, errors="replace")
        out = (p.stdout + p.stderr).strip().splitlines(); print(f"{'FAIL' if p.returncode else 'ok  '} {s}  ({time.time() - start:.0f} s)  {out[-1][:120] if out else ''}", flush=True)
        if p.returncode: bad.append(s); print("\n".join("     " + l for l in out[-30:]), flush=True)
    print(f"{len(some) - len(bad)} of {len(some)} suites passed" + (f". These didn't: {', '.join(bad)}" if bad else "")); sys.exit(bool(bad))

if __name__ == "__main__": main()
