#!/usr/bin/env python3
"""Agents of the harness in an editor that speaks the Agent Client Protocol, such as Zed: editor.py [NAME]

The editor starts this and talks to it by its standard input and output. A session is an agent, with all that it remembers, and
no copy of it: what is said here is part of its one life, in the terminal and on the phone too. Without NAME it is the agent
whose files the opened folder is among, or else the first one."""
import json, os, sys, threading, uuid
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wire import Gone, Line, Refused, Turn, ask

KINDS = {"look": "read", "read": "read", "find": "search", "write": "edit", "edit": "edit", "run": "execute", "web": "fetch", "recall": "search", "more": "read"}
OPTIONS = [{"optionId": "once", "name": "Yes", "kind": "allow_once"}, {"optionId": "always", "name": "Always allow exactly this", "kind": "allow_always"}, {"optionId": "no", "name": "No", "kind": "reject_once"}]


class Wrong(Exception):
    def __init__(self, code, why): super().__init__(why); self.code = code


class Editor:
    """The other side: one JSON object a line, and answers in any order."""
    def __init__(self): self.lock, self.waiting, self.last = threading.Lock(), {}, 0
    def put(self, **what):
        with self.lock: sys.stdout.write(json.dumps({"jsonrpc": "2.0", **what}) + "\n"); sys.stdout.flush()
    def tell(self, method, **params): self.put(method=method, params=params)
    def ask(self, method, then, **params):
        with self.lock: self.last += 1; n = self.last; self.waiting[n] = then
        self.put(id=n, method=method, params=params)
    def answered(self, v):
        with self.lock: then = self.waiting.pop(v.get("id"), None)
        if then: then(v.get("result"))


def text(t): return {"type": "text", "text": t}


