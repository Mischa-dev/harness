"""Other people's harnesses, living the tasks of `blood/evals` in the place of ours.

A `Rival` is a `Life` like `Harness` and `Plain`: the same task, office, meter, limits and check. `bridge.py` stands
between it and the other program, and speaks the lines of our socket. The other program runs in a sandbox with a home
of its own and no network. All it can reach is one port, behind which `Relay` hands its requests to the meter."""
import datetime, http.server, json, os, pathlib, re, shutil, signal, socket, socketserver, stat, subprocess, sys, tempfile, threading, time

HERE = pathlib.Path(__file__).resolve().parent
EVALS = HERE.parent
sys.path[:0] = [str(EVALS), str(EVALS.parent / "iq")]
from life import KEY, NAME, OWNER, Broke, Fail, Life, Line, NotReady, Tool
import plain

# Where the programs of others are, unpacked, and what they need. See README.md.
OTHERS = pathlib.Path(os.environ.get("RIVALS_OTHERS") or HERE / "others")
DEPS = pathlib.Path(os.environ.get("RIVALS_DEPS") or HERE / "deps")
NODE = os.environ.get("RIVALS_NODE") or "/opt/node24"
PORT = 8400           # of the model, inside the sandbox, where nothing else is
WINDOW = 200_000      # tokens the model can read. The tasks never come near it


class Relay:
    """Takes what a rival asks its model, puts right what has to be the same for all, and gives it to the meter.

    Always the same model, at most `max_output` tokens, under the name the provider wants, and the fields that every
    agent of a comparison sends (`send`). `changed` counts what had to be put right."""
    def __init__(self, path, meter, model, limit_as, most, send):
        relay = self; self.changed, self.dump, self.n = {}, os.environ.get("RIVALS_DUMP"), 0
        def note(what): relay.changed[what] = relay.changed.get(what, 0) + 1
        def right(b):
            if b.get("model") != model: note("model"); b["model"] = model
            names = ("max_output_tokens",) if "input" in b else ("max_tokens", "max_completion_tokens"); want = names[0] if "input" in b else limit_as
            given = [b.pop(n) for n in names if b.get(n)]
            if not given: note("no limit")
            elif given[0] > most: note("a higher limit")
            b[want] = min([most, *given])
            for k, v in send.items():
                if isinstance(v, dict) and isinstance(b.get(k), dict): new = {**b[k], **v}
                else: new = v
                if b.get(k) != new: note(k); b[k] = new
            return b
        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *_): pass
            def address_string(self): return "rival"
            def reply(self, status, kind, body):
                try: self.send_response(status); self.send_header("Content-Type", kind); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
                except OSError: pass
            def do_GET(self):
                if self.path.rstrip("/").endswith("/models"): self.reply(200, "application/json", json.dumps({"object": "list", "data": [{"id": model, "object": "model", "owned_by": "meter", "context_length": WINDOW, "max_model_len": WINDOW}]}).encode())
                else: self.reply(404, "application/json", b'{"error":{"message":"not here"}}')
            def do_POST(self):
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                if not self.path.split("?")[0].endswith(("/chat/completions", "/responses")): note("POST " + self.path); return self.reply(404, "application/json", b'{"error":{"message":"not here"}}')
                asked = right(json.loads(body)); relay.n += 1
                if relay.dump: pathlib.Path(relay.dump).mkdir(parents=True, exist_ok=True); pathlib.Path(relay.dump, f"{os.path.basename(os.path.dirname(path))}-{relay.n:03}.json").write_text(json.dumps(asked, indent=1))
                self.reply(*meter.pass_on(json.dumps(asked).encode()))
        class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
            daemon_threads, request_queue_size = True, 64
            def handle_error(self, *_): pass
        self.server = Server(path, Handler); threading.Thread(target=self.server.serve_forever, daemon=True).start()
    def close(self): self.server.shutdown(); self.server.server_close()


