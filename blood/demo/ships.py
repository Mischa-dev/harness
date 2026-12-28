#!/usr/bin/env python3
"""What ships, what it costs, and what of it is proven: ships.py. It ends with 1 if anything isn't as it says.

The smallest set of programs and the full one answer twice: here, where the compiler, the provers and this repository are, and
in an empty room that has the programs, the C library and nothing else, not even a shell. The answer has to be the same, and every
file that they opened there is listed. Then it looks through the programs for anything that belongs to the proofs, and counts
what the ledger claims by how far each claim reaches."""
import collections, glob, json, os, pathlib, re, shutil, subprocess, sys, tempfile, time
HERE = pathlib.Path(__file__).resolve().parent.parent; os.environ.setdefault("HARNESS_BIN", str(HERE / "bin/small")); BIN = pathlib.Path(os.environ["HARNESS_BIN"]).resolve()
sys.path[:0] = [str(HERE / "profiles"), str(HERE / "full")]
import profiles
from pretend import Provider, say, KEY, Client
SMALLEST, FULL = "minimal", "complete"

wrong = []
def show(what, how, fine=True):
    print(f"{'  ' if fine else '! '}{what:44}{how}", flush=True)
    if not fine: wrong.append(what)

def libraries(program): return sorted(set(re.findall(r"(/\S+\.so\S*)", subprocess.run(["ldd", str(program)], capture_output=True, text=True).stdout)))

def answers(programs, alone):
    """One question to a new home, with these programs. Alone it is in a room of its own, where only they are. Says what came and what it opened."""
    model = Provider(lambda a: say("Hello from the model.")); top = pathlib.Path(tempfile.mkdtemp(prefix="ships-")); home, bin = top / "home", top / "bin"; bin.mkdir()
    for p in programs: (shutil.copytree if (BIN / p).is_dir() else shutil.copy2)(BIN / p, bin / p)
    env = {"HARNESS_HOME": str(home), "HOME": str(top), "PATH": str(bin)} if alone else {**os.environ, "HARNESS_HOME": str(home)}
    room = [shutil.which("bwrap"), "--unshare-pid", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--bind", str(top), str(top), *[a for l in libraries(BIN / "harness") for a in ("--ro-bind", l, l)]] if alone else []
    opened = top / "opened"; watch = [shutil.which("strace"), "-f", "-qq", "-e", "trace=execve,openat", "-o", str(opened)]
    try:
        made = subprocess.run([*room, str(bin / "harness"), "init", f"http://127.0.0.1:{model.port}", "pretend"], env=env, input=KEY, capture_output=True, text=True, timeout=60); assert made.returncode == 0, made.stderr
        host = subprocess.Popen([*watch, *room, str(bin / "harness"), "start"], env=env, stderr=subprocess.DEVNULL); c = None
        for _ in range(4000):
            try: c = Client(str(home / "harness.sock")); break
            except OSError: time.sleep(0.005)
        said = c.ask("hello"); c.close(); subprocess.run([*room, str(bin / "harness"), "stop"], env=env, capture_output=True, timeout=60)
        try: host.wait(20)
        except subprocess.TimeoutExpired: host.kill(); host.wait()
        text = opened.read_text(errors="replace"); mine = text[text.index(f'execve("{bin}/harness"'):]
        used = {m[1] for m in re.finditer(r'(?:execve|openat)\((?:AT_FDCWD, )?"([^"]+)".*\) += \d', mine)}
        return said, {u for u in used if not u.startswith((str(top), "/proc/", "/dev/", "/sys/")) and u not in libraries(BIN / "harness")}
    finally: model.close(); shutil.rmtree(top, ignore_errors=True)

def main():
    sets = {n: profiles.Profile(n) for n in (SMALLEST, FULL)}
    print("What is installed:")
    for n, p in sets.items():
        have = [x for x in p.programs if (BIN / x).exists()]; code = sum(profiles.size(BIN / x) for x in have); show(n, f"{len(have)} programs, {code:,} bytes", have == p.programs)
        cost = json.load(open(HERE / "profiles/costs.json"))["profiles"][n]; show("", cost["rest"]); show("", cost["turn"].split(".")[0])
    print("\nThe same question, with the tools of whoever develops this and without them:")
    for n, p in sets.items():
        here, _ = answers(p.programs, False); there, used = answers(p.programs, True)
        show(n + ", here", here); show(n + ", in an empty room", there, there == here == "Hello from the model.")
        show(n + ", what else it opened there", ", ".join(sorted(used)) or "nothing", all(u.startswith("/etc/") for u in used))
    print("\nWhat of the proofs is in the programs:")
    words = [b"lean4", b"Lean.", b"proofs/ledger", b"model_tests", b"cadical", b"bitwuzla", b"libz3", b"(set-logic"]
    found = {f"{p}: {w.decode()}" for p in sets[FULL].programs if (BIN / p).is_file() for w in words if w in (BIN / p).read_bytes()}
    show("words of provers, models or the ledger", ", ".join(sorted(found)) or "none", not found)
    needs = {l for p in sets[FULL].programs if (BIN / p).is_file() for l in map(os.path.basename, libraries(BIN / p))}; show("libraries that they need", ", ".join(sorted(needs)), needs <= {"libc.so.6", "ld-linux-x86-64.so.2", "ld-linux-aarch64.so.1"})
    print("\nWhat is claimed, and how far that reaches (docs/guarantees.md has each one):")
    l = json.load(open(HERE / "proofs/ledger.json")); of = collections.Counter(c["method"] for c in l["claims"])
    means = {"compiled": "of the compiled code, for every input", "induction": "of a model, for any length; the code is compared with it", "all states": "of the program's own functions, in every state of a closed world", "bounded": "of the program's own functions, as deep as the search went", "tests": "of the runs in the tests, and no others", "not covered": "nothing. It is written down so that nobody thinks otherwise"}
    for m, n in of.most_common(): show(f"{n} by `{m}`", means.get(m, ""), m in means)
    show(f"{len(l['assumptions'])} things have to be true for that", ", ".join(l["assumptions"]))
    print("\n" + (f"{len(wrong)} aren't as they should be: " + ", ".join(wrong) if wrong else "All as it should be.")); return bool(wrong)

if __name__ == "__main__": sys.exit(main())
