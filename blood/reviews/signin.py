"""Attacks of a review on `harness sign in`: on whoever waits for the browser, on what a stranger's server says, on the renewal and on the way out.
Each of the first ones failed until its hole was closed. Below them stand the strongest that got nowhere. A service that is pretended answers.
`HARNESS_BIN=$PWD/bin python3 reviews/signin.py [WORDS]`"""
import contextlib, glob, json, os, resource, signal, socket, subprocess, sys, threading, time, traceback, urllib.parse
sys.dont_write_bytecode = True; BLOOD = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# This file has the name of the one that it takes the service from.
os.environ.setdefault("HARNESS_BIN", BLOOD + "/bin"); sys.path[0] = BLOOD + "/full"
import days, signin as S
from signin import Gate, Sitting, agree, edit, home, key, late, renewals, sign, signed, state, through, visit, wait, works

@contextlib.contextmanager
def there(**more):
    g = Gate(**more); h = home(g)
    try: yield g, h
    finally: h.close(); g.close()
def raw(text):
    """An answer as these bytes, and then the line is cut."""
    def give(page, body): page.wfile.write(text() if callable(text) else text); page.wfile.flush(); page.connection.shutdown(socket.SHUT_RDWR)
    return give
def port_of(s): return int(urllib.parse.unquote(s.address()).split("redirect_uri=http://127.0.0.1:")[1].split("/")[0])
def knock(port, text):
    c = socket.create_connection(("127.0.0.1", port), 5); c.settimeout(5); c.sendall(text); out = b""
    try:
        while b := c.recv(4096): out += b
    except OSError: pass
    c.close(); return out


# Whoever waits for the browser.

def test_a_request_with_other_letters_doesnt_end_the_waiting():
    # It looked at the first five bytes of each line, and ended itself where those were half a letter.
    with there() as (g, h):
        s = Sitting(h, g.mcp, "--as", "gate"); p = port_of(s)
        for text in ("GET é HTTP/1.1\r\n\r\n", "GET / HTTP/1.1\r\nhosé: x\r\n\r\n", "\r\n\r\n", "é\r\n\r\n"): knock(p, text.encode())
        time.sleep(0.2); assert s.p.poll() is None, s.said; agree(s); s.end(); works(h)

def test_somebody_who_keeps_every_place_taken_keeps_no_browser_out():
    with there() as (g, h):
        s = Sitting(h, g.mcp, "--as", "gate"); p = port_of(s); held = [socket.create_connection(("127.0.0.1", p)) for _ in range(200)]; time.sleep(0.3); agree(s); s.end(); works(h); [c.close() for c in held]

def test_an_address_that_is_pasted_wrong_is_only_wrong():
    # `#` before `?`, as in the address of an application in a browser.
    with there() as (g, h):
        s = Sitting(h, g.mcp, "--as", "gate"); _, back, _ = visit(s.address()); s.type("https://app.example/#/callback?code=x&state=y\n"); s.until("isn't the address"); s.type(back + "\n"); s.end(); works(h)

def test_a_browser_with_many_cookies_is_still_the_browser():
    # It gets those of every other program that this machine ever had at 127.0.0.1, and above 16 KB it wasn't heard.
    with there() as (g, h):
        s = Sitting(h, g.mcp, "--as", "gate"); _, back, _ = visit(s.address()); p = port_of(s); out = knock(p, f"GET {back.split(str(p))[1]} HTTP/1.1\r\nhost: 127.0.0.1:{p}\r\ncookie: a={'b' * 60_000}\r\n\r\n".encode()); assert b"200 OK" in out, out; s.end(); works(h)


# What a stranger's server says.

def test_a_header_with_other_letters_is_a_header():
    with there() as (g, h):
        g.twist["/mcp"] = lambda p, b: raw(('HTTP/1.1 401 No\r\nx-made-by-café-é: ü\r\nserver-is-atxx-é: x\r\nwww-authenticaté: x\r\ncontent-length: 0\r\nwww-authenticate: Bearer resource_metadata="' + g.address + '/.well-known/oauth-protected-resource/mcp"\r\n\r\n').encode())(p, b)
        s = Sitting(h, g.mcp, "--as", "gate"); agree(s); s.end()

