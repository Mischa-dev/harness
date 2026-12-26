"""Language servers: any program that speaks the Language Server Protocol over its input and output. One is started when it is first asked
something, in the sandbox: it sees the work area and can't change it, has no network and no keys, and ends with this program.
What a repository tells such a server to run, runs in there too.

A place is given as people give it: a file, a line, and the word that is meant."""
import collections, hashlib, json, os, queue, re, subprocess, threading, time, urllib.parse
from safe import No, box, parts_of, shown

LARGEST, MOST = 64_000_000, 60
KNOWN = {   # program, what it is given, and its files. Setup looks which of these there are.
    "python": (["pyright-langserver", "basedpyright-langserver", "pylsp", "jedi-language-server"], {"pyright-langserver": ["--stdio"], "basedpyright-langserver": ["--stdio"]}, "py pyi"),
    "typescript": (["typescript-language-server", "vtsls"], {"typescript-language-server": ["--stdio"], "vtsls": ["--stdio"]}, "ts tsx js jsx mjs cjs mts cts"),
    "rust": (["rust-analyzer"], {}, "rs"), "go": (["gopls"], {}, "go"), "c": (["clangd"], {}, "c h cc cpp cxx hpp hh"), "ruby": (["ruby-lsp", "solargraph"], {"solargraph": ["stdio"]}, "rb"),
    "php": (["intelephense", "phpactor"], {"intelephense": ["--stdio"], "phpactor": ["language-server"]}, "php"), "java": (["jdtls"], {}, "java"), "lua": (["lua-language-server"], {}, "lua"), "zig": (["zls"], {}, "zig"),
}
IDS = {"py": "python", "pyi": "python", "ts": "typescript", "tsx": "typescriptreact", "js": "javascript", "jsx": "javascriptreact", "mjs": "javascript", "cjs": "javascript", "mts": "typescript", "cts": "typescript", "rs": "rust", "go": "go", "c": "c", "h": "c", "cc": "cpp", "cpp": "cpp", "cxx": "cpp", "hpp": "cpp", "hh": "cpp", "rb": "ruby", "php": "php", "java": "java"}
SEVERITY = {1: "error", 2: "warning", 3: "information", 4: "hint"}
SKIP = {".git", "node_modules", "target", "__pycache__", ".venv", "dist", "build"}


class Gone(No): """The language server ended, or said what makes no sense."""


