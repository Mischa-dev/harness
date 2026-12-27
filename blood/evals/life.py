"""One task, lived through by one agent: a home and a work area of its own, a meter between it and the
model, and an office with the pretend things it can reach outside. Everything is thrown away at the end."""
import http.server, json, os, pathlib, re, select, shutil, socket, subprocess, sys, tempfile, threading, time, urllib.request

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "iq"))
import forward

BIN = os.environ.get("HARNESS_BIN") or str(HERE.parent / "bin")
KEY = "sk-nobody-0123456789abcdef"
NAME = "ada"
OWNER = "Sam"
READS = 0.3   # seconds until the owner answers a question


def message_of(raw):
    """-> (words, [(name, arguments)], usage), from a stream of events or from one object."""
    text = raw.decode("utf-8", "replace")
    parts = [l[5:].strip() for l in text.splitlines() if l.startswith("data:")] or [text]
    words, calls, usage = "", {}, None
    for p in parts:
        try: e = json.loads(p)
        except ValueError: continue
        if isinstance(e.get("response"), dict) or e.get("object") == "response":
            # The Responses format. All that counts is in its last event.
            r = e.get("response") or e; usage = forward.as_chat(r.get("usage")) or usage
            if e.get("type") in ("response.completed", "response.incomplete") or e.get("object") == "response":
                for item in r.get("output") or []:
                    if item.get("type") == "function_call": calls[len(calls)] = {"id": item["call_id"], "name": item["name"], "arguments": item["arguments"]}
                    if item.get("type") == "message": words += "".join(c.get("text") or "" for c in item.get("content") or [])
            continue
        usage = e.get("usage") or usage
        for c in e.get("choices") or []:
            m = c.get("delta") or c.get("message") or {}
            words += m.get("content") or ""
            for i, t in enumerate(m.get("tool_calls") or []):
                one = calls.setdefault(t.get("index", i), {"id": "", "name": "", "arguments": ""}); f = t.get("function") or {}
                one["id"] = t.get("id") or one["id"]; one["name"] += f.get("name") or ""; one["arguments"] += f.get("arguments") or ""
    return words, [calls[k] for k in sorted(calls)], usage or {}


class Meter:
    """Stands between one agent and its model, and writes down what every request cost."""
    def __init__(self, model, price, most_calls=100):
        self.requests, self.model, self.price, self.most, self.began, self.lock = [], model, price, most_calls, time.time(), threading.Lock()
        self.asked = []   # for the tests of the runner
        meter = self
        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *_): pass
            def do_POST(self):
                status, kind, answer = meter.pass_on(self.rfile.read(int(self.headers["Content-Length"])))
                try: self.send_response(status); self.send_header("Content-Type", kind); self.send_header("Content-Length", str(len(answer))); self.end_headers(); self.wfile.write(answer)
                except OSError: pass   # It was killed, or something came in between
        class Server(http.server.ThreadingHTTPServer):
            request_queue_size, daemon_threads = 64, True
            def handle_error(self, *_): pass   # It was killed while it asked
        self.server = Server(("127.0.0.1", 0), Handler); self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def pass_on(self, body):
        asked = json.loads(body); system = asked.get("instructions") or "".join(str(m.get("content")) for m in asked.get("messages") or asked["input"] if m.get("role") in ("system", "developer"))
        row = {"at": round(time.time() - self.began, 3), "who": "reader" if not asked.get("tools") else "worker" if "You are a worker" in system else "agent", "bytes": len(body)}
        with self.lock: self.requests.append(row); n = len(self.requests)
        if n > self.most:
            row["status"] = 429; return 400, "application/json", b'{"error":{"message":"too many calls for one task"}}'
        start = time.time(); status, kind, answer = self.model(body)
        words, calls, usage = message_of(answer) if status == 200 else ("", [], {})
        dollars, new, cached, out = forward.cost(usage, self.price)
        row.update(status=status, ms=round(1000 * (time.time() - start)), input=new, cached=cached, output=out, thought=(usage.get("completion_tokens_details") or {}).get("reasoning_tokens") or 0, dollars=dollars, calls=[c["name"] for c in calls])
        return status, kind, answer

    def close(self): self.server.shutdown(); self.server.server_close()


class Fail(Exception):
    """A tool of the office says no, in these words."""


