#!/usr/bin/env python3
"""Installs several packs for one agent, one after the other, and takes them away in another order. Whatever the order was, each one
that is left has to be just as it was, and in the end the home has to be what it was in the beginning, to the byte (but for the end of
the last line of the settings, if it had none).

    HARNESS_BIN=$PWD/bin/small python3 packs/together.py [--orders 8] [--seed 1]"""
import argparse, atexit, functools, os, pathlib, random, subprocess, sys, tempfile
HERE = pathlib.Path(__file__).resolve().parent; BIN = pathlib.Path(os.environ["HARNESS_BIN"]).resolve()
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE / "office/tests")); import standins
# How each is put in and taken out. The mail and the calendar are pretended.
PACKS = {
    "research": ([["packs/research/setup.py", "research", "ada"]], ["packs/research/setup.py", "remove", "ada"]),
    "execution": ([["packs/execution/setup.py", "box", "ada", "here", "--run", "python3"]], ["packs/execution/setup.py", "remove", "ada"]),
    "developer": ([["packs/developer/setup.py", "worktree", "ada", "{repo}"], ["packs/developer/setup.py", "check", "ada", "--tests", "python3 -m unittest"]], ["packs/developer/setup.py", "remove", "ada", "--erase"]),
    "voice": ([["packs/voice/setup.py", "skill", "ada"], ["packs/voice/setup.py", "program", "ada", "own", "hear", "--", "cat", "{wav}"]], ["packs/voice/setup.py", "remove", "ada"]),
    "learning": ([["packs/learning/setup.py", "add", "ada"], ["packs/learning/setup.py", "memory", "ada"]], ["packs/learning/setup.py", "remove", "ada"]),
    "office": ([["packs/office/setup.py", "mail", "ada", "--user", standins.USER, "--name", "Me", "--imap", "127.0.0.1:{imap}", "--smtp", "127.0.0.1:{smtp}", "--line", "plain yes", "--zone", "Europe/Paris"],
                ["packs/office/setup.py", "calendar", "ada", "--user", standins.USER, "--url", "{dav}", "--zone", "Europe/Paris"]], ["packs/office/setup.py", "remove", "ada"]),
    "teams": ([["packs/teams/teams.py", "setup", "ada"]], ["packs/teams/teams.py", "remove"]),
    "assistant": ([["packs/assistant/setup.py", "add", "ada"]], ["packs/assistant/setup.py", "remove", "ada"]),
    "delegation": ([["checks/delegation/setup.py", "add", "ada"]], ["checks/delegation/setup.py", "remove", "ada"]),
}
# The harness's own, which it makes when it is started for the first time.
OWN = {"store", "log", "run", "channels", ".lock"}

def run(top, *command, ok=True):
    r = subprocess.run([sys.executable, HERE.parent / command[0], *command[1:]], input=(standins.PASSWORD + "\n" if "office" in command[0] else "") + "yes\n" * 40, capture_output=True, text=True, timeout=120, cwd=top,
                       env={**os.environ, "HARNESS_HOME": str(top / "home"), "HARNESS": str(BIN / "harness"), "PATH": f"{BIN}:{os.environ['PATH']}"})
    if ok and r.returncode: raise AssertionError(f"{' '.join(command)}\n{r.stdout[-1500:]}\n{r.stderr[-1500:]}")
    return r

def files(top):
    """Every file and folder of the home: what is in it and who may do what with it."""
    out = {}
    for p in sorted((top / "home").rglob("*")):
        at = p.relative_to(top / "home")
        if at.parts[0] in OWN or p.name in ("life",) or p.suffix in (".sock", ".pid", ".lock", ".log"): continue
        out[str(at)] = (oct(p.lstat().st_mode), None if p.is_dir() else os.readlink(p) if p.is_symlink() else p.read_bytes())
    # A last line that had no end may have one now.
    return {k: (m, x.rstrip(b"\n") if x and k.endswith("settings") else x) for k, (m, x) in out.items()}

def lines(top): return sorted((top / "home/agents/ada/settings").read_text().split("\n"))

