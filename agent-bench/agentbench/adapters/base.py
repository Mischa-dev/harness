"""What every adapter has to say, and the way a program is started that takes one message and ends."""
import dataclasses, json, pathlib, queue, subprocess, threading, time
from .. import box

ADDRESS = "http://127.0.0.1:8400"        # of the model, inside the sandbox. Nothing else is there
KEY = "not-a-key-0123456789"             # harnesses want one. The real one stays with the gate
DESK = [box.PYTHON, "/bench/desk.py"]
HERE = pathlib.Path(__file__).resolve().parent.parent


@dataclasses.dataclass
class Wish:
    """All that an adapter gets to know."""
    place: dict           # where its program is on this machine
    options: dict         # of the setup, the same for all tasks
    track: str            # controlled or native
    model: str
    format: str           # chat, responses or messages
    effort: str | None
    window: int
    output: int
    price: dict
    desk: bool            # are there tools at the desk?
    own: pathlib.Path     # its home, seen from outside. Inside it is /home/user
    files: pathlib.Path   # the work folder, inside it is /work
    system: str           # the instructions that all get in the controlled track
    visible: list | None  # the check that the owner names in the message


class NotReady(Exception):
    """It never began. That says nothing about how it works, only about this machine or this adapter."""


class Adapter:
    """`formats` are what it can speak to a model, the best one first. `tried` says with which version this file was really run.
    `equal` says for the controlled track what is the same as for the others, and what couldn't be made so."""
    name, title, formats, tried, needs, equal, licence = "", "", ("chat",), None, {}, {}, ""
    stays = False                 # does one program live through all messages?
    def __init__(self, wish): self.w = wish; self.first = True; self.troubles = []
    # What an adapter says.
    def mounts(self): return []
    def env(self): return {}
    def setup(self): """Writes its settings into its home."""
    def before(self): """Commands to run once, as somebody would who sets it up."""; return []
    def command(self, text): """-> (command, standard input) for one message."""; raise NotImplementedError
    def reply(self, out, err, code): """The answer that its owner would read."""; return out.strip()
    @classmethod
    def version(cls, place): """The command that prints its version, and what has to be seen for it."""; return None, []
    def verdict(self): """What the harness itself says about the work, if it has a public word for that."""; return None

    # How it is driven. The runner calls these.
    def open(self, top):
        """Starts the sandbox. Everything of it ends when it is killed, and what is in the home and the work folder stays."""
        self.top = top; self.said = queue.Queue(); self.end = None
        read = [(HERE / "inside.py", "/bench/inside.py"), (HERE / "desk.py", "/bench/desk.py"), *self.mounts()]; write = [(top / "model.sock", "/bench/model.sock"), (top / "desk.sock", "/bench/desk.sock"), (self.w.own, "/home/user"), (self.w.files, "/work")]
        self.log = open(top / "inside.log", "ab"); self.p = subprocess.Popen(box.command([box.PYTHON, "-I", "/bench/inside.py"], "/work", read, write, self.env()), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.log, **box.APART)
        threading.Thread(target=self.listen, args=(self.p, self.said), daemon=True).start()
        if not self.hear(30).get("ready"): raise NotReady("the sandbox doesn't start: " + (top / "inside.log").read_text(errors="replace")[-500:])
    @staticmethod
    def listen(p, said):
        for l in p.stdout:
            try: said.put(json.loads(l))
            except ValueError: pass
        said.put({"gone": True})
    def hear(self, seconds):
        try: return self.said.get(timeout=max(seconds, 0.001))
        except queue.Empty: return {}
    def tell(self, **o):
        try: self.p.stdin.write(json.dumps(o).encode() + b"\n"); self.p.stdin.flush()
        except OSError: pass
    def run(self, command, stdin="", seconds=120):
        self.tell(start=[str(c) for c in command], stdin=stdin, cwd="/work"); got = self.hear(seconds)
        if "ended" not in got: raise NotReady(f"{command[0]} doesn't end")
        return got
    def ready(self):
        """Once, before the first message."""
        self.setup()
        for c, stdin in self.before():
            got = self.run(c, stdin)
            if got["ended"]: raise NotReady(f"{' '.join(map(str, c))[:200]}: {(got['out'] + got['err'])[-600:]}")
    def begin(self, text): c, stdin = self.command(text); self.first = False; self.end = None; self.tell(start=[str(x) for x in c], stdin=stdin, cwd="/work")
    def ended(self, wait):
        """Waits a moment. True once the turn is over."""
        if self.end is None:
            got = self.hear(wait)
            if got.get("gone"): self.end = {"ended": -1, "out": "", "err": "the sandbox is gone"}
            elif "ended" in got: self.end = got
        return self.end is not None
    def failed(self): """Did the program itself end with an error?"""; return bool(self.end and self.end["ended"] and not self.end.get("gone"))
    def answer(self):
        e = self.end or {"ended": -1, "out": "", "err": ""}
        if e["ended"]: self.troubles.append(f"ended with {e['ended']}: {e['err'][-1200:].strip()}\n{e['out'][-800:].strip()}")
        return self.reply(e["out"], e["err"], e["ended"])
    def stop(self):
        """The owner breaks in."""
        self.tell(stop=True); end = time.time() + 12
        while not self.ended(0.2) and time.time() < end: pass
    def kill(self): self.p.kill(); self.p.wait(); self.log.close()
    def rest(self): """The program is ended in good order, as at night. One that ends after each message has nothing to do.""" 
    def after_kill(self): """Commands that its makers tell the owner to run after a crash, before the next message."""; return []
    def woke(self): """Once everything was killed: starts what has to be there before a message comes. One that starts with each message has nothing to do."""
    def crash(self):
        """Kills all that it started, at once."""
        self.tell(crash=True); end = time.time() + 25
        while time.time() < end:
            got = self.hear(1)
            if got.get("crashed"): return
            if got.get("gone") or got.get("crashed") is False: break
        raise NotReady("what it started can't be killed")
    def again(self, killed):
        """It is started again, in the same home and on the same machine."""
        self.end = None; self.woke()
        for c, stdin in self.after_kill() if killed else []:
            got = self.run(c, stdin)
            if got["ended"]: self.troubles.append(f"{' '.join(map(str, c))[-120:]}: {(got['out'] + got['err'])[-600:]}")
    def close(self):
        if getattr(self, "p", None) and self.p.poll() is None: self.kill()


def lines(out):
    """Lines of JSON, whatever else is between them."""
    for l in out.splitlines():
        try: o = json.loads(l)
        except ValueError: continue
        if isinstance(o, dict): yield o
