#!/usr/bin/env python3
"""Shows that the tests notice when something that matters is broken: broken.py [--quick] [WORDS]. --quick leaves out what takes long, and says so. For each guard below it takes a copy of both packs, takes
the guard out, and runs the test that should notice. That test has to fail, and it has to have passed before."""
import os, shutil, subprocess, sys, tempfile, time
PACKS = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))); BLOOD = os.path.dirname(PACKS)
S, C, P, R, L, K, D, J = "execution/servers/", "execution/tests/test.py", "developer/servers/", "developer/tests/test_server.py", "developer/tests/test.py", "developer/tests/test_coders.py", "developer/tests/test_forge.py", "developer/parts/developer.js"
SLOW = {"a cut line is no failure", "a job ends when its time is over", "a job says only so much", "a job ends with the harness", "a rename stays in the work area"}
GUARDS = [      # what is taken out, where, what stands there, what is there instead, and the test that has to notice
    ("a place runs only what its owner named", S + "places.py", 'if program not in p["run"] and "*" not in p["run"]:', "if False:", C, "only what the place allows"),
    ("what is secret doesn't go to another place", S + "walls.py", 'if e.name in aside or "/".join(here) in aside or self.is_secret(here, secret): continue', "if e.name in aside: continue", C, "a box from start"),
    ("nobody writes through a link", S + "walls.py", "os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd); os.close(fd); fd = below", "os.O_RDONLY | os.O_DIRECTORY, dir_fd=fd); os.close(fd); fd = below", C, "can lead nowhere"),
    ("what is protected isn't brought", S + "walls.py", 'if changing and any(among(parts, g) for g in guarded): return "your owner protects that"', "", C, "can lead nowhere"),
    ("a file that changed here stays", S + "jobs.py", 'if not why and is_ != job.spec["have"].get(p):', "if False:", C, "changed here meanwhile"),
    ("a job whose end nobody saw is unknown", S + "jobs.py", '("unknown", f"it began, and then nobody saw how it ended: {w}", None) if how == "lost"', '("failed", "it broke", None) if how == "lost"', C, "box dies with it"),
    ("a cut line is no failure", S + "jobs.py", 'return "unknown", f"it began, and then {e}", None', 'return "failed", f"it broke: {e}", None', C, "line is cut"),
    ("a job ends when its time is over", S + "jobs.py", '("time" if late > s["seconds"] or late < 0 else "")', '""', C, "a box from start"),
    ("a job says only so much", S + "jobs.py", "if len(data) > left: s", "if False: s", C, "a box from start"),
    ("a box has no network", S + "box.py", '"--unshare-all",', '"--unshare-all", "--share-net",', C, "no way out"),
    ("a job opens only a port that the owner named", S + "places.py", 'if port is not None and not (', "if False and not (", C, "a server in a box"),
    ("whoever reached others is read by a reader first", "execution/setup.py", 'p["kind"] == "box" and not p["reach"] and', 'p["kind"] == "box" and', C, "whoever reaches others"),
    ("what others wrote into a server's log is read by a reader first", "execution/setup.py", ' and not p["ports"] or', ' or', C, "whoever reaches others"),
    ("a container has no network of its own accord", S + "backends.py", '"--network", ', '"--net", ', C, "a container has only"),
    ("a job ends with the harness", S + "jobs.py", 'return "harness" if w and who(w[0]) != w else ""', 'return ""', C, "harness is gone"),
    ("hooks of a repository don't run", P + "safe.py", '"core.hooksPath=/dev/null", "core.fsmonitor=false",', "", R, "with hooks"),
    ("a secret stays out of checkpoints", P + "checkpoints.py", '":(top)", *unseen(secret)', '":(top)"', R, "hostile tree"),
    ("every byte is kept, whatever .gitattributes says", P + "checkpoints.py", "* -text -eol -ident -filter -working-tree-encoding", "* text=auto", R, "hostile tree"),
    ("a language server can't write", P + "lsp.py", "area.root, writes=False,", "area.root, writes=True,", R, "shut in"),
    ("a rename stays in the work area", P + "lsp.py", 'if path is None or not path.startswith(self.area.root + "/"): raise No("that would change files', 'if False: raise No("that would change files', R, "misbehave"),
    ("a lost answer isn't a failed push", P + "remote.py", "except No: raise No(f\"NOBODY KNOWS", "except No: raise No(f\"It failed", R, "breaks"),
    ("a key goes to its own host only", P + "remote.py", '"http.followRedirects=false"', '"http.followRedirects=true"', R, "breaks"),
    ("a push names its commit", P + "remote.py", "or not now.startswith(commit): raise", "and False: raise", L, "push after a yes"),
    ("main is not for the agent", P + "remote.py", "if name == p: raise", "if False: raise", L, "push after a yes"),
    ("nobody forces a push", P + "remote.py", "try: self.mine(\"merge-base\", \"--is-ancestor\", before, now); return True", "return True\n        try: pass", L, "push after a yes"),
    ("the question goes by what the other side has", P + "remote.py", 'for x in [now, *("^" + h for h in self.has(now))]', "for x in [now]", L, "question before"),
    ("a file that is gone again is in the question", P + "remote.py", '"-c", "--name-status"', '"-1", "--name-status"', L, "question before"),
    ("nobody hears the server's own words", P + "remote.py", "'something went wrong')}.", "'something went wrong')} {e}", L, "question before"),
    ("an invented line is refused", J, "if (!fits.length) return", "if (false) return", L, "invent a line"),
    ("a finding with a wrong line isn't let through", J, "if (!file) return `${f.file} isn't in the diff`;", "if (!file) return '';", L, "invent a line"),
    ("a rename stops before the first file if one doesn't fit", P + "lsp.py", "if why := self.area.why_not(path, rules): raise No(f\"that would", "if False: raise No(f\"{why} that would", L, "rename in all"),
    ("a coder may ask only its own model", S + "door.py", 'if model not in conf["models"]:', "if False:", K, "nothing else"),
    ("a coder may ask only so often", S + "door.py", 'if me.n >= conf["most"]:', "if False:", K, "nothing else"),
    ("one lost answer makes no second merge request", "developer/parts/forge.js", "if (there) return", "if (false) return", D, "gitea"),
]

