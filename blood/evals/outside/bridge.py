"""What both benchmarks of others need: a sandbox for their code, a meter in front of the model for their agents and for
ours, a clock that shows our agent the time of their world, and a runner that goes on where it stopped."""
import argparse, concurrent.futures, ctypes, datetime, hashlib, json, mmap, os, pathlib, queue, random, shutil, socketserver, struct, subprocess, sys, tempfile, threading, time, types

HERE = pathlib.Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parent.parent / "iq"), str(HERE.parent.parent / "full")]
import forward, life, pretend, run
from life import Broke, Fail, Harness, Meter, TookTooLong

LONGEST = 4000   # the most tokens of one answer, for everyone


# ---- Their side -------------------------------------------------------------------------------------------

class Inside:
    """`inside.py` in a sandbox: it sees their checkout and packages, may write to one folder, and has no network."""
    def __init__(self, bench, checkout, packages):
        self.work = tempfile.mkdtemp(prefix="outside-"); self.log = open(self.work + "/log", "w+b"); bwrap = shutil.which("bwrap") or sys.exit("bwrap is needed, and isn't installed"); command = [bwrap, "--unshare-all", "--die-with-parent", "--new-session", "--clearenv"]
        for k, v in {"PATH": "/usr/bin:/bin", "HOME": "/tmp", "LANG": "C.UTF-8", "PYTHONDONTWRITEBYTECODE": "1", "TAU2_DATA_DIR": "/theirs/data", "LITELLM_LOCAL_MODEL_COST_MAP": "True"}.items(): command += ["--setenv", k, v]
        for d in ("/usr", "/bin", "/lib", "/lib64", sys.base_prefix): command += ["--ro-bind-try", d, d]
        command += ["--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--ro-bind", str(checkout), "/theirs", "--ro-bind", str(packages), "/packages", "--ro-bind", str(HERE / "inside.py"), "/inside.py", "--bind", self.work, "/work", "--chdir", "/tmp", sys.executable, "-I", "/inside.py", bench]
        self.p = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.log, text=True, bufsize=1)
        try: self.hear("ready")
        except RuntimeError: self.close(); raise

    def tell(self, **line): self.p.stdin.write(json.dumps(line) + "\n")
    def hear(self, *names):
        """The next line, which has to have one of these names."""
        line = self.p.stdout.readline(); got = json.loads(line) if line else {"broke": "their side ended: " + pathlib.Path(self.log.name).read_text(errors="replace")[-600:]}
        if "broke" in got or not any(n in got for n in names): raise RuntimeError(got.get("broke") or f"waited for {names} and got {list(got)}")
        return got
    def ask(self, **line): self.tell(**line); return self.hear("result")["result"]
    def forget(self): self.log.seek(0); self.log.truncate()
    def close(self): self.p.kill(); self.p.wait(); self.p.stdin.close(); self.p.stdout.close(); self.log.close(); shutil.rmtree(self.work, ignore_errors=True)