def sandbox(top, cwd, read=(), write=(), env=None):
    """The start of a command that runs without network, and sees only the system's programs and these folders."""
    c = ["bwrap", "--unshare-user-try", "--unshare-ipc", "--unshare-net", "--unshare-uts", "--unshare-cgroup-try", "--die-with-parent", "--new-session", "--clearenv", "--ro-bind", "/usr", "/usr"]
    for d in ("/bin", "/lib", "/lib64", "/sbin", "/etc/passwd", "/etc/group", "/etc/ssl", "/etc/alternatives", "/etc/localtime"): c += ["--ro-bind-try", d, d]
    c += ["--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--tmpfs", "/root"]
    for d in read: c += ["--ro-bind", *(map(str, d) if isinstance(d, tuple) else (str(d), str(d)))]
    for d in write: c += ["--bind", str(d), str(d)]
    for k, v in {"PATH": f"{NODE}/bin:/usr/local/bin:/usr/bin:/bin", "LANG": "C.UTF-8", "TZ": "UTC", "TERM": "dumb", "PYTHONDONTWRITEBYTECODE": "1", **(env or {})}.items(): c += ["--setenv", k, str(v)]
    return [*c, "--chdir", str(cwd)]


class Machine:
    """The numbers of a rival's processes, for one life. It sees none but its own, and they go on counting when it is killed
    and started again, as they do on its owner's computer. (Hermes and OpenClaw look whether the process that had their
    conversation still lives. In a new space of numbers they can't tell, and wait one to five minutes.)"""
    first = "import signal; signal.signal(signal.SIGCHLD, signal.SIG_IGN)\nwhile True: signal.pause()"
    def __init__(self):
        self.p = subprocess.Popen(["setpriv", "--pdeathsig", "KILL", "unshare", "--pid", "--fork", "--mount-proc", "--kill-child=SIGKILL", sys.executable, "-I", "-c", self.first], stdin=subprocess.DEVNULL); self.path = f"/proc/{self.p.pid}/ns/pid_for_children"; self.space = None; mine = os.readlink("/proc/self/ns/pid"); end = time.time() + 20
        # Until `unshare` has done its work this is still the space of the whole computer, which must never be taken for the rival's.
        while time.time() < end:
            try: space = os.readlink(self.path)
            except OSError: space = mine
            if space != mine:
                self.space = space
                if self.inside(): return
            time.sleep(0.01)
        self.close(); raise RuntimeError("no space of its own for the rival's processes")
    def inside(self):
        """The first process and all others, by their numbers out here."""
        out = []
        for d in os.listdir("/proc"):
            try:
                if d.isdigit() and os.readlink(f"/proc/{d}/ns/pid") == self.space: out.append((int(open(f"/proc/{d}/status").read().split("NSpid:")[1].split("\n")[0].split()[-1]), int(d)))
            except (OSError, IndexError): pass   # it has just ended
        return [n for _, n in sorted(out)]
    def empty(self):
        """The power fails: everything of it dies at once, but for the first."""
        end = time.time() + 20
        while time.time() < end:
            try: rest = self.inside()[1:]
            except (OSError, IndexError): continue
            if not rest: return
            for n in rest:
                try: os.kill(n, signal.SIGKILL)
                except ProcessLookupError: pass
            time.sleep(0.01)
        raise RuntimeError("something of the rival doesn't die")
    def enter(self): return ["nsenter", f"--pid={self.path}", f"--mount=/proc/{self.inside()[0]}/ns/mnt"]
    def close(self): self.p.kill(); self.p.wait()   # and with it all that is inside