def tree():
    top = tempfile.mkdtemp(prefix="broken-") + "/blood"; os.makedirs(top + "/packs")
    for n in ("execution", "developer"): shutil.copytree(f"{PACKS}/{n}", f"{top}/packs/{n}", ignore=shutil.ignore_patterns("__pycache__"))
    for n in ("full", "checks", "sdk", "bin"): os.path.exists(f"{BLOOD}/{n}") and os.symlink(f"{BLOOD}/{n}", f"{top}/{n}")
    return top
def holds(top, test, words):
    r = subprocess.run([sys.executable, "-B", f"{top}/packs/{test}", *words.split()], capture_output=True, text=True, stdin=subprocess.DEVNULL, env={**os.environ, "EXECUTION_STANDIN": "1", "HARNESS_BIN": os.environ.get("HARNESS_BIN") or BLOOD + "/bin"}); assert "0 of 0" not in r.stdout, f"no test has the words `{words}`"; return r.returncode == 0, r.stdout

if __name__ == "__main__":
    quick = "--quick" in sys.argv; words = " ".join(x for x in sys.argv[1:] if x != "--quick"); bad, good = 0, {}; todo = [g for g in GUARDS if (words in g[0] or words in g[4]) and not (quick and g[0] in SLOW)]
    if quick: print("LEFT OUT, since they take long: " + ", ".join(sorted(SLOW)))
    # All of them first, so that one line that was rewritten since doesn't show only after an hour.
    if gone := [f"{what}: `{old}` isn't in {file} once" for what, file, old, *_ in GUARDS if open(f"{PACKS}/{file}").read().count(old) != 1]: sys.exit("\n".join(gone))
    for what, file, old, new, test, name in todo:
        begin = time.time(); top = tree(); path = f"{top}/packs/{file}"; text = open(path).read(); assert text.count(old) == 1, f"{what}: `{old}` stands {text.count(old)} times in {file}"
        if (test, name) not in good: good[test, name] = holds(top, test, name)
        open(path, "w").write(text.replace(old, new)); still, said = holds(top, test, name); ok = good[test, name][0] and not still; bad += not ok
        print(f"{'ok   ' if ok else 'FAIL '} without it a test fails: {what} ({time.time() - begin:.0f}s)" if ok else f"FAIL  {what}: {'the test passes without it' if still else 'the test failed before too: ' + good[test, name][1][-600:]}", flush=True); shutil.rmtree(os.path.dirname(top))
    print(f"{len(todo) - bad} of {len(todo)} guards are missed when they are gone"); sys.exit(bool(bad) or not todo)
