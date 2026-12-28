"""Runs an adapter and kills it, as with a pulled plug, right before the step with a given number. A step is whatever leaves
the program or makes something last: a line to the harness, a request, an answer that was read, a file renamed or removed.

    python3 die.py STEPS NOTE adapter.py       NOTE gets the name of the step, and STEPS 0 only counts them
"""
import http.client, os, runpy, signal, socket, sys, threading
at, note, program = int(sys.argv[1]), sys.argv[2], sys.argv[3]
count, turn = 0, threading.Lock()

def step(what):
    global count
    with turn:
        count += 1
        if count == at or not at:
            with open(note, "a") as f: f.write(f"{count} {what}\n")
        if count == at: os.kill(os.getpid(), signal.SIGKILL)

def before(owner, name, what):
    real = getattr(owner, name)
    def with_step(*a, **k): step(what(*a)); return real(*a, **k)
    setattr(owner, name, with_step)

before(os, "rename", lambda a, b: "rename " + os.path.basename(b)); before(os, "unlink", lambda a: "unlink " + os.path.basename(a)[-20:].split(".")[-1])
before(http.client.HTTPConnection, "request", lambda s, m, p, *_: f"request {m} {p.split('?')[0].rsplit('/', 1)[-1][:12]}")
before(http.client.HTTPResponse, "read", lambda *_: "read an answer")
import pathlib; sys.path.insert(0, str(pathlib.Path(program).resolve().parents[2] / "sdk/python")); sys.path.insert(0, str(pathlib.Path(program).resolve().parent))
import harness_channel, websocket
before(harness_channel.Line, "send", lambda s, line: "to the harness: " + ",".join(sorted(set(line) & {"say", "news", "watch", "answer", "to"})))
before(websocket.Socket, "_frame", lambda s, kind, data: f"frame {kind}")
sys.argv = [program]; runpy.run_path(program, run_name="__main__")