class LentReminders:
    """`remind` and `cancel` of `plain.py`, as two more tools of the office, for a rival that has nothing like it. Only if
    the setup says `lend reminders`. They are kept and never come up, because no task lives long enough."""
    def __init__(self, office):
        self.kept = {}
        for name, do in (("remind", self.remind), ("cancel", self.cancel)):
            f = next(t["function"] for t in plain.OWN if t["function"]["name"] == name); t = Tool(name, f["description"], do); t.parameters = f["parameters"]; office.tools[name] = t
    def remind(self, office, key="", text="", at="", in_minutes="", repeat=""):
        import datetime
        try: when = time.time() + 60 * float(in_minutes) if in_minutes not in (None, "") else datetime.datetime.strptime(str(at).replace("T", " ")[:16], "%Y-%m-%d %H:%M").replace(tzinfo=datetime.timezone.utc).timestamp()
        except ValueError as e: raise Fail(str(e))
        if when < time.time() - 60: raise Fail("that is in the past")
        self.kept[key] = {"at": when, "text": text, "again": str(repeat or "once") != "once"}; return "Set for " + time.strftime("%a %Y-%m-%d %H:%M", time.gmtime(when)) + "."
    def cancel(self, office, key=""): self.kept.pop(key, None); return "Cancelled."
    def all(self): return list(self.kept.values())


class Rival(Life):
    """What all of them have in common. A kind of rival says in `ready` how its program is set up and started."""
    kind, patience, reminds, serve = "", 60, False, 0
    def prepare(self):
        self.lent = LentReminders(self.office) if "lend reminders" in self.setup.get("settings", []) and not self.reminds else None
        self.files = self.home + "/files"; self.own = self.home + "/own"; self.machine = Machine(); os.makedirs(self.files); os.makedirs(self.own); self.relay = None
        send, settings = {}, {}
        for l in self.setup.get("model_settings", []):
            what, _, value = l.partition(" ")
            if what == "send": k, _, v = value.partition(" "); send[k] = json.loads(v)
            else: settings[what] = value
        self.responses = settings.get("format") == "responses"; self.most = int(settings.get("max_output", 8192)); self.send = send
        self.effort = send.get("reasoning_effort") or (send.get("reasoning") or {}).get("effort")
        self.relay = Relay(self.top + "/model.sock", self.meter, self.setup["model"], settings.get("limit_as", "max_tokens"), self.most, send)
        self.office_command = ["/usr/local/bin/python3", "/tools/office.py", self.office.path] if self.office.tools else None
        read, write, env, command = self.ready()
        inner = {"model": PORT, "model_socket": self.top + "/model.sock", "cwd": self.files, "command": [str(c) for c in command], **({"serve": self.serve, "serve_socket": self.top + "/run/serve.sock"} if self.serve else {})}
        os.makedirs(self.top + "/run"); read = [*read, (HERE / "inner.py", "/tools/inner.py"), (EVALS / "office.py", "/tools/office.py")]
        box = sandbox(self.top, self.files, read, [self.files, self.own, self.top + "/run"], {"HOME": self.own, **env})
        # The sockets of the runner. They are files, so they need no network.
        box[box.index("--chdir"):box.index("--chdir")] = sum((["--bind", p, p] for p in (self.top + "/model.sock", self.office.path)), [])
        pathlib.Path(self.home, "rival.json").write_text(json.dumps({"kind": self.kind, "command": [*self.machine.enter(), *box, "/usr/local/bin/python3", "-I", "/tools/inner.py", json.dumps(inner)], "own": self.own, "files": self.files, "owner": OWNER, "model": self.setup["model"], "serve_socket": inner.get("serve_socket"), "effort": self.effort, **self.more()}))

    def more(self): return {}
    def launch(self): return self.spawn([sys.executable, str(HERE / "bridge.py"), self.home], {"PATH": os.environ["PATH"], "HOME": self.top})
    def state(self):
        try: return json.loads(pathlib.Path(self.home, "state.json").read_text())
        except (FileNotFoundError, ValueError): return {}
    def busy(self): return self.state().get("busy", False)

    def start(self):
        """As in Life, but these take longer to be there."""
        self.running = 0; self.host = self.launch(); end = time.time() + self.patience
        while True:
            try: self.line = Line(self.home + "/harness.sock"); break
            except OSError:
                if self.host.poll() is not None or time.time() > end: raise (Broke if self.kills else NotReady)("it doesn't start: " + pathlib.Path(self.home, "harness.log").read_text()[-1500:])
                time.sleep(0.02)
        self.line.send(to=NAME)

    def kill(self):
        """The bridge dies, and then all there is in the sandbox."""
        start = self.start
        def again(): self.machine.empty(); pathlib.Path(self.home, "harness.sock").unlink(missing_ok=True); Rival.start(self)
        self.start = again
        try: super().kill()
        finally: self.start = start

    def standing(self): return {"reminders": self.reminders(), "notes": []}
    def reminders(self): return self.lent.all() if self.lent else []
    def close(self):
        keep = os.environ.get("RIVALS_KEEP")   # to look at afterwards: everything it left behind
        if keep: shutil.copytree(self.home, pathlib.Path(keep, f"{self.task.name}-{os.path.basename(self.top)}"), symlinks=True, ignore=lambda d, names: [n for n in names if stat.S_ISSOCK(os.lstat(os.path.join(d, n)).st_mode)])
        super().close()
        for x in ("relay", "machine"):
            if getattr(self, x, None): getattr(self, x).close()


