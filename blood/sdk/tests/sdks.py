#!/usr/bin/env python3
"""Plays the harness for the same part in every language, and wants the same lines from each. No sandbox, and no harness."""
import json, os, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__)); SDK = os.path.dirname(HERE); SAME = HERE + "/same"

class Program:
    def __init__(self, command, folder):
        self.p = subprocess.Popen(command, cwd=folder, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    def play(self, what, name="", input=None, config=None, answers=()):
        """All lines of one play. `answers` are for what it asks, and then everything is `null`."""
        answers, out = list(answers), []
        self.tell({"play": what, "name": name, "input": input, "config": config or {}})
        while True:
            raw = self.p.stdout.readline(); assert raw, self.p.stderr.read().decode()
            line = json.loads(raw); out.append(line)
            if "ask" not in line: return out
            self.tell(answers.pop(0) if answers else {"given": 1000 if line["ask"]["op"] == "now" else [] if "all" in line["ask"] else None})
    def tell(self, line): self.p.stdin.write(json.dumps(line).encode() + b"\n"); self.p.stdin.flush()
    def close(self):
        self.p.stdin.close(); log = self.p.stderr.read().decode()
        assert self.p.stdout.read() == b"" and self.p.wait(5) == 0, "it ends by itself when nobody talks to it"
        return log

def check(command, folder):
    """What this program says to each play, without what is its own way to put an error."""
    p = Program(command, folder)
    shape = p.play("describe")[0]["done"]
    asked = p.play("tool", "all", {"who": "Bo"}, {"city": "Oslo"})
    out = [shape, asked,
           [p.play("asks", "all", {"who": w}) for w in ("Bo", "Al")],
           p.play("tool", "catch", {}, answers=[{"failed": "no such file"}]),
           p.play("command", "wait", ""),
           # It has to wait. It ends the play, and does the next one as if nothing had been.
           p.play("command", "wait", "", answers=[{"given": 5}, {"stop": "waiting"}]), p.play("tool", "catch", {}, answers=[{"stop": "waiting"}]),
           p.play("every", "tick"), p.play("recall", "", {"text": "tea"}), p.play("loop", "", {"text": "grüße 𝄞\"\\"}),
           [p.play("on", "call", {"name": n, "args": {}}) for n in ("write", "buy", "look")],
           [p.play("on", "result", {"name": n, "args": {}, "text": "x"}) for n in ("one", "both")],
           [p.play("on", "arrive", {"from": "a", "text": t, "urgent": False}) for t in ("hello", "now", "now SALE")],
           [p.play("on", "turn", {"text": t}) for t in ("", "x")]]
    broken = p.play("tool", "broken", {})[0]
    assert broken["error"] and broken["file"].split("/")[-1].startswith("main.") and "broken" in open(f"{folder}/{broken['file']}").read().splitlines()[broken["line"] - 1], broken
    gone = p.play("command", "gone", "")[0]; assert "isn't on any more" in gone["error"], gone
    log = p.close(); assert "this is for the log\nand this too\n" in log, log
    return out

def main():
    with tempfile.TemporaryDirectory() as there:
        def folder(*files):
            f = tempfile.mkdtemp(dir=there)
            for x in files: shutil.copy(x, f)
            return f
        found = {"python": check([sys.executable, "main.py"], folder(SAME + "/main.py", SDK + "/python/harness_part.py"))}
        node, cargo = shutil.which("node"), shutil.which("cargo")
        if node: found["node"] = check([node, "main.mjs"], folder(SAME + "/main.mjs", SDK + "/typescript/harness-part.mjs"))
        else: print("no node here, so its SDK isn't tested")
        if cargo:
            env = {"CARGO_TARGET_DIR": there + "/target", **os.environ}
            subprocess.run([cargo, "build", "-q", "--offline"], cwd=SAME, env=env, check=True)
            subprocess.run([cargo, "test", "-q", "--offline"], cwd=SDK + "/rust", env=env, check=True, stdout=subprocess.DEVNULL)
            found["rust"] = check([env["CARGO_TARGET_DIR"] + "/debug/same"], SAME)
            for lock in (SAME, SDK + "/rust"): os.path.exists(lock + "/Cargo.lock") and os.remove(lock + "/Cargo.lock")
        else: print("no cargo here, so the Rust SDK isn't tested")
        for name, out in found.items():
            for a, b in zip(found["python"], out): assert a == b, f"{name} says\n{json.dumps(b)}\nand python\n{json.dumps(a)}"
        print("the same in", ", ".join(found))

if __name__ == "__main__": main()
