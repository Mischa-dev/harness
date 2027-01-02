#!/usr/bin/env python3
"""The first program inside the sandbox of a rival: inner.py JSON.

The sandbox has no network at all. This listens on 127.0.0.1 at `model` and hands every connection to the unix
socket `model_socket`, behind which the runner's meter is. If `serve` is given it goes the other way too: whoever
connects to the unix socket `serve_socket` reaches the port `serve` in here. Then it starts `command` and ends with it."""
import json, os, socket, subprocess, sys, threading


def pump(a, b):
    try:
        while got := a.recv(1 << 16): b.sendall(got)
    except OSError: pass
    for s, how in ((b, socket.SHUT_WR), (a, socket.SHUT_RD)):
        try: s.shutdown(how)
        except OSError: pass


def join(a, b):
    t = threading.Thread(target=pump, args=(a, b), daemon=True); t.start(); pump(b, a); t.join()
    a.close(); b.close()


def accept(server, connect):
    while True:
        c, _ = server.accept()
        try: other = connect()
        except OSError: c.close(); continue
        threading.Thread(target=join, args=(c, other), daemon=True).start()


def unix(path): s = socket.socket(socket.AF_UNIX); s.connect(path); return s


def main(o):
    s = socket.create_server(("127.0.0.1", o["model"]), backlog=64); threading.Thread(target=accept, args=(s, lambda: unix(o["model_socket"])), daemon=True).start()
    if o.get("serve"):
        if os.path.exists(o["serve_socket"]): os.remove(o["serve_socket"])
        u = socket.socket(socket.AF_UNIX); u.bind(o["serve_socket"]); u.listen(16)
        threading.Thread(target=accept, args=(u, lambda: socket.create_connection(("127.0.0.1", o["serve"]))), daemon=True).start()
    sys.exit(subprocess.run(o["command"], cwd=o["cwd"]).returncode)


if __name__ == "__main__": main(json.loads(sys.argv[1]))