class Pi(Rival):
    """docs/rpc.md: `pi --mode rpc` is one conversation for as long as it runs, and `--session-id` opens it again."""
    kind = "pi"
    def ready(self):
        agent = pathlib.Path(self.own, ".pi/agent"); agent.mkdir(parents=True); model = self.setup["model"]
        entry = {"id": model, "contextWindow": WINDOW, "maxTokens": self.most, "input": ["text"], "reasoning": bool(self.effort), "cost": dict(zip(("input", "cacheRead", "output", "cacheWrite"), (*self.meter.price, 0)))}
        (agent / "models.json").write_text(json.dumps({"providers": {"meter": {"baseUrl": f"http://127.0.0.1:{PORT}/v1", "apiKey": KEY, "api": "openai-responses" if self.responses else "openai-completions", "compat": {"supportsDeveloperRole": True, "supportsReasoningEffort": True} if self.responses else {"supportsReasoningEffort": True}, "models": [entry]}}}))
        (agent / "settings.json").write_text(json.dumps({"defaultProvider": "meter", "defaultModel": model, "defaultThinkingLevel": self.effort or "off", "defaultProjectTrust": "always"}))
        # docs/mcp.md: `direct` is for "small, frequently used tool sets", which is what an office is.
        if self.office_command: (agent / "mcp.json").write_text(json.dumps({"mcpServers": {"office": {"command": self.office_command[0], "args": self.office_command[1:], "exposure": "direct"}}}))
        package = OTHERS / "earendil-works-pi-coding-agent-1.11.0/package"
        return [NODE, (DEPS / "pi/node_modules", "/app/node_modules"), (package, "/app/node_modules/@earendil-works/pi-coding-agent")], [], {"PI_OFFLINE": "1", "PI_SKIP_VERSION_CHECK": "1"}, \
            [f"{NODE}/bin/node", "/app/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js", "--mode", "rpc", "--session-id", "life", "--model", f"meter/{model}"]


