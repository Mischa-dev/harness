#!/usr/bin/env python3
"""Compares the harness in Blood with the systems that came before it, on this machine, with the same
scripted local model and the same measures. Nothing here reaches a real model or service.

    versus.py --build                     fetch and build every system from its commit, from clean, then measure (hours)
    versus.py [--only blood,tern] [--measures size,cold]    measure what is built, and say why the rest is skipped
    versus.py --table                     print the tables of the last results

Results are merged into docs/versus.json, and the tables in docs/versus.md are written again. A system
that isn't built is skipped with a reason and keeps the results it had. The earlier systems live in
VERSUS_ROOT (target/versus): src/SYSTEM is a checkout, bin/SYSTEM its programs. VERSUS_BLOOD is this
folder unless you say otherwise, and its programs are those in bin/small. Two systems need Node 24.24
or later: unpack one from nodejs.org at VERSUS_ROOT/node/, or name it in VERSUS_NODE24.

How time is split. The model is a process of its own. It writes down when the last byte of a request
came and when the last byte of the answer left. What is left of the whole time is the harness."""
import argparse, collections, glob, hashlib, hmac, http.client, json, os, platform, random, re, shutil, signal, socket
import statistics, subprocess, sys, tempfile, threading, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import pinned

BLOOD = os.environ.get("VERSUS_BLOOD") or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BLOOD_DOCS = os.path.dirname(os.path.dirname(os.path.abspath(__file__))) + "/docs"
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ROOT = os.environ.get("VERSUS_ROOT") or REPO + "/target/versus"
NODE24 = os.environ.get("VERSUS_NODE24") or next(iter(sorted(glob.glob(ROOT + "/node/node-v24*/bin/node"))), ROOT + "/node/node-v24")
NODE22 = os.environ.get("VERSUS_NODE22") or shutil.which("node") or "node"
ENV = {**os.environ, "PATH": pinned.path()}
KEY, FACT = "sk-pretend-0123456789abcdef", "The boiler is in the kitchen."
now = time.perf_counter

# ------------------------------------------------------------------------------------------- the model
WORDS = """boiler invoice garden meeting train ticket passport dentist window kitchen report budget river violin
concert library bridge market lesson helmet engine blanket coffee printer calendar holiday neighbour battery letter
museum candle ladder teacher airport station recipe orange pencil camera bicycle doctor painter carpet mirror pocket
basket bottle hammer jacket guitar island harbour village forest mountain weather thunder morning evening supper""".split()
def sentence(seed): r = random.Random(seed); return " ".join(r.choice(WORDS) for _ in range(12))
def serve_model():
    """Speaks OpenAI chat completions, streamed or not, and OpenAI Responses. Orders come as JSON lines on
    stdin: which tool to call first in a turn, and which one ends it where words alone don't."""
    state, log, lock = {"call": None, "end": None}, [], threading.Lock()
    def answer(body, number):
        chat = "messages" in body; items = body["messages"] if chat else body["input"]
        after_tool = items[-1].get("role") == "tool" or items[-1].get("type") == "function_call_output"
        ended = state["end"] and any(c["function"]["name"] == state["end"][0] for m in items[-3:] for c in m.get("tool_calls") or [])
        call = state["call"] if state["call"] and not after_tool else state["end"] if not (after_tool and ended) else None
        if call and call[0] not in str(body.get("tools")): call = None      # a request for a summary offers no tools
        words, size = "Noted. " + sentence(number), len(json.dumps(body)) // 4
        arguments = json.dumps(call[1]) if call else ""
        if not chat:
            out = {"type": "function_call", "name": call[0], "id": f"fc_{number}", "call_id": f"call_{number}", "status": "completed", "arguments": arguments} if call else \
                {"type": "message", "id": f"msg_{number}", "role": "assistant", "status": "completed", "content": [{"type": "output_text", "text": words, "annotations": []}]}
            usage = {"input_tokens": size, "input_tokens_details": {"cached_tokens": 0}, "output_tokens": 20, "total_tokens": size + 20}
            return "application/json", json.dumps({"id": f"resp_{number}", "status": "completed", "output": [out], "usage": usage}), call
        calls = {"tool_calls": [{"index": 0, "id": f"call_{number}", "type": "function", "function": {"name": call[0], "arguments": arguments}}]} if call else {}
        usage, reason = {"prompt_tokens": size, "completion_tokens": 20, "total_tokens": size + 20}, "tool_calls" if call else "stop"
        reply = lambda kind, choices, **more: json.dumps({"id": "x", "object": kind, "created": 0, "model": "pretend", "choices": choices, **more})
        message = {"role": "assistant", "content": None if call else words, **calls}
        if not body.get("stream"):
            return "application/json", reply("chat.completion", [{"index": 0, "message": message, "finish_reason": reason}], usage=usage), call
        parts = [reply("chat.completion.chunk", [{"index": 0, "delta": d, "finish_reason": r}]) for d, r in ((message, None), ({}, reason))]
        parts += [reply("chat.completion.chunk", [], usage=usage), "[DONE]"]
        return "text/event-stream", "".join(f"data: {p}\n\n" for p in parts), call
    def talk(s):
        s.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1); f = s.makefile("rb")
        try:
            while f.readline():
                heads = {}
                while line := f.readline().strip(): k, _, v = line.partition(b":"); heads[k.lower()] = v.strip()
                raw = f.read(int(heads[b"content-length"])); came = now()
                with lock: number = state["number"] = state.get("number", 0) + 1
                body = json.loads(raw); kind, text, call = answer(body, number); out = text.encode()
                head = f"HTTP/1.1 200 OK\r\ncontent-type: {kind}\r\ncontent-length: {len(out)}\r\n\r\n".encode()
                with lock: s.sendall(head + out); log.append({"came": came, "left": now(), "bytes": len(raw), "call": call and call[0]}); state["body"] = body
        except OSError: pass
        finally: s.close()
    door = socket.create_server(("127.0.0.1", 0), backlog=2048)
    accept = lambda: [threading.Thread(target=talk, args=(s,), daemon=True).start() for s, _ in iter(door.accept, None)]
    threading.Thread(target=accept, daemon=True).start()
    print(door.getsockname()[1], flush=True)
    for line in sys.stdin:
        with lock:
            state.update(json.loads(line)); print(json.dumps({"log": log, "body": state.get("body"), "set": None}[state["want"]]), flush=True)
            if state["want"] == "log": log.clear()