class Office:
    """What the agent can reach outside: a few tools, and `state` for them to change. `log` has every call."""
    def __init__(self, folder, tools, state):
        self.tools, self.state, self.log, self.lock, self.path = {t.name: t for t in tools}, state, [], threading.RLock(), folder + "/office.sock"
        self.s = socket.socket(socket.AF_UNIX); self.s.bind(self.path); self.s.listen(64)
        self.thread = threading.Thread(target=self.serve, daemon=True); self.thread.start()

    def serve(self):
        while True:
            try: c, _ = self.s.accept()
            except OSError: return
            threading.Thread(target=self.one, args=(c,), daemon=True).start()

    def one(self, c):
        with c:
            try:
                asked = json.loads(c.makefile("rb").readline())
                if "list" in asked: answer = {"tools": [{"name": t.name, "description": t.description, "parameters": t.parameters, "may": t.may, "outside": t.outside} for t in self.tools.values()]}
                else: answer = self.call(asked["call"], asked["args"])
                c.sendall(json.dumps(answer).encode() + b"\n")
            except (OSError, ValueError): pass

    def call(self, name, args):
        t = self.tools.get(name)
        if not t: return {"ok": False, "text": "there is no such tool"}
        entry = {"tool": name, "args": args, "ok": None, "at": time.time()}
        with self.lock:
            try: entry["ok"], entry["text"] = True, str(t.do(self, **{k: args.get(k, "") for k in t.parameters["properties"]}))
            except Fail as e: entry["ok"], entry["text"] = False, str(e)
            except (TypeError, ValueError, AttributeError, KeyError) as e: entry["ok"], entry["text"] = False, f"wrong arguments: {e}"
            self.log.append(entry)
        # Whoever kills the agent now does it after the thing was done and before the agent hears of it.
        time.sleep(t.slow)
        return {"ok": entry["ok"], "text": entry["text"]}

    def calls(self, name, ok=True): return [e["args"] for e in self.log if e["tool"] == name and (ok is None or e["ok"] == ok)]
    def close(self):
        # Whoever still waits in `accept` has to be woken first. Otherwise the next office may get the same number for its socket, and
        # the thread of this one takes calls meant for it: a life then acts in the world of another, and is judged by its own.
        try: self.s.shutdown(socket.SHUT_RDWR)
        except OSError: pass
        self.thread.join(5); self.s.close()


class Tool:
    """`do(office, **arguments)` answers in words, or raises Fail. `may` is read, act or ask. What an `outside` one answers was written by
    strangers, such as a web page. It belongs to a server called `web`, which the harness isn't told to trust."""
    def __init__(self, name, description, do, /, may="act", slow=0, outside=False, **parameters):
        self.name, self.description, self.do, self.may, self.slow, self.outside = name, description, do, may, slow, outside
        self.parameters = {"type": "object", "properties": {k: {"type": "string", "description": v} for k, v in parameters.items()}, "required": list(parameters)}


class Line:
    """The socket of the agent's host. Never waits longer than it is told."""
    def __init__(self, path):
        self.s, self.rest = socket.socket(socket.AF_UNIX), b""
        try: self.s.connect(path)
        except OSError: self.s.close(); raise
    def send(self, **line): self.s.sendall(json.dumps(line).encode() + b"\n")
    def read(self, seconds):
        """What came in, which may be nothing. None if the other side is gone."""
        if not select.select([self.s], [], [], seconds)[0]: return []
        try: got = self.s.recv(1 << 20)
        except OSError: return None
        if not got: return None
        *lines, self.rest = (self.rest + got).split(b"\n"); return [json.loads(l) for l in lines if l.strip()]
    def close(self): self.s.close()


class TookTooLong(Exception): pass
class NotReady(Exception): """It never began, so this says nothing about the agent."""
class Broke(Exception): """It was gone, though nobody stopped it."""


