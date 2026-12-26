#!/usr/bin/env python3
"""The first program in the sandbox of a run: inside.py. It gives 127.0.0.1:8400 to the model's socket, which is the only way
out, and starts one program at a time. It is told what to do in lines of JSON on its input, and answers in lines of JSON:

    {"start": [PROGRAM, ...], "stdin": TEXT}    then {"ended": CODE, "out": TEXT, "err": TEXT}, or {"started": true} with "stay": true
    {"stop": true}                              an interrupt, and an end by force five seconds later
    {"crash": true}                             everything but this program is killed at once, then {"crashed": true}"""
import json, os, signal, socket, subprocess, sys, threading, time

MODEL, PORT, MOST = "/bench/model.sock", 8400, 8_000_000


def pump(a, b):
    try:
        while got := a.recv(1 << 16): b.sendall(got)
    except OSError: pass
    for s, how in ((b, socket.SHUT_WR), (a, socket.SHUT_RD)):
        try: s.shutdown(how)
        except OSError: pass
def join(a, b):
    t = threading.Thread(target=pump, args=(a, b), daemon=True); t.start(); pump(b, a); t.join(); a.close(); b.close()
def relay():
    s = socket.create_server(("127.0.0.1", PORT), backlog=128)
    while True:
        c, _ = s.accept(); u = socket.socket(socket.AF_UNIX)
        try: u.connect(MODEL)
        except OSError: c.close(); continue
        threading.Thread(target=join, args=(c, u), daemon=True).start()


lock = threading.Lock(); real = os.fdopen(os.dup(1), "w"); os.dup2(2, 1); program = thread = None
def say(**o):
    with lock: real.write(json.dumps(o) + "\n"); real.flush()
def keep(stream, into):
    size = 0
    while got := stream.read1(1 << 16):
        size += len(got); into.append(got)
        while size > MOST and len(into) > 1: size -= len(into.pop(0))
def one(o):
    global program, thread
    thread = threading.current_thread()
    try: p = program = subprocess.Popen(o["start"], cwd=o.get("cwd"), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    except OSError as e: say(ended=127, out="", err=str(e)); return
    out, err = [], []; ts = [threading.Thread(target=keep, args=a, daemon=True) for a in ((p.stdout, out), (p.stderr, err))]; [t.start() for t in ts]
    try: p.stdin.write((o.get("stdin") or "").encode()); p.stdin.close()
    except OSError: pass
    if o.get("stay"): say(started=True)
    code = p.wait(); [t.join(3) for t in ts]      # something it left running may still hold its output
    say(ended=code, out=b"".join(out).decode("utf-8", "replace"), err=b"".join(err).decode("utf-8", "replace")[-20000:])
def stop(p):
    for s, wait in ((signal.SIGINT, 5), (signal.SIGTERM, 2), (signal.SIGKILL, 0)):
        try: os.killpg(p.pid, s)
        except OSError: return
        end = time.time() + wait
        while time.time() < end:
            if p.poll() is not None: return
            time.sleep(0.05)


def parent(pid):
    try: return int(open(f"/proc/{pid}/stat").read().rpartition(")")[2].split()[1])
    except (OSError, ValueError, IndexError): return 0
def crash():
    """The machine stays, so a harness can see that whoever held its locks is dead, as it could at home."""
    mine = {os.getpid()}; pid = os.getpid()
    while pid := parent(pid): mine.add(pid)
    end = time.time() + 10; calm = 0
    while calm < 3 and time.time() < end:
        those = [int(d) for d in os.listdir("/proc") if d.isdigit() and int(d) not in mine and not zombie(d)]; calm = 0 if those else calm + 1
        for p in those:
            try: os.kill(p, signal.SIGKILL)
            except OSError: pass
        time.sleep(0.01)
    if thread: thread.join(8)
    say(crashed=calm >= 3)
def zombie(pid):
    try: return open(f"/proc/{pid}/stat").read().rpartition(")")[2].split()[0] in "ZX"
    except (OSError, IndexError): return True


threading.Thread(target=relay, daemon=True).start(); say(ready=True)
for line in sys.stdin:
    o = json.loads(line)
    if "start" in o: threading.Thread(target=one, args=(o,), daemon=True).start()
    elif o.get("crash"): crash()
    elif o.get("stop") and program: threading.Thread(target=stop, args=(program,), daemon=True).start()
