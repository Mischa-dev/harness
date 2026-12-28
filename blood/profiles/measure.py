#!/usr/bin/env python3
"""python3 profiles/measure.py: what an agent with each profile takes at rest, and what one turn sends to the model. No model is asked:
a pretend one answers, and between them somebody writes down what goes by. It writes profiles/costs.json, which `profile show` reads.

Bytes are the same every time. Memory differs by some percent, and is the kernel's `Pss`, in which shared pages count in parts."""
import datetime, http.client, json, os, pathlib, re, subprocess, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); sys.argv = sys.argv[:1]
import test
from profiles import Profile, names

def between(port, seen):
    class Pass(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.0"
        def do_POST(self):
            body = self.rfile.read(int(self.headers["content-length"])); seen.append(body); c = http.client.HTTPConnection("127.0.0.1", port); c.request("POST", self.path, body, {"content-type": "application/json"}); r = c.getresponse()
            self.send_response(r.status); self.send_header("content-type", r.headers["content-type"]); self.end_headers(); self.wfile.write(r.read())
        def log_message(self, *_): pass
    s = ThreadingHTTPServer(("127.0.0.1", 0), Pass); threading.Thread(target=s.serve_forever, daemon=True).start(); return s.server_port

def those_of(home):
    """Every process that belongs to this home."""
    for p in filter(str.isdigit, os.listdir("/proc")):
        try:
            if f"HARNESS_HOME={home}".encode() in open(f"/proc/{p}/environ", "rb").read().split(b"\0") or str(home).encode() in open(f"/proc/{p}/cmdline", "rb").read(): yield int(p)
        except OSError: pass
def pss(p):
    try: return int(re.search(r"(?m)^Pss:\s+(\d+)", open(f"/proc/{p}/smaps_rollup").read())[1])
    except OSError: return 0
def woken(p):
    out = 0
    for t in os.listdir(f"/proc/{p}/task"): out += int(re.search(r"\nvoluntary_ctxt_switches:\s+(\d+)", open(f"/proc/{p}/task/{t}/status").read())[1])
    return out

def one(name):
    with test.Home() as h:
        seen = []; conf = h.at / "broker.settings"; text = conf.read_text(); port = int(re.search(r"127\.0\.0\.1:(\d+)", text)[1]); conf.write_text(text.replace(f":{port}", f":{between(port, seen)}"))
        if Profile(name).steps: out = h.add(name, input="yes\n" * 99); assert "DIDN'T" not in out.stdout, out.stdout
        ask = lambda: test.sh(test.BIN / "harness", "ask", "Hello", env=h.env, input=""); out = ask(); assert out.returncode == 0 and "Hello" in out.stdout, out
        # The first one starts the servers of its packs, and the second is like all that follow.
        n = len(seen); ask(); assert len(seen) == n + 1, "that wasn't one request"; r = json.loads(seen[-1]); tools = len(json.dumps(r.get("tools", []), separators=(",", ":"), ensure_ascii=False).encode())
        time.sleep(4); them = [p for p in those_of(h.at)]; before = sum(map(woken, them)); time.sleep(10); after = sum(map(woken, them))
        return {"kilobytes": sum(map(pss, them)), "processes": len(them), "woken": after - before, "request": len(seen[-1]), "tools": tools, "count": len(r.get("tools", []))}

out = {"on": datetime.date.today().isoformat(), "profiles": {}}
for n in names():
    if "harness" not in Profile(n).programs: continue
    m = one(n); print(n, m, flush=True)
    out["profiles"][n] = {"rest": f"{m['processes']} processes with {m['kilobytes'] / 1000:.1f} MB together, woken {m['woken']} times in 10 s", "turn": f"{m['request']:,} bytes to the model for `Hello`, {m['tools']:,} of them for {m['count']} tools. Four bytes are about one token"}
if test.BIN == test.ROOT / "bin/small": at = pathlib.Path(__file__).parent / "costs.json"; at.write_text(json.dumps(json.loads(at.read_text()) | out, indent=1) + "\n"); print("written to profiles/costs.json. `python3 profiles/page.py` puts it into docs/install.md")