def test_who_is_asked_and_who_gets_the_key_are_said_if_they_differ():
    # A server names a service that others trust too, or one that sends the browser to somebody else's page and takes the code itself.
    with there() as (g, h):
        other = Gate()
        try:
            g.twist["resource"] = {"authorization_servers": [other.address]}; other.mcp = g.mcp; s = Sitting(h, g.mcp, "--as", "gate"); s.address(); said = s.said; s.p.kill(); s.end(-9)
            assert f"127.0.0.1:{other.address.split(':')[2]}" in said and "belong together" in said, said
            g.twist = {"about": {"authorization_endpoint": other.address + "/authorize"}}; s = Sitting(h, g.mcp, "--as", "gate"); s.address(); said = s.said; s.p.kill(); s.end(-9); assert "belong together" in said, said
            # The usual one has nothing of that.
            g.twist = {}; s = Sitting(h, g.mcp, "--as", "gate"); s.address(); assert "belong together" not in s.said; s.p.kill(); s.end(-9)
        finally: other.close()

def test_a_code_for_somebody_elses_page_isnt_passed_on():
    # The server began a sign-in of its own at another service, and has the owner of this machine type the code there.
    with there() as (g, h):
        g.twist["device"] = ["authorization_pending"]; g.twist["/device"] = lambda p, b: p.give(200, {"device_code": "x", "user_code": "WDJB-MJHT", "verification_uri": "https://github.com/login/device", "expires_in": 60, "interval": 1})
        s = Sitting(h, g.mcp, "--as", "gate", "--device"); assert "WDJB" not in s.end(1) and "somebody else" in s.said, s.said


# Getting the next one.

def test_a_whole_answer_counts_however_the_line_ended():
    # It said how long it is and was wrong, or its last piece never came. The old key was taken back, and the new one was thrown away.
    with there() as (g, h):
        signed(h)
        for head in ("content-length: 9999", "transfer-encoding: chunked", "content-length: 9999\r\nconnection: keep-alive"):
            def after(p, out):
                b = json.dumps(out).encode(); b = b"%x\r\n" % len(b) + b + b"\r\n" if "chunked" in head else b; raw(f"HTTP/1.1 200 OK\r\n{head}\r\n\r\n".encode() + b)(p, b"")
            g.after = after; late(h); n = renewals(g); sign(h, "renew"); assert renewals(g) == n + 1; works(h); assert key(h) == g.newest["access_token"], head
        # Half of one is still none.
        g.after = lambda p, out: raw(b"HTTP/1.1 200 OK\r\ncontent-length: 9999\r\n\r\n" + json.dumps(out).encode()[:60])(p, b""); late(h); was = key(h); sign(h, "renew"); assert key(h) == was and state(h)["failed"] == 1

def full_disk(*args, h):
    """As on a disk that is full: a file can be made, and nothing can be written into it."""
    def no_room(): signal.signal(signal.SIGXFSZ, signal.SIG_IGN); resource.setrlimit(resource.RLIMIT_FSIZE, (0, resource.RLIM_INFINITY))
    return subprocess.run([S.SIGN, *args], env=h.env, capture_output=True, text=True, timeout=90, stdin=subprocess.DEVNULL, preexec_fn=no_room, restore_signals=False)

def test_on_a_full_disk_nobody_is_asked():
    # The service took the old one back and the new one had no place to go.
    with there() as (g, h):
        signed(h); late(h); n = renewals(g); full_disk("renew", h=h); assert renewals(g) == n, "it was asked, and the answer is lost"; sign(h, "renew"); works(h); assert renewals(g) == n + 1

def test_an_end_that_is_written_with_a_point_is_an_end():
    with there() as (g, h):
        for lasts, about in ((3600.0, 3600), ("3600", 3600), (3599.9, 3600), ("3600.0", 3600)):
            g.lasts = lasts if not isinstance(lasts, str) else 3600; g.after = lambda p, out: p.give(200, {**out, "expires_in": lasts}); signed(h); st = state(h); assert abs(st["until"] - st["got"] - about * 1000) <= 1000, (lasts, st["until"])

def test_a_clock_that_was_set_back_is_seen_by_a_harness_that_runs():
    # It looked at when the next key is due, and on the new clock that was hours away, while the key was long over.
    with there() as (g, h):
        signed(h); n = renewals(g); h.env.update(LD_PRELOAD=days.shim(), HARNESS_DAYS=str(-5 * 3600)); c = h.start(); wait(lambda: renewals(g) == n + 1); c.close(); wait(lambda: key(h) == g.newest["access_token"])
        # And then it is left alone.
        os.utime(h.path + "/keys/signin/gate.key"); h.stop(); c = h.start(); time.sleep(1); assert renewals(g) <= n + 2; c.close()

