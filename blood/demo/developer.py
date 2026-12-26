#!/usr/bin/env python3
"""Somebody makes a model, a channel and a loop with the SDK alone. Somebody else has the smallest installation, takes them at fixed versions, looks
at them, uses all three at once and takes them away again: developer.py. Nothing in the harness was made for any of them.

The two services are pretended here, and their formats are ones that the harness doesn't know. It ends with 1 if anything isn't as it says, and
takes about 15 s."""
import json, os, pathlib, shutil, subprocess, sys, time
HERE = pathlib.Path(__file__).resolve().parent.parent
os.environ.setdefault("HARNESS_BIN", str(HERE / "bin/small")); sys.path.insert(0, str(HERE / "full"))
from beside import *
from beside import _eventually, _files

LOOP = """part({ about: "Thinks twice: a second look before anything is said", needs: { model: true } });
loop((turn, host) => { const first = host.ask(turn.text).text; return host.ask("Shorter, please: " + first).text });
"""
MINIMAL = ("harness", "broker", "chat", "harness-keep", "harness-part")      # As in profiles/minimal.
MORE = ("harness-shelf", "harness-beside")                                   # What shelves, and programs that stay, need.

wrong = []
def show(what, how, fine):
    print(f"{'  ' if fine else '! '}{what:78}{how}", flush=True)
    if not fine: wrong.append(what)

class Machine(Place):
    """Another machine: its own programs, and nothing of the SDK or of whoever made the packages."""
    def __init__(self):
        self.programs = tempfile.mkdtemp(prefix="harness-minimal-")
        for name in MINIMAL + MORE: shutil.copy2(f"{BIN}/{name}", self.programs)
        self.h = Home(lambda a: say("I am the model that was here before."), programs=self.programs); self.there = os.path.dirname(self.h.path); self.h.env["HOME"] = self.there + "/me"; os.mkdir(self.h.env["HOME"]); self.webs = []
    def part(self, *args, yes="", code=0):
        out = subprocess.run([self.programs + "/harness", "part", *args], env=self.h.env, cwd=self.there, input=yes, capture_output=True, text=True, timeout=120)
        assert out.returncode == code, (args, out.returncode, out.stdout, out.stderr); return out.stdout + out.stderr
    def close(self): super().close(); shutil.rmtree(self.programs)