def one(order, out, settings):
    """Puts them in by `order`, takes them out by `out`, and answers what is wrong."""
    box = standins.Mailbox(); servers = {"imap": standins.Server(standins.Imap, box), "smtp": standins.smtp(box), "dav": standins.Calendar()}
    where = {"{imap}": servers["imap"].port, "{smtp}": servers["smtp"].port, "{dav}": servers["dav"].url}
    with tempfile.TemporaryDirectory(prefix="together-") as d:
        top = pathlib.Path(d); repo = top / "repo"; repo.mkdir(); where["{repo}"] = repo; (repo / "a.py").write_text("print(1)\n")
        for a in (["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "start"]): subprocess.run(["git", "-C", repo, "-c", "user.name=Sam", "-c", "user.email=s@localhost", *a], check=True, capture_output=True)
        env = {**os.environ, "HARNESS_HOME": str(top / "home")}
        subprocess.run([BIN / "harness", "init", MODEL, "pretend"], env=env, input="sk-pretend", text=True, check=True, capture_output=True)
        subprocess.run([BIN / "harness", "model", "price", "main", "1", "4"], env=env, check=True, capture_output=True)
        with open(top / "home/agents/ada/settings", "a") as f: f.write(settings)
        mine = settings.split("\n")[:-1] if settings.endswith("\n") else [l for l in settings.split("\n") if l]
        try:
            start = files(top); alone = {}
            for p in order:
                was = lines(top)
                for c in PACKS[p][0]: run(top, *(functools.reduce(lambda x, k: x.replace(k, str(where[k])), where, x) for x in c))
                alone[p] = [l for l in lines(top) if l not in was]
            for i, p in enumerate(out):
                run(top, *PACKS[p][1]); left = out[i + 1:]; now = lines(top)
                for q in left:
                    lost = [l for l in alone[q] if l not in now]
                    if lost or [l for l in mine if l not in now]: return f"taking out {p} took these lines of {q}, or of the owner: {lost or mine}"
                check = subprocess.run([BIN / "harness", "check"], env=env, capture_output=True, text=True)
                if check.returncode: return f"without {p}, harness check says: {(check.stdout + check.stderr)[-600:]}"
            end = files(top)
            wrong = {k: "is left" if k not in start else "is gone" if k not in end else "is different" for k in {*start, *end} if start.get(k) != end.get(k)}
            show = {k: (start.get(k, (0, 0))[1], end.get(k, (0, 0))[1]) for k in wrong if isinstance(end.get(k, (0, 0))[1], bytes)}
            return f"in the end: {wrong} {show}" if wrong else ""
        finally: subprocess.run([BIN / "harness", "stop"], env=env, capture_output=True); [s.close() for s in servers.values()]

if __name__ == "__main__":
    a = argparse.ArgumentParser(); a.add_argument("--orders", type=int, default=8); a.add_argument("--seed", type=int, default=1); a.add_argument("only", nargs="*"); o = a.parse_args()
    fake = subprocess.Popen([BIN / "fake", "0"], stdout=subprocess.PIPE, text=True); atexit.register(fake.kill); MODEL = "http://127.0.0.1:" + fake.stdout.readline().strip().rsplit(":", 1)[1]
    dice = random.Random(o.seed); names = o.only or list(PACKS); bad = 0; done = []
    # Each one alone, then all of them: out as they came, out the other way round, and in any order.
    for p in names: done.append(([p], [p]))
    for n in range(o.orders):
        order = dice.sample(names, len(names)); done.append((order, order if n == 0 else order[::-1] if n == 1 else dice.sample(names, len(names))))
    for n, (order, out) in enumerate(done):
        # A last line without an end is what an editor may leave.
        why = one(order, out, ["", "zone Europe/Paris\n", "# mine\nzone Europe/Paris"][n % 3])
        bad += why != ""; print(f"{'FAIL ' if why else 'ok   '} in: {' '.join(order)}   out: {' '.join(out)}" + (f"\n      {why}" if why else ""), flush=True)
    print(f"{len(done) - bad} of {len(done)} passed"); sys.exit(bad > 0)