class Server:
    def __init__(self, area, conf):
        self.area, self.conf, self.open, self.found, self.asked, self.n = area, conf, {}, {}, {}, 0; self.used = time.monotonic(); self.lock = threading.Lock(); self.new = threading.Condition(); self.dead = ""; self.busy, self.warm = set(), False
        cover = area.secrets(); line = box.line(conf["command"], area.root, writes=False, see=conf["see"], cover=cover, memory=conf["memory"], env=conf["env"], tmp=512)
        # It ends with the thread that starts it, so that has to be the main one.
        try: self.p = subprocess.Popen(line, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env={}, start_new_session=True)
        except OSError as e: raise No(f"the sandbox can't start: {e.strerror}") from None
        threading.Thread(target=self.hear, daemon=True).start(); root = uri(area.root); wait = conf["patience"]
        self.can = self.ask("initialize", {"processId": None, "clientInfo": {"name": "harness", "version": "1"}, "rootUri": root, "rootPath": area.root, "workspaceFolders": [{"uri": root, "name": os.path.basename(area.root)}], "capabilities": {
            "general": {"positionEncodings": ["utf-16"]}, "window": {"workDoneProgress": True}, "workspace": {"configuration": True, "workspaceFolders": True, "didChangeWatchedFiles": {"dynamicRegistration": True}, "workspaceEdit": {"documentChanges": True, "resourceOperations": []}, "symbol": {}},
            "textDocument": {"synchronization": {"didSave": True}, "publishDiagnostics": {"versionSupport": True, "relatedInformation": False}, "diagnostic": {}, "definition": {"linkSupport": True}, "references": {}, "rename": {"prepareSupport": False}, "documentSymbol": {"hierarchicalDocumentSymbolSupport": True}, "hover": {"contentFormat": ["plaintext", "markdown"]}}}}, wait).get("capabilities") or {}
        self.tell("initialized", {}); self.seen = self.stamps()

    # The line to it

    def hear(self):
        f = self.p.stdout; why = "it ended"
        try:
            while True:
                size = None
                for _ in range(20):
                    l = f.readline(4096)
                    if not l: return
                    if l in (b"\r\n", b"\n"): break
                    if l.lower().startswith(b"content-length:"): size = int(l.split(b":")[1])
                if size is None or not 0 < size <= LARGEST: why = "it said something that makes no sense"; return
                m = json.loads(f.read(size)); self.heard(m)
        except (ValueError, OSError, RecursionError, AttributeError, TypeError, KeyError): why = "it said something that makes no sense"
        finally:
            with self.new:
                self.dead = why
                for q in self.asked.values(): q.put(None)
                self.new.notify_all()
            self.kill()
    def heard(self, m):
        if "method" in m and "id" in m:     # It wants something. Nothing here lets it change a file.
            p = m.get("params") or {}; r = [None] * len(p.get("items", [])) if m["method"] == "workspace/configuration" else {"applied": False} if m["method"] == "workspace/applyEdit" else [{"uri": uri(self.area.root), "name": "work"}] if m["method"] == "workspace/workspaceFolders" else None
            self.send({"id": m["id"], "result": r})
        elif m.get("method") == "textDocument/publishDiagnostics":
            p = m["params"]
            with self.new:
                self.found[p["uri"]] = (p.get("version"), p.get("diagnostics") or [], time.monotonic()); self.new.notify_all()
                if len(self.found) > 5000: self.found.pop(next(iter(self.found)))
        elif m.get("method") == "$/progress":
            with self.new: k = m["params"]["value"].get("kind"); (self.busy.discard if k == "end" else self.busy.add)(str(m["params"]["token"])); self.new.notify_all()
        elif "id" in m and "method" not in m:
            if q := self.asked.get(m["id"]): q.put(m)
    def send(self, m):
        raw = json.dumps({"jsonrpc": "2.0", **m}).encode()
        with self.lock:
            try: self.p.stdin.write(b"Content-Length: %d\r\n\r\n" % len(raw) + raw); self.p.stdin.flush()
            except (OSError, ValueError): raise Gone(f"the language server for {self.conf['name']} is gone: {self.dead or 'it ended'}") from None
    def tell(self, method, params): self.send({"method": method, "params": params})
    def ask(self, method, params, seconds=None):
        self.n += 1; q = self.asked[self.n] = queue.Queue(); n = self.n; end = time.monotonic() + (seconds or self.conf["patience"])
        try:
            while True:
                self.send({"id": n, "method": method, "params": params})
                try: m = q.get(timeout=max(0.01, end - time.monotonic()))
                except queue.Empty: self.tell("$/cancelRequest", {"id": n}); raise No(f"the language server for {self.conf['name']} didn't answer in time. It may still be reading the project. Try again") from None
                if m is None: raise Gone(f"the language server for {self.conf['name']} is gone: {self.dead}")
                if "error" in m:
                    if m["error"].get("code") in (-32801, -32802) and time.monotonic() < end: time.sleep(0.2); continue     # Something changed while it looked.
                    raise No(f"the language server says: {shown(str(m['error'].get('message', '')).splitlines()[0] if m['error'].get('message') else 'no')}")
                return m.get("result") if m.get("result") is not None else {}
        finally: self.asked.pop(n, None)
    def kill(self):
        try: self.p.kill()
        except OSError: pass
    def close(self): self.kill(); self.p.wait()
    def alive(self): return not self.dead and self.p.poll() is None

    # What it knows of the files

    def stamps(self):
        """When each of its files was changed last, so that it hears of those that a program or git changed."""
        out, n, ends = {}, 0, tuple("." + e for e in self.conf["files"])
        for at, dirs, names in os.walk(self.area.root):
            dirs[:] = [d for d in dirs if d not in SKIP]
            for name in names:
                if (n := n + 1) > 100_000: return out
                if name.endswith(ends) or name in ("tsconfig.json", "package.json", "Cargo.toml", "go.mod", "pyproject.toml", "pyrightconfig.json"):
                    try: st = os.lstat(f"{at}/{name}"); out[f"{at}/{name}"] = (st.st_mtime_ns, st.st_size, st.st_ino)
                    except OSError: pass
        return out
    def fresh(self):
        """Tells it what changed on the disk since the last question."""
        now = self.stamps(); changes = [{"uri": uri(p), "type": 1 if p not in self.seen else 2} for p, s in now.items() if self.seen.get(p) != s] + [{"uri": uri(p), "type": 3} for p in self.seen if p not in now]; self.seen = now; self.used = time.monotonic()
        if changes: self.tell("workspace/didChangeWatchedFiles", {"changes": changes[:5000]})
        for path in list(self.open): self.look(path)
        return bool(changes)
    def look(self, path):
        """Opens a file for it, or tells it what became of one that is open. The answer is its text."""
        u, was = uri(f"{self.area.root}/{path}"), self.open.get(path)
        try: raw, _ = self.area.read(path, 4_000_000); text = raw.decode("utf-8")
        except UnicodeDecodeError: raise No(f"`{shown(path)}` isn't text") from None
        except (OSError, No):
            if was: self.tell("textDocument/didClose", {"textDocument": {"uri": u}}); del self.open[path]; self.found.pop(u, None); return ""
            raise No(f"there is no file `{shown(path)}`") from None
        if was is None:
            for old in list(self.open)[:max(0, len(self.open) + 1 - MOST)]: self.tell("textDocument/didClose", {"textDocument": {"uri": uri(f"{self.area.root}/{old}")}}); del self.open[old]
            self.open[path] = (1, text); self.found.pop(u, None); self.tell("textDocument/didOpen", {"textDocument": {"uri": u, "languageId": IDS.get(path.rsplit(".", 1)[-1], self.conf["name"]), "version": 1, "text": text}})
        elif was[1] != text:
            v = was[0] + 1; self.open[path] = (v, text); self.found.pop(u, None); self.tell("textDocument/didChange", {"textDocument": {"uri": u, "version": v}, "contentChanges": [{"text": text}]}); self.tell("textDocument/didSave", {"textDocument": {"uri": u}})
        return text

    def ready(self, path):
        """Before the first question it has to have read the project. Most say so by what they find in the first file, or by telling how far they are."""
        if self.warm: return
        self.look(path); u = uri(f"{self.area.root}/{path}"); begin = time.monotonic(); first = min(10, self.conf["patience"])
        with self.new:
            while not self.dead and (left := begin + (self.conf["patience"] if self.busy else first) - time.monotonic()) > 0 and (self.busy or u not in self.found): self.new.wait(left)
        self.warm = True

    def problems(self, path, seconds):
        """What it finds wrong in one file, or nothing if it doesn't say in time."""
        u = uri(f"{self.area.root}/{path}"); self.look(path); end = time.monotonic() + seconds
        if self.can.get("diagnosticProvider"):
            r = self.ask("textDocument/diagnostic", {"textDocument": {"uri": u}}, seconds)
            if r.get("kind") != "unchanged": self.found[u] = (None, r.get("items") or [], time.monotonic())
            return self.found.get(u, (0, [], 0))[1]
        with self.new:
            while True:
                got = self.found.get(u); version = self.open[path][0] if path in self.open else 0
                if got and got[0] in (None, version):
                    # Some say what they know at once, and more a little later.
                    rest = got[2] + self.conf["settle"] - time.monotonic()
                    if rest <= 0: return got[1]
                    self.new.wait(rest)
                elif self.dead: raise Gone(f"the language server for {self.conf['name']} is gone: {self.dead}")
                elif time.monotonic() >= end: return None
                else: self.new.wait(end - time.monotonic())


