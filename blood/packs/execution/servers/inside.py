"""The inner end of the door, and the first program in the box: inside.py PORT PROGRAM ARGUMENTS. It listens on the box's own loopback,
hands each connection through the socket, and ends with the program."""
import signal, socket, subprocess, sys, threading

def carry(a, b):
    try:
        while data := a.recv(65536): b.sendall(data)
    except OSError: pass
    for s in (a, b):
        try: s.shutdown(socket.SHUT_RDWR)
        except OSError: pass

def listen(at):
    while True:
        a, _ = at.accept(); b = socket.socket(socket.AF_UNIX)
        try: b.connect("/door/s")
        except OSError: a.close(); continue
        for x, y in ((a, b), (b, a)): threading.Thread(target=carry, args=(x, y), daemon=True).start()

at = socket.create_server(("127.0.0.1", int(sys.argv[1])), backlog=32); threading.Thread(target=listen, args=(at,), daemon=True).start()
try: code = subprocess.call(sys.argv[2:], stdin=subprocess.DEVNULL)
except OSError as e: print(f"it can't be started: {e.strerror}", flush=True); code = 126
sys.exit(code if code >= 0 else 128 - code)
