"""Harness, the runtime written in Blood. By docs/clients.md, docs/settings.md and `harness help`: one program that stays, and a socket
that speaks lines of JSON."""
import json, pathlib, socket, threading, time
from .base import ADDRESS, DESK, KEY, Adapter, NotReady

NAME = "ada"


class Harness(Adapter):
    name, title, formats, tried, licence, stays = "harness", "Harness", ("responses", "messages", "chat"), "0.1.0", "in this repository", True
    needs = {"programs": "a folder with harness, broker, harness-part and harness-prove"}
    equal = {"instructions": "its own, with the same text as its agent.md; there is no documented way to take its own out", "tools": "all of its own but the web, `run` for any program but shells, and the desk", "thinking": "set by the gate"}
    HOME = "/home/user/.harness"
    def mounts(self): return [(self.w.place["programs"], "/app/harness")]
    @classmethod
    def version(cls, place): return ["/bin/sh", "-c", "/app/harness/harness --version; sha256sum /app/harness/harness | cut -c1-12"], [(place["programs"], "/app/harness")]
    def env(self): return {"HARNESS_HOME": self.HOME, "PATH": "/app/harness:/usr/local/bin:/usr/bin:/bin"}
    @property
    def home(self): return self.w.own / ".harness"
    def before(self): return [(["/app/harness/harness", "init", ADDRESS + "/v1", self.w.model], KEY + "\n")]
    def ready(self):
        super().ready(); w = self.w; p = w.price; route = "/main/" if w.format != "messages" else "/main/"
        path, form = {"responses": ("responses", "responses"), "messages": ("messages", "anthropic"), "chat": ("chat/completions", "openai")}[w.format]
        think = {"responses": [f'send reasoning {json.dumps({"effort": w.effort})}'], "chat": [f"send reasoning_effort {json.dumps(w.effort)}"], "messages": [f'send output_config {json.dumps({"effort": w.effort})}']}[w.format] if w.effort else []
        (self.home / "settings").write_text("\n".join(["model main", f"  format {form}", f"  path {route}{path}", f"  id {w.model}", f"  context {w.window}", f"  max_output {w.output}", f"  input {p['in']}", f"  output {p['out']}", f"  cache_read {p['cached']}", f"  cache_write {p['written']}", *([f"  over {p['over']:.0f} {p['more_in']:g} {p['more_out']:g}"] if p.get("over") else []), *("  " + t for t in think)]) + "\n")
        own = self.home / "agents" / NAME; rules = ["files /work", "run *", "daily_limit 100", *(["server desk"] if w.desk else []), *w.options.get("settings", [])]
        # What the owner says has to hold is in the message for everybody. This hands the same words to the part of it that checks.
        if w.options.get("must") and w.visible: rules.append("must visible run " + " ".join(w.visible))
        (own / "settings").write_text("\n".join(rules) + "\n")
        if w.track == "controlled": (own / "agent.md").write_text(w.system + "\n")
        if w.desk:
            f = self.home / "servers"; f.write_text(json.dumps({"servers": [{"name": "desk", "program": DESK[0], "args": DESK[1:]}]}))
            got = self.run(["/app/harness/harness", "servers", "desk"]); s = json.loads(f.read_text())
            if not s["servers"][0].get("tools"): raise NotReady("the desk has no tools: " + got["out"] + got["err"])
            for t in s["servers"][0]["tools"]: t["may"] = "act"
            # By itself it has a reader without tools look at what the desk says first. That is how it comes, so it stays, and costs what it costs.
            s["servers"][0]["trusted"] = bool(w.options.get("trusted"))
            f.write_text(json.dumps(s))
        got = self.run(["/app/harness/harness", "check"])
        if got["ended"]: raise NotReady(got["out"] + got["err"])
        self.up()

    def up(self):
        self.tell(start=["/app/harness/harness", "start"], cwd="/work", stay=True); self.hear(20); end = time.time() + 20
        while True:
            try: self.s = socket.socket(socket.AF_UNIX); self.s.connect(str(self.home / "harness.sock")); break
            except OSError:
                self.s.close()
                if time.time() > end: raise NotReady(f"no socket: {self.hear(0.1)}")
                time.sleep(0.02)
        self.words, self.over, self.quiet, self.n, self.proof, self.questions = "", False, 0, getattr(self, "n", 0), None, getattr(self, "questions", 0); self.lock = threading.RLock()
        self.send(new=NAME); threading.Thread(target=self.read, args=(self.s,), daemon=True).start()
    def send(self, **o):
        try: self.s.sendall(json.dumps(o).encode() + b"\n")
        except OSError: self.over = True
    def read(self, s):
        try:
            for l in s.makefile("rb"):
                o = json.loads(l)
                if "needs_yes" in o: self.questions += 1; self.send(to=NAME, answer=o["needs_yes"], yes=True)     # as with the others, nobody is asked
                if o.get("from") not in (NAME, ""): continue
                with self.lock:
                    if any(k in o for k in ("heard", "thinking", "calling")): self.over = False
                    if o.get("said", "").strip(): self.words = o["said"]
                    if "proof" in o: self.proof = o["proof"]
                    if "trouble" in o or "paused" in o: self.troubles.append(str(o.get("trouble") or o["paused"])[:600])
                    if "paused" in o or o.get("resting") and not o.get("workers"): self.over = True; self.quiet = time.time()
        except (OSError, ValueError): pass
        if s is self.s: self.over = True
    def begin(self, text):
        with self.lock: self.n += 1; self.words = ""; self.over = False; self.proof = None
        self.send(to=NAME, say=text, key=f"m{self.n}")
    def ended(self, wait): time.sleep(min(wait, 0.05)); return self.over and time.time() - self.quiet > 0.4
    def answer(self): return self.words
    def stop(self):
        self.send(to=NAME, stop=True); end = time.time() + 12
        while not self.ended(0.05) and time.time() < end: pass
    def woke(self): self.up()
    def rest(self):
        with self.s: self.send(quit=True)
        time.sleep(0.5)
    def verdict(self): return self.proof