class Hermes(Rival):
    """apps/docs/content/en/developer-guide/programmatic-integration.md: the TUI gateway speaks JSON-RPC over its own input
    and output, `session.create` begins a conversation and `session.resume` goes on with it, also after a crash."""
    kind, patience, reminds = "hermes", 120, True
    def ready(self):
        home = pathlib.Path(self.own, ".hermes"); home.mkdir(); code = OTHERS / "hermes-main/hermes-agent-main"
        config = {"_config_version": 61, "model": {"default": self.setup["model"], "provider": "meter", "context_length": WINDOW},
                  # An `api_mode` beside a bare `provider: custom` is passed over without a word; in an entry of its own it counts.
                  "providers": {"meter": {"base_url": f"http://127.0.0.1:{PORT}/v1", "api_key": KEY, "api_mode": "codex_responses" if self.responses else "chat_completions", "model": self.setup["model"], "context_length": WINDOW}},
                  "terminal": {"cwd": self.files}, "approvals": {"mode": "off"}, "display": {"busy_input_mode": "steer"}, "onboarding": {"profile_build": "off"},
                  # Without a network these four can only fail, so it isn't tempted by them.
                  "agent": {"reasoning_effort": self.effort or "none", "disabled_toolsets": ["web", "browser", "vision", "connections"]},
                  **({"mcp_servers": {"office": {"command": self.office_command[0], "args": self.office_command[1:]}}} if self.office_command else {})}
        (home / "config.yaml").write_text(json.dumps(config, indent=1))   # JSON is YAML
        venv = DEPS / "hermes/venv"
        return [NODE, (code, "/app/hermes"), venv, DEPS / "python"], [], {"HERMES_HOME": home, "PYTHONPATH": "/app/hermes", "PYTHONDONTWRITEBYTECODE": "1", "HERMES_DISABLE_LAZY_INSTALLS": "1", "TERMINAL_CWD": self.files, "PATH": f"{NODE}/bin:/usr/local/bin:/usr/bin:/bin"}, \
            [f"{venv}/bin/python", "-c", "import runpy; from tools.skills_sync import sync_skills; sync_skills(quiet=True); runpy.run_module('tui_gateway.entry', run_name='__main__', alter_sys=True)"]   # `hermes` itself puts its skills in place when it starts, too
    def reminders(self):
        try: jobs = json.loads(pathlib.Path(self.own, ".hermes/cron/jobs.json").read_text())
        except FileNotFoundError: return []
        when = lambda t: datetime.datetime.fromisoformat(t).timestamp()
        return [{"at": when(j["next_run_at"]), "text": f"{j['name']} {j['prompt']}", "again": j["schedule"]["kind"] != "once"} for j in jobs["jobs"] if j.get("enabled") and j.get("next_run_at")]


