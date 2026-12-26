#!/usr/bin/env python3
"""Agents of others write to one of yours by the Agent2Agent protocol, version 1.0: peer.py [--port 8318]

    peer.py new NAME       makes a key for a peer. Then say who they are in the file `people`: account a2a:NAME
    peer.py                listens on this machine. Something in front of it has to do TLS

It is a channel, like the one for Telegram. A peer is a stranger until you say otherwise, so a reader goes first and each answer needs
your yes (docs/channels.md). It speaks JSON-RPC: SendMessage, GetTask and CancelTask, and gives its card to anyone. A message is a task,
and the answer its artifact. There is no streaming and nothing is pushed."""
import argparse, base64, hashlib, hmac, http.server, json, os, pathlib, re, secrets, sys, threading, time
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "sdk/python"))
from harness_channel import Channel, Never, Refused

MOST, WAIT, DAYS = 8 << 20, 50, 30
# After so many seconds without an answer there won't be one. An agent may also have nothing to say.
PATIENCE = 6 * 3600


class Wrong(Exception):
    def __init__(self, code, why): super().__init__(why); self.code = code


class Tasks:
    """One file for each, so that a task outlives this program."""
    def __init__(self, folder):
        self.folder, self.news = folder, threading.Condition(threading.RLock()); os.makedirs(folder, 0o700, exist_ok=True)
        for f in os.scandir(folder):
            try:
                if f.stat().st_mtime < time.time() - DAYS * 86400: os.unlink(f.path)
            except FileNotFoundError: pass        # Another of these is at work, and has just put it into its place.
    def path(self, id_): return os.path.join(self.folder, id_ + ".json")
    def get(self, id_):
        if not re.fullmatch(r"[0-9a-f]{24}", id_): return None
        try:
            with open(self.path(id_), encoding="utf-8") as f: return json.load(f)
        except FileNotFoundError: return None
    def put(self, t):
        with self.news:
            with open(self.path(t["id"]) + "~", "w", encoding="utf-8") as f: json.dump(t, f); f.flush(); os.fsync(f.fileno())
            os.replace(self.path(t["id"]) + "~", self.path(t["id"])); self.news.notify_all()
    def open(self, peer):
        """The task of this peer that has no answer yet."""
        with self.news:
            for name in os.listdir(self.folder):
                t = self.get(name.removesuffix(".json"))
                if t and t["peer"] == peer and t["state"] == "WORKING":
                    if t["at"] > time.time() - PATIENCE: return t
                    self.put({**t, "state": "FAILED", "at": time.time()})
    def wait(self, id_, seconds):
        end = time.monotonic() + seconds
        with self.news:
            while (t := self.get(id_))["state"] == "WORKING" and (left := end - time.monotonic()) > 0: self.news.wait(left)
        return t