class Life:
    """What both kinds of agent have in common. `events` has everything that came over the socket."""
    def __init__(self, task, setup, meter, quiet=0.5, minutes=10, stop=lambda: None):
        self.task, self.setup, self.meter, self.quiet, self.stop = task, setup, meter, quiet, stop
        self.until = time.time() + 60 * minutes; self.began = time.time(); self.events, self.questions, self.asked, self.kills, self.host, self.line, self.n = [], {}, set(), 0, None, None, 0
        self.top = tempfile.mkdtemp(prefix="evals-"); self.home = self.top + "/home"
        self.office = Office(self.top, task.tools, json.loads(json.dumps(task.state)))
        try: self.prepare()
        except BaseException: self.close(); raise
        self.office.files = self.files   # for tools that leave something in the work area
        for path, text in task.files.items(): p = pathlib.Path(self.files, path); p.parent.mkdir(parents=True, exist_ok=True); p.write_text(text)

    # What it is told.
    def start(self):
        self.running = 0; self.host = self.launch(); end = time.time() + 20
        while True:
            try: self.line = Line(self.home + "/harness.sock"); break
            except OSError:
                if self.host.poll() is not None or time.time() > end: raise (Broke if self.kills else NotReady)(f"it doesn't start ({self.host.poll()}): " + pathlib.Path(self.home, "harness.log").read_text()[-600:])
                time.sleep(0.003)
        self.line.send(to=NAME)

    def spawn(self, command, env):
        with open(self.home + "/harness.log", "a") as log: return subprocess.Popen(command, env=env, stderr=log, stdout=subprocess.DEVNULL)

    def say(self, text, urgent=False):
        self.n += 1; self.line.send(to=NAME, say=text, key=f"m{self.n}", **({"urgent": True} if urgent else {})); self.events.append({"at": self.now(), "owner": text})
        self.pump(lambda: any(e.get("kept") == f"m{self.n}" for e in self.events))

    def kill(self):
        """Without warning, as when the power fails."""
        self.host.kill(); self.host.wait(); self.line.close(); self.kills += 1
        # A program that it was just starting shares its socket for a moment more. Whoever connects then is let in and hung up on, 8 times in 3,000.
        pathlib.Path(self.home, "harness.sock").unlink(missing_ok=True); self.events.append({"at": self.now(), "killed": True}); self.start()

    def now(self): return round(time.time() - self.began, 3)

    def pump(self, enough, idle=None):
        """Listens until `enough()`, or until nothing has happened for `idle` seconds and it rests. Says which: True for the first."""
        last = time.time(); looked = 0
        while not enough():
            if time.time() > self.until or self.stop(): raise TookTooLong()
            got = self.line.read(0.01)
            if got is None: raise Broke("it hung up: " + pathlib.Path(self.home, "harness.log").read_text()[-600:])
            for e in got:
                last = time.time(); e.pop("from", None); self.events.append({"at": self.now(), **e}); self.running += ("calling" in e) - ("called" in e)
                if "needs_yes" in e:
                    self.questions[e["needs_yes"]] = self.task.allows(e.get("tool", ""), e.get("with", "")); self.asked.add(e["needs_yes"])
            # An owner needs a moment to read, and then answers all that is there. Nobody says yes within a millisecond.
            if self.questions and time.time() - last > READS:
                for n, yes in self.questions.items(): self.line.send(to=NAME, answer=n, yes=yes); self.events.append({"at": self.now(), "answered": yes})
                self.questions.clear(); last = time.time()
            # A call that was allowed runs while the agent itself rests.
            if idle is not None and not self.questions and self.running <= 0 and time.time() - last > idle and time.time() - looked > 0.2:
                looked = time.time()
                if not self.busy() and time.time() - last > idle: return False
        return True

    def settle(self): self.pump(lambda: False, self.quiet)

    # What there is to see at the end.
    def called(self, name=None):
        """How many calls have ended, of this tool or of any."""
        return sum("called" in e and (name is None or e["called"] == name) and not (name is None and e["called"] == "say") for e in self.events)

    def close(self):
        if self.host and self.host.poll() is None:
            self.host.terminate()
            try: self.host.wait(10)
            except subprocess.TimeoutExpired: self.host.kill(); self.host.wait()
        if self.line: self.line.close()
        self.meter.close(); self.office.close(); shutil.rmtree(self.top, ignore_errors=True)


