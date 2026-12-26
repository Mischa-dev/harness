"""The first program in the browser's box, which has no network. It passes on what goes to one port in there to the gate outside.

    inside.py SOCKET PORT PROGRAM ARGUMENTS..."""
import socket, subprocess, sys, threading

def pump(a, b):
    try:
        while got := a.recv(65536): b.sendall(got)
    except OSError: pass
    try: b.shutdown(socket.SHUT_WR)
    except OSError: pass

def one(c):
    s = socket.socket(socket.AF_UNIX)
    try:
        s.connect(sys.argv[1]); t = threading.Thread(target=pump, args=(c, s), daemon=True); t.start(); pump(s, c); t.join(30)
    except OSError: pass
    finally: s.close(); c.close()

door = socket.create_server(("127.0.0.1", int(sys.argv[2])), backlog=64)
def serve():
    while True: threading.Thread(target=one, args=(door.accept()[0],), daemon=True).start()
threading.Thread(target=serve, daemon=True).start()
sys.exit(subprocess.Popen(sys.argv[3:], pass_fds=(3, 4)).wait())