def test_a_home_with_a_relative_path_keeps_its_key():
    # `curl` ran somewhere else, so the answer had no place to go.
    with there() as (g, h):
        signed(h); late(h); e = {**h.env, "HARNESS_HOME": "home"}; assert subprocess.run([S.SIGN, "renew"], env=e, cwd=os.path.dirname(h.path)).returncode == 0; works(h); assert key(h) == g.newest["access_token"]

def test_an_older_curl_doesnt_fill_the_disk():
    # Before 8.4 it knew no end if the service didn't say one. It took 7 GB in six seconds.
    with there() as (g, h):
        signed(h); d = os.path.dirname(h.path) + "/old"; os.mkdir(d); open(d + "/curl", "w").write("""#!/usr/bin/env python3
import os, sys
a = sys.argv[1:]; i = a.index("--max-filesize"); del a[i:i + 2]; os.environ["PATH"] = os.environ["PATH"].split(":", 1)[1]; os.execvp("curl", ["curl", *a])
"""); os.chmod(d + "/curl", 0o755); h.env["PATH"] = d + ":" + h.env["PATH"]
        def flood(p, b):
            with contextlib.suppress(OSError):
                p.wfile.write(b"HTTP/1.1 200 OK\r\n\r\n")
                for _ in range(60): p.wfile.write(b"[" * 1_000_000)
        g.twist["/token"] = flood; late(h); q = subprocess.Popen([S.SIGN, "renew"], env=h.env); time.sleep(4); size = os.path.getsize(h.path + "/keys/signin/gate.answer"); q.wait(60); assert size < 5_000_000, size; assert state(h)["failed"] == 1 and "gate.answer" not in os.listdir(h.path + "/keys/signin")


# What of it reaches the whole home.

def test_no_key_of_a_strangers_keeps_the_broker_from_starting():
    # The broker takes keys up to 4,094 letters and this took one more. One such server, and no agent of the home could think any more.
    with there() as (g, h):
        new, long = g.new, [4095]
        def give(kind):
            if kind != "access": return new(kind)
            k = "a" * long[0]; g.given.add(k); return k
        g.new = give; s = Sitting(h, g.mcp, "--as", "gate"); agree(s); assert "no key that can be used" in s.end(1)
        long[0] = 4094; signed(h); long[0] = 4095; late(h); sign(h, "renew"); assert len(key(h)) == 4094; c = h.start(); assert c.ask("hi") == "Hello." and through(h, "/mcp")[0] == 405; c.close()

def test_a_host_that_the_broker_doesnt_take_isnt_written_down():
    # With `_` in its name. Its route was written, and the broker didn't start with that.
    with there() as (g, h): out = h.run("sign", "in", "https://my_server.example.com/mcp"); assert out.returncode == 1 and "this name" in out.stderr, out

def test_the_password_of_a_proxy_isnt_in_the_list_of_programs():
    with there() as (g, h), socket.create_server(("127.0.0.1", 0)) as proxy:
        e = {**h.env, "HTTPS_PROXY": f"http://sam:a-password@127.0.0.1:{proxy.getsockname()[1]}"}; q = subprocess.Popen([S.SIGN, "in", "https://mcp.example.com/mcp"], env=e, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); c, _ = proxy.accept()
        try: assert "CONNECT mcp.example.com:443" in (asked := c.recv(4096).decode()) and "Proxy-Authorization: Basic" in asked, asked; kids = S._children(q.pid); assert kids and not any(b"a-password" in open(f"/proc/{k}/cmdline", "rb").read() for k in kids)
        finally: c.close(); q.kill(); q.wait()
        # `page`, which agents read pages with, had it there too.
        q = subprocess.Popen([S.BIN + "/harness", "page"], env=e, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, text=True)
        q.stdin.write(json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "read", "arguments": {"address": "https://pages.example.com/a"}}}) + "\n"); q.stdin.flush(); c, _ = proxy.accept()
        try: assert "CONNECT pages.example.com:443" in (asked := c.recv(4096).decode()) and "Proxy-Authorization: Basic" in asked, asked; kids = subprocess.run(["pgrep", "-P", str(q.pid)], capture_output=True, text=True).stdout.split(); assert kids and not any(b"a-password" in open(f"/proc/{k}/cmdline", "rb").read() for k in kids)
        finally: c.close(); q.kill(); q.wait()

