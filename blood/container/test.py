#!/usr/bin/env python3
"""The harness in a container, used as compose.yaml says: test.py [--dist FOLDER] [WORDS]. FOLDER has the archives. Without it they are packed from the programs here.

It needs Docker with compose, and a network to build the image: CONTAINER_BASE is another image to begin with. Where there is no Docker it
says so and runs nothing, unless CONTAINER_REAL is set. The model is a pretend one."""
import json, os, re, shutil, subprocess, sys, tempfile, time
HERE = os.path.dirname(os.path.abspath(__file__)); BLOOD = os.path.dirname(HERE); sys.path.insert(0, BLOOD + "/full"); sys.dont_write_bytecode = True
from pretend import Provider, call, say

NAME = f"harness-try-{os.getpid()}"
def docker(*a, ok=True, stdin="", seconds=600):
    r = subprocess.run(["docker", *a], input=stdin, capture_output=True, text=True, timeout=seconds); assert not ok or r.returncode == 0, f"{' '.join(a)}\n{r.stdout[-1500:]}{r.stderr[-1500:]}"; return r.stdout + r.stderr

def brain(a):
    last = a.messages[-1]; words = last["content"] if isinstance(last["content"], str) else json.dumps(last["content"])
    if last["role"] == "tool": return say("GOT " + words)
    m = re.search(r"run (\S+) (\[.*\])", words); return call("run", program=m[1], args=json.loads(m[2])) if m else say("I'm here. " + words[-60:])

class Box:
    """The compose file as it is, with a name of its own and with the pretend model within reach."""
    def __init__(self):
        self.model = Provider(brain); self.more = tempfile.NamedTemporaryFile("w", suffix=".yaml"); json.dump({"services": {"harness": {"image": NAME, "network_mode": "host"}}}, self.more); self.more.flush()
    def do(self, *a, **m): return docker("compose", "-p", NAME, "-f", HERE + "/compose.yaml", "-f", self.more.name, *a, **m)
    def type(self, *a, **m): return self.do("exec", "-T", "harness", *a, **m)
    def begin(self):
        # The home is empty, so the first one only sets up. Programs are off until the owner names them.
        self.do("run", "--rm", "-T", "harness", "sh", "-c", f"harness init http://127.0.0.1:{self.model.port} pretend && echo 'run python3' >> ~/.harness/agents/ada/settings"); self.do("up", "-d"); self.ready()
    def ready(self):
        for _ in range(100):
            if "everyone is well" in self.type("harness", "health", ok=False): return
            time.sleep(0.1)
        raise AssertionError(self.do("logs") + self.type("harness", "health", ok=False))
    def close(self): self.do("down", "-v", "-t", "5", ok=False); self.more.close()

def test_it_talks_and_its_programs_have_a_sandbox_in_there(b):
    assert "I'm here" in b.type("harness", "ask", "Hello")
    look = "import os,socket\nprint('uid', os.getuid(), sorted(os.listdir('/proc'))[:1], os.path.exists(os.path.expanduser('~/.harness/keys')), len(socket.if_nameindex()))"
    said = b.type("harness", "ask", f"run python3 {json.dumps(['-c', look])}"); assert "GOT" in said and "uid" in said and "False 1" in said, said     # No keys, and only the loopback.

def test_the_box_itself_has_no_rights(b):
    assert "CapEff:\t0000000000000000" in b.type("cat", "/proc/self/status") and "NoNewPrivs:\t1" in b.type("cat", "/proc/self/status")
    assert "Read-only" in b.type("sh", "-c", "touch /opt/harness/x", ok=False); assert "denied" in b.type("sh", "-c", "echo 1 > /proc/sys/kernel/panic", ok=False).lower()

def test_it_remembers_after_the_box_is_killed_and_made_anew(b):
    b.type("harness", "ask", "The word is marzipan"); b.do("kill"); b.do("rm", "-f"); b.do("up", "-d"); b.ready(); assert "marzipan" in b.type("harness", "log")

def test_it_stops_when_docker_says_so(b):
    began = time.time(); b.do("stop"); assert time.time() - began < 10; assert "Exited (0)" in docker("ps", "-a", "--filter", f"name={NAME}", "--format", "{{.Status}}") or "Exited (143)" in docker("ps", "-a", "--filter", f"name={NAME}", "--format", "{{.Status}}"); b.do("up", "-d"); b.ready()

def test_without_the_exceptions_a_program_is_refused_and_not_run_anyway(b):
    b.do("down"); real = b.more.name; more = tempfile.NamedTemporaryFile("w", suffix=".yaml"); more.write(f"services:\n  harness:\n    image: {NAME}\n    network_mode: host\n    security_opt: !override [\"no-new-privileges:true\"]\n"); more.flush()
    class Same: name = more.name
    was, b.more = b.more, Same
    try: b.do("up", "-d"); b.ready(); said = b.type("harness", "ask", "run python3 [\"-c\", \"print(6*7)\"]"); assert "42" not in said and "bwrap" in said, said; assert "sandbox" in b.type("harness", "doctor", ok=False).lower()
    finally: b.do("down"); b.more = was; b.do("up", "-d"); b.ready()

if __name__ == "__main__":
    args = sys.argv[1:]; dist = os.path.abspath(args[1]) if args[:1] == ["--dist"] else ""; words = "_".join(args[2:] if dist else args); bad = 0
    if "Server Version" not in (docker("info", ok=False) if shutil.which("docker") else ""):
        print("NOT RUN: there is no Docker here"); sys.exit(bool(os.environ.get("CONTAINER_REAL")))
    if not dist: made = tempfile.TemporaryDirectory(); dist = made.name; subprocess.run([sys.executable, BLOOD + "/profiles/archive.py", "server", "--out", dist, "--bin", os.environ.get("HARNESS_BIN") or BLOOD + "/bin/small"], check=True, stdout=subprocess.DEVNULL)
    archive = sorted(f for f in os.listdir(dist) if f.startswith("harness-server-"))[-1]; base = os.environ.get("CONTAINER_BASE")
    docker("build", "--network", "host", "-f", HERE + "/Dockerfile", "-t", NAME, "--build-arg", f"ARCHIVE={archive}", *(["--build-arg", f"BASE={base}"] if base else []), dist, seconds=1500); b = Box()
    try:
        b.begin()
        for n, f in list(globals().items()):
            if not n.startswith("test_") or words not in n: continue
            began = time.time()
            try: f(b); print(f"ok    {n[5:].replace('_', ' ')} ({time.time() - began:.1f}s)", flush=True)
            except Exception as e: bad += 1; print(f"FAIL  {n[5:].replace('_', ' ')}\n      {type(e).__name__}: {str(e)[:1500]}", flush=True)
    finally: b.close(); docker("rmi", "-f", NAME, ok=False)
    sys.exit(bool(bad))
