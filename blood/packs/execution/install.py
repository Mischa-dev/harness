"""What the setup of a pack needs: changes to the files of your harness that can be taken back to the byte. packs/developer uses it too."""
import base64, hashlib, json, os, re, shutil, subprocess, sys, time


def raw(path): return open(path, "rb").read() if os.path.exists(path) else None
def read(path): return (raw(path) or b"").decode()
def digest(b): return hashlib.sha256(b).hexdigest() if b is not None else None
def put(path, text, mode=0o600):
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True); data = text if isinstance(text, bytes) else text.encode()
    if os.path.exists(path): mode = os.stat(path).st_mode & 0o777
    with os.fdopen(os.open(path + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as f: f.write(data)
    os.chmod(path + ".new", mode); os.replace(path + ".new", path)


def erase(path):
    """Takes a folder of ours away with all that is in it. Says why it couldn't, or nothing. A program that is just ending may still write into it."""
    end = time.monotonic() + 3
    while os.path.lexists(path):
        try: shutil.rmtree(path)
        except OSError as e:
            if time.monotonic() > end: return f"{path} is still there: {e.strerror}. Look at it and delete it."
            time.sleep(0.05)
    return ""


def tidy(home, agent):
    """What is empty belongs to nobody, whichever pack made it. So the last one to go takes it along."""
    at = home + "/servers"
    if os.path.isfile(at) and json.load(open(at)) == {"servers": []}: os.remove(at)
    for d in (home + "/parts", f"{home}/agents/{agent}/checks", f"{home}/agents/{agent}/skills"):
        if os.path.isdir(d) and not os.path.islink(d) and not os.listdir(d): os.rmdir(d)

class Pack:
    """One pack for one agent. What it keeps is in HOME/NAME/AGENT, and what it changed elsewhere in HOME/NAME/before.json."""
    def __init__(self, name, agent, harness="harness", home=None):
        self.home = os.path.realpath(home or os.environ.get("HARNESS_HOME") or os.path.expanduser("~/.harness")); self.name, self.agent, self.program, self.left = name, agent, harness, []
        if not re.fullmatch(r"[\w-]+", agent) or not os.path.isdir(f"{self.home}/agents/{agent}"): raise SystemExit(f"There is no {agent} in {self.home}.")
        self.at, self.memo, self.settings, self.servers = f"{self.home}/{name}/{agent}", f"{self.home}/{name}/before.json", f"{self.home}/agents/{agent}/settings", self.home + "/servers"

    def harness(self, *args, **more): return subprocess.run([self.program, *args], env={**os.environ, "HARNESS_HOME": self.home}, **more)
    def state(self): return json.loads(read(self.memo) or '{"files": {}, "agents": {}}')
    def keep(self, s): put(self.memo, json.dumps(s))
    def mine(self): return self.state()["agents"].get(self.agent, {"lines": [], "parts": [], "made": []})

    def change(self, path, how):
        """Changes a file, and remembers it as it was before the first change that nobody else has touched since."""
        s = self.state(); s.setdefault("made parts", not os.path.isdir(self.home + "/parts")); now = raw(path); f = s["files"].get(path)
        if not f or f["after"] != digest(now): f = s["files"][path] = {"before": None if now is None else base64.b64encode(now).decode()}
        f["after"] = digest(now); self.keep(s); how(); s = self.state(); s["files"][path]["after"] = digest(raw(path)); self.keep(s)

    def note(self, kind, what):
        s = self.state(); m = s["agents"].setdefault(self.agent, {"lines": [], "parts": [], "made": []})
        if what not in m[kind]: m[kind].append(what)
        self.keep(s)

    def lines(self, *new):
        """Adds lines to the agent's settings. One that is there already stays yours."""
        for l in new:
            t = read(self.settings)
            if l in t.splitlines(): continue
            self.note("lines", l); self.change(self.settings, lambda: put(self.settings, t + ("" if t.endswith("\n") or not t else "\n") + l + "\n")); print(f"  the line `{l}`, in {self.settings}")

    def unline(self, pattern):
        """Takes back lines of ours that no longer hold."""
        gone = [l for l in self.mine()["lines"] if re.fullmatch(pattern, l)]
        if gone:
            self.change(self.settings, lambda: put(self.settings, "".join(l for l in read(self.settings).splitlines(True) if l.rstrip("\n") not in gone))); s = self.state()
            s["agents"][self.agent]["lines"] = [l for l in s["agents"][self.agent]["lines"] if l not in gone]; self.keep(s)

    def all(self): return json.loads(read(self.servers) or '{"servers": []}')
    def is_mine(self, x): return any(self.at + "/" in y + "/" for y in x.get("args", []))
    def server(self, name, script, may, trusted=(), **more):
        """Puts it into the file of servers, has the harness look at its tools, and says what each may do."""
        def how():
            v = self.all(); taken = {x["name"] for x in v["servers"] if not self.is_mine(x)}; n = self.called = name if name not in taken else f"{name}-{self.agent}"
            if n in taken: raise SystemExit(f"There is another server called {n} in {self.servers}. Rename or remove that one first.")
            v["servers"] = [x for x in v["servers"] if x["name"] != n] + [{"name": n, "program": sys.executable, "args": ["-B", script, self.at], **more}]
            put(self.servers, json.dumps(v, indent=2) + "\n"); r = self.harness("servers", n, capture_output=True, text=True)
            if r.returncode: raise SystemExit(r.stdout + r.stderr)
            v = self.all()
            for x in v["servers"]:
                if x["name"] != n: continue
                if {t["name"] for t in x["tools"]} - set(may): raise SystemExit(f"The server {n} has other tools than it should.")
                for t in x["tools"]:
                    t["may"] = may[t["name"]]; t.pop("trusted", None)
                    if t["name"] in trusted: t["trusted"] = True
            put(self.servers, json.dumps(v, indent=2) + "\n")
        self.change(self.servers, how); print(f"  the server {self.called}, in {self.servers}"); self.lines(f"server {self.called}"); return self.called

    def part(self, path, **values):
        name = os.path.splitext(os.path.basename(path))[0]
        if not re.search(rf"(?m)^part {re.escape(name)}\b", read(self.settings)):
            self.note("parts", name)
            def how():
                if self.harness("part", "add", path, self.agent).returncode: raise SystemExit(f"\nWithout the part `{name}` it isn't given to {self.agent}. What was made for it goes with: setup.py remove {self.agent}")
            self.change(self.settings, how)
        for k, v in values.items(): self.change(self.settings, lambda: self.harness("part", "set", name, k, str(v), self.agent, stdout=subprocess.DEVNULL))

    def unpart(self, name):
        """Takes one part of ours out again."""
        self._out(self.state(), self.mine(), [name]); s = self.state(); self.failed()
        if self.agent in s["agents"]: s["agents"][self.agent]["parts"] = [p for p in s["agents"][self.agent]["parts"] if p != name]; self.keep(s)

    def made(self, path): self.note("made", path)

    def _out(self, s, m, parts):
        for p in [p for p in parts if p in m["parts"]]:
            has = lambda who: bool(re.search(rf"(?m)^part {re.escape(p)}\b", read(f"{self.home}/agents/{who}/settings")))
            if not has(self.agent): continue
            alone = not any(has(x) for x in os.listdir(self.home + "/agents") if x != self.agent); path = self.settings; was = s["files"].get(path, {}).get("after") == digest(raw(path))
            r = self.harness("part", *(["remove", p] if alone else ["off", p, self.agent]), capture_output=True, text=True)
            # The rest goes all the same. A server that stays without the part that guards it would be worse.
            if r.returncode: self.left.append(f"The part {p} couldn't be taken out: {(r.stdout + r.stderr).strip()}"); continue
            if was: s["files"][path]["after"] = digest(raw(path)); self.keep(s)
            print("  took out the part", p)

    def remove(self):
        """Takes away all of it. A file that nobody else changed since is what it was, to the byte."""
        s, m = self.state(), self.mine()
        if self.agent not in s["agents"] and not os.path.isdir(self.at): raise SystemExit(f"{self.agent} has nothing of this.")
        self._out(s, m, m["parts"])
        self._back(s, self.settings, self._without_lines(m)); print("  took its lines out of", self.settings); v = self.all(); left = [x for x in v["servers"] if not self.is_mine(x)]
        if len(left) != len(v["servers"]):
            self._back(s, self.servers, None if not left and set(v) <= {"servers"} and s["files"].get(self.servers, {}).get("before") is None else json.dumps({**v, "servers": left}, indent=2) + "\n", same=lambda old: [x["name"] for x in json.loads(old)["servers"]] == [x["name"] for x in left])
            print("  took its servers out of", self.servers)
        for p in sorted(m["made"], key=len, reverse=True):
            if os.path.isdir(p) and not os.path.islink(p): self.left += filter(None, [erase(p)])
            elif os.path.lexists(p): os.unlink(p)
        if why := erase(self.at): self.left.append(why)
        else: print("  erased", self.at)
        s["agents"].pop(self.agent, None); s["files"].pop(self.settings, None)
        if s["agents"]: self.keep(s)
        else:
            os.remove(self.memo); os.rmdir(os.path.dirname(self.memo))
            for m in self.others() if s.get("made parts") else []: v = json.loads(read(m)); v["made parts"] = True; put(m, json.dumps(v))
            if s.get("made parts") and os.path.isdir(self.home + "/parts") and not os.listdir(self.home + "/parts"): os.rmdir(self.home + "/parts")
        tidy(self.home, self.agent)

    def failed(self):
        """Says at the end what stayed."""
        if self.left: raise SystemExit("\n".join(self.left))

    def _without_lines(self, m):
        parts = "|".join(map(re.escape, m["parts"])) or "(?!)"
        return "".join(l for l in read(self.settings).splitlines(True) if l.rstrip("\n") not in m["lines"] and not re.match(rf"(part|set) ({parts})\b", l))

    def others(self): return [m for n in os.listdir(self.home) if n != self.name and os.path.isfile(m := f"{self.home}/{n}/before.json")]

    def _back(self, s, path, new, same=lambda old: False):
        """The file as it was, if only we changed it or if that says the same. Otherwise `new`, which is what is there without ours."""
        was, f = digest(raw(path)), dict(s["files"].get(path) or {}); self._put_back(s, path, new, same)
        # Another pack that began where we had left off has our work down as what was there before. What was there before us is what it has to go back to.
        for m in self.others():
            v = json.loads(read(m)); g = v.get("files", {}).get(path)
            if not g or "after" not in g: continue
            if f and g["before"] is not None and digest(base64.b64decode(g["before"])) == f["after"] and f["after"] != was: g["before"] = f["before"]
            if g["after"] == was: g["after"] = digest(raw(path))
            put(m, json.dumps(v))
    def _put_back(self, s, path, new, same):
        f = s["files"].get(path); old = base64.b64decode(f["before"]) if f and f["before"] else None; ours = f and f["after"] == digest(raw(path))
        if old is not None and (new is not None and old.decode().rstrip("\n") == new.rstrip("\n") or ours and same(old)): put(path, old)
        elif new is None: os.path.exists(path) and os.remove(path)
        else: put(path, new)
        if f and ours: f["after"] = digest(raw(path)); self.keep(s)
