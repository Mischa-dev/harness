#!/usr/bin/env python3
"""What a developer has beside files and programs: a language server, checkpoints, a push after a yes, and other coding programs as
workers. An MCP server with nothing but Python 3.11 and git.

    dev.py FOLDER      with `dev` in it. ../README.md says how it is set up, and what the lines are

A tool is only there if the owner set up what it needs."""
import json, os, re, sys, time
from safe import No, branch, git, shown
import mcp
from backends import Unknown
from walls import Area, parts_of


class Settings:
    """`dev`: what the owner allows. Its top, and then blocks that begin with `language`, `remote` or `coder`."""
    def __init__(self, path):
        self.path, self.agent, self.work, self.settings, self.harness, self.origin, self.checkpoints, self.tell, self.languages, self.remote, self.coders = path, "", "", "", "harness", "", True, True, [], None, {}; now = None
        home = os.path.dirname(os.path.dirname(os.path.dirname(path))); yes = {"yes": True, "no": False}
        for n, l in enumerate(open(path, encoding="utf-8"), 1):
            name, _, value = l.strip().partition(" "); value = value.strip()
            if not name or name.startswith("#"): continue
            try:
                if name == "language":
                    now = {"what": name, "name": re.fullmatch(r"[a-z0-9+-]{1,30}", value)[0], "files": [], "command": [], "see": [], "env": {}, "memory": 4096, "patience": 60, "settle": 0.6}; self.languages.append(now)
                elif name == "remote": now = self.remote = {"what": name, "name": re.fullmatch(r"[\w.-]{1,60}", value)[0], "url": "", "key": "", "into": "main", "never": [], "ssh": []}
                elif name == "coder":
                    who, kind = value.split(); assert kind in ("codex", "claude", "opencode", "pi") and re.fullmatch(r"[a-z0-9-]{1,30}", who)
                    now = self.coders[who] = {"what": name, "name": who, "kind": kind, "program": kind, "model": "", "route": "", "path": "", "see": [], "env": {}, "requests": 60, "seconds": 1800, "memory": 4096, "output": 50, "at_once": 1, "broker": home + "/broker.sock"}
                elif now is None:
                    if name in ("checkpoints", "tell"): setattr(self, name, yes[value])
                    elif name in ("agent", "work", "settings", "harness", "origin"): setattr(self, name, value)
                    else: raise ValueError
                elif name in ("seconds", "memory", "requests", "output", "at_once", "patience") and name in now: now[name] = int(value); assert 0 < now[name] <= 1 << 20
                elif name == "settle" and name in now: now[name] = float(value)
                elif name in ("files", "ssh", "never") and name in now: now[name] += value.split()
                elif name == "command" and name in now: now[name] = json.loads(value); assert now[name] and all(isinstance(x, str) for x in now[name])
                elif name == "see" and name in now: assert os.path.isabs(value); now[name].append(value)
                elif name == "env" and name in now: k, _, v = value.partition("="); assert re.fullmatch(r"[A-Za-z_]\w*", k); now["env"][k] = v
                elif name in ("url", "key", "into", "program", "model", "route", "path") and name in now: now[name] = value; assert not value.startswith("-")
                else: raise ValueError
            except (ValueError, KeyError, AssertionError, TypeError): raise No(f"line {n} of {path} makes no sense: {shown(l.strip())}") from None
        if self.remote: self.remote["never"] = list(dict.fromkeys([self.remote["into"], "main", "master", *self.remote["never"]]))
        for c in self.coders.values():
            if not c["model"] or not c["route"]: raise No(f"the coder `{c['name']}` needs the lines `model` and `route`")


CODE = "Ask the language server about code: {}. `problems` needs only paths. `definition`, `references`, `about` (its type and words) and `rename` need the line and the `word` in it. `rename` only shows what would change."
DO = ["problems", "definition", "references", "about", "outline", "rename"]


