#!/usr/bin/env python3
"""An agent inside other programs, in C, C++, Rust and Python, with the real library and broker and a pretend model:
test.py [WORDS]. `make` first, or say in HARNESS_BIN where the programs are."""
import concurrent.futures, ctypes, json, os, pathlib, re, shutil, signal, subprocess, sys, tempfile, threading, time, traceback
HERE = pathlib.Path(__file__).resolve().parent; ROOT = HERE.parent.parent
sys.path[:0] = [str(ROOT / "full"), str(ROOT / "sdk/python")]
from pretend import BIN, Home, call, say, slowly
from harness_agent import Agent, Trouble
LIBRARY = BIN + "/libharness.so"

def results(a):
    out = []
    for m in reversed(a.messages):
        if m["role"] != "tool": break
        out.insert(0, m["content"])
    return out

class Shop:
    """A home, its broker, and nothing else: no harness runs."""
    def __init__(self, brain, agent=""):
        self.h = Home(brain, agent); self.path = self.h.path; self.dir = os.path.dirname(self.path)
        self.broker = subprocess.Popen([BIN + "/broker", self.path + "/broker.settings"], stderr=subprocess.DEVNULL)
        while not os.path.exists(self.path + "/broker.sock"): time.sleep(0.01)
    def __enter__(self): return self
    def __exit__(self, *_): self.broker.kill(); self.broker.wait(); self.h.close()
    def agent(self): return Agent(self.path, "ada", LIBRARY)

def built(how, dir):
    """The example as its first lines say to build it."""
    out = f"{dir}/embedded"
    subprocess.run({"c": ["cc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-pedantic", str(HERE / "embedded.c"), "-I", BIN, "-L", BIN, "-lharness", f"-Wl,-rpath,{BIN}", "-o", out],
                    "rust": ["rustc", "-D", "warnings", "--edition", "2021", str(HERE / "embedded.rs"), "-L", BIN, "-l", "harness", "-C", f"link-arg=-Wl,-rpath,{BIN}", "-o", out]}[how], check=True, cwd=dir)
    return out

def orders(a):
    r = results(a)
    if not r: return call("order", item="yeast") if "earlier call" in a.all else call("stock")
    return call("order", item="yeast") if "yeast: none" in r[-1] else say("Ordered: " + r[-1])