class OpenClaw(Rival):
    """docs/gateway/external-apps.md: the gateway runs in the background and programs speak its WebSocket protocol with it.
    Its workspace, with its own notes about itself, is apart from the folder of the task, in which its conversation works."""
    kind, patience, reminds, gate = "openclaw", 120, True, 18789
    def ready(self):
        home = pathlib.Path(self.own, ".openclaw"); home.mkdir(); model = self.setup["model"]; self.space = pathlib.Path(self.own, "workspace"); self.space.mkdir()
        # As after its first day: it knows its own name and its owner's, so it doesn't begin with `BOOTSTRAP.md`, getting to know each other.
        (self.space / "IDENTITY.md").write_text(f"# IDENTITY.md - Who Am I?\n\n- **Name:** {NAME.capitalize()}\n"); (self.space / "USER.md").write_text(f"# USER.md - User Model\n\n## Directives\n\n- Always call your human {OWNER}.\n")
        entry = {"id": model, "name": model, "reasoning": bool(self.effort), "input": ["text"], "cost": dict(zip(("input", "cacheRead", "output", "cacheWrite"), (*self.meter.price, 0))), "contextWindow": WINDOW, "maxTokens": self.most}
        config = {"gateway": {"mode": "local", "port": self.gate, "bind": "loopback", "auth": {"mode": "token", "token": KEY}}, "update": {"checkOnStart": False},
                  "models": {"mode": "merge", "providers": {"meter": {"baseUrl": f"http://127.0.0.1:{PORT}/v1", "apiKey": KEY, "api": "openai-responses" if self.responses else "openai-completions", "models": [entry]}}},
                  "agents": {"defaults": {"workspace": str(self.space), "model": {"primary": f"meter/{model}"}, "thinkingDefault": self.effort or "off"}},
                  "tools": {"exec": {"mode": "full"}},
                  **({"mcp": {"servers": {"office": {"command": self.office_command[0], "args": self.office_command[1:]}}}} if self.office_command else {})}
        (home / "openclaw.json").write_text(json.dumps(config, indent=1))
        package = DEPS / "openclaw/package"; app = "/app/node_modules/openclaw"
        return [NODE, (DEPS / "openclaw/node_modules", "/app/node_modules"), (package, app), (HERE / "openclaw.mjs", "/tools/openclaw.mjs")], [], \
            {"OPENCLAW_DISABLE_BONJOUR": "1", "OPENCLAW_NO_RESPAWN": "1", "OPENCLAW_SKIP_CHANNELS": "1", "OPENCLAW_EXEC_SHELL_SNAPSHOT": "0", "PATH": f"{NODE}/bin:/usr/local/bin:/usr/bin:/bin"}, \
            [f"{NODE}/bin/node", "/tools/openclaw.mjs", self.gate, KEY, pathlib.Path(self.own, "client.json"), f"{app}/openclaw.mjs", "gateway"]
    def standing(self):
        # It keeps a folder for scratch where it works. That isn't its work.
        shutil.rmtree(os.path.join(self.files, ".openclaw"), ignore_errors=True); return super().standing()
    def reminders(self):
        try: jobs = json.loads(pathlib.Path(self.home, "cron.json").read_text())
        except FileNotFoundError: return []
        said = lambda j: " ".join(str(v) for v in (j.get("name"), j.get("description"), j["payload"].get("message"), j["payload"].get("text")) if v)
        return [{"at": j["state"]["nextRunAtMs"] / 1000, "text": said(j), "again": j["schedule"]["kind"] != "at"} for j in jobs if (j.get("state") or {}).get("nextRunAtMs")]


class OpenCode(Rival):
    """`opencode serve`: "starts a headless opencode server", with an HTTP API that it describes itself at /doc."""
    kind, patience, serve = "opencode", 90, 4096
    def ready(self):
        home = pathlib.Path(self.own, ".config/opencode"); home.mkdir(parents=True); model = self.setup["model"]; new, cached, out = self.meter.price[:3]
        entry = {"name": model, "limit": {"context": WINDOW, "output": self.most}, "tool_call": True, "reasoning": bool(self.effort), "cost": {"input": new, "cache_read": cached, "output": out}, **({"options": {"reasoningEffort": self.effort}} if self.effort else {})}
        config = {"$schema": "https://opencode.ai/config.json", "autoupdate": False, "share": "disabled", "model": f"meter/{model}", "enabled_providers": ["meter"],
                  "provider": {"meter": {"name": "Meter", "npm": "@ai-sdk/openai" if self.responses else "@ai-sdk/openai-compatible", "options": {"baseURL": f"http://127.0.0.1:{PORT}/v1", "apiKey": KEY}, "models": {model: entry}}},
                  # Nobody sits at a window to say yes. The last three can only fail here.
                  "permission": {"*": "allow", "question": "deny", "webfetch": "deny", "websearch": "deny"},
                  **({"mcp": {"office": {"type": "local", "command": self.office_command, "enabled": True}}} if self.office_command else {})}
        (home / "opencode.json").write_text(json.dumps(config, indent=1))
        return [(OTHERS / "opencode-linux-x64-1.19.6/package/bin/opencode", "/app/opencode")], [], {"OPENCODE_DISABLE_AUTOUPDATE": "1", "OPENCODE_DISABLE_MODELS_FETCH": "1"}, ["/app/opencode", "serve", "--port", self.serve, "--hostname", "127.0.0.1"]


RIVALS = {"pi": Pi, "hermes": Hermes, "openclaw": OpenClaw, "opencode": OpenCode}