def tools(s):
    out = []
    if s.languages: out.append(mcp.tool("code", CODE.format(", ".join(l["name"] for l in s.languages)), {"do": (DO, ""), "path": ("string", ""), "line?": ("integer", ""), "word?": ("string", ""), "to?": ("string", "the new name"), "paths?": ("strings", "more files, for problems")}))
    if s.checkpoints: out += [
        mcp.tool("checkpoint", "Checkpoints of all files, also of what programs changed. One is made by itself at the start of each turn. Without `do` it lists them. `compare` shows what changed since one.", {"do?": (["list", "make", "compare"], ""), "number?": ("integer", ""), "about?": ("string", "what you are about to do"), "paths?": ("strings", "")}),
        mcp.tool("back", "Make files what they were at a checkpoint: all, or only `paths`. How it is now becomes a checkpoint first.", {"number": ("integer", ""), "paths?": ("strings", "")})]
    if s.origin: out.append(mcp.tool("update", "Fetch your owner's own branches as `home/BRANCH`. It changes no file and no branch of yours.", {}))
    if s.remote: out += [
        mcp.tool("push", f"Push one branch to {s.remote['name']}, after your owner's yes to exactly this commit. Never {', '.join(s.remote['never'])}, and never by force.", {"branch": ("string", ""), "commit": ("string", "the commit it is at, at least 7 letters of it")}),
        mcp.tool("preview", "What a push would send: commits and files.", {"branch": ("string", ""), "commit": ("string", "")})]
    if s.coders: out += [
        mcp.tool("coder", f"Give a task to another coding program: {', '.join(s.coders)}. It works alone on a copy of your files and knows only what `task` says. It goes on by itself, and you are told when it is over.", {"name": ("string", ""), "task": ("string", ""), "wait?": ("integer", "seconds to wait for its end, at most 300")}),
        mcp.tool("work", "What a coder did or does. `diff` shows its changes, `stop` ends it. Without a number, all of them.", {"number?": ("integer", ""), "do?": (["look", "diff", "stop"], ""), "wait?": ("integer", ""), "paths?": ("strings", "")}),
        mcp.tool("bring", "Bring files that a coder changed into your work area, after you read its diff.", {"number": ("integer", ""), "paths": ("strings", "files or folders, or `.` for all")})]
    return out


