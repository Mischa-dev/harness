"""The harness's socket for the programs here: docs/clients.md, and nothing beside it."""
import json, os, socket, uuid


class Gone(Exception): "There is no harness, or it went away."
class Refused(Exception): "It said why not."


def home(): return os.environ.get("HARNESS_HOME") or os.path.expanduser("~/.harness")


class Line:
    """One connection, which watches one agent. Reading and writing may be done by two threads."""
    def __init__(self, seconds=None):
        self.s = socket.socket(socket.AF_UNIX); self.s.settimeout(seconds)
        try: self.s.connect(os.path.join(home(), "harness.sock"))
        except OSError: self.s.close(); raise Gone("The harness isn't running. Start it with `harness up`.") from None
        self.f = self.s.makefile("r", encoding="utf-8", newline="\n")

    def send(self, **what):
        try: self.s.sendall(json.dumps(what).encode() + b"\n")
        except OSError: raise Gone("The harness stopped. It goes on where it was when it runs again.") from None

    def __iter__(self): return self
    def __next__(self):
        try: line = self.f.readline()
        except TimeoutError: raise
        except (OSError, ValueError): line = ""
        if not line.endswith("\n"): raise Gone("The harness stopped. It goes on where it was when it runs again.")
        return json.loads(line)

    def ask(self, **what):
        """An answer to a question of ours, on a line that nobody else reads from. What comes in between is passed over."""
        mark = uuid.uuid4().hex; self.send(**what, id=mark)
        for v in self:
            if v.get("id") == mark:
                if "trouble" in v: raise Refused(v["trouble"])
                return v

    def close(self):
        try: self.s.shutdown(socket.SHUT_RDWR)
        except OSError: pass
        self.s.close()
    def __enter__(self): return self
    def __exit__(self, *_): self.close()


def ask(**what):
    with Line(30) as l: return l.ask(**what)


class Turn:
    """What an agent does with one message, as it happens: `("words", text)`, `("call", line)`, `("called", line)`,
    `("asks", line)`, `("answered", line)`, and at the end `("end", why, line)`, with `done`, `refused` or `paused`. With `waits` it isn't over while a question is open."""
    def __init__(self, line, name, words, files=(), key=None, waits=False):
        self.line, self.name, self.key, self.stopped = line, name, key or "protocol " + uuid.uuid4().hex, False; self.waits, self.open = waits, set()
        line.send(new=name); line.send(to=name, say=words, key=self.key, **({"files": list(files)} if files else {}))

    def __iter__(self):
        heard, streamed, told = False, "", None
        for v in self.line:
            if v.get("key") == self.key and "trouble" in v: yield "end", "refused", v; return
            if v.get("from") not in (self.name,): continue
            if v.get("key") == self.key and "heard" in v: heard = True; continue
            if "answered" in v: self.open.discard(v["answered"]); yield "answered", v; continue
            if "needs_yes" in v: self.open.add(v["needs_yes"]); yield "asks", v; continue
            if "paused" in v: yield "end", "paused", v; return
            # What it was doing before is somebody else's. What is stopped before it began is never heard.
            if not heard and not (self.stopped and "resting" in v): continue
            if "words" in v: streamed += v["words"]; yield "words", v["words"]
            elif "said" in v:
                if v.get("key") and v["key"] == told: continue
                told = v.get("key"); said = v["said"]
                # The same words again, and maybe more: whether the work was checked stands below them.
                if streamed and said.startswith(streamed.strip()): rest = said[len(streamed.strip()):]
                else: rest = ("\n\n" if streamed else "") + said
                if rest.strip(): yield "words", rest
                for f in v.get("files", ()): yield "words", f"\n\n[{f['name']}]({f['path']})"
                yield "said", v; streamed = ""
            elif "calling" in v:
                if streamed: yield "words", "\n\n"
                streamed = ""; yield "call", v
            elif "called" in v: yield "called", v
            elif "no_answer" in v:
                if v["no_answer"] == "refused": yield "end", "refused", {"trouble": v.get("said") or "The model's provider refused."}; return
                if streamed: yield "words", "\u2026\n\n"
                streamed = ""
            elif "resting" in v and not v.get("workers") and (self.stopped or not (self.waits and self.open)): yield "end", "done", v; return