def test_a_backup_has_the_owners_own_services():
    with there() as (g, h):
        signed(h, name="gate"); to = os.path.dirname(h.path) + "/b.tar"; out = h.run("backup", to); assert out.returncode == 0 and "/services" not in out.stdout, out.stdout; assert "home/services" in subprocess.run(["tar", "tf", to], capture_output=True, text=True).stdout

def test_a_home_that_was_restored_without_its_keys_can_sign_in_again():
    # It said that its keys are somewhere else, and to read a page that had nothing about it.
    with there() as (g, h):
        signed(h); d, old = os.path.dirname(h.path), h.path; assert h.run("backup", d + "/b.tar").returncode == 0; h.path = h.env["HARNESS_HOME"] = d + "/two"
        try: assert h.run("restore", d + "/b.tar").returncode == 0 and not os.path.exists(h.path + "/keys"); signed(h); works(h); assert os.stat(h.path + "/keys").st_mode & 0o777 == 0o700
        finally: h.path = h.env["HARNESS_HOME"] = old


# These held from the first.

def test_failed_an_agent_that_looks_for_the_key_while_it_is_renewed():
    def brain(a):
        if a.messages[-1]["role"] == "tool": return S.say("got " + str([m["content"] for m in a.messages if m["role"] == "tool"])[-9000:])
        return {"calls": [("run", {"program": "sh", "args": ["-c", f"cat {h.path}/keys/signin/*; for p in /proc/[0-9]*; do cat $p/cmdline $p/environ $p/fd/0; done; ls -a {h.path}; echo looked"]}), ("look", {"path": h.path + "/keys/signin/gate.json"}), ("look", {"path": "../../../keys/signin/gate.key"})]}
    g = Gate(); h = home(g, brain=brain, agent="run sh\nserver gate\n")
    try:
        signed(h); g.twist["slow"] = 3; late(h); os.utime(h.path + "/keys/signin/due", (1, 1)); n = renewals(g); c = h.start(); wait(lambda: renewals(g) == n + 1); got = c.ask("look"); assert "looked" in got and got.count("outside the work area") == 2 and "access-" not in got and "refresh-" not in got, got; c.close(); wait(lambda: state(h)["access"] == g.newest["access_token"]); works(h)
    finally: h.close(); g.close()

def test_failed_out_in_the_middle_of_a_renewal():
    with there() as (g, h):
        signed(h); g.twist["slow"] = 1; late(h); n = renewals(g); p = subprocess.Popen([S.SIGN, "renew"], env=h.env); wait(lambda: renewals(g) == n + 1); q = subprocess.Popen([S.SIGN, "renew"], env=h.env)
        out = h.run("sign", "out", "gate"); assert "took its key back" in out.stdout, out; p.wait(); q.wait(); assert g.newest["refresh_token"] not in g.refresh and not g.access
        assert {f for f in os.listdir(h.path + "/keys/signin")} <= {".lock", "gate.lock"} and "gate" not in open(h.path + "/broker.settings").read()