class Model:
    def __init__(self):
        self.process = subprocess.Popen([sys.executable, "-I", os.path.abspath(__file__), "--model"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        self.port = int(self.process.stdout.readline()); self.url = f"http://127.0.0.1:{self.port}"
    def order(self, **what): self.process.stdin.write(json.dumps(what) + "\n"); self.process.stdin.flush(); return json.loads(self.process.stdout.readline())
    def take(self): return self.order(want="log")      # the requests since the last time
    def last(self): return self.order(want="body")
    def behave(self, call=None, end=None): self.order(want="set", call=call, end=end)
    def close(self): self.process.stdin.close(); self.process.wait()

# ------------------------------------------------------------------------ what the kernel says of processes
def number(path, name):
    try: return next((int(l.split()[1]) for l in open(path) if l.startswith(name + ":")), 0)
    except OSError: return 0
def tree(pids):
    seen, todo = [], list(pids)
    while todo:
        p = todo.pop()
        if p in seen or not os.path.exists(f"/proc/{p}"): continue
        seen.append(p)
        try: todo += [int(c) for path in glob.glob(f"/proc/{p}/task/*/children") for c in open(path).read().split()]
        except OSError: pass
    return seen
def memory(pids):
    """Kilobytes of some processes and all they started. Pss shares out what processes have in common."""
    total = collections.Counter()
    for p in tree(pids):
        f = f"/proc/{p}/status"; total.update(Pss=number(f"/proc/{p}/smaps_rollup", "Pss"), RssAnon=number(f, "RssAnon"), threads=number(f, "Threads"), processes=1)
    return dict(total)
def threads(pids, name): return [f"{t}/{name}" for p in tree(pids) for t in glob.glob(f"/proc/{p}/task/*")]
def cpu_ns(pids): return sum(int(open(f).read().split()[0]) for f in threads(pids, "schedstat"))       # finer than /proc/PID/stat
def switches(pids): return sum(number(f, "voluntary_ctxt_switches") for f in threads(pids, "status"))
def cpu_ms(pids):
    """User and system time, with that of children that have ended."""
    return sum(sum(map(int, open(f"/proc/{p}/stat").read().rsplit(")", 1)[1].split()[11:15])) for p in tree(pids)) * 1000 / os.sysconf("SC_CLK_TCK")
def written(pids): return sum(number(f"/proc/{p}/io", "write_bytes") for p in tree(pids))
def stored(path):
    if not os.path.isdir(path): return os.path.getsize(path)
    return sum(os.lstat(os.path.join(d, f)).st_size for d, _, fs in os.walk(path) for f in fs)
def spread(seconds):
    xs = sorted(seconds); at = lambda q: round(xs[min(len(xs) - 1, int(len(xs) * q))] * 1000, 2)
    return {"p50": at(.5), "p95": at(.95), "p99": at(.99), "n": len(xs)}
def free_port():
    with socket.create_server(("127.0.0.1", 0)) as s: return s.getsockname()[1]
def post(port, path, body, headers, starting=None):
    """One request. `starting` is a program that may not listen yet."""
    end = now() + 60
    while True:
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=120)
        try: c.request("POST", path, json.dumps(body), {"content-type": "application/json", **headers}); r = c.getresponse(); return r.status, r.read()
        except ConnectionRefusedError:
            if not starting or now() > end or starting.poll() is not None: raise
            time.sleep(0.0005)
        finally: c.close()

# ----------------------------------------------------------------------------------------------- the systems
class System:
    """How to build one, make a home for it, start it, and get one message answered."""
    title = note = commit = ""
    programs, optional, tree = [], [], []       # what it needs to run, a helper for Code Mode, and other files
    cargo = npm = node = None                   # the workspace and its package; the folder with package.json; which Node
    code = []                                   # more folders with its own source
    version = status = always_on = None         # commands that end by themselves, and what stays up for reminders if that is another program
    why_no_search = "it has no tool for it"
    keep = search = end = None                  # tools with arguments: keeps a note, searches old messages, ends a turn
    many, slow, shared = 1000, False, False     # turns in a run; slow to start; all agents in one process
    def __init__(self, model, folder):
        self.model, self.folder, self.home, self.root, self.count = model, folder, folder + "/home", None, 0
        self.env = {"PATH": os.environ["PATH"], "HOME": folder, "LANG": "C.UTF-8", "TZ": "UTC"}
    def pids(self): return [p.pid for p in self.started()]
    def own_pids(self): return self.pids()      # what one more agent would need again
    def started(self): return [self.root] if self.root else []
    def kill(self):
        for p in tree(self.pids()):
            try: os.kill(p, signal.SIGKILL)
            except OSError: pass
        for p in self.started(): p.wait()
        self.root = None
    def popen(self, argv, **more): return subprocess.Popen(argv, env=self.env, cwd=self.folder, **{"stdout": subprocess.DEVNULL, "stderr": open(self.folder + "/errors", "a"), **more})
    def run(self, *argv, stdin=""):
        out = subprocess.run(argv, env=self.env, cwd=self.folder, input=stdin, capture_output=True, text=True, timeout=120)
        assert out.returncode == 0, out.stdout + out.stderr
    def put(self, name, text): os.makedirs(os.path.dirname(f"{self.folder}/{name}"), exist_ok=True); open(f"{self.folder}/{name}", "w").write(text)
    def words(self): self.count += 1; return f"message {self.count}: {sentence(f'{self.count} from me')}"
    def errors(self): return open(self.folder + "/errors").read()[-500:]
    @classmethod
    def missing(cls): return next((f"{p} is not there" for p in [*cls.programs, *cls.tree, cls.npm and cls.npm + "/node_modules", cls.node] if p and not os.path.exists(p)), None)

class Lines(System):
    """Takes one JSON object a line on its standard input."""
    argv = []
    def start(self): self.root = self.popen(self.argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    def send(self, line): self.root.stdin.write(line.encode() + b"\n"); self.root.stdin.flush()
    def ask_line(self, line, done):
        t = now(); self.send(json.dumps(line))
        while raw := self.root.stdout.readline():
            said = json.loads(raw)
            if done(said): return t, now()
            if "still answering" in said.get("text", ""): self.send(json.dumps(line))   # nib says so for a moment after an answer
            elif "error" in said or said.get("type") == "error": raise RuntimeError(raw)
        raise ConnectionError(self.errors())

class Blood(System):
    title, note = "Blood", "`harness` and `broker`, two processes. The broker holds the keys and does TLS."
    exe, blood, shared = BLOOD + "/bin/small/harness", ["full", "broker"], True
    programs, version, status = [exe, BLOOD + "/bin/small/broker"], [exe, "help"], [exe]
    keep, search = ("remember", {"key": "boiler", "text": FACT}), ("recall", {"words": "boiler thunder"})
    def setup(self, count=1):
        self.env["HARNESS_HOME"] = self.home; self.run(Blood.exe, "init", self.model.url, "pretend", stdin=KEY)
        self.names = ["ada"] + [f"a{i}" for i in range(1, count)]
        for n in self.names[1:]: shutil.copytree(self.home + "/agents/ada", f"{self.home}/agents/{n}")
    def start(self): self.line = None; self.root = self.popen([self.exe, "start"])
    def ask(self, text, name="ada"):
        while not self.line:
            s = socket.socket(socket.AF_UNIX)
            try: s.connect(self.home + "/harness.sock"); self.line = s, s.makefile("rb")
            except OSError:
                s.close(); time.sleep(0.0002)
                if self.root.poll() is not None: raise
        t = now(); self.line[0].sendall(json.dumps({"to": name, "say": text}).encode() + b"\n")
        while raw := self.line[1].readline():
            said = json.loads(raw)
            if "said" in said: return t, now()
            if "trouble" in said: raise RuntimeError(raw)
        raise ConnectionError(self.errors())
class BloodTiny(Lines):
    title, note = "Blood tiny", "`tiny`: the smallest whole agent, with notes, recall and reminders but no files, commands, MCP, workers or Code Mode. It does no TLS."
    programs, blood = [BLOOD + "/bin/small/tiny"], ["tiny"]
    keep, search = Blood.keep, Blood.search
    def setup(self):
        Blood.setup(self); path = self.home + "/settings"; text = open(path).read()
        open(path, "w").write(f"broker {self.model.port}\n" + text)      # it talks to the model directly
        self.argv = [self.programs[0], self.home, "ada"]
    def ask(self, text):
        t = now(); self.send(text); got = b""
        while not re.search(rb"Noted\. (\w+ ){11}\w+\n", got):
            more = os.read(self.root.stdout.fileno(), 65536); got += more
            if not more: raise ConnectionError(self.errors())
        return t, now()

class Rust(System):
    title, src = "Rust runtime", ROOT + "/src/rust"
    note = "`harness-daemon run` and `proxy`, two processes. It has no chat of its own: a message is a signed webhook saying that something waits, and a turn ends when the model calls `sleep`."
    commit, programs, tree, cargo = "85509b60015181a6b06cd20733328c29ef275b63", [ROOT + "/bin/rust/harness-daemon"], [src + "/prompts"], (src, "harness-daemon")
    keep, end = ("memory_write", {"file": "memory", "content": FACT}), ("sleep", {"minutes": 600})
    def setup(self):
        self.secret, self.proxy_port, self.hook_port, f = "whsec_0123456789abcdef0123", free_port(), free_port(), self.folder
        for name, text in {"token": "t" * 64, "hook": self.secret, "model": KEY}.items(): self.put("keys/" + name, text)
        os.makedirs(self.home); os.makedirs(f + "/work")
        self.put("profiles.toml", '[profile.main]\nadapter = "openai_compat"\nmodel = "pretend"\ncontext_window = 200000\ntool_calls = "parallel"\ncaching = "automatic_prefix"\n'
                 "[profile.main.pricing]\ninput = 0.0\noutput = 0.0\ncache_read = 0.0\ncache_write = 0.0\n")
        # The breakers are raised, because a thousand wakes in an hour is what this measures.
        self.put("daemon.toml", f'''[proxy]\nlisten = "127.0.0.1:{self.proxy_port}"\ncaller_token_file = "{f}/keys/token"
[[proxy.route]]\nname = "main"\nupstream = "{self.model.url}"\nauth = "bearer"\nkey_file = "{f}/keys/model"
[agent]\nstate_dir = "{self.home}"\nworkdir = "{f}/work"\nprofiles_file = "{f}/profiles.toml"\nprofile = "main"
model_url = "http://127.0.0.1:{self.proxy_port}/main"\ncaller_token_file = "{f}/keys/token"\ncharter_file = "{self.src}/prompts/teammate-charter.md"
[agent.identity]\nname = "Ada"\nowner = "Sam"\nresponsibilities = ["Keep the house running"]
[agent.wakeups]\nlisten = "127.0.0.1:{self.hook_port}"\nagent_id = "ada"\nsecret_file = "{f}/keys/hook"
[agent.breakers]\nmessages_per_hour = 1000000\nwakes_per_hour = 1000000\n''')
        self.command = lambda what: [self.programs[0], what, "--config", f + "/daemon.toml"]; self.status = self.command("spend")
    def start(self): self.proxy = self.popen(self.command("proxy")); self.root = self.popen(self.command("run"), stderr=subprocess.PIPE)
    def own_pids(self): return [self.root.pid]
    def started(self): return [self.root, self.proxy] if self.root else []
    def words(self): return ""
    def ask(self, text):
        body, stamp = {"event": "inbox.available", "deliveryId": str(time.time_ns()), "agentId": "ada"}, str(int(time.time()))
        sign = hmac.new(self.secret.encode(), f"{stamp}.{json.dumps(body)}".encode(), hashlib.sha256).hexdigest()
        t = now(); post(self.hook_port, "/wake", body, {"x-workspace-timestamp": stamp, "x-workspace-signature": "sha256=" + sign}, self.root)
        while raw := self.root.stderr.readline():
            if raw.startswith(b"wake "):
                if b"slept" not in raw: raise RuntimeError(raw)
                return t, now()
        raise ConnectionError("the daemon ended")
class RustMemory(Rust):
    title, src = "Rust runtime + memory", ROOT + "/src/memory"
    note = "The Rust runtime with the memory system of pull request 34: search over past days, a record of the owner's answers, an evening turn."
    commit, programs, tree, cargo = "6060bf36d44f525536c153214aa2edea1be6af3a", [ROOT + "/bin/memory/harness-daemon"], [src + "/prompts"], (src, "harness-daemon")
    search = ("search_sessions", {"query": "boiler thunder"})
class Tern(Lines):
    title, note, exe = "tern", "`tern rpc`, one process. As it comes: notes and reminders on, Code Mode off, Telegram built in and not used.", ROOT + "/bin/tern/tern"
    commit, programs, optional, cargo = "462dec4f31e64e2187bbf002035c5d3be4887a12", [exe], [ROOT + "/bin/tern/tern-codemode"], (ROOT + "/src/tern/tern", "tern")
    version, status, argv, always_on, keep = [exe, "--version"], [exe, "status"], [exe, "rpc"], [exe, "serve"], ("note_save", {"text": FACT})
    def setup(self):
        self.env.update(TERN_HOME=self.home, TERN_KEY=KEY)
        self.put("home/config.toml", f'[model]\nprovider = "openai"\nmodel = "pretend"\nendpoint = "{self.model.url}/v1/"\napi_key_env = "TERN_KEY"\n')
    def ask(self, text): return self.ask_line({"op": "turn", "text": text}, lambda s: s.get("event") == "done")
class Nib(Lines):
    title, note, exe = "nib", "`nib pipe`, one process. As it comes: notes, history and reminders on, Code Mode, Telegram and MCP off.", ROOT + "/bin/nib/nib"
    commit, programs, optional, cargo = "693c37b7617239e4efb92d5d33ede6fd291cab3c", [exe], [ROOT + "/bin/nib/nib-code"], (ROOT + "/src/nib/nib", "nib")
    version, status, argv, always_on = [exe, "--version"], [exe, "features"], [exe, "pipe"], [exe, "up"]
    keep, search = ("remember", {"text": FACT}), ("recall", {"words": "boiler thunder"})
    def setup(self):
        self.env.update(NIB_HOME=self.home, NIB_KEY=KEY)
        self.put("home/local.toml", f'[model]\nprotocol = "openai-chat"\nendpoint = "{self.model.url}/v1/"\nname = "pretend"\nkey = "NIB_KEY"\n')
    def ask(self, text): return self.ask_line({"say": text}, lambda s: s.get("type") == "result")
class Hearth(Nib):
    title, note, exe = "nib Hearth", "`hearth pipe`, the richer edition of nib with its own pack on: board, briefs, research helper, skills and a web page. Its helper for Code Mode is the one of nib.", ROOT + "/bin/hearth/hearth"
    programs, optional, tree, cargo = [exe], [], [ROOT + "/src/nib/nib/packs/hearth"], (ROOT + "/src/nib/nib", "nib-hearth")
    version, status, argv, always_on = [exe, "--version"], [exe, "features"], [exe, "pipe"], [exe, "up"]
    def setup(self): super().setup(); self.run(self.exe, "pack", "use", self.tree[0], "--all")

class PersonalAgent(System):
    title, note = "Personal Agent", "Node, with `personal-policy` in Rust for each profile that has used a tool."
    commit, src, npm, node = Rust.commit, ROOT + "/src/rust", ROOT + "/src/rust/experiments/personal-agent", NODE24
    programs, tree, cargo = [src + "/target/debug/personal-policy"], [npm], (src, "harness-tools")
    keep, search = ("remember", {"name": "boiler", "quote": FACT}), ("history", {"query": "boiler thunder"})
    slow, shared, main, provider = True, True, [npm + "/main.mjs"], "compatible"
    def setup(self, count=1):
        self.port = free_port(); self.env.update(PORT=str(self.port), PERSONAL_DATA=self.home, HARNESS_CODEX_DATA=self.home)
        self.names = {f"p{i}": f"{i:032d}" for i in range(count)}
        # The daily limits are raised, because they are 80 and 8 calls.
        self.put("profiles.json", json.dumps([{"id": i, "name": "Ada", "access": k, "provider": self.provider, "model": "pretend", "baseUrl": self.model.url + "/v1", "timezone": "UTC",
            "chatCalls": 10**6, "backgroundCalls": 10**6, "capabilities": {"input": ["text"], "contextWindow": 128000, "maxTokens": 1800}, "servers": {}} for i, k in self.names.items()]))
    def start(self): self.root = self.popen([NODE24, *self.main, self.folder + "/profiles.json"])
    def ask(self, text, name="p0"):
        t = now(); status, said = post(self.port, "/chat", {"text": text}, {"authorization": "Bearer " + self.names[name]}, self.root)
        if status != 200: raise RuntimeError(said)
        return t, now()
class Codex(PersonalAgent):
    title, note = "Personal Agent on a coding CLI", "The same host with a coding agent's command line as its loop. It starts a new process of that for every turn, so its runs are 100 turns."
    commit, src, npm = "0cafd221d0d26c1c17cf9c6b0063a092b596dafb", ROOT + "/src/codex", ROOT + "/src/codex/experiments/personal-agent-codex"
    programs, code, cargo = [src + "/target/debug/personal-policy"], [src + "/experiments/personal-agent"], (src, "harness-tools")
    tree, main, provider, many = [npm, *code], ["--import", npm + "/defaults.mjs", npm + "/.runtime/main.mjs"], "codex", 100
    keep, search, why_no_search = ("harness_remember", PersonalAgent.keep[1]), None, "not run: it is the search of the Personal Agent"

class Assistant(System):
    title, note = "Assistant (host)", "Node on the TypeScript as it is: chat, dashboard, routines, memory, and tools for the machine it is on."
    commit, npm, node, slow = "13e47328330fe79942eb333792bb714a19c37d49", ROOT + "/src/assistant-host/experiments/assistant", NODE22, True
    tree, version, status, search = [npm], [NODE22, npm + "/main.ts", "version"], [NODE22, npm + "/main.ts", "routine"], ("recall", {"query": "boiler thunder"})
    def setup(self):
        self.port = free_port(); self.env["ASSISTANT_HOME"] = self.home
        self.keep = ("write", {"path": self.home + "/state/notes/boiler.md", "content": FACT})     # its notes are files
        self.run(NODE22, self.npm + "/main.ts", "setup", "--yes", "--name", "Ada", "--owner", "Sam"); self.put("key", KEY)
        config = json.load(open(self.home + "/config.json")); config["port"] = self.port
        config.setdefault("profiles", {})["main"] = {"use": "pi", "model": "pretend", "options": {"baseUrl": self.model.url + "/v1", "keyFile": self.folder + "/key", "protocol": "openai-completions"}}
        config.setdefault("limits", {})["dailyTurns"] = 0      # no ceiling: it is 500 model calls a day
        self.put("home/config.json", json.dumps(config))
    def start(self): self.live = None; self.root = self.popen([NODE22, "--disable-warning=ExperimentalWarning", self.npm + "/main.ts", "start"])
    def ask(self, text):
        t = now()
        while not self.live:
            try:
                self.auth = {"authorization": "Bearer " + open(self.home + "/private/key").read().strip()}
                c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=120); c.request("GET", "/api/stream", headers=self.auth); self.live = c.getresponse()
            except OSError:
                if self.root.poll() is not None: raise ConnectionError(self.errors())
                time.sleep(0.002)
        post(self.port, "/api/message", {"text": text}, self.auth)
        while raw := self.live.readline():
            said = json.loads(raw[6:]) if raw.startswith(b"data: ") else {}
            if said.get("type") == "message" and said["message"]["role"] != "user":
                if "Noted." not in said["message"]["text"]: raise RuntimeError(raw)
                answered = now()
            if said.get("type") == "working" and not said["on"]: return t, answered
        raise ConnectionError("it hung up")
class AssistantWorkspace(Assistant):
    title, note = "Assistant (Workspace)", "The same assistant with a channel to Agent Workspace in place of the tools for its machine. The channel is not set up here."
    commit, npm = "5660434dc011dc0361627fe4ca2077a483318072", ROOT + "/src/assistant-ws/experiments/assistant"
    tree, version, status = [npm], [NODE22, npm + "/main.ts", "version"], [NODE22, npm + "/main.ts", "routine"]

SYSTEMS = {"blood": Blood, "blood-tiny": BloodTiny, "rust": Rust, "rust-memory": RustMemory, "tern": Tern, "nib": Nib, "hearth": Hearth,
           "personal-agent": PersonalAgent, "codex": Codex, "assistant-host": Assistant, "assistant-ws": AssistantWorkspace}
# The Blood version of commit 2f6461d, before there was one store for all agents. Its results are kept as they were.
ORDER = ["blood", "blood-tiny", "blood-first", "blood-first-tiny", *list(SYSTEMS)[2:]]

# ------------------------------------------------------------------------------ building, size, code, packages
def build(kind):
    """From clean, and timed. Packages are downloaded before the clock starts."""
    took = {}
    def run(what, argv, cwd, **env):
        t = now(); out = subprocess.run(argv, cwd=cwd, env={**ENV, **env}, capture_output=True, text=True)
        if out.returncode: sys.exit(f"{' '.join(argv)}: {out.stderr[-2000:]}")
        took[what] = {"s": round(now() - t, 1), "command": " ".join(argv).replace(ROOT, "ROOT"), "load_after": round(os.getloadavg()[0], 1)}
    if hasattr(kind, "blood"):
        with tempfile.TemporaryDirectory() as cache:
            run("programs", ["make", "OUT=bin/small", "FLAGS=--release --opt z --lto full", "-B", *(p[len(BLOOD) + 1:] for p in kind.programs)], BLOOD, BLOOD_CACHE_DIR=cache, BLOOD_JOBS="3")
    else:
        checkout = "/".join((kind.npm or kind.cargo[0])[len(ROOT):].split("/")[:3])
        if not os.path.exists(ROOT + checkout):
            os.makedirs(ROOT + checkout); tar = subprocess.Popen(["git", "archive", kind.commit], cwd=REPO, stdout=subprocess.PIPE)
            subprocess.run(["tar", "-x", "-C", ROOT + checkout], stdin=tar.stdout, check=True)
    if kind.cargo:
        subprocess.run(["cargo", "fetch", "--locked"], cwd=kind.cargo[0], env=ENV, capture_output=True, check=True)
        with tempfile.TemporaryDirectory(dir=ROOT) as target:
            for what, programs in (("programs", kind.programs), ("optional", kind.optional)):
                for p in programs:
                    name = os.path.basename(p); one = ["-p", name] if what == "optional" else ["-p", kind.cargo[1], "--bin", name]
                    run(what, ["cargo", "build", "--release", "--locked", "-j3", *one], kind.cargo[0], CARGO_TARGET_DIR=target)
                    os.makedirs(os.path.dirname(p), exist_ok=True); shutil.copy2(f"{target}/release/{name}", p)
    if kind.npm:
        bin = os.path.dirname(kind.node); npm = [bin + "/npm", "ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"]
        for _ in range(2): run("packages", npm, kind.npm, PATH=bin + ":" + ENV["PATH"])      # the first time fills npm's cache
        if kind is Codex: run("copy", [NODE24, "build.mjs"], kind.npm)
    return {"steps": took, "total_s": round(sum(v["s"] for k, v in took.items() if k != "optional"), 1)}
def xz(paths): return int(subprocess.run(["bash", "-c", 'tar -cP -- "$@" | xz -6 -T3 | wc -c', "_", *paths], capture_output=True, check=True).stdout)
def size(kind):
    """Bytes. Installed is everything that has to be there to run, Node too, and packed is that as one .tar.xz."""
    def one(p):
        with tempfile.NamedTemporaryFile() as f: subprocess.run(["strip", "-o", f.name, p], check=True); return {"raw": stored(p), "stripped": os.path.getsize(f.name), "xz": xz([p])}
    each = {os.path.basename(p): one(p) for p in kind.programs}; everything = kind.programs + kind.tree + ([os.path.realpath(kind.node)] if kind.node else [])
    out = {"programs": each, "installed": sum(map(stored, everything)), "installed_xz": xz(everything)}
    if each: out["total"] = {k: sum(e[k] for e in each.values()) for k in ("raw", "stripped", "xz")}
    if kind.optional: out["for_code_mode"] = {os.path.basename(p): one(p) for p in kind.optional if os.path.exists(p)}
    if kind.node: out["of_which"] = {"node": stored(everything[-1]), "node_modules": stored(kind.npm + "/node_modules")}
    return out
def split_tests(path, text):
    """Lines of code and of tests, without blank lines and those that are only a comment."""
    count = lambda t: sum(1 for l in t.splitlines() if l.strip() and not l.strip().startswith("//"))
    text = re.sub(r"^[ \t]*(/\*|<!--).*?(\*/|-->)[^\n]*", "", text, flags=re.M | re.S)
    if re.search(r"(^|/)(tests?|benches)/|_tests\.blood$|\.test\.|/proofs\.rs$|/exam/scenarios/", path): return 0, count(text)
    block = r'^()(test|prop|bench) ".*?^\}' if path.endswith(".blood") else r"^( *)#\[cfg\((all\()?(test|kani)[^\n]*\n( *#[^\n]*\n)*([^\n]*;$|.*?^\1\})"
    code = re.sub(block, "", text, flags=re.M | re.S) if path.endswith((".rs", ".blood")) else text
    return count(code), count(text) - count(code)
def code(kind):
    folders, todo = [], []
    if hasattr(kind, "blood"):
        packages = {p: open(f"{BLOOD}/{p}/package.blood").read() for p in (os.path.dirname(f) for f in glob.glob("*/package.blood", root_dir=BLOOD))}
        folder = {re.search(r'^    name: "(\w+)"', t, re.M)[1]: p for p, t in packages.items()}; todo = list(kind.blood)
        while todo:
            p = todo.pop()
            if BLOOD + "/" + p not in folders: folders.append(BLOOD + "/" + p); todo += [folder[d] for d in re.findall(r'Dep \{ name: "(\w+)"', packages[p].split("test_deps")[0]) if d in folder]
    if kind.cargo:
        found = json.loads(subprocess.run(["cargo", "metadata", "--format-version", "1", "--no-deps", "--locked"], cwd=kind.cargo[0], env=ENV, capture_output=True, check=True).stdout)
        own, todo = {p["name"]: p for p in found["packages"]}, [kind.cargo[1]]
        while todo:
            p = own[todo.pop()]; d = os.path.dirname(p["manifest_path"])
            if d not in folders: folders.append(d); todo += [x["name"] for x in p["dependencies"] if x["name"] in own and x["kind"] != "dev" and not x["optional"]]
    folders += ([kind.npm] if kind.npm else []) + kind.code; total = [0, 0]
    for top in folders:
        for d, ds, fs in os.walk(top):
            ds[:] = [x for x in ds if x not in ("node_modules", "target", ".runtime", "results", ".blood", "examples") and not os.path.exists(f"{d}/{x}/package.blood")]
            for f in fs:
                if f.endswith((".rs", ".blood", ".ts", ".js", ".mjs", ".html", ".css")):
                    n = split_tests(os.path.join(d, f), open(os.path.join(d, f), errors="replace").read()); total = [total[0] + n[0], total[1] + n[1]]
    return {"code": total[0], "tests": total[1], "folders": sorted(f.replace(ROOT, "ROOT").replace(BLOOD, "blood") for f in folders)}
def deps(kind):
    """Packages by others that end up in the programs, asked for by name and in all."""
    out = {}
    if kind.cargo:
        lines = subprocess.run(["cargo", "tree", "--locked", "-e", "normal,build", "--prefix", "depth", "--no-dedupe", "-p", kind.cargo[1]], cwd=kind.cargo[0], env=ENV, capture_output=True, text=True, check=True).stdout.split("\n")
        total, direct, own = set(), set(), {}
        for depth, crate, more in re.findall(r"^(\d+)(\S+ \S+)(.*)$", "\n".join(lines), re.M):
            own[int(depth)] = "(/" in more
            if not own[int(depth)]: total.add(crate); direct |= {crate.split()[0]} if own.get(int(depth) - 1) else set()
        out["crates"] = {"direct": len(direct), "total": len(total)}
    if kind.npm:
        have = json.load(open(kind.npm + "/node_modules/.package-lock.json"))["packages"]
        out["npm"] = {"direct": len(json.load(open(kind.npm + "/package.json"))["dependencies"]), "total": sum(not p.get("link") for p in have.values())}
    return out or {"none": "The standard library comes with the compiler. The broker loads the system's OpenSSL while running."}

# ------------------------------------------------------------------------------------------------ measuring
class Bench:
    """One system in a folder of its own, with a model of its own."""
    def __init__(self, kind, *setup):
        os.makedirs(ROOT + "/run", exist_ok=True)
        self.model, self.folder = Model(), tempfile.mkdtemp(dir=ROOT + "/run"); self.system = kind(self.model, self.folder)
        self.model.behave(end=kind.end); self.system.setup(*setup)
    def __enter__(self): return self
    def __exit__(self, *_):
        if self.system.root: self.system.kill()
        self.model.close(); shutil.rmtree(self.folder)
    def turn(self, extra=""):
        """One message and its answer: seconds in all, seconds without the model, and the requests."""
        a, b = self.system.ask((self.system.words() + " " + extra).strip()); log = self.model.take()
        return b - a, b - a - sum(r["left"] - r["came"] for r in log), log
    def start(self):
        t = now(); self.system.start(); _, b = self.system.ask("hello"); log = self.model.take()
        return b - t, b - t - sum(r["left"] - r["came"] for r in log)
    def tool(self, call, times, extra=""):
        """From the end of the answer that calls a tool to the next request, which has its result."""
        self.model.behave(call=call, end=self.system.end); gaps = []
        for _ in range(times):
            log = self.turn(extra)[2]; i = [r["call"] for r in log].index(call[0]); gaps.append(log[i + 1]["came"] - log[i]["left"])
        self.model.behave(end=self.system.end); return {"name": call[0], **spread(gaps)}
def prompt(kind):
    with Bench(kind) as b: b.system.start(); b.system.ask("hello"); log = b.model.take(); body = b.model.last()
    tools = [(t.get("function") or t).get("name") for t in body.get("tools") or []]
    return {"bytes": log[0]["bytes"], "about_tokens": log[0]["bytes"] // 4, "tools": len(tools), "tools_bytes": len(json.dumps(body.get("tools") or [])), "tool_names": tools}
def cold(kind):
    def timed(argv, env):
        xs = []
        for _ in range(10 if kind.slow else 30): t = now(); subprocess.run(argv, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL); xs.append(now() - t)
        return {**spread(xs), "command": " ".join(os.path.basename(a) for a in argv[:3])}
    out = {"empty_program": timed(["/bin/true"], os.environ)}
    with Bench(kind) as b:
        for what in ("version", "status"):
            if getattr(b.system, what): out[what] = timed(getattr(b.system, what), b.system.env)
    own = []
    for _ in range(5 if kind.slow else 20):
        with Bench(kind) as b: own.append(b.start()[1])
    return {**out, "start_to_answer": spread(own)}
def idle(pids, seconds=15):
    c, s, t = cpu_ns(pids), switches(pids), now(); time.sleep(seconds); took = now() - t
    return {"cpu_ms_per_minute": round((cpu_ns(pids) - c) / 1e6 / took * 60, 2), "wakeups_per_s": round((switches(pids) - s) / took, 2)}
def turns(kind):
    out = {"turns": kind.many}
    with Bench(kind) as b:
        s = b.system
        if s.always_on:
            s.root = s.popen(s.always_on); time.sleep(5); out["always_on"] = {"command": s.always_on[-1], "memory": memory(s.pids()), "idle": idle(s.pids())}; s.kill()
        s.start(); b.turn(); time.sleep(6); out["memory_first"], out["idle"] = memory(s.pids()), idle(s.pids())
        disk, kept, cpu, whole, own, sizes, requests = written(s.pids()), stored(b.folder), cpu_ms(s.pids()), [], [], [], 0
        for i in range(kind.many):
            a, h, log = b.turn(); whole.append(a); own.append(h); sizes.append(log[-1]["bytes"]); requests += len(log)
            if i == 99: out["memory_100"] = memory(s.pids())
        out["cpu_ms_per_turn"], out["memory_all"] = round((cpu_ms(s.pids()) - cpu) / kind.many, 3), memory(s.pids())
        out["answer"], out["answer_first_100"], out["answer_last_100"] = spread(own), spread(own[:100]), spread(own[-100:])
        out["turns_per_s"], out["turns_per_s_without_model"] = round(kind.many / sum(whole), 1), round(kind.many / sum(own), 1)
        out["requests_per_turn"], out["request_bytes_mean"], out["request_bytes_last"] = round(requests / kind.many, 2), round(statistics.mean(sizes)), sizes[-1]
        time.sleep(1.5); out["disk_bytes_per_turn"], out["kept_bytes_per_turn"] = round((written(s.pids()) - disk) / kind.many), round((stored(b.folder) - kept) / kind.many)
        if s.keep: out["tool"] = b.tool(s.keep, 50 if kind.many > 100 else 20, FACT)
        xs = []
        for _ in range(5): s.kill(); xs.append(b.start()[1])
        out["restart_to_answer"] = spread(xs)
    return out
def search(kind):
    """5,000 turns are 10,000 messages. Then the model asks for a search twenty times."""
    if not kind.search: return {"none": kind.why_no_search}
    with Bench(kind) as b:
        s = b.system; s.start()
        for _ in range(5000): b.turn()
        out = {**b.tool(s.search, 20), "memory": memory(s.pids()), "stored_bytes": stored(b.folder), "result_bytes": max(len(str(m)) for m in b.model.last()["messages"][-4:] if m.get("role") == "tool")}
        xs = []
        for _ in range(3): s.kill(); xs.append(b.start()[1])
        return {**out, "restart_to_answer": spread(xs)}
def agents(kind):
    out, benches = {"how": "in one process" if kind.shared else "a process each"}, []
    if kind.shared:
        for count in (1, 100, 1000):
            with Bench(kind, count) as b:
                row = out[str(count)] = {"start_to_answer_ms": round(b.start()[0] * 1000, 1)}; time.sleep(6); row.update(memory=memory(b.system.pids()), idle=idle(b.system.pids(), 10))
                if kind.many > 100:
                    for n in list(b.system.names)[1:]: b.system.ask("hello", n)
                    time.sleep(2); row["memory_after_all_answered"] = memory(b.system.pids())
        return {**out, "kb_per_agent": round((out["1000"]["memory"]["Pss"] - out["1"]["memory"]["Pss"]) / 999, 1)}
    try:
        for count in (1, 10):
            while len(benches) < count: benches.append(Bench(kind)); benches[-1].start()
            time.sleep(6); pids = [p for b in benches for p in b.system.own_pids()]; out[str(count)] = {"memory": memory(pids), "idle": idle(pids, 10)}
    finally:
        for b in benches: b.__exit__()
    one = out["1"]["memory"]["Pss"]; more = (out["10"]["memory"]["Pss"] - one) / 9
    return {**out, "kb_per_agent": round(more, 1), "guessed_kb": {str(n): round(one + (n - 1) * more) for n in (100, 1000)}}

MEASURES = {"size": (size, 1), "code": (code, 1), "deps": (deps, 1), "prompt": (prompt, 1), "cold": (cold, 3), "turns": (turns, 3), "agents": (agents, 3), "search": (search, 1)}
def middle(rows):      # the median of each number over several runs
    if isinstance(rows[0], dict): return {k: middle([r[k] for r in rows if k in r]) for k in rows[0]}
    return statistics.median(rows) if isinstance(rows[0], (int, float)) else rows[0]
def wait_for_quiet():
    """Until the load is under 1, or for half an hour. What it was then."""
    end = now() + 1800
    while os.getloadavg()[0] >= 1 and now() < end: time.sleep(2)
    return round(os.getloadavg()[0], 2)
def machine():
    ask = lambda *a: (subprocess.run(a, capture_output=True, text=True, env=ENV).stdout.splitlines() or ["?"])[0] if shutil.which(a[0], path=ENV["PATH"]) else "?"
    return {"cpu": next((l.split(":")[1].strip() for l in open("/proc/cpuinfo") if l.startswith("model name")), "?"), "cores": os.cpu_count(), "memory_gb": round(number("/proc/meminfo", "MemTotal") / 1e6, 1),
            "kernel": platform.release(), "libc": " ".join(platform.libc_ver()), "disk": ask("stat", "-f", "-c", "%T", "/tmp"), "rust": ask("rustc", "-V"), "blood": ask("blood", "--version"),
            "node24": ask(NODE24, "-v"), "node22": ask(NODE22, "-v"), "python": platform.python_version()}

# ----------------------------------------------------------------------------------------------- the tables
human = lambda n: f"{n / 1e6:,.1f} MB" if n >= 1e6 else f"{n / 1e3:,.1f} KB"
plain = lambda v: f"{v:,}" if isinstance(v, int) else f"{v:,.0f}" if v >= 1000 else f"{v:,.4g}"
three = lambda v: f"{v['p50']:g} / {v['p95']:g} / {v['p99']:g}"
mid = lambda v: f"{v['p50']:g}"
pss = lambda v: human(v["Pss"] * 1024)
both = lambda v: f"{pss(v)} ({human(v['RssAnon'] * 1024)})"
packages = lambda v: " and ".join(f"{v[k]['direct']} / {v[k]['total']} {k}" for k in ("npm", "crates") if k in v) or "0"
code_mode = lambda v: ", ".join(human(e["raw"]) for e in v.values())
still = lambda v: f"{v['cpu_ms_per_minute']:g} ms, {v['wakeups_per_s']:g}"
def many(count):
    return lambda a: pss(a[count]["memory"]) if count in a else f"about {human(a['guessed_kb'][count] * 1024)}" if "guessed_kb" in a else "-"
TABLES = [
    ("What it is made of", [("Programs", "size.total.raw", human), ("Stripped", "size.total.stripped", human), ("As .xz", "size.total.xz", human), ("Helper for Code Mode", "size.for_code_mode", code_mode), ("Installed", "size.installed", human),
        ("Installed, .xz", "size.installed_xz", human), ("Lines of code", "code.code", plain), ("Of tests", "code.tests", plain), ("Packages, direct / all", "deps", packages), ("Clean build, s", "build.total_s", plain)]),
    ("Starting, in ms (p50 / p95 / p99)", [("Version or help", "cold.version", three), ("Status", "cold.status", three), ("New home to first answer", "cold.start_to_answer", three), ("After kill -9, with a history", "turns.restart_to_answer", three)]),
    ("One message and its answer, in ms, without the model (p50 / p95 / p99)", [("Answer", "turns.answer", three), ("First 100", "turns.answer_first_100", mid), ("Last 100", "turns.answer_last_100", mid), ("A tool call", "turns.tool", three),
        ("Turns a second", "turns.turns_per_s_without_model", plain), ("The same, with the model server", "turns.turns_per_s", plain), ("Processor time", "turns.cpu_ms_per_turn", plain)]),
    ("Disk and prompt", [("Written a turn", "turns.disk_bytes_per_turn", human), ("Kept a turn", "turns.kept_bytes_per_turn", human), ("First request", "prompt.bytes", human), ("About tokens", "prompt.about_tokens", plain), ("Tools", "prompt.tools", plain),
        ("Mean request in the long run", "turns.request_bytes_mean", human), ("Requests a turn", "turns.requests_per_turn", plain)]),
    ("Memory, Pss (RssAnon)", [("Processes", "turns.memory_first.processes", plain), ("After the first answer", "turns.memory_first", both), ("After 100 turns", "turns.memory_100", both), ("After all turns", "turns.memory_all", both), ("What stays up, if it is another program", "turns.always_on.memory", both)]),
    ("Idle: processor time a minute, wake-ups a second", [("After the first answer", "turns.idle", still), ("What stays up, if it is another program", "turns.always_on.idle", still)]),
    ("Many agents, idle, Pss", [("Agents run", "agents.how", str), ("1", "agents", many("1")), ("10", "agents", many("10")), ("100", "agents", many("100")), ("1,000", "agents", many("1000")), ("One more, KB", "agents.kb_per_agent", plain),
        ("1,000 that have all answered", "agents.1000.memory_after_all_answered", pss), ("1,000: start to first answer, ms", "agents.1000.start_to_answer_ms", plain)]),
    ("Search over 10,000 messages, in ms", [("Search (p50 / p95 / p99)", "search", lambda v: three(v) if "p50" in v else v["none"]), ("Memory", "search.memory", pss), ("On disk", "search.stored_bytes", human), ("Restart to first answer", "search.restart_to_answer", mid)]),
]
def table(data):
    def cell(row, path, how):
        for k in path.split("."): row = row.get(k) if isinstance(row, dict) else None
        return "-" if row is None else "failed" if isinstance(row, dict) and "failed" in row else how(row)
    out = []
    for title, columns in TABLES:
        out += [f"### {title}", "", "| | " + " | ".join(c[0] for c in columns) + " |", "|---" * (len(columns) + 1) + "|"]
        out += [f"| {r['title']} | " + " | ".join(cell(r, path, how) for _, path, how in columns) + " |" for r in (data["systems"].get(n) for n in ORDER) if r and len(r) > 3] + [""]
    return "\n".join(out)
def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", default=",".join(SYSTEMS)); ap.add_argument("--measures", default=",".join(MEASURES))
    ap.add_argument("--build", action="store_true"); ap.add_argument("--table", action="store_true"); a = ap.parse_args()
    place, page = BLOOD_DOCS + "/versus.json", BLOOD_DOCS + "/versus.md"
    data = json.load(open(place)) if os.path.exists(place) else {"systems": {}}
    if a.table: print(table(data)); return
    def save():
        with open(place + ".new", "w") as f: json.dump(data, f, indent=1)
        os.replace(place + ".new", place)
        if os.path.exists(page):
            text = open(page).read(); open(page, "w").write(re.sub(r"(<!-- tables -->\n).*(<!-- end -->)", lambda m: m[1] + table(data) + m[2], text, flags=re.S))
    for name in a.only.split(","):
        kind = SYSTEMS[name]; row = data["systems"].get(name, {})
        if a.build: wait_for_quiet(); row["build"] = build(kind); print(name, "built in", row["build"]["total_s"], "s", flush=True)
        if why := kind.missing(): print(f"{name} is skipped: {why}. `versus.py --build --only {name}` makes it.", flush=True); continue
        data["machine"], data["systems"][name] = machine(), row
        row.update(title=kind.title, note=kind.note, commit=kind.commit or subprocess.run(["git", "describe", "--always", "--dirty"], cwd=BLOOD, capture_output=True, text=True).stdout.strip())
        for m in filter(None, a.measures.split(",")):
            measure, times = MEASURES[m]; rows, loads, t = [], [], now()
            try:
                for _ in range(times): loads.append(wait_for_quiet() if m not in ("size", "code", "deps", "prompt") else None); rows.append(measure(kind))
                row[m] = {**middle(rows), "runs": times, "load_before": loads, "at": time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())}
            except Exception as e: row[m] = {"failed": f"{type(e).__name__}: {e}"[:500]}
            save(); print(f"{name} {m} {now() - t:.0f} s {row[m].get('failed', '')}", flush=True)
        save()

if __name__ == "__main__": serve_model() if "--model" in sys.argv else main()