class Gate(Meter):
    """A meter that can also be reached through a file, for agents in the sandbox. What we say about thinking and about the length
    of an answer goes into their requests here, so both have the same limits and their code stays as it is."""
    def __init__(self, model, price, most_calls, form=None, path=None):
        super().__init__(model, price, most_calls); self.form, self.side, self.broke = form, None, None
        if path:
            class Side(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
                daemon_threads, request_queue_size = True, 16
                def handle_error(self, *_): pass
            self.side = Side(path, self.server.RequestHandlerClass); threading.Thread(target=self.side.serve_forever, daemon=True).start()

    def pass_on(self, body):
        if self.form is not None:
            asked = json.loads(body); asked.pop("temperature", None); asked.pop("max_tokens", None)
            asked.update({"max_output_tokens": LONGEST, "store": False} if "input" in asked else {"max_completion_tokens": LONGEST}); asked.update(self.form); body = json.dumps(asked).encode()
        # What breaks on our side, a made-up player for one, ends the run. Neither agent should see it as a provider that is busy.
        try: return super().pass_on(body)
        except Exception as e: self.broke = self.broke or f"our side of the model broke: {e!r}"; return 400, "application/json", b'{"error":{"message":"our side broke"}}'

    def close(self):
        super().close()
        if self.side: self.side.shutdown(); self.side.server_close()

    def rows(self):
        """What every request cost, once the life is over."""
        if self.broke: raise RuntimeError(self.broke)
        return self.requests


def effort(form, how):
    """How much it thinks, as fields of the request."""
    return {} if not how else {"reasoning": {"effort": how}} if form == "responses" else {"reasoning_effort": how}


# ---- Our side ---------------------------------------------------------------------------------------------

class WorldClock:
    """What time it is for one harness and its broker. They are the programs as they are shipped, so their libc says it."""
    lock = threading.Lock(); library = None
    def __init__(self, folder, start):
        with self.lock:
            if not WorldClock.library:
                out = pathlib.Path(tempfile.gettempdir(), f"world-clock-{seal(HERE / 'clock.c')}-{os.getuid()}.so")
                if not out.exists(): new = f"{out}.{os.getpid()}"; subprocess.run([shutil.which("cc") or sys.exit("a C compiler is needed for the clock"), "-O2", "-shared", "-fPIC", "-o", new, str(HERE / "clock.c"), "-ldl"], check=True); os.replace(new, out)
                WorldClock.library = str(out)
        self.path = folder + "/clock"; pathlib.Path(self.path).write_bytes(bytes(8)); f = open(self.path, "r+b"); self.map = mmap.mmap(f.fileno(), 8); f.close(); self.ahead = ctypes.c_int64.from_buffer(self.map); self.env = {"LD_PRELOAD": self.library, "WORLD_CLOCK": self.path}; self.set(start)
    def now(self): return datetime.datetime.fromtimestamp((time.time_ns() + self.ahead.value) / 1e9, datetime.timezone.utc)
    def set(self, when): self.ahead.value = int(when.replace(tzinfo=when.tzinfo or datetime.timezone.utc).timestamp()) * 10**9 - time.time_ns()


class Raw:
    """A tool with the schema of its maker. `do(office, **arguments)` gets what the model wrote, and nothing that it left out."""
    slow, outside = 0, False
    def __init__(self, name, description, parameters, do, may="act"): self.name, self.description, self.parameters, self.do, self.may = name, description, parameters, do, may


class Guest(Harness):
    """Our agent in a world of theirs: the real program over its socket, their tools as an MCP server, and the time of that world."""
    def __init__(self, tools, about, start, setup, meter, minutes, settings=(), stop=lambda: None):
        self.start_at, self.about = start, about
        task = types.SimpleNamespace(tools=tools, state={}, files={}, settings=list(settings), allows=lambda tool, args: True)
        super().__init__(task, setup, meter, quiet=1.5, minutes=minutes, stop=stop)

    env = property(lambda self: self.own | self.clock.env, lambda self, v: setattr(self, "own", v))   # every program of this home lives at this time

    def prepare(self):
        self.clock = WorldClock(self.top, self.start_at); self.office.call = self.call; pack = pathlib.Path(self.top, "pack"); pack.mkdir(); (pack / "agent.md").write_text(self.about); self.setup = {**self.setup, "pack": str(pack)}
        super().prepare()

    def call(self, name, args):
        """In place of the office's own, which leaves out what a schema doesn't name and makes the rest words."""
        o = self.office; t = o.tools.get(name); entry = {"tool": name, "args": args, "ok": False}
        if not t: return {"ok": False, "text": "there is no such tool"}
        with o.lock:
            try: entry["text"] = str(t.do(o, **args)); entry["ok"] = True
            except Fail as e: entry["text"] = str(e)
            except TypeError as e: entry["text"] = f"wrong arguments: {e}"
            o.log.append(entry)
        return {"ok": entry["ok"], "text": entry["text"]}

    def turn(self, text):
        """Says it and waits until the agent has come to rest."""
        since = len(self.events); self.say(text); self.pump(lambda: self.running <= 0 and not self.questions and any("resting" in e for e in self.events[since:]), self.quiet)
        # A reminder may have come due with the same jump of the clock.
        self.pump(lambda: False, 0.1)


# ---- A pretend model --------------------------------------------------------------------------------------

def answer(body, words="", calls=()):
    """The answer of a pretend model in the format that was asked for. `calls` are pairs of a name and arguments."""
    asked = json.loads(body); answer.n += 1; n = answer.n; size = len(body)
    if "input" in asked and asked.get("stream"): return 200, "text/event-stream", pretend.responses_events({"text": words, "calls": list(calls)}, n, size).encode()
    if "input" in asked:
        out = [{"type": "message", "id": f"m{n}", "status": "completed", "role": "assistant", "content": [{"type": "output_text", "text": words, "annotations": []}]}] if words else []
        out += [{"type": "function_call", "id": f"fc{n}-{i}", "status": "completed", "call_id": f"c{n}-{i}", "name": name, "arguments": json.dumps(a)} for i, (name, a) in enumerate(calls)]
        whole = {"id": f"r{n}", "object": "response", "created_at": 0, "status": "completed", "model": asked["model"], "output": out, "parallel_tool_calls": True, "tool_choice": "auto", "tools": [], "usage": {"input_tokens": size // 4, "input_tokens_details": {"cached_tokens": 0}, "output_tokens": 20, "output_tokens_details": {"reasoning_tokens": 0}, "total_tokens": size // 4 + 20}}
    else:
        message = {"role": "assistant", "content": words or None, **({"tool_calls": [{"id": f"c{n}-{i}", "type": "function", "function": {"name": name, "arguments": json.dumps(a)}} for i, (name, a) in enumerate(calls)]} if calls else {})}
        whole = {"id": f"r{n}", "object": "chat.completion", "created": 0, "model": asked["model"], "choices": [{"index": 0, "message": message, "finish_reason": "tool_calls" if calls else "stop"}], "usage": {"prompt_tokens": size // 4, "completion_tokens": 20, "total_tokens": size // 4 + 20}}
    return 200, "application/json", json.dumps(whole).encode()
answer.n = 0


# ---- Running ----------------------------------------------------------------------------------------------

def parser(about, arms, all_arms):
    a = argparse.ArgumentParser(description=about, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("what", nargs="?", default="run", choices=["run", "report", "check"]); a.add_argument("file", nargs="?"); a.add_argument("--checkout", help="their repository, which we only read"); a.add_argument("--packages", help="a folder with their packages, see README.md")
    a.add_argument("--arms", default=arms, help="any of " + ", ".join(all_arms)); a.add_argument("--runs", type=int, default=1); a.add_argument("--jobs", type=int, default=1); a.add_argument("--raw"); a.add_argument("--blind", action="store_true", help="report: only how much the differences vary, not what they are")
    a.add_argument("--pretend", metavar="PLAYER", help="no model: one of the made-up players"); a.add_argument("--web"); a.add_argument("--address", default="https://api.openai.com/v1/chat/completions"); a.add_argument("--price", default="0,0,0", help="dollars for a million tokens: new, cached, output"); a.add_argument("--most", type=float)
    a.add_argument("--effort", default="none", help="how much the model thinks, for every arm. Empty leaves it to the provider"); a.add_argument("--format", default="chat", choices=["chat", "responses"]); a.add_argument("--setting", action="append", default=[], help="a line for our agent's settings"); a.add_argument("--bin"); a.add_argument("--final", action="store_true", help="a sealed judgement, which may use the part of the account that is kept for it")
    return a


def play(bench, checkout, packages, o, head, todo, live, player=None):
    """Lives everything in `todo` that isn't in the raw file yet. `live(inside, arm, world, o, model, stop)` gives a row."""
    rows, file, lock, way = [], None, threading.Lock(), None
    if o.raw:
        path = pathlib.Path(o.raw)
        if path.exists() and path.read_text().strip():
            text = path.read_text(); path.write_text(text[:text.rfind("\n") + 1]); old, rows = run.read(path)
            if old != head: sys.exit(f"{path} is of another setup: {old}")
        else: path.parent.mkdir(parents=True, exist_ok=True); path.write_text(json.dumps(head) + "\n")
        file = path.open("a")
    done = {(r["arm"], r["world"], r["run"]) for r in rows}; todo = [x for x in todo if x not in done]; work = queue.SimpleQueue()
    if o.web and todo:
        purse = forward.Purse(o.most, o.prices, pathlib.Path(o.raw).with_suffix(".spent.json")); way = forward.Forward(o.address, purse, model=o.web, final=o.final)
    stop = lambda: way.trouble if way else None
    # Worlds in order, so that a run that stops early has whole pairs. Within a world the order of the arms is drawn.
    order = {}; r = random.Random(1)
    for arm, world, n in todo: order.setdefault((n, world), []).append(arm)
    for (n, world), arms in order.items():
        r.shuffle(arms)
        for arm in arms: work.put((arm, world, n))
    broken = []
    def worker():
        inside = Inside(bench, checkout, packages)
        try:
            while not stop() and not broken:
                try: arm, world, n = work.get_nowait()
                except queue.Empty: return
                began = time.time(); row = live(inside, arm, world, o, way.pass_on if way else player, stop)
                # A life that ran into the limit, or into a provider that is down, says nothing about the agent.
                if stop(): return
                if "onnection error" in row["gave_up"]: raise RuntimeError(f"{arm} couldn't reach the bridge: {row['gave_up']}")   # ours to mend, and no result of theirs
                q = row["requests"]; row = {"arm": arm, "world": world, "run": n, "seconds": round(time.time() - began, 2), "calls": len(q), "bytes": sum(x["bytes"] for x in q), "largest": max((x["bytes"] for x in q), default=0), **{k: sum(x.get(k, 0) for x in q) for k in ("input", "cached", "output", "dollars")}, **row}
                with lock:
                    rows.append(row)
                    if file: file.write(json.dumps(row) + "\n"); file.flush()
                    if sys.stderr.isatty(): print(f"\r{len(rows)} of {len(done) + len(todo)}", end="", file=sys.stderr, flush=True)
        except BaseException as e: broken.append(e); raise
        finally: inside.close()
    try:
        with concurrent.futures.ThreadPoolExecutor(max(1, o.jobs)) as pool:
            for f in [pool.submit(worker) for _ in range(min(o.jobs, max(1, len(todo))))] if todo else []: f.result()
    finally:
        if way: way.close(); print(f"spent ${way.purse.spent['dollars']:.4f} of ${o.most:g}" + (f", and stopped: {way.trouble}" if way.trouble else ""), file=sys.stderr)
        if file: file.close()
    return rows


def seal(*paths): return hashlib.sha256(b"".join(pathlib.Path(p).read_bytes() for p in paths)).hexdigest()[:16]


def ready(o, bench, arms, files):
    """Looks at what was asked, and says what the raw file is of. Other `files` of theirs, or another build or bridge of ours,
    make another experiment, so a run doesn't go on with them."""
    try: o.prices = forward.prices(o.price, o.address)
    except ValueError as e: sys.exit(str(e))
    for name in ("checkout", "packages"):
        if not (getattr(o, name) and pathlib.Path(getattr(o, name)).is_dir()): sys.exit(f"--{name} FOLDER is needed. README.md says where it comes from")
        setattr(o, name, pathlib.Path(getattr(o, name)).resolve())
    o.arms = o.arms.split(",")
    if odd := [a for a in o.arms if a not in arms]: sys.exit(f"no such arm: {', '.join(odd)}")
    if o.what == "run" and bool(o.pretend) == bool(o.web): sys.exit("say one of --pretend and --web")
    if o.web and not (o.most and any(o.prices) and o.raw): sys.exit("a paid model needs --price, --most and --raw")
    program = pathlib.Path(o.bin or life.BIN).resolve() / "harness"
    return {"bench": bench, "model": o.web or f"pretend {o.pretend}", "effort": o.effort, "format": o.format, "longest": LONGEST, "price": o.prices, "settings": o.setting, "program": seal(program) if program.exists() else "", "bridge": seal(*(HERE / f for f in ("bridge.py", "inside.py", "clock.c", f"{bench}.py"))), "theirs": seal(*(o.checkout / f for f in files))}


def setup(o):
    """Our agent, with the limits that theirs get."""
    lines = (["format responses"] if o.format == "responses" else ["limit_as max_completion_tokens"]) + [f"max_output {LONGEST}"] + [f"send {k} {json.dumps(v)}" for k, v in effort(o.format, o.effort).items()]
    return {"agent": "harness", "model": o.web or "pretend", "settings": o.setting, "model_settings": lines, **({"bin": str(pathlib.Path(o.bin).resolve())} if o.bin else {})}


def table(rows, value, unit, blind=False):
    """Every arm by itself, and ours against each of theirs in the worlds that both lived. Whole worlds are drawn."""
    arms = {}
    for r in rows: arms.setdefault(r["arm"], {}).setdefault(r["world"], []).append(r)
    out = {"arms": {}, "pairs": {}}; mean = run.mean
    for arm, worlds in sorted(arms.items()):
        groups = list(worlds.values()); rate = lambda gs: 100 * mean(mean(map(value, g)) for g in gs); low, high = run.drawn(groups, rate); all_ = [r for g in groups for r in g]; good = sum(map(value, all_)); each = {k: mean(r[k] for r in all_) for k in ("calls", "input", "cached", "output", "seconds", "dollars")}
        out["arms"][arm] = {"worlds": len(worlds), "lives": len(all_), "gave_up": sum(bool(r["gave_up"]) for r in all_), **each, "bytes_for_each_call": sum(r["bytes"] for r in all_) / max(1, sum(r["calls"] for r in all_))} | ({} if blind else {"score": rate(groups), "from": low, "to": high, "dollars_for_each_point": sum(r["dollars"] for r in all_) / good if good else None})
        a = out["arms"][arm]; print(f"{arm:18}" + ("" if blind else f"{a['score']:6.1f} {unit}, 95 times in 100 between {low:.1f} and {high:.1f}. ") + f"{len(all_)} lives of {len(worlds)} worlds" + (f", {a['gave_up']} gave up" if a["gave_up"] else "")
            + f"\n{'':18}each life: {a['calls']:.0f} requests of {a['bytes_for_each_call']:,.0f} bytes, {a['input'] + a['cached']:,.0f} tokens in ({a['cached']:,.0f} cached), {a['output']:,.0f} out, {a['seconds']:.0f} s, ${a['dollars']:.4f}")
    for ours in [a for a in arms if a.startswith("harness")]:
        for theirs in [a for a in sorted(arms) if not a.startswith("harness")]:
            both = [(arms[ours][w], arms[theirs][w]) for w in arms[ours] if w in arms[theirs]]
            if len(both) < 2: continue
            diffs = [100 * (mean(map(value, x)) - mean(map(value, y))) for x, y in both]; m = mean(diffs); sd = (sum((d - m) ** 2 for d in diffs) / (len(diffs) - 1)) ** 0.5; low, high = run.drawn(diffs, mean)
            dear = lambda ps: sum(mean(r["dollars"] for r in x) for x, _ in ps) / max(1e-12, sum(mean(r["dollars"] for r in y) for _, y in ps))
            out["pairs"][f"{ours} - {theirs}"] = {"worlds": len(both), "sd": sd, "dollars": dear(both)} | ({} if blind else {"points": m, "from": low, "to": high})
            print(f"{ours} against {theirs}, {len(both)} worlds: " + ("" if blind else f"{m:+.1f} points, 95 times in 100 between {low:+.1f} and {high:+.1f}; ") + f"the differences vary by {sd:.1f}; it costs {dear(both):.2f} times as much")
    return out