def main():
    dev, other = Place(), Machine()
    try:
        print("One who makes things. They have the programs and the folder `sdk`:")
        numbered = lambda v: lambda m: m.update(version=v)
        packages = {"loft": dev.copy("examples/channel/loft"), "quill": dev.copy("examples/model/quill"), "twice": dev.there + "/work/twice.js"}
        open(packages["twice"], "w").write(LOOP); lines = {n: sum(1 for l in open(p if p.endswith(".js") else p + "/main.py") if l.strip()) for n, p in packages.items()}
        show("a channel, a model and a loop, in lines of code", ", ".join(f"{n} {k}" for n, k in lines.items()), sum(lines.values()) < 120)
        tried = [dev.part("test", packages[n]) for n in ("loft", "quill")]; show("their tests, in the sandbox that they will run in", "pass", True)
        for n, p in packages.items(): dev.part("publish", p, "--to", "shelf", *(["--version", "1.0.0"] if n == "twice" else []))
        size = sum(f.stat().st_size for f in pathlib.Path(dev.there, "shelf").rglob("*") if f.is_file()); show("a folder with all three, to put anywhere", f"{size // 1000} KB", size < 200_000)

        print("Somebody else, with the smallest installation. Its programs are copied to another folder, and it never sees the SDK:")
        other.people(PEOPLE); c = other.h.start(); c.ask("begin"); shelf = other.there + "/theirs"; shutil.copytree(dev.there + "/shelf", shelf); before = _files(other.h.path)
        other.part("shelf", "add", shelf, "theirs"); words = other.part("show", "theirs/quill@1.0.0"); show("what a package may do is there to read before any of it runs", "yes" if "Nothing of it has run" in words else words, "Nothing of it has run" in words and "key" in words)
        # One byte in the archive of the channel, as if somebody had changed it on its way.
        archive = next(p for p in pathlib.Path(shelf).rglob("*") if p.is_file() and p.name.startswith("loft") and p.stat().st_size > 1000); whole = archive.read_bytes(); archive.write_bytes(whole[:-600] + bytes([whole[-600] ^ 1]) + whole[-599:])
        out = subprocess.run([other.programs + "/harness", "part", "add", "theirs/loft@1.0.0", "ada"], env=other.h.env, cwd=other.there, input="yes\n", capture_output=True, text=True)
        show("one changed byte in a package", "refused" if out.returncode else "TAKEN", out.returncode != 0 and not os.path.exists(other.h.path + "/beside/loft")); archive.write_bytes(whole)
        for n in ("loft", "quill", "twice"): other.part("add", f"theirs/{n}@1.0.0", *([] if n == "quill" else ["ada"]), yes="yes\n"); other.part("pin", n)
        loft, quill = Loft(), Quill(); other.webs += [loft, quill]
        for n, web, key in (("loft", loft, LOFT_KEY), ("quill", quill, QUILL_KEY)): other.part("set", n, "server", web.address); other.part("key", n, "pass", yes=key + "\n"); other.until(n, "runs")
        other.h.run("model", "use", "quill"); audit = other.part("audit"); show("all three are here at 1.0.0, and `audit` holds each file against what was agreed", "nothing is wrong" if "Nothing is wrong" in audit else audit, "Nothing is wrong" in audit)

        asked = len(other.h.provider.asked); loft.write("sam", "when is the rent due"); got = loft.got("You said")["text"]
        show("a letter comes by the channel, and the answer goes back by it", repr(got), "Shorter, please" in got or "rent due" in got)
        show("the loop asked the new model twice, and the old one not at all", f"{len(quill.asked)} and {len(other.h.provider.asked) - asked}", len(quill.asked) == 2 and len(other.h.provider.asked) == asked)
        seen = subprocess.run(["grep", "-rl", "-e", LOFT_KEY, "-e", QUILL_KEY, other.h.path], capture_output=True, text=True).stdout.split(); show("where their keys are", ", ".join(sorted(os.path.relpath(p, other.h.path) for p in seen)), seen and all("/keys/" in p for p in seen))

        dev.part("publish", dev.copy("examples/channel/loft", change=numbered("1.1.0")), "--to", "shelf"); shutil.rmtree(shelf); shutil.copytree(dev.there + "/shelf", shelf)
        said = other.part("update", "loft"); show("a newer version comes out, and what is pinned stays", said.strip().splitlines()[0][:60], "pinned at 1.0.0" in said and '"1.0.0"' in other.read("beside/loft/beside.json"))

        print("And away again:")
        other.h.run("model", "use", "main"); c.ask("again")
        for n in ("loft", "quill", "twice"): other.part("remove", n)
        other.part("shelf", "remove", "theirs"); after = _files(other.h.path)
        # Which model she uses was never said before, and is now. That line is the owner's own.
        after["agents/ada/settings"] = after["agents/ada/settings"].replace(b"model main\n", b""); ours = {k for k in set(before) | set(after) if before.get(k) != after.get(k)}
        show("files in the home that are more, fewer or other than before", ", ".join(sorted(ours)) or "none", not ours)
        _eventually(lambda: not other.pids("beside")); show("programs of theirs that still run", "none", True)
        show("the agent answers as before", repr(c.ask("are you there")), True)
    finally: dev.close(); other.close()
    print("All as it should be." if not wrong else f"{len(wrong)} not as it should be: " + "; ".join(wrong)); return bool(wrong)

if __name__ == "__main__": sys.exit(main())