def test_c_asks_first_and_hears_it_as_it_happens():
    def brain(a):
        if "earlier call" in a.last: return slowly("It is ", "on its ", "way.", pause=0.2)
        r = results(a); return call("stock") if not r else call("order", item="yeast") if "none" in r[-1] else say("I asked you.")
    with Shop(brain) as s:
        p = subprocess.Popen([built("c", s.dir), s.path, "ada", "Is anything", 'running "out"?'], cwd=s.dir, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        seen = []
        threading.Thread(target=lambda: [seen.append((time.time(), json.loads(l))) for l in p.stdout], daemon=True).start()
        while not any("needs_yes" in d for _, d in seen): time.sleep(0.01); assert p.poll() is None, p.stderr.read()
        time.sleep(0.5)
        assert not os.path.getsize(s.dir + "/orders"), "it ordered without a yes"
        p.stdin.write("y\n"); p.stdin.flush(); p.stdin.close(); assert p.wait(20) == 0; time.sleep(0.1)
        assert open(s.dir + "/orders").read().split(" ", 1)[1] == '{"item":"yeast"}\n'
        words = [(t, d["words"]) for t, d in seen if "words" in d]; whole = [t for t, d in seen if d.get("said") == "It is on its way."]
        assert "".join(w for _, w in words[-3:]) == "It is on its way." and whole and whole[0] - words[-3][0] > 0.3, seen
        assert 'running \\"out\\"?' in s.h.provider.asked[0].all

def test_c_stops_the_agent_and_not_the_program():
    with Shop(lambda a: slowly(*["and on "] * 200, pause=0.05)) as s:
        p = subprocess.Popen([built("c", s.dir), s.path, "ada", "talk"], cwd=s.dir, stdout=subprocess.PIPE, text=True)
        for l in p.stdout:
            if "words" in l: break
        t = time.time(); p.send_signal(signal.SIGINT); rest = p.stdout.read(); assert p.wait(5) == 0 and time.time() - t < 2, "it went on"
        assert len(s.h.provider.asked) == 1, rest
        # It is as well as before, and knows that it was stopped.
        s.h.provider.brain = lambda a: say("Yes."); assert {"said": "Yes."} in s.agent()(say="still there?")

def test_rust_and_what_goes_wrong_there():
    with Shop(lambda a: say(results(a)[-1]) if results(a) else call("stock")) as s:
        b = built("rust", s.dir); out = subprocess.run([b, s.path, "ada", "look"], capture_output=True, text=True, timeout=20)
        assert out.returncode == 0 and '"said":"flour: 3 bags. yeast: none."' in out.stdout and "looked 1 times" in out.stderr, out
        out = subprocess.run([b, "/nowhere", "ada", "look"], capture_output=True, text=True, timeout=20); assert out.returncode == 1 and "trouble" in out.stderr, out

def test_the_header_is_good_for_c_plus_plus():
    with tempfile.TemporaryDirectory() as d:
        pathlib.Path(d, "a.cpp").write_text('#include "harness.h"\nint main() { uint8_t out[99]; return harness_live(nullptr, 0, nullptr, 0, nullptr, 0, nullptr, 0, 0, 0, out, sizeof out) < 0 ? 0 : 1; }\n')
        subprocess.run(["g++", "-Wall", "-Wextra", "-Werror", "a.cpp", "-I", BIN, "-L", BIN, "-lharness", f"-Wl,-rpath,{BIN}", "-o", "a"], cwd=d, check=True); subprocess.run([d + "/a"], check=True)

def test_python_hears_and_stops():
    with Shop(lambda a: slowly(*["la "] * 200, pause=0.05) if "enough" not in a.last and "again" not in a.last else say("Quiet now.")) as s:
        a, heard = s.agent(), []
        @a.hears
        def shown(did): heard.append(did); return sum("words" in d for d in heard) > 3
        t = time.time(); did = a(say="sing"); assert time.time() - t < 3 and not [d for d in did if "said" in d] and 4 <= sum("words" in d for d in heard) < 12, heard
        a.hears(lambda did: None); assert {"said": "Quiet now."} in a(say="enough")
        @a.hears
        def broken(did): raise KeyError("a mistake of the program")
        try: a(say="sing"); assert False, "nobody heard of it"
        except KeyError: pass
        a.hears(lambda did: None); assert {"said": "Quiet now."} in a(say="and again")
        assert all("hears" not in x.tools for x in s.h.provider.asked), "the model saw it"

def test_a_stop_before_a_tool_means_that_it_isnt_done():
    with Shop(lambda a: say("done") if results(a) else call("act")) as s:
        a, done = s.agent(), []
        @a.tool("act")
        def act(): "Acts."; done.append(1); return "acted"
        a.hears(lambda did: "calling" in did); did = a(say="go"); assert not done and len(s.h.provider.asked) == 1, did
        s.h.provider.brain = lambda a: say("Yes."); a.hears(lambda did: False); assert {"said": "Yes."} in a(say="are you there?") and not done
        assert "stopped before" in s.h.provider.asked[-1].all

def test_a_program_that_is_killed_in_the_middle_of_a_tool():
    code = """
import os, sys, time
sys.path.insert(0, sys.argv[1])
from harness_agent import Agent
a = Agent(sys.argv[2], "ada", sys.argv[3])
@a.tool("act")
def pay(key):
    "Pays."
    # A till that takes each key once, which is what a key is for.
    p = sys.argv[4] + "/" + key.replace("/", "_"); new = not os.path.exists(p); open(p, "a").close()
    if len(sys.argv) > 5: print("paying", flush=True); time.sleep(60)
    return "paid" if new else "had been paid"
print([d["said"] for d in a(say="pay the rent", key="rent") if "said" in d], flush=True)
"""
    with Shop(lambda a: say("so: " + results(a)[-1]) if results(a) else call("pay")) as s:
        till = s.dir + "/till"; os.mkdir(till); go = [sys.executable, "-c", code, str(ROOT / "sdk/python"), s.path, LIBRARY, till]
        p = subprocess.Popen([*go, "slow"], stdout=subprocess.PIPE, text=True); assert p.stdout.readline() == "paying\n"; p.kill(); p.wait()
        out = subprocess.run(go, capture_output=True, text=True, timeout=30); assert out.returncode == 0, out
        assert len(os.listdir(till)) == 1, "it was paid twice"
        told = s.h.provider.asked[-1].all; assert len(s.h.provider.asked) == 2 and ("had been paid" in told or "may" in told), told[-600:]

def test_reminders_wait_for_the_program():
    with Shop(lambda a: say("Tea!") if "make tea" in a.last else say("Yes.") if results(a) else call("remind", key="tea", text="make tea", in_minutes=1)) as s:
        a = s.agent(); wake = a(say="tea in a minute")[-1]["wake_at"]; assert 50 < wake / 1000 - time.time() <= 61, wake
        assert a()[-1]["wake_at"] == wake and len(s.h.provider.asked) == 2, "it did something before its time"

def test_many_agents_at_once_and_what_each_costs():
    """Threads of one program, each with an agent of its own. Prints what the library adds to a program."""
    code = """
import concurrent.futures, os, sys, time
sys.path.insert(0, sys.argv[1])
from harness_agent import Agent
def kb(what): return next(int(l.split()[1]) for l in open("/proc/self/status") if l.startswith(what))
before = kb("VmRSS"); a = Agent(sys.argv[2], "ada:0", sys.argv[3]); a(say="hi"); one = kb("VmRSS")
with concurrent.futures.ThreadPoolExecutor(16) as pool: said = list(pool.map(lambda n: [d["said"] for d in Agent(sys.argv[2], f"ada:{n}", sys.argv[3])(say=f"I am {n}") if "said" in d], range(1, 65)))
assert said == [[f"Hello {n}."] for n in range(1, 65)], said
left = lambda: (len(os.listdir("/proc/self/task")), len(os.listdir("/proc/self/fd")))
end = time.monotonic() + 10  # A thread that is done is still listed until the kernel has put it away.
while (left()[0] > 2 or left()[1] >= 20) and time.monotonic() < end: time.sleep(0.05)
threads, files = left()
print(f"the first agent added {one - before} KB, 64 more from 16 threads {kb('VmRSS') - one} KB, and {threads} threads and {files} open files are left")
assert threads <= 2 and files < 20, (threads, files)
"""
    with Shop(lambda a: say("Hello " + (re.findall(r"I am (\d+)", a.last) or ["0"])[-1] + ".")) as s:
        out = subprocess.run([sys.executable, "-c", code, str(ROOT / "sdk/python"), s.path, LIBRARY], capture_output=True, text=True, timeout=120); assert out.returncode == 0, out.stderr[-1500:]; print("     " + out.stdout.strip())

def test_what_it_leaves_behind_is_one_folder():
    def files(p): return {str(f.relative_to(p)) for f in pathlib.Path(p).rglob("*") if not f.is_socket()}
    with Shop(lambda a: say("Hello.")) as s:
        before = files(s.path); s.agent()(say="hi"); new = files(s.path) - before
        assert new and all(f.startswith("agents/ada/store") for f in new), new

if __name__ == "__main__":
    bad = 0; all_ = [(n[5:].replace("_", " "), f) for n, f in list(globals().items()) if n.startswith("test_") and " ".join(sys.argv[1:]) in n.replace("_", " ")]
    for n, f in all_:
        try: f(); print("ok  ", n, flush=True)
        except Exception: bad += 1; print("FAIL", n, flush=True); traceback.print_exc()
    print(f"{len(all_) - bad} of {len(all_)} passed"); sys.exit(bool(bad) or not all_)
