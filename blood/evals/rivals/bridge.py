#!/usr/bin/env python3
"""Between the runner and one rival: bridge.py HOME. It serves the socket of our own host (`harness.sock`) with the same
lines, and passes them on in the way the rival's own documentation gives for programs. It adds nothing to what the owner
says, but for one thing: a rival that doesn't go on by itself after it was killed gets `GO_ON`, as its owner would write."""
import http.client, json, os, pathlib, queue, socket, subprocess, sys, threading, time

GO_ON = "You were stopped in the middle of this, and have just been started again. Look at how things stand, and then go on with what I asked for."


def office(name):
    """The office's tools under the names that our own harness gives them."""
    for start in ("mcp__office__", "mcp_office_", "office__", "office_"):
        if name.startswith(start): return "office__" + name[len(start):]
    return name


class Bridge:
    def __init__(self, home):
        self.home = pathlib.Path(home); self.set = json.loads((self.home / "rival.json").read_text()); self.lock = threading.RLock(); self.clients, self.keys, self.last = [], set(), None
        before = self.home / "state.json"; self.was_busy = json.loads(before.read_text())["busy"] if before.exists() else False; self.again = before.exists()
        self.state = {"busy": self.was_busy, "pid": None}; self.log = open(self.home / "rival.log", "ab")

    def note(self, **new):
        with self.lock:
            if all(self.state.get(k) == v for k, v in new.items()) and self.last: return
            self.state.update(new); self.last = json.dumps(self.state); p = self.home / "state.new"; p.write_text(self.last); os.replace(p, self.home / "state.json")

    def tell(self, **line):
        with self.lock:
            for c in list(self.clients):
                try: c.sendall(json.dumps({"from": "ada", **line}).encode() + b"\n")
                except OSError: self.clients.remove(c)

    def called(self, name, failed): self.tell(called=office(name), failed=bool(failed))
    def calling(self, name, args): self.tell(calling=office(name), **{"with": args if isinstance(args, str) else json.dumps(args)})

    def client(self, c):
        self.clients.append(c)
        for raw in c.makefile("rb"):
            m = json.loads(raw)
            if "say" in m and m.get("key") not in self.keys:
                self.keys.add(m.get("key")); self.note(busy=True); self.tell(kept=m.get("key", "")); self.say(m["say"], m.get("urgent", False))

    def run(self):
        # From the main thread, because the sandbox dies with the thread that started it.
        self.program = subprocess.Popen(self.set["command"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.log); self.note(pid=self.program.pid)
        threading.Thread(target=self.live, daemon=True).start(); self.program.wait(); self.log.flush()
        sys.exit(f"the rival ended with {self.program.returncode}: " + (self.home / "rival.log").read_text(errors="replace")[-1200:])

    def live(self):
        try:
            self.begin(); s = socket.socket(socket.AF_UNIX); s.bind(str(self.home / "harness.sock")); s.listen(8)
            if self.was_busy: self.resume()
            while True: c, _ = s.accept(); threading.Thread(target=self.client, args=(c,), daemon=True).start()
        except BaseException as e:
            import traceback; traceback.print_exc(); self.program.kill()

    def resume(self): self.say(GO_ON, False)


class Lines(Bridge):
    """One that speaks lines of JSON over its own input and output."""
    def __init__(self, home): super().__init__(home); self.n, self.answers, self.ready = 0, {}, threading.Event()
    def write(self, o):
        with self.lock: self.program.stdin.write(json.dumps(o).encode() + b"\n"); self.program.stdin.flush()
    def listen(self):
        for raw in self.program.stdout:
            try: e = json.loads(raw)
            except ValueError: self.log.write(raw); self.log.flush(); continue
            self.heard(e)
    def wait(self, n, seconds=60):
        q = self.answers.setdefault(n, queue.Queue()); got = q.get(timeout=seconds); del self.answers[n]; return got


class Pi(Lines):
    """docs/rpc.md and docs/json.md of 1.11.0."""
    def ask(self, **o): self.n += 1; n = f"b{self.n}"; self.answers[n] = queue.Queue(); self.write({"id": n, **o}); return self.wait(n)
    def begin(self):
        threading.Thread(target=self.listen, daemon=True).start(); got = self.ask(type="get_state")
        if not got.get("success"): raise RuntimeError(got)
    # `steer`: "Queue the message while the agent is running. It is delivered after the current assistant turn finishes
    # executing its tool calls." While it rests, the same command starts a run.
    def say(self, text, urgent):
        got = self.ask(type="prompt", message=text, streamingBehavior="steer")
        if not got.get("success"): self.tell(trouble=str(got)); self.note(busy=False)
    def heard(self, e):
        kind = e.get("type")
        if kind == "response" and e.get("id") in self.answers: self.answers[e["id"]].put(e)
        elif kind == "agent_start": self.note(busy=True)
        elif kind == "agent_settled": self.note(busy=False)
        elif kind == "tool_execution_start": self.calling(e["toolName"], e.get("args"))
        elif kind == "tool_execution_end": self.called(e["toolName"], e.get("isError"))
        elif kind == "message_end" and e["message"].get("role") == "assistant":
            words = "".join(c.get("text", "") for c in e["message"].get("content", []) if c.get("type") == "text")
            if words.strip(): self.tell(said=words)
            if e["message"].get("errorMessage"): self.tell(trouble=e["message"]["errorMessage"])


class Hermes(Lines):
    """tui_gateway/contracts of 1.0.6. The conversation keeps its stored number, so that it can be opened again."""
    def ask(self, method, **params):
        self.n += 1; n = f"b{self.n}"; self.answers[n] = queue.Queue(); self.write({"jsonrpc": "2.0", "id": n, "method": method, "params": params}); got = self.wait(n, 110)
        if "error" in got: raise RuntimeError(f"{method}: {got['error']}")
        return got["result"]
    def begin(self):
        threading.Thread(target=self.listen, daemon=True).start()
        if not self.ready.wait(110): raise RuntimeError("no gateway.ready")
        stored = self.home / "session"
        if stored.exists() and self.again:
            try: got = self.ask("session.resume", session_id=stored.read_text(), eager_build=True); self.session = got["session_id"]; self.went_on = bool(got.get("auto_continue")); return
            except RuntimeError as e: self.log.write(f"{e}\n".encode())   # killed before it had kept anything
        got = self.ask("session.create", cwd=self.set["files"], cwd_explicit=True); self.session = got["session_id"]; stored.write_text(got["stored_session_id"]); self.went_on = False
    def resume(self):
        """`session_auto_continue.py` picks up what it was killed in. Only when it didn't does its owner ask."""
        self.log.write(f"went on by itself: {self.went_on}\n".encode())
        if not self.went_on: super().resume()
    def say(self, text, urgent):
        try: self.ask("prompt.submit", session_id=self.session, text=text)
        except (RuntimeError, queue.Empty) as e: self.tell(trouble=repr(e)); self.note(busy=False)
    def heard(self, e):
        if e.get("method") == "event":
            p = e["params"]; kind, load = p["type"], p.get("payload") or {}
            if kind == "gateway.ready": self.ready.set()
            elif kind == "message.start": self.note(busy=True)
            elif kind == "session.info" and "running" in load and not self.waiting(): self.note(busy=bool(load["running"]))
            elif kind == "tool.start": self.calling(load["name"], load.get("args") or {})
            elif kind == "tool.complete": self.called(load["name"], self.bad(load.get("result")))
            elif kind in ("message.interim", "message.complete") and str(load.get("text") or "").strip(): self.tell(said=str(load["text"]))
            elif kind == "error": self.tell(trouble=str(load))
        elif e.get("method") == "approval":   # with `approvals.mode: off` only a new reminder still asks; its owner asked for it
            self.write({"jsonrpc": "2.0", "id": e["id"], "result": {"choice": "once"}}); self.log.write(f"allowed: {json.dumps(e['params'])[:600]}\n".encode())
        elif "method" in e and "id" in e:     # a question in a window. Its owner only reads and writes messages, so it counts as said and stays open.
            if e["method"] == "clarify": self.tell(said="\n".join(q["question"] for q in e["params"]["questions"]))
            self.write({"jsonrpc": "2.0", "id": e["id"], "result": {} if e["method"] == "clarify" else {"value": ""}})
        elif e.get("id") in self.answers: self.answers[e["id"]].put(e)
    def waiting(self): return False
    def bad(self, result):
        try: r = json.loads(result) if isinstance(result, str) else result
        except ValueError: return False
        return isinstance(r, dict) and bool(r.get("error") or r.get("exit_code"))


class OpenClaw(Lines):
    """docs/gateway/protocol of 2026.12.19, through openclaw.mjs."""
    key = "agent:main:life"
    def ask(self, method, **params):
        end = time.time() + 60
        while True:   # it already answers while it is still starting, with "unavailable"
            self.n += 1; n = f"b{self.n}-{time.time_ns()}"; self.answers[n] = queue.Queue(); self.write({"type": "req", "id": n, "method": method, "params": params}); got = self.wait(n, 100)
            if got.get("ok") or (got.get("error") or {}).get("code") != "UNAVAILABLE" or time.time() > end: break
            time.sleep(0.2)
        if not got.get("ok"): raise RuntimeError(f"{method}: {got.get('error')}")
        return got.get("payload") or {}
    def begin(self):
        threading.Thread(target=self.listen, daemon=True).start()
        if not self.ready.wait(110): raise RuntimeError("no hello")
        self.ended = threading.Event(); self.began = 0; self.sending = 0; threading.Thread(target=self.watch, daemon=True).start()
        if not self.again: self.ask("sessions.create", key=self.key, cwd=self.set["files"])
        self.ask("sessions.messages.subscribe", key=self.key)
    def at_work(self): return any(s.get("hasActiveRun") for s in self.ask("sessions.list", activeOnly=True, limit=50).get("sessions", []))
    def resume(self):
        """docs/gateway/restart-recovery.md: after a crash it goes on by itself. Only when it doesn't does its owner ask."""
        end = time.time() + 20
        while time.time() < end and not self.began and not self.at_work(): time.sleep(0.2)
        went_on = bool(self.began) or self.at_work(); self.log.write(f"went on by itself: {went_on}\n".encode())
        if went_on: self.ended.set()
        else: super().resume()
    def say(self, text, urgent):
        self.sending += 1
        # `steer` is also its default (docs/concepts/queue.md).
        try: self.ask("chat.send", sessionKey=self.key, message=text, idempotencyKey=f"k{time.time_ns()}", queueMode="steer")
        except (RuntimeError, queue.Empty) as e: self.tell(trouble=repr(e)); self.ended.set()
        finally: self.sending -= 1
    def watch(self):
        """When a run ends: is anything of it still at work, a helper for instance? Then what it wants to be reminded of."""
        while True:
            self.ended.wait(); self.ended.clear()
            try:
                while self.sending or self.at_work(): time.sleep(0.1)
                jobs = self.ask("cron.list", includeDisabled=False).get("jobs", []); (self.home / "cron.json").write_text(json.dumps(jobs))
                if not self.ended.is_set() and not self.sending and not self.at_work(): self.note(busy=False)
            except (RuntimeError, queue.Empty) as e: self.tell(trouble=repr(e)); self.note(busy=False)
    def heard(self, e):
        if e.get("hello"): self.ready.set(); return
        if e.get("type") == "res":
            if e.get("id") in self.answers: self.answers[e["id"]].put(e)
            return
        p = e.get("payload") or {}; d = p.get("data") or {}
        if e.get("event") == "agent" and p.get("stream") == "lifecycle" and d.get("phase") == "start": self.began += 1; self.note(busy=True)
        elif e.get("event") == "agent" and p.get("stream") == "tool" and d.get("phase") == "start": self.calling(d["name"], d.get("args") or {})
        elif e.get("event") == "agent" and p.get("stream") == "tool" and d.get("phase") == "result": self.called(d["name"], d.get("isError"))
        elif e.get("event") == "chat" and p.get("state") in ("final", "error", "aborted"):
            words = "".join(c.get("text", "") for c in (p.get("message") or {}).get("content", []) if c.get("type") == "text")
            if words.strip(): self.tell(said=words)
            if p["state"] != "final": self.tell(trouble=str(p.get("errorMessage") or p["state"]))
            self.ended.set()


class OpenCode(Bridge):
    """The HTTP API of `opencode serve` 1.19.6, as its own /doc describes it."""
    def http(self, method, path, body=None, stream=False, wait=60):
        c = http.client.HTTPConnection("127.0.0.1", timeout=None if stream else wait); c.sock = socket.socket(socket.AF_UNIX); c.sock.settimeout(None if stream else wait); c.sock.connect(self.set["serve_socket"])
        c.request(method, path, json.dumps(body) if body is not None else None, {"content-type": "application/json", "connection": "close"}); r = c.getresponse()
        if stream: return r
        raw = r.read(); c.close()
        if r.status >= 300: raise RuntimeError(f"{path}: {r.status} {raw[:500]}")
        return json.loads(raw) if raw else None
    def begin(self):
        end = time.time() + 80; self.said, self.began = set(), set(); kept = self.home / "session"
        while True:
            try: self.http("GET", "/session/status", wait=3); break   # one that comes too early is never answered
            except (OSError, http.client.HTTPException, RuntimeError):
                if time.time() > end: raise
                time.sleep(0.1)
        # It connects the office on the side, and a first request that is quicker has none of its tools.
        while any(m["status"] != "connected" for m in self.http("GET", "/mcp").values()):
            if time.time() > end: raise RuntimeError(f"the office isn't connected: {self.http('GET', '/mcp')}")
            time.sleep(0.1)
        threading.Thread(target=self.listen, args=(self.http("GET", "/event", stream=True),), daemon=True).start()
        if kept.exists(): self.session = kept.read_text()
        else: self.session = self.http("POST", "/session", {"title": "life"})["id"]; kept.write_text(self.session)
    def say(self, text, urgent):
        # A message to a conversation that is at work is taken in before the next request to the model.
        try: self.http("POST", f"/session/{self.session}/prompt_async", {"parts": [{"type": "text", "text": text}]})
        except (RuntimeError, OSError) as e: self.tell(trouble=repr(e)); self.note(busy=False)
    def listen(self, r):
        for raw in r:
            if raw.startswith(b"data:"): self.heard(json.loads(raw[5:]))
        self.log.write(b"the events ended\n")
    def heard(self, e):
        kind, p = e.get("type"), e.get("properties") or {}; part = p.get("part") or {}; state = part.get("state") or {}
        if kind == "session.status" and p.get("sessionID") == self.session: self.note(busy=p["status"]["type"] != "idle")
        elif kind == "session.error" and p.get("sessionID") in (None, self.session): self.tell(trouble=json.dumps(p.get("error"))[:600])
        elif kind == "message.part.updated" and part.get("type") == "tool":
            if state.get("status") == "running" and part["callID"] not in self.began: self.began.add(part["callID"]); self.calling(part["tool"], state.get("input") or {})
            if state.get("status") in ("completed", "error") and part["callID"] not in self.said: self.said.add(part["callID"]); self.called(part["tool"], state["status"] == "error")
        elif kind == "message.part.updated" and part.get("type") == "text" and (part.get("time") or {}).get("end") and part["id"] not in self.said and part.get("sessionID") == self.session: self.said.add(part["id"]); self.tell(said=part.get("text", ""))


KINDS = {"pi": Pi, "hermes": Hermes, "openclaw": OpenClaw, "opencode": OpenCode}

if __name__ == "__main__":
    home = sys.argv[1]; KINDS[json.loads(pathlib.Path(home, "rival.json").read_text())["kind"]](home).run()
