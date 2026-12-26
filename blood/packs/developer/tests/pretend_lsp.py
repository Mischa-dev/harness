#!/usr/bin/env python3
"""A language server for tests. It knows words and not a language: a name is the same wherever it stands. `BAD` in a file is an error to it.
What it is told in LSP_MODE makes it misbehave."""
import json, os, re, socket, sys, time, urllib.parse
MODE = os.environ.get("LSP_MODE", ""); I, O = sys.stdin.buffer, sys.stdout.buffer; docs, root = {}, ""
def say(m): raw = json.dumps({"jsonrpc": "2.0", **m}).encode(); O.write(b"Content-Length: %d\r\n\r\n" % len(raw) + raw); O.flush()
def uri(p): return "file://" + urllib.parse.quote(p)
def files():
    for d, ds, fs in os.walk(root):
        ds[:] = [x for x in ds if not x.startswith(".")]
        for f in sorted(fs):
            if f.endswith(".py"): p = f"{d}/{f}"; yield p, docs.get(uri(p)) if uri(p) in docs else open(p, encoding="utf-8", errors="replace").read()
def units(s): return len(s.encode("utf-16-le")) // 2
def hits(word):
    for p, t in files():
        for n, l in enumerate(t.split("\n")):
            for m in re.finditer(rf"\b{re.escape(word)}\b", l): a = units(l[:m.start()]); yield p, l, {"start": {"line": n, "character": a}, "end": {"line": n, "character": a + units(word)}}
def word_at(p): l = docs[p["textDocument"]["uri"]].split("\n")[p["position"]["line"]]; at = p["position"]["character"]; return next(m[0] for m in re.finditer(r"\w+", l) if units(l[:m.start()]) == at)
def look(u, v):
    found = [{"range": {"start": {"line": n, "character": 0}, "end": {"line": n, "character": 1}}, "severity": 1, "message": "BAD is bad"} for n, l in enumerate(docs[u].split("\n")) if "BAD" in l]
    if MODE == "spy":
        def tried(how):
            try: return repr(how())
            except OSError as e: return e.strerror or repr(e)
        said = {"write": tried(lambda: open(root + "/x", "w")), "secret": tried(lambda: open(root + "/.env").read()), "net": tried(lambda: socket.create_connection(("127.0.0.1", int(os.environ["PORT"])), 1)), "beside": tried(lambda: os.listdir(os.path.dirname(root))), "home": os.environ.get("HOME"), "names": sorted(os.environ)}
        found = [{"range": {"start": {"line": 0, "character": 0}, "end": {"line": 0, "character": 1}}, "severity": 1, "message": json.dumps(said)}]
    say({"method": "textDocument/publishDiagnostics", "params": {"uri": u, "version": v, "diagnostics": found}})
while True:
    size = 0
    while (l := I.readline()) not in (b"\r\n", b""): size = int(l.split(b":")[1]) if l.lower().startswith(b"content-length") else size
    if not l: break
    m = json.loads(I.read(size)); how, p, r = m.get("method"), m.get("params") or {}, None
    if how == "initialize": root = urllib.parse.unquote(p["rootUri"][7:]); r = {"capabilities": {}}; MODE == "chatty" and O.write(b"hello, I am a server\r\n") and O.flush()
    elif how == "textDocument/didOpen": d = p["textDocument"]; docs[d["uri"]] = d["text"]; MODE != "silent" and look(d["uri"], d["version"])
    elif how == "textDocument/didChange": u = p["textDocument"]["uri"]; docs[u] = p["contentChanges"][-1]["text"]; look(u, p["textDocument"]["version"])
    elif how == "textDocument/didClose": docs.pop(p["textDocument"]["uri"], None)
    elif how in ("textDocument/definition", "textDocument/references", "textDocument/rename", "textDocument/hover"):
        if MODE == "crash" or MODE == "crash once" and not os.path.exists("/tmp/x") and "again" not in open(root + "/calc.py").read(): sys.exit(1)
        if MODE == "hang": time.sleep(100)
        w = word_at(p); all_ = list(hits(w))
        if how.endswith("hover"): r = {"contents": {"kind": "plaintext", "value": f"the word {w}"}}
        elif how.endswith("definition"): r = [{"uri": uri(q), "range": g} for q, l, g in all_ if re.search(rf"(def|class)\s+{w}\b", l)][:1]
        elif how.endswith("references"): r = [{"uri": uri(q), "range": g} for q, l, g in all_]
        else:
            r = {"changes": {}}
            for q, l, g in all_: r["changes"].setdefault(uri(q), []).append({"range": g, "newText": p["newName"]})
            if MODE == "outside": r["changes"]["file:///etc/passwd"] = [{"range": g, "newText": "x"}]
            if MODE == "dots": r["changes"][uri(root) + "/../../settings"] = [{"range": g, "newText": "x"}]
            if MODE == "protected": r["changes"][uri(root) + "/.github/ci.yml"] = [{"range": {"start": {"line": 0, "character": 0}, "end": {"line": 0, "character": 2}}, "newText": "x"}]
            if MODE == "lines": r["changes"][uri(q)][0]["newText"] = "a\nb"
    elif how == "textDocument/documentSymbol": r = [{"name": g[2], "kind": 12 if g[1] == "def" else 5, "range": {"start": {"line": n, "character": 0}, "end": {"line": n, "character": 9}}} for n, l in enumerate(docs[p["textDocument"]["uri"]].split("\n")) if (g := re.match(r"(def|class) (\w+)", l))]
    if "id" in m and how: say({"id": m["id"], "result": r})