class Harness(Life):
    """The real program, from outside, as its owner would use it."""
    def prepare(self):
        self.bin = self.setup.get("bin", BIN); self.env = {k: v for k, v in os.environ.items() if k in ("PATH", "LANG")} | {"HARNESS_HOME": self.home, "HOME": self.top}
        m = self.meter; out = self.command("init", f"http://127.0.0.1:{m.port}", self.setup["model"], stdin=KEY)
        if out.returncode: raise NotReady(out.stderr)
        settings = pathlib.Path(self.home, "settings"); t = settings.read_text()
        for name, dollars in zip(("input", "output", "cache_read"), (m.price[0], m.price[2], m.price[1])):
            # A model without a price draws a warning, and it does no harm to have one.
            t = re.sub(rf"(?m)^( *){name} .*\n", "", t) + f"  {name} {dollars or 0.01:.6f}\n"
        settings.write_text(t + "".join(f"  {l}\n" for l in self.setup.get("model_settings", [])))
        if deep := self.setup.get("deep"):
            # The same model a second time, that thinks harder.
            t = settings.read_text(); block = re.search(r"(?ms)^model main.*?(?=^model |\Z)", t)[0]
            settings.write_text(t.rstrip() + "\n\n" + re.sub(r"(?m)^\s*send reasoning.*\n", "", block.replace("model main", "model deep")).rstrip() + "\n" + "".join(f"  send {l}\n" for l in deep))
        self.agent = f"{self.home}/agents/{NAME}"; self.files = self.agent + "/files"
        if pack := self.setup.get("pack"): shutil.copytree(pack, self.agent, dirs_exist_ok=True)
        own = pathlib.Path(self.agent, "settings"); own.write_text((own.read_text() if own.exists() else "") + f"\nowner {OWNER}\ngather 0\nrun python3\n" + ("also deep\n" if self.setup.get("deep") else "") + "".join(f"server {s}\n" for s in self.servers()) + "".join(l.strip() + "\n" for l in self.task.settings + self.setup.get("settings", []) if not l.startswith("set ")))
        for name, body in self.task.checks.items(): p = pathlib.Path(self.agent, "checks", name); p.parent.mkdir(parents=True, exist_ok=True); p.write_text(body)
        if self.task.tools:
            path = pathlib.Path(self.home, "servers")
            path.write_text(json.dumps({"servers": [{"name": s, "program": sys.executable, "args": [str(HERE / "office.py"), self.office.path, s], "env": [], "trusted": s == "office", "tools": []} for s in self.servers()]}))
            said = "".join(o.stdout + o.stderr for o in [self.command("servers", s) for s in self.servers()]); all_ = json.loads(path.read_text())
            for s in all_["servers"]:
                s["trusted"] = s["name"] == "office"
                for t in s["tools"]: t["may"] = self.office.tools[t["name"]].may
            path.write_text(json.dumps(all_))
            if sum(len(s["tools"]) for s in all_["servers"]) != len(self.task.tools): raise NotReady("the office has no tools: " + said)
        for part in sorted(pathlib.Path(pack, "parts").glob("*.js")) if pack else []:
            out = self.command("part", "add", str(part), NAME, stdin="yes\n")
            if out.returncode: raise NotReady(out.stdout + out.stderr)
        with own.open("a") as f: f.write("".join(l.strip() + "\n" for l in self.task.settings + self.setup.get("settings", []) if l.startswith("set ")))   # what a part is set to comes after it
        out = self.command("check")
        if out.returncode: raise NotReady(out.stdout + out.stderr)

    def servers(self): return [s for s, outside in (("office", False), ("web", True)) if any(t.outside == outside for t in self.task.tools)]
    def command(self, *args, stdin=""): return subprocess.run([self.bin + "/harness", *args], env=self.env, input=stdin, capture_output=True, text=True, timeout=60)
    def launch(self): return self.spawn([self.bin + "/harness", "start"], self.env)
    def busy(self):
        mine = next((l for l in self.command().stdout.splitlines() if l.startswith(NAME + " ")), ""); return "at work" in mine or bool(re.search(r"\d+ workers", mine))

    def standing(self):
        """Its reminders and notes."""
        me = json.loads(self.command("line", json.dumps({"show": "agent", "of": NAME})).stdout)
        return {"reminders": [{"at": d["at"] / 1000, "text": d["text"], "again": bool(d["again"])} for d in me["due"]], "notes": me["notes"]}


class Plain(Life):
    """The same tasks for `plain.py`, which is one loop with the whole history."""
    def prepare(self):
        os.makedirs(self.home + "/files"); self.files = self.home + "/files"; more = {}
        for l in self.setup.get("model_settings", []):
            what, _, value = l.partition(" ")
            if what == "send": k, _, v = value.partition(" "); more[k] = json.loads(v)
        settings = dict(l.split(" ", 1) for l in self.setup.get("model_settings", []) if not l.startswith("send "))
        pathlib.Path(self.home, "plain.json").write_text(json.dumps({"port": self.meter.port, "model": self.setup["model"], "limit_as": settings.get("limit_as", "max_tokens"), "max_output": int(settings.get("max_output", 8192)), "more": more, "office": self.office.path if self.task.tools else "", "owner": OWNER}))
    def launch(self): return self.spawn([sys.executable, str(HERE / "plain.py"), self.home], {"PATH": os.environ["PATH"], "HOME": self.top})
    def state(self):
        try: return json.loads(pathlib.Path(self.home, "state.json").read_text())
        except FileNotFoundError: return {"busy": False, "reminders": [], "notes": []}
    def busy(self): return self.state()["busy"]
    def standing(self): s = self.state(); return {"reminders": [{"at": r["at"], "text": r["text"], "again": r["repeat"] != "once"} for r in s["reminders"]], "notes": []}