class Session:
    def __init__(self, editor, name): self.editor, self.name, self.turn, self.stopped, self.busy = editor, name, None, False, threading.Lock()
    def update(self, what, **more): self.editor.tell("session/update", sessionId=self.name, update={"sessionUpdate": what, **more})

    def about(self):
        a = self.look()
        self.update("available_commands_update", availableCommands=[{"name": c["name"].lstrip("/"), "description": c.get("about") or c["name"], "input": {"hint": "words"}} for c in a.get("commands", ())])
        return self.options()

    def look(self):
        a = ask(show="agent", of=self.name); self.agent, ids = a["agent"], {m["name"]: m["id"] for m in ask(show="agents")["models"]}
        self.model = next((m for m in self.agent["models"] if ids.get(m) == self.agent["model"]), (self.agent["models"] or [""])[0]); return a

    def options(self):
        models = self.agent["models"]
        return [{"id": "model", "name": "Model", "category": "model", "type": "select", "currentValue": self.model, "options": [{"value": m, "name": m} for m in models]}] if len(models) > 1 else []

    def replay(self):
        for t in ask(show="life", of=self.name, last=200)["things"]:
            if t["kind"] == "said": self.update("user_message_chunk" if t["who"] == "you" else "agent_message_chunk", content=text(t["text"]), messageId=f"{t['n']}")
            elif t["kind"] == "call": self.update("tool_call", toolCallId=f"{self.name} {t['call']}", title=title(t["tool"], t["text"]), kind=KINDS.get(t["tool"], "other"), status="completed")

    def prompt(self, blocks):
        if not self.busy.acquire(blocking=False): raise Wrong(-32600, "It is still at work on what you said before")
        try:
            words, files = [], []
            for b in blocks:
                kind = b.get("type")
                if kind == "text": words.append(b["text"])
                elif kind == "image": files.append({"name": f"picture-{len(files) + 1}.{b['mimeType'].split('/')[-1]}", "data": b["data"]})
                elif kind == "resource_link": words.append(f"({b['name']}: {b['uri'].removeprefix('file://')})")
                elif kind == "resource" and "text" in b["resource"]: words.append(f"This is in {b['resource']['uri'].removeprefix('file://')}:\n\n{b['resource']['text']}\n")
                else: raise Wrong(-32602, f"It can't take a {kind} here")
            self.stopped = False
            with Line() as line:
                message = uuid.uuid4().hex
                self.turn = Turn(line, self.name, "\n".join(words).strip() or "(See the file.)", files, waits=True)
                for what, *v in self.turn:
                    if what == "words": self.update("agent_message_chunk", content=text(v[0]), messageId=message)
                    elif what == "said": message = uuid.uuid4().hex
                    elif what == "call": self.update("tool_call", toolCallId=self.id(v[0]["call"]), title=title(v[0]["calling"], v[0]["with"]), kind=KINDS.get(v[0]["calling"], "other"), status="in_progress", rawInput=parsed(v[0]["with"]))
                    elif what == "called":
                        gave = v[0].get("gave") or ""
                        self.update("tool_call_update", toolCallId=self.id(v[0]["call"]), status="failed" if v[0]["failed"] else "completed", content=[{"type": "content", "content": text(("(from outside, and the agent only hears what a reader makes of it)\n" if v[0].get("outside") else "") + gave)}])
                    elif what == "asks": self.question(v[0]["needs_yes"], v[0]["tool"], v[0]["with"], v[0].get("why"))
                    elif what == "answered" and not v[0]["yes"]: self.update("tool_call_update", toolCallId=self.id(v[0]["answered"]), status="failed", content=[{"type": "content", "content": text("The answer was no.")}])
                    elif what == "end":
                        why, last = v
                        if why == "done":
                            self.update("usage_update", used=last["context"], size=self.agent["room"], cost={"amount": last["total"] / 1e6, "currency": "USD"})
                            return "cancelled" if self.stopped else "end_turn"
                        said = last.get("paused") or last.get("trouble") or ""
                        self.update("agent_message_chunk", content=text(f"It stopped: {said}" + (". `harness chat` and /resume go on." if why == "paused" else "")), messageId=message)
                        return "cancelled" if self.stopped else "max_turn_requests" if why == "paused" else "refusal"
        finally: self.turn = None; self.busy.release()

    def id(self, call): return f"{self.name} {call}"

    def question(self, call, tool, given, why=""):
        """The harness holds the call until somebody says yes. Whoever answers first counts, here or anywhere else."""
        def then(result):
            got = (result or {}).get("outcome") or {}; yes = got.get("optionId") if got.get("outcome") == "selected" else None
            # Nobody decided anything if the editor took the question away.
            if yes is None:
                if self.turn: self.turn.open.discard(call)
                return
            try:
                with Line(30) as l:
                    if yes == "always": l.ask(change="allow", of=self.name, call=call)
                    else: l.send(to=self.name, answer=call, yes=yes == "once"); l.ask(show="agents")
            except (Gone, Refused) as e: self.update("agent_message_chunk", content=text(f"\n\nYour answer didn't arrive: {e}"))
        self.editor.ask("session/request_permission", then, sessionId=self.name, options=OPTIONS, toolCall={
            "toolCallId": self.id(call), "title": title(tool, given), "kind": KINDS.get(tool, "other"), "status": "pending", "rawInput": parsed(given), "content": [{"type": "content", "content": text((f"{why}\n\n" if why else "") + given)}]})

    def cancel(self):
        self.stopped = True
        if self.turn: self.turn.stopped = True
        with Line(30) as l: l.send(to=self.name, stop=True); l.ask(show="agents")


def parsed(given):
    try: return json.loads(given)
    except ValueError: return given
def title(tool, given):
    v = parsed(given); short = next((x for x in v.values() if isinstance(x, str) and x), "") if isinstance(v, dict) else ""
    return " ".join("".join(c if c.isprintable() else " " for c in f"{tool} {short}").split())[:120]