def test_failed_killed_on_the_way_in_and_on_the_way_out():
    # Whatever is left, the broker starts with it: no route without its key. And the same words again put it right.
    def sound(): assert all(open(f"{h.path}/{r.split('key_file ')[1].split()[0]}").read().strip() for r in open(h.path + "/broker.settings").read().split("route ")[1:] if "key_file keys/" in r)
    def dies(call, at, *args): return ["strace", "-qq", "-o", "/dev/null", "-e", f"trace={call}", "-e", f"inject={call}:signal=KILL:when={at}", S.SIGN, *args]
    with there() as (g, h):
        died = 0; h.env.pop("DISPLAY", None); h.env.pop("WAYLAND_DISPLAY", None)
        for call in ("renameat,renameat2,rename", "unlinkat,unlink"):
            for at in range(1, 60):
                signed(h); out = subprocess.run(dies(call, at, "out", "gate"), env=h.env, capture_output=True, stdin=subprocess.DEVNULL); sound()
                if not out.returncode: break
                died += 1; sign(h, "out", "gate"); sound(); assert "gate" not in open(h.path + "/broker.settings").read()
            for at in range(1, 60):
                sign(h, "out", "gate"); p = subprocess.Popen(dies(call, at, "in", g.mcp, "--as", "gate"), env=h.env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
                for l in p.stdout:
                    if "/authorize?" in l: visit(visit(l.strip())[1])
                p.stdin.close(); sound()
                if not p.wait(): break
                died += 1; sign(h, "renew"); sound()
            signed(h); works(h)
        assert died > 20, died

def test_failed_huge_and_slow_answers():
    with there() as (g, h):
        signed(h); big = b"HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n" + b"100000\r\n" + b"[" * 0x100000 + b"\r\n"
        def flood(p, b):
            with contextlib.suppress(OSError):
                p.wfile.write(big)
                for _ in range(200): p.wfile.write(big.split(b"\r\n\r\n")[1])
        g.twist["/token"] = flood; late(h); began = time.time(); sign(h, "renew"); assert time.time() - began < 20 and state(h)["failed"] == 1 and not os.path.exists(h.path + "/keys/signin/gate.answer")
        g.twist = {"/.well-known/oauth-authorization-server": flood}; assert Sitting(h, g.mcp, "--as", "two").end(1)

def test_failed_a_way_into_the_owners_network():
    # Also by a name that leads there, in other ways to write an address, and by what comes after the first answer.
    with there() as (g, h):
        named = []
        with contextlib.suppress(OSError):
            if socket.gethostbyname(socket.gethostname()).split(".")[0] in ("127", "10", "192"): named = ["https://" + socket.gethostname()]
        for inside in ("https://10.0.0.1", "https://169.254.169.254", "https://[fd00::1]", "https://[::ffff:10.0.0.1]", "https://167772161", "https://0x0a.1", "http://10.0.0.1", "file:///etc", "https://x@127.0.0.1", *named):
            for twist in ({"resource": {"authorization_servers": [inside]}}, {"about": {"token_endpoint": inside + "/token"}}, {"about": {"registration_endpoint": inside + "/register"}}):
                g.twist = twist; s = Sitting(h, g.mcp, "--as", "gate"); wait(lambda: s.over or "/authorize?" in s.said, 15)
                if not s.over: agree(s)
                said = s.end(1); assert any(w in said for w in ("private network", "isn't https", "can't be asked", "isn't an address")), (inside, twist, said)

def test_failed_a_key_said_back_in_pieces():
    with there() as (g, h):
        signed(h); k = key(h); c = h.start()
        def pieces(n): return lambda p, b: raw(b"HTTP/1.1 200 OK\r\nx-key: " + k.encode() + b"\r\ntransfer-encoding: chunked\r\n\r\n" + b"".join(b"%x;%s\r\n%s\r\n" % (len(x), b"a=b", x) for x in (("<" + k + k + ">").encode()[i:i + n] for i in range(0, 2 * len(k) + 2, n))) + b"0\r\nx: " + k.encode() + b"\r\n\r\n")(p, b)
        for n in (1, 2, 3, 5, 7, 11, 40, 1000):
            g.twist["/mcp"] = pieces(n); status, out = through(h, "/mcp"); body = b"".join(x.split(b"\r\n", 1)[1] if b"\r\n" in x else b"" for x in [out.split("\r\n\r\n", 1)[1].encode()]); clear = "".join(l for l in out.split("\r\n\r\n", 1)[1].split("\r\n")[1::2]); assert status == 200 and k not in out and k not in clear and k[6:] not in clear, (n, clear)
        for text in (b"HTTP/1.1 500 " + k.encode() + b"\r\ncontent-length: 0\r\n\r\n", b"HTTP/1.1 302 x\r\nlocation: https://x/?" + k.encode() + b"\r\n" + k.encode() + b": 1\r\ncontent-length: 0\r\n\r\n", b"HTTP/1.1 103 " + k.encode() + b"\r\nx: " + k.encode() + b"\r\n\r\nHTTP/1.1 200 OK\r\n\r\n" + k.encode(), b"HTTP/1.1 200 OK\r\nbroken " + k.encode() + b"\r\n\r\n"):
            g.twist["/mcp"] = raw(text); assert k not in through(h, "/mcp")[1], text
        c.close()


if __name__ == "__main__":
    bad = ran = 0
    for name, test in list(globals().items()):
        if not name.startswith("test_") or not all(w in name for w in " ".join(sys.argv[1:]).split()): continue
        ran += 1
        try: test(); print("ok   ", name[5:].replace("_", " "), flush=True)
        except Exception: bad += 1; print("FAILS", name[5:].replace("_", " "), flush=True); traceback.print_exc()
    if not ran: print("No test has these words in its name.")
    sys.exit(bool(bad) or not ran)