def uri(path): return "file://" + urllib.parse.quote(path)
def path_of(u): return os.path.normpath(urllib.parse.unquote(u[7:])) if str(u).startswith("file:///") else None
def units(text): return len(text.encode("utf-16-le")) // 2
def cut(text, at): raw = text.encode("utf-16-le"); return raw[:at * 2].decode("utf-16-le", "ignore"), raw[at * 2:].decode("utf-16-le", "ignore")
def lines_of(text): return re.split(r"\r\n|\r|\n", text)


class Code:
    """What the agent can ask, over all languages that its owner set up."""
    def __init__(self, area, languages): self.area, self.languages, self.up, self.gone = area, languages, {}, collections.Counter()
    def language(self, path):
        end = path.rsplit(".", 1)[-1] if "." in path else ""
        for l in self.languages:
            if end in l["files"]: return l
        raise No(f"there is no language server for `{shown(path)}`" + (f". There are some for {', '.join(l['name'] for l in self.languages)}" if self.languages else ". Your owner can add one"))
    def server(self, l):
        s = self.up.get(l["name"])
        if s and not s.alive(): s.close(); s = None; self.gone[l["name"]] += 1
        if not s:
            if self.gone[l["name"]] > 3: raise No(f"the language server for {l['name']} ended {self.gone[l['name']]} times, and isn't started again. Your owner can see why by running it")
            s = self.up[l["name"]] = Server(self.area, l)
        return s
    def rest(self, seconds):
        """Ends those that nobody asked for a while."""
        for n, s in list(self.up.items()):
            if time.monotonic() - s.used > seconds: s.close(); del self.up[n]
    def close(self):
        for s in self.up.values(): s.close()
        self.up = {}
    def name(self, path):
        """A path of the work area as it is written here, or nothing if that leads elsewhere."""
        path = path[len(self.area.root) + 1:] if path.startswith(self.area.root + "/") else path; path = "/".join(parts_of(path))
        if why := self.area.why_not(path, changing=False): raise No(f"`{shown(path)}`: {why}")
        return path
    def with_(self, path, how):
        path = self.name(path); l = self.language(path); s = self.server(l)
        try: s.fresh(); s.ready(path); return how(s, path)
        except Gone:
            s = self.server(l); s.ready(path); return how(s, path)      # Once more, with a new one.
    def place(self, s, path, line, word):
        text = s.look(path); all_ = lines_of(text)
        if not isinstance(line, int) or not 1 <= line <= len(all_): raise No(f"`{shown(path)}` has {len(all_)} lines")
        at = re.search(rf"(?<!\w){re.escape(word or '')}(?!\w)", all_[line - 1]) if word else None
        if not at: raise No(f"`{shown(word or '')}` isn't in line {line} of `{shown(path)}`, which is: {shown(all_[line - 1].strip(), 160)}")
        return {"textDocument": {"uri": uri(f"{self.area.root}/{path}")}, "position": {"line": line - 1, "character": units(all_[line - 1][:at.start()])}}
    def told(self, places, most=60):
        out, seen, files = [], set(), {}
        for p in places if isinstance(places, list) else [places] if places else []:
            path, r = path_of(p.get("uri") or p.get("targetUri")), p.get("range") or p.get("targetSelectionRange") or {}; n = r.get("start", {}).get("line", 0) + 1
            if path is None or (path, n) in seen: continue
            seen.add((path, n))
            if not path.startswith(self.area.root + "/"): out.append(f"{shown(path)}:{n} (outside of your work area)"); continue
            short = path[len(self.area.root) + 1:]
            if self.area.why_not(short, changing=False): continue
            if short not in files:
                try: files[short] = lines_of(self.area.read(short, 4_000_000)[0].decode("utf-8", "replace"))
                except (OSError, No): files[short] = []
            out.append(f"{shown(short)}:{n}: {shown(files[short][n - 1].strip(), 200) if n <= len(files[short]) else ''}")
        return "\n".join(out[:most] + ([f"and {len(out) - most} more"] if len(out) > most else []))

    def problems(self, paths, seconds=20, only=2):
        out, unsure = [], []
        for path in paths[:20]:
            def how(s, p):
                found = s.problems(p, seconds)
                if found is None: unsure.append(p); return
                for d in sorted(found, key=lambda d: d["range"]["start"]["line"])[:50]:
                    if d.get("severity", 1) <= only: out.append(f"{shown(p)}:{d['range']['start']['line'] + 1}: {SEVERITY.get(d.get('severity', 1), 'error')}: {shown(' '.join(str(d.get('message', '')).split()), 400)}")
            self.with_(path, how)
        return out, unsure
    def where(self, what, path, line, word):
        method = {"definition": "textDocument/definition", "references": "textDocument/references"}[what]
        return self.with_(path, lambda s, p: self.told(s.ask(method, {**self.place(s, p, line, word), **({"context": {"includeDeclaration": True}} if what == "references" else {})})))
    def about(self, path, line, word):
        def how(s, p):
            c = s.ask("textDocument/hover", self.place(s, p, line, word)).get("contents"); one = lambda x: x if isinstance(x, str) else str((x or {}).get("value", "")); return "\n".join(map(one, c)) if isinstance(c, list) else one(c)
        return self.with_(path, how)[:4000]
    def outline(self, path):
        kinds = {2: "module", 5: "class", 6: "method", 7: "property", 8: "field", 9: "constructor", 10: "enum", 11: "interface", 12: "function", 13: "variable", 14: "constant", 22: "member", 23: "struct", 26: "type"}; out = []
        def walk(all_, deep):
            for x in all_:
                r = x.get("selectionRange") or x.get("range") or x.get("location", {}).get("range", {}); out.append(f"{r.get('start', {}).get('line', 0) + 1}: {'  ' * deep}{kinds.get(x.get('kind'), 'symbol')} {shown(x.get('name', ''), 120)}")
                if deep < 3: walk(x.get("children") or [], deep + 1)
        def how(s, p): s.look(p); walk(s.ask("textDocument/documentSymbol", {"textDocument": {"uri": uri(f"{self.area.root}/{p}")}}) or [], 0)
        self.with_(path, how); return "\n".join(out[:200])

    def rename(self, path, line, word, to):
        """What would change, line by line. Nothing is changed here: whoever asked does that, with the harness's own tools and so past its walls."""
        if not re.fullmatch(r"[^\W\d][\w$-]{0,200}[!?]?", to or ""): raise No(f"`{shown(to or '')}` is no name")
        e = self.with_(path, lambda s, p: s.ask("textDocument/rename", {**self.place(s, p, line, word), "newName": to})); files = {}
        for d in e.get("documentChanges") or [{"textDocument": {"uri": u}, "edits": x} for u, x in (e.get("changes") or {}).items()]:
            if "kind" in d: raise No("that would rename or delete whole files too, which this doesn't do")
            path = path_of(d["textDocument"]["uri"])
            if path is None or not path.startswith(self.area.root + "/"): raise No("that would change files outside of your work area, so nothing is changed")
            files.setdefault(path[len(self.area.root) + 1:], []).extend(d["edits"])
        if not files: raise No("the language server would change nothing")
        rules, out = self.area.rules(), []
        for path, edits in sorted(files.items()):
            if why := self.area.why_not(path, rules): raise No(f"that would change `{shown(path)}` too, and {why}. So nothing is changed")
            all_, by = lines_of(self.area.read(path, 4_000_000)[0].decode("utf-8")), {}
            for x in edits:
                a, b = x["range"]["start"], x["range"]["end"]
                if a["line"] != b["line"] or "\n" in x["newText"] or a["line"] >= len(all_): raise No("that would change more than names, so nothing is changed")
                by.setdefault(a["line"], set()).add((a["character"], b["character"], x["newText"]))
            changes = []
            for n, es in sorted(by.items()):
                new, last = all_[n], None
                for a, b, t in sorted(es, reverse=True):
                    if last is not None and b > last or b > units(all_[n]) or a > b: raise No("the language server's changes don't fit the file, so nothing is changed")
                    new = cut(new, a)[0] + t + cut(new, b)[1]; last = a
                changes.append({"line": n + 1, "old": all_[n], "new": new})
            out.append({"path": path, "changes": changes})
        return out