def shown(t):
    out = {"id": t["id"], "contextId": t["context"], "status": {"state": "TASK_STATE_" + t["state"], "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t["at"]))}}
    if t["said"]: out["artifacts"] = [{"artifactId": "answer", "parts": [{"text": t["said"], "mediaType": "text/plain"}]}]
    return out


class Peers:
    def __init__(self, url):
        self.channel, self.url = Channel("a2a"), url; self.tasks = Tasks(os.path.join(self.channel.folder, "tasks")); self.keys = os.path.join(self.channel.folder, "peers")
        self.channel.speaks(self.say); self.taking = threading.Lock()

    def new(self, name):
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", name): sys.exit("A name has letters, digits, - and _")
        key = secrets.token_urlsafe(32)
        with os.fdopen(os.open(self.keys, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600), "a") as f: f.write(f"{name} {hashlib.sha256(key.encode()).hexdigest()}\n")
        print(f"The key of {name}, which is shown only now: {key}")

    def who(self, header):
        """The peer with this key. Only what a key hashes to is kept."""
        given, found = hashlib.sha256(header.removeprefix("Bearer ").encode()).hexdigest(), None
        try:
            with open(self.keys) as f:
                for name, key in (l.split() for l in f if l.strip()):
                    if hmac.compare_digest(given, key): found = name
        except FileNotFoundError: pass
        return found

    def say(self, m):
        """An answer. The place that it goes to is the task, so it never comes under another, however late it is."""
        peer, _, id_ = m.to.partition("/"); t = self.tasks.get(id_)
        if m.question: raise Never("a peer can't decide for the owner")
        if not t or t["peer"] != peer: raise Never("a peer only gets answers, since nothing can be pushed to it")
        if t.get("by") == m.id: return
        if t["state"] == "COMPLETED": raise Never("that task has its answer already")
        if m.file: raise Never("files don't go to peers")
        self.tasks.put({**t, "state": "COMPLETED", "at": time.time(), "said": m.text, "by": m.id})

    def card(self):
        agent = self.channel.agent()
        return {"name": agent, "description": self.channel.setting("about", f"{agent} works for a person, and answers messages."), "version": "1", "supportedInterfaces": [{"url": self.url + "/", "protocolBinding": "JSONRPC", "protocolVersion": "1.0"}],
            "capabilities": {"streaming": False, "pushNotifications": False}, "defaultInputModes": ["text/plain"], "defaultOutputModes": ["text/plain"], "skills": [{"id": "talk", "name": "Talk", "description": "Takes a message and answers it in words", "tags": ["conversation"]}],
            "securitySchemes": {"key": {"httpAuthSecurityScheme": {"scheme": "Bearer"}}}, "securityRequirements": [{"schemes": {"key": {"list": []}}}]}

    def mine(self, peer, id_):
        t = self.tasks.get(str(id_))
        if not t or t["peer"] != peer: raise Wrong(-32001, "There is no such task")
        return t

    def do(self, peer, method, p):
        if method == "SendMessage":
            m = p["message"]; words, files = [], []
            for part in m["parts"]:
                if "text" in part: words.append(part["text"])
                elif "data" in part: words.append(json.dumps(part["data"], ensure_ascii=False))
                elif "raw" in part: base64.b64decode(part["raw"], validate=True); files.append({"name": part.get("filename") or "file", "data": part["raw"]})
                else: raise Wrong(-32005, "Send the thing itself, and not its address")
            if m.get("taskId"): self.mine(peer, m["taskId"]); raise Wrong(-32004, "Each message is a task of its own here. Leave `taskId` out")
            # A message that is sent again is the same task.
            id_ = hashlib.sha256(json.dumps([peer, m["messageId"]]).encode()).hexdigest()[:24]
            with self.taking:
                other = self.tasks.open(peer)
                if other and other["id"] != id_: raise Wrong(-32004, f"It is still at task {other['id']}. Ask for that first")
                t = self.tasks.get(id_)
                # The answer may be there before `bring` comes back.
                if not t: t = {"id": id_, "peer": peer, "context": str(m.get("contextId") or id_), "state": "WORKING", "at": time.time(), "said": ""}; self.tasks.put(t)
                # Killed between the two it would wait for ever, and what is brought twice counts once.
                if t["state"] == "WORKING" and not self.channel.bring(peer, id_, "\n\n".join(words) or "(See the file.)", name=peer, at=f"{peer}/{id_}", files=files): self.tasks.put({**t, "state": "REJECTED", "at": time.time()})
            return {"task": shown(self.tasks.wait(id_, 0 if (p.get("configuration") or {}).get("returnImmediately") else WAIT))}
        if method == "GetTask": return shown(self.mine(peer, p["id"]))
        if method == "CancelTask": self.mine(peer, p["id"]); raise Wrong(-32002, "Only its owner can stop it")
        raise Wrong(-32004 if method in ("SendStreamingMessage", "SubscribeToTask", "ListTasks") else -32601, f"{method} isn't there")


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version, timeout = "HTTP/1.1", 60
    def log_message(self, *_): pass
    def answer(self, status, what):
        body = json.dumps(what).encode(); self.send_response(status); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(body)))
        if status == 401: self.send_header("www-authenticate", "Bearer")
        if status >= 400: self.send_header("connection", "close"); self.close_connection = True
        self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        if self.path == "/.well-known/agent-card.json": self.answer(200, self.server.peers.card())
        else: self.answer(404, {"error": "there is only a card"})
    def do_POST(self):
        peer, size, id_ = self.server.peers.who(self.headers.get("authorization", "")), self.headers.get("content-length") or "", None
        if not peer: return self.answer(401, {"error": "the owner gives out keys"})
        if not size.isdigit() or int(size) > MOST: return self.answer(413, {"error": "a request needs a length, of 8 MB at most"})
        try:
            try: b = json.loads(self.rfile.read(int(size)))
            except ValueError: raise Wrong(-32700, "This isn't JSON") from None
            if not isinstance(b, dict) or not isinstance(b.get("method"), str): raise Wrong(-32600, "This isn't a request")
            id_ = b.get("id"); out = {"result": self.server.peers.do(peer, b["method"], b.get("params") or {})}
        except Wrong as e: out = {"error": {"code": e.code, "message": str(e)}}
        except Refused as e: out = {"error": {"code": -32603, "message": "It wasn't taken"}}; self.server.peers.channel.warn(e)
        except (KeyError, TypeError, ValueError, AttributeError) as e: out = {"error": {"code": -32602, "message": f"Something is missing or wrong in it: {type(e).__name__} {e}"}}
        self.answer(200, {"jsonrpc": "2.0", "id": id_, **out})


if __name__ == "__main__":
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); a.add_argument("--port", type=int, default=8318); a.add_argument("--url", help="where others reach it, if that isn't here"); a.add_argument("what", nargs="*"); o = a.parse_args()
    if o.what[:1] == ["new"] and len(o.what) == 2: Peers("").new(o.what[1]); sys.exit()
    if o.what: a.error("only `new NAME` is known")
    s = http.server.ThreadingHTTPServer(("127.0.0.1", o.port), Handler); s.daemon_threads = True; url = o.url or f"http://127.0.0.1:{s.server_address[1]}"; s.peers = Peers(url)
    threading.Thread(target=s.serve_forever, daemon=True).start(); print(f"{url} with the card at /.well-known/agent-card.json", flush=True)
    try: s.peers.channel.run()
    except KeyboardInterrupt: pass