class Program:
    def __init__(self, name): self.name, self.editor, self.sessions = name, Editor(), {}

    def agents(self): return [a for a in ask(show="agents")["agents"] if "wrong" not in a]
    def folder(self, name): return ask(show="agent", of=name)["files"]

    def choose(self, cwd):
        names = [a["name"] for a in self.agents()]
        if self.name:
            if self.name not in names: raise Wrong(-32602, f"There is no agent called {self.name}")
            return self.name
        if not names: raise Wrong(-32603, "There is no agent yet. `harness` in a terminal makes one.")
        here = os.path.realpath(cwd); return next((n for n in names if (f := self.folder(n)) and (here + "/").startswith(os.path.realpath(f) + "/")), names[0])

    def open(self, name):
        s = self.sessions.get(name) or self.sessions.setdefault(name, Session(self.editor, name)); return s, s.about()

    def do(self, method, p):
        if method == "initialize":
            return {"protocolVersion": 1, "agentInfo": {"name": "harness", "title": "Harness", "version": "1"}, "authMethods": [], "agentCapabilities": {
                "loadSession": True, "promptCapabilities": {"image": True, "audio": False, "embeddedContext": True}, "mcpCapabilities": {"http": False, "sse": False}, "sessionCapabilities": {"list": {}, "resume": {}, "close": {}}}}
        if method == "session/new":
            name = self.choose(p["cwd"]); s, options = self.open(name); folder = self.folder(name)
            if p.get("mcpServers"): s.update("agent_message_chunk", content=text(f"The {len(p['mcpServers'])} MCP servers of the editor aren't used: what {name} may use is in its settings.\n\n"))
            if folder and not (os.path.realpath(p["cwd"]) + "/").startswith(os.path.realpath(folder) + "/"): s.update("agent_message_chunk", content=text(f"{name} works in {folder}, and not in the folder that is open here.\n\n"))
            return {"sessionId": name, "configOptions": options}
        if method in ("session/load", "session/resume"):
            if p["sessionId"] not in [a["name"] for a in self.agents()]: raise Wrong(-32002, "There is no such agent any more")
            s, options = self.open(p["sessionId"])
            if method == "session/load": s.replay()
            return {"configOptions": options}
        if method == "session/list": return {"sessions": [{"sessionId": a["name"], "cwd": self.folder(a["name"]) or "/", "title": a.get("what") or a["name"]} for a in self.agents()]}
        if method not in ("session/prompt", "session/set_config_option", "session/close", "session/cancel"): raise Wrong(-32601, f"{method} isn't known here")
        s = self.sessions.get(p.get("sessionId"))
        if not s: raise Wrong(-32002, "Open this session first")
        if method == "session/prompt": return {"stopReason": s.prompt(p["prompt"])}
        if method == "session/set_config_option":
            if p["configId"] != "model": raise Wrong(-32602, "There is no such option")
            ask(change="model", of=s.name, to=p["value"]); s.look(); return {"configOptions": s.options()}
        if method == "session/close": self.sessions.pop(s.name, None); return {}
        s.cancel()

    def handle(self, v):
        try: out = {"result": self.do(v["method"], v.get("params") or {})}
        except Wrong as e: out = {"error": {"code": e.code, "message": str(e)}}
        except (Gone, Refused) as e: out = {"error": {"code": -32603, "message": str(e)}}
        except (KeyError, TypeError, AttributeError) as e: out = {"error": {"code": -32602, "message": f"Something is missing or wrong in it: {e}"}}
        if "id" in v: self.editor.put(id=v["id"], **out)

    def run(self):
        for line in sys.stdin:
            if not line.strip(): continue
            try: v = json.loads(line)
            except ValueError: self.editor.put(id=None, error={"code": -32700, "message": "This isn't JSON"}); continue
            if not isinstance(v, dict): self.editor.put(id=None, error={"code": -32600, "message": "This isn't a request"})
            elif "method" not in v: self.editor.answered(v)
            else: threading.Thread(target=self.handle, args=(v,), daemon=True).start()


if __name__ == "__main__": Program(sys.argv[1] if len(sys.argv) > 1 else "").run()