class Server:
    def __init__(self, folder):
        self.folder = folder; self.set = s = Settings(folder + "/dev"); self.area = Area(s.work, s.settings); self.code_ = self.coders_ = self.points = self.remote_ = None
        if s.languages: import lsp; self.code_ = lsp.Code(self.area, s.languages)
        if s.checkpoints: import checkpoints; self.points = checkpoints.Checkpoints(folder + "/checkpoints.git", self.area)
        if s.remote: import remote; self.remote_ = remote.Remote(folder, self.area, s.remote)
        if s.coders: import coders; self.coders_ = coders.Coders(folder + "/coders", self.area, s.coders, s)

    def code(self, a):
        do, path = a["do"], a.get("path") or ""
        if do == "problems":
            paths = [p for p in [path, *(a.get("paths") or [])] if p]; found, unsure = self.code_.problems(paths)
            return "\n".join([*(found or ([] if unsure else [f"No problems in {', '.join(map(shown, paths))}."])), *([f"It didn't say in time about {', '.join(map(shown, unsure))}. That isn't the same as no problems."] if unsure else [])])
        if do == "outline": return self.code_.outline(path) or "It names nothing in there."
        line, word = a.get("line"), a.get("word")
        if do == "about": return self.code_.about(path, line, word) or "It knows nothing about that."
        if do == "rename":
            files = self.code_.rename(path, line, word, a.get("to")); return json.dumps({"files": files})
        return self.code_.where(do, path, line, word) or "It finds nothing."

    def checkpoint(self, a):
        do, k = a.get("do") or "list", self.points; when = lambda t: time.strftime("%d %b %H:%M", time.localtime(t))
        if do == "make": c = k.make(a.get("about", "")); nested = k.nested() if c["fresh"] else []; return f"Checkpoint {c['number']}" + ("" if c["fresh"] else ", from before: nothing changed since") + "." + (f" Not in it, since they are repositories of their own: {', '.join(map(shown, nested[:10]))}." if nested else "")
        if do == "compare":
            if a.get("number") is None: raise No("say which `number`")
            files, text = k.compare(a["number"], a.get("paths") or []); return "\n".join([f"{len(files)} files are different from checkpoint {a['number']}.", *[f"{'gone' if m == 'gone' else 'different'}: {shown(p)}" for p, m, _ in files[:60]], text[:60_000]]) if files else f"Nothing is different from checkpoint {a['number']}."
        return "\n".join(f"{c['number']}: {when(c['when'])}, before: {c['about']}" for c in k.all()[-30:]) or "There are no checkpoints yet."
    def back(self, a):
        before, done, left = self.points.back(a["number"], a.get("paths") or [])
        return (f"{len(done)} files are what they were at checkpoint {a['number']}" + (": " + ", ".join(map(shown, done[:40])) if done else "") + f". How it was just now is checkpoint {before}.") + ("\n\nLEFT AS THEY ARE:\n" + "\n".join(left[:40]) if left else "")

    def update(self, a):
        top = self.area.root; there = git(f"--git-dir={self.set.origin}", "rev-parse", "--path-format=absolute", "--git-common-dir", folder=os.path.dirname(top)).decode().rstrip("\n"); look = lambda: dict(l.split(" ")[::-1] for l in git(f"--git-dir={top}/.git", "for-each-ref", "--format=%(objectname) %(refname:short)", "refs/remotes/home/").decode().splitlines())
        was = look(); git(f"--git-dir={top}/.git", "-c", "protocol.file.allow=always", "fetch", "--quiet", "--no-tags", "--prune", "--no-write-fetch-head", "--no-recurse-submodules", "--no-auto-maintenance", "--", there, "+refs/heads/*:refs/remotes/home/*", inside=[(top + "/.git", True), (there, False)], folder=top, seconds=300); now = look()
        news = [f"{n}: {was.get(n, 'new')[:12]} → {now.get(n, 'gone')[:12]}" for n in sorted(was.keys() | now.keys()) if was.get(n) != now.get(n)]; return "Your owner's branches:\n" + "\n".join(map(shown, news)) if news else "Nothing is new."

    def push(self, a): return self.remote_.push(a.get("branch"), a.get("commit"))
    def preview(self, a): return json.dumps(self.remote_.preview(a.get("branch"), a.get("commit")))

    def coder(self, a): return self.coders_.start(a.get("name"), a.get("task"), max(0, min(300, a.get("wait") or 0)))
    def work(self, a):
        k = self.coders_
        if a.get("number") is None:
            import jobs; return "\n".join(jobs.summary(j) for j in k.jobs.all()[-20:]) or "No coder did anything yet."
        j = k.jobs.find(a["number"]); do = a.get("do") or "look"
        if do == "diff": return k.diff(j, a.get("paths") or [])
        return k.told(k.jobs.stop(j) if do == "stop" else k.jobs.wait(j, max(0, min(300, a.get("wait") or 0))))
    def bring(self, a):
        import jobs; words, some = jobs.bring(self.coders_.jobs.find(a["number"]), self.area, a.get("paths") or [])
        return words if some else (_ for _ in ()).throw(No(words))

    def use(self, name, a):
        try:
            if name not in {t["name"] for t in tools(self.set)}: raise No("there is no such tool")
            return mcp.text(getattr(self, name)(a))
        except No as e: return mcp.text(str(e)[:1].upper() + str(e)[1:] + ".", True)
        except Unknown as e: return mcp.text(f"Nobody can say: {e}.", True)
        except (KeyError, TypeError, AttributeError) as e:
            if isinstance(e, KeyError) and e.args[0] in ("do", "number"): return mcp.text(f"`{e.args[0]}` is missing.", True)
            import traceback; traceback.print_exc(); return mcp.text(f"This pack has a mistake in it, or was given something odd ({type(e).__name__}). Nothing more is known.", True)
        except OSError as e: return mcp.text(f"It didn't work: {e.strerror}.", True)
    def close(self):
        if self.code_: self.code_.close()


def main(folder):
    try: s = Server(folder)
    except (No, OSError) as e: sys.exit(f"{e}")
    try:
        for line in sys.stdin.buffer:
            try: m = json.loads(line)
            except ValueError: continue
            if (r := mcp.answer(m, "dev", tools(s.set), s.use)) is not None: mcp.say(r)
    finally: s.close()

if __name__ == "__main__": main(os.path.realpath(sys.argv[1]))
