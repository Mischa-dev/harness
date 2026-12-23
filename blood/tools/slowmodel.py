"""A pretend model behind a socket: slowmodel.py SOCKET MS [tcp [CERTIFICATE KEY]]. It answers each call MS after it came, however
many there are, and writes how many are waiting to SOCKET.n fifty times a second."""
import asyncio, json, sys, os, resource, ssl
path, ms, more = sys.argv[1], float(sys.argv[2]), sys.argv[3:]
resource.setrlimit(resource.RLIMIT_NOFILE, (resource.getrlimit(resource.RLIMIT_NOFILE)[1],) * 2)
A = b"".join(b"event: %s\ndata: %s\n\n" % (t.encode(), json.dumps({"type": t, **d}).encode()) for t, d in [
 ("message_start", {"message": {"usage": {"input_tokens": 5, "output_tokens": 1}}}),
 ("content_block_start", {"index": 0, "content_block": {"type": "text", "text": ""}}),
 ("content_block_delta", {"index": 0, "delta": {"type": "text_delta", "text": "You said: something"}}),
 ("content_block_stop", {"index": 0}), ("message_delta", {"delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 4}}), ("message_stop", {})])
A = b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n" + A
open_ = 0; most = 0
async def one(r, w):
    global open_, most
    open_ += 1; most = max(most, open_)
    try:
        head = await r.readuntil(b"\r\n\r\n"); n = int(head.lower().split(b"content-length: ")[1].split(b"\r\n")[0]); await r.readexactly(n)
        gone = asyncio.ensure_future(r.read(1)); await asyncio.wait([gone], timeout=ms / 1000)
        if not gone.done(): gone.cancel(); w.write(A); await w.drain()
    except (ConnectionError, asyncio.IncompleteReadError): pass
    finally:
        open_ -= 1; w.close()
async def main():
    if more:
        tls = None
        if more[1:]: tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); tls.load_cert_chain(*more[1:])
        s = await asyncio.start_server(one, "127.0.0.1", 0, backlog=4096, ssl=tls, ssl_handshake_timeout=120 if tls else None)
        print("ready", s.sockets[0].getsockname()[1], flush=True)
    else:
        s = await asyncio.start_unix_server(one, path, backlog=4096)
        print("ready", flush=True)
    async def tell():
        while True:
            await asyncio.sleep(0.02)
            # In one step, so nobody reads half of it.
            with open(path + ".new", "w") as f: f.write(f"{open_} {most}")
            os.replace(path + ".new", path + ".n")
    asyncio.ensure_future(tell()); await s.serve_forever()
asyncio.run(main())
