#!/usr/bin/env python3
"""Measures the broker: `measure.py BROKER_BINARY`. Takes about half a minute.

The provider is a Python server on this machine, so the calls' own times are mostly Python's; what
counts is how much the broker adds to them.
"""
import os, select, socket, ssl, statistics, subprocess, sys, threading, time
import e2e


def provider(cert="good", streams=None):
    def serve(c):
        while True:
            request = c.read()
            if "/open" in request.line:
                c.send("HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n2\r\nhi\r\n")
                streams.append(c)
                threading.Event().wait()
            elif "/big" in request.line:
                c.send(f"HTTP/1.1 200 OK\r\ncontent-length: {len(BIG) * 512}\r\n\r\n")
                for _ in range(512):
                    c.send(BIG)
            else:
                c.answer(headers=["connection: close"] if "/new" in request.line else [])
    return e2e.Provider(serve, cert)


BIG = bytes(1_048_576)


def busy_ns(b):
    with open(f"/proc/{b.process.pid}/schedstat") as f:
        ran, _, turns = f.read().split()
    return int(ran), int(turns)


def show(name, value):
    print(f"{name:<52}{value}")


def startup():
    b = e2e.Broker({"p": "https://localhost:1"})
    b.stop()
    times = []
    for _ in range(40):
        before = time.perf_counter()
        b.start()
        times.append((time.perf_counter() - before) * 1000)
        b.stop()
    show("start until ready, ms (middle, least)", f"{statistics.median(times):.2f}, {min(times):.2f}")


def memory():
    p = e2e.Provider(cert="good")
    b = e2e.Broker({"p": p.base()})
    time.sleep(0.1)
    fresh = b.memory()
    before = busy_ns(b)
    time.sleep(3)
    show("idle for 3 s: processor time, wakes", f"{busy_ns(b)[0] - before[0]} ns, {busy_ns(b)[1] - before[1]}")
    show("idle, before any call: Pss, Rss, own KB", f"{fresh['Pss']}, {fresh['Rss']}, {own(fresh)}")
    b.call()
    used = b.memory()
    show("idle, after one TLS call: Pss, Rss, own KB", f"{used['Pss']}, {used['Rss']}, {own(used)}")
    before = busy_ns(b)
    time.sleep(5)
    show("5 s with one kept connection: time, wakes", f"{(busy_ns(b)[0] - before[0]) / 1000:.0f} us, {busy_ns(b)[1] - before[1]}")
    b.stop()


def own(m):
    return m["Private_Dirty"]


def open_streams():
    for cert, name in [(None, "http"), ("good", "https")]:
        streams = []
        p = provider(cert, streams)
        b = e2e.Broker({"p": p.base()})
        b.call()
        before = b.memory()
        callers = []
        for _ in range(100):
            s = b.dial()
            s.sendall(b"POST /p/open HTTP/1.1\r\nhost: localhost\r\ncontent-length: 2\r\n\r\n{}")
            while b"hi" not in s.recv(4096):
                pass
            callers.append(s)
        after = b.memory()
        show(f"each of 100 open {name} streams, KB", f"{(after['Pss'] - before['Pss']) / 100:.1f} (all: {after['Pss']} Pss, {after['Rss']} Rss)")
        # From the provider writing a piece to the caller having it.
        waits = []
        for i in range(500):
            sent = time.perf_counter()
            streams[i % 100].send("2\r\nhi\r\n")
            ready, _, _ = select.select(callers, [], [], 1)
            ready[0].recv(4096)
            waits.append((time.perf_counter() - sent) * 1e6)
        show(f"a piece through an {name} stream, us (middle, 99%)", f"{statistics.median(waits):.0f}, {sorted(waits)[494]:.0f}")
        [s.close() for s in callers]
        b.stop()


def direct(p, target, sock=None):
    if sock is None:
        sock = p.client.wrap_socket(socket.create_connection(("127.0.0.1", p.port)), server_hostname="localhost")
    sock.sendall(f"POST {target} HTTP/1.1\r\nhost: localhost\r\ncontent-length: 2\r\n\r\n{{}}".encode())
    got = b""
    while not got.endswith(b"ok"):
        got += sock.recv(4096)
    return sock


def through(b, target):
    with b.dial() as s:
        s.sendall(f"POST /p{target} HTTP/1.1\r\nhost: localhost\r\ncontent-length: 2\r\n\r\n{{}}".encode())
        got = b""
        while not got.endswith(b"ok"):
            got += s.recv(4096)


def timed(n, f):
    times = []
    for _ in range(n):
        before = time.perf_counter()
        f()
        times.append((time.perf_counter() - before) * 1e6)
    return statistics.median(times)


def latency():
    p = provider()
    b = e2e.Broker({"p": p.base()})
    p.client = ssl.create_default_context(cafile=e2e.path("ca.pem"))
    kept = direct(p, "/x")
    through(b, "/x")
    a, c = timed(1000, lambda: direct(p, "/x", kept)), timed(1000, lambda: through(b, "/x"))
    show("a call on a kept connection, us", f"{a:.0f} direct, {c:.0f} through the broker: {c - a:+.0f}")
    a, c = timed(200, lambda: direct(p, "/new").close()), timed(200, lambda: through(b, "/new"))
    show("a call on a new connection, us", f"{a:.0f} direct, {c:.0f} through the broker: {c - a:+.0f}")
    before, cpu = time.perf_counter(), busy_ns(b)[0]
    with b.dial() as s:
        s.sendall(b"POST /p/big HTTP/1.1\r\nhost: localhost\r\ncontent-length: 2\r\n\r\n{}")
        got = 0
        while got < len(BIG) * 512:
            got += len(s.recv(1_048_576))
    took, cpu = time.perf_counter() - before, (busy_ns(b)[0] - cpu) / 1e9
    show("one stream of 512 MB, https", f"{512 / took:.0f} MB/s, {cpu * 2:.2f} s of processor time for each GB")
    b.stop()


if __name__ == "__main__":
    e2e.BROKER = os.path.abspath(sys.argv[1])
    try:
        e2e.make_certificates()
        show("size, bytes", os.path.getsize(e2e.BROKER))
        for part in [startup, memory, open_streams, latency]:
            part()
    finally:
        e2e.shutil.rmtree(e2e.HERE, ignore_errors=True)
        os._exit(0) if sys.exc_info()[0] is None else None
