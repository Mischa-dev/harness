#!/usr/bin/env python3
"""Gives one of your agents what a developer needs, and takes it away again. You run this yourself, never an agent.

    setup.py worktree AGENT REPO [--branch NAME] [--at FOLDER]   a copy of your repository, with a branch of its own
    setup.py bring AGENT [BRANCH]                 its branch into your repository, as AGENT/BRANCH. Your files stay as they are
    setup.py code AGENT [LANGUAGE] [--program P]  language servers: those it finds here, or the one you name
    setup.py check AGENT --tests COMMAND [--old-tests PATHS]     its work only counts when these hold, also as they were before
    setup.py remote AGENT URL [--key FILE]        where it may push a branch, after your yes each time
    setup.py forge AGENT KIND URL PROJECT --key FILE             merge requests on a gitlab or a gitea (also forgejo)
    setup.py coder AGENT NAME KIND --model M --route R           codex, claude, opencode or pi as a worker
    setup.py plan AGENT                           a message that begins with `plan:` gets a plan, and nothing is changed before you say `go`
    setup.py rules AGENT                          the rules in AGENTS.md, CLAUDE.md and the like, also of folders below, are seen before a change there
    setup.py off AGENT WHAT                       takes away `code`, `check`, `remote`, `forge`, `plan`, `rules`, `checkpoints`, or a coder by its name
    setup.py remove AGENT [--erase]               takes away all that it put here. With work you don't have yet, only with --erase

It writes into the home of your harness (~/.harness, or HARNESS_HOME), and shows what. README.md has the lines you can add with --line."""
import argparse, http.client, json, os, re, shutil, sys, urllib.parse, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__)); sys.dont_write_bytecode = True; sys.path.insert(0, HERE + "/servers")
import safe
from safe import Failed, No, branch, git, shown
from install import Pack, put, read
from walls import Area
import dev, lsp, remote
MAY = {"code": "read", "checkpoint": "read", "back": "act", "update": "act", "push": "ask", "preview": "read", "coder": "ask", "work": "read", "bring": "act"}
CHECK = os.path.dirname(os.path.dirname(HERE)) + "/checks/coding/.coding.py"


def folder(): own = re.search(r"(?m)^files (.+)$", read(pack.settings)); return os.path.join(f"{pack.home}/agents/{a.agent}", own[1].strip() if own else "files")
def blocks(): t = read(pack.at + "/dev"); top, *rest = re.split(r"(?m)^(?=(?:language|remote|coder) )", t); return top, {" ".join(b.split()[:2]): b for b in rest}
def value(name): m = re.search(rf"(?m)^{name} (.+)$", blocks()[0]); return m[1] if m else ""

def save(all_=None, **top):
    """Writes the file for the server, gives the agent what goes with it, and has the harness look at the server's tools."""
    was, there = blocks(); all_ = there if all_ is None else all_; have = {"agent": a.agent, "work": folder(), "settings": pack.settings, "harness": shutil.which(a.harness) or a.harness, "origin": value("origin"), "checkpoints": value("checkpoints") or "yes", "tell": value("tell") or "yes", **top}
    old = read(pack.at + "/dev"); put(pack.at + "/dev", "# What each line means: packs/developer/README.md\n" + "".join(f"{k} {v}\n" for k, v in have.items() if v) + "".join(all_.values())); pack.note("made", pack.at)
    try: s = dev.Settings(pack.at + "/dev")
    except No as e: put(pack.at + "/dev", old); raise SystemExit(f"{e}")
    skills = f"{pack.home}/agents/{a.agent}/skills"
    if not os.path.exists(skills + "/developer"):
        if not os.path.isdir(skills): pack.made(skills)
        pack.made(skills + "/developer"); shutil.copytree(HERE + "/skills/developer", skills + "/developer", ignore=shutil.ignore_patterns("__pycache__")); print("  the skill", skills + "/developer")
    pack.lines("run /skills/developer/test", *[f"run {r}" for r in a.run])
    # Everything these say comes from the work area, and from programs that had no network. A coder's words are a model's, and are read as such.
    pack.server("dev", HERE + "/servers/dev.py", MAY, trusted=("code", "checkpoint", "back", "update", "push", "preview"), idle=600, seconds=600, env={k: os.environ[k] for k in ("SSH_AUTH_SOCK", "HTTPS_PROXY", "https_proxy", "SSL_CERT_FILE", "LD_LIBRARY_PATH") if os.environ.get(k)} | {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": os.path.expanduser("~"), "HARNESS_HOME": pack.home})
    pack.part(HERE + "/parts/developer.js", has=",".join([*(["checkpoints"] if s.checkpoints else []), *(["code"] if s.languages else [])]) or "nothing", **({} if pack.called == "dev" else {"server": pack.called})); print(f"  {pack.at}/dev"); return s


def plan():
    called = next((x["name"] for x in pack.all()["servers"] if pack.is_mine(x) and x["name"] in ("dev", f"dev-{a.agent}")), "dev")
    # `code` and the preview of a push only look, and a checkpoint changes nothing that the agent works on.
    pack.part(HERE + "/parts/plan-first.js", also=", ".join(f"{called}__{t}" for t in ("code", "checkpoint", "preview")))
    print(f"\nBegin a message to {a.agent} with `plan:`, and nothing is changed before you say `go`.\nNow: harness restart")

def rules(): pack.part(HERE + "/parts/project-rules.js"); print("\nNow: harness restart")

# A copy of its own

def worktree():
    repo = os.path.realpath(one("the folder of your repository")); home = pack.home + "/"
    try: there = git("rev-parse", "--path-format=absolute", "--git-common-dir", folder=repo).decode().rstrip("\n")
    except (No, NotADirectoryError, FileNotFoundError): raise SystemExit(f"{repo} isn't a git repository.")
    name = branch(a.branch or f"{a.agent}/work"); to = os.path.abspath(a.at) if a.at else folder()
    if a.at and re.search(r"(?m)^files ", read(pack.settings)): raise SystemExit(f"{a.agent} has a line `files` in {pack.settings} already. Change that one, or leave out --at.")
    if a.at and (os.path.realpath(to) + "/").startswith(home): raise SystemExit("It can't lie in the home of the harness. Leave out --at, and it goes where it belongs.")
    if os.path.lexists(to) and (os.path.islink(to) or not os.path.isdir(to) or os.listdir(to)): raise SystemExit(f"{to} isn't empty, and nothing is written over here. If that is a repository already, it can be used as it is.")
    head = git("rev-parse", "--verify", "HEAD^{commit}", folder=repo).decode().strip(); new = to + ".new"
    if os.path.lexists(new): raise SystemExit(f"{new} is left from a time that this was interrupted. Look at it and delete it.")
    was = os.path.isdir(to)
    try:
        # Not `git worktree`: that one writes into your repository, and git's walls need a repository of its own. No links between the
        # files of both, no hooks, no filters and no submodules.
        git("-c", "protocol.file.allow=always", "clone", "--quiet", "--no-hardlinks", "--no-checkout", "--no-tags", "--template=", "--origin", "home", "--no-recurse-submodules", "--", there, new, seconds=600)
        git("-C", new, "checkout", "--quiet", "--no-track", "-b", name, head, seconds=600)
        # What the pack `delegation` writes there is no work of the agent's, and isn't in the way when this goes again.
        os.makedirs(new + "/.git/info", exist_ok=True)
        with open(new + "/.git/info/exclude", "a") as f: f.write("/.children.json\n")
    except No as e: shutil.rmtree(new, ignore_errors=True); raise SystemExit(f"It couldn't be copied, and nothing is changed. {e}")
    if was: os.rmdir(to)
    os.rename(new, to); pack.note("made", to); state = pack.state(); state["agents"][a.agent]["was"] = was; pack.keep(state)
    if a.at: pack.lines(f"files {to}")
    print(f"  {to}, a copy of {repo} at {head[:12]}, on the branch {name}"); left = git("-C", new if not os.path.exists(to) else to, "ls-files", "-s").decode("utf-8", "replace")
    if any(l.startswith("160000 ") for l in left.splitlines()): print("  Its submodules are empty folders there. Nothing was fetched for them.")
    if os.path.exists(to + "/.gitattributes") and "filter=lfs" in read(to + "/.gitattributes"): print("  Files of git-lfs are only pointers there.")
    pack.lines("git yes"); save(origin=there); print(f"\n{a.agent} works in that copy. Your checkout isn't in its reach. When it is done: setup.py bring {a.agent}\nNow: harness restart")

def branches(): return dict(l.split(" ")[::-1] for l in remote.theirs(Area(folder()), "for-each-ref", "--format=%(objectname) %(refname:lstrip=2)", "refs/heads/").decode().splitlines())
def lacking(origin):
    """The branches whose commits you don't have, and whether something isn't committed."""
    if not os.path.isdir(folder() + "/.git"): return [], False
    out = []
    for name, commit in branches().items():
        try: found = git(f"--git-dir={origin}", "for-each-ref", "--contains", commit, "--count=1").strip()
        except Failed: found = b""
        if not found: out.append(name)
    top = Area(folder()).root; status = git(f"--git-dir={top}/.git", f"--work-tree={top}", "status", "--porcelain", "--ignore-submodules=all", folder=top, inside=[(top, False)]).strip(); return out, bool(status)

def bring():
    origin = value("origin") or stop(f"{a.agent} has no copy that was made here."); area = Area(folder()); all_ = branches(); name = a.more[0] if a.more else remote.theirs(area, "symbolic-ref", "--short", "HEAD").decode().strip()
    if name not in all_: raise SystemExit(f"There is no branch `{shown(name)}`. There are {', '.join(map(shown, all_))}")
    to = branch(name if name.startswith(a.agent + "/") else f"{a.agent}/{name}"); commit = all_[name]; ref = f"refs/heads/{to}"; now = git(f"--git-dir={origin}", "rev-parse", "--verify", "--quiet", ref, ok=(0, 1)).decode().strip()
    if any(l == f"branch {ref}" for l in git(f"--git-dir={origin}", "worktree", "list", "--porcelain").decode("utf-8", "replace").splitlines()): raise SystemExit(f"You have `{to}` checked out. Switch to another branch first, so that nothing changes under your files.")
    remote.carry(area, commit, origin, [l for l in git(f"--git-dir={origin}", "for-each-ref", "--format=%(objectname)", "refs/heads/").decode().split()])
    if now and git(f"--git-dir={origin}", "merge-base", now, commit, ok=(0, 1)).decode().strip() != now: raise SystemExit(f"Your `{to}` has commits that {a.agent}'s doesn't have. Rename or delete yours first.")
    git(f"--git-dir={origin}", "update-ref", "-m", "from " + a.agent, ref, commit, now or "0" * len(commit)); print(f"`{to}` is at {commit[:12]} in {origin} now.\n    git log HEAD..{to}\n    git diff HEAD...{to}")
    top = area.root
    if git(f"--git-dir={top}/.git", f"--work-tree={top}", "status", "--porcelain", "--ignore-submodules=all", folder=top, inside=[(top, False)]).strip(): print(f"{a.agent} has changes that aren't committed. Those aren't in it.")


# Language servers

def sees(program):
    """The folders a program needs that aren't the system's: its own, that of the package it is a link into, and that of what it is run with."""
    out, todo, home = [], [program], os.path.realpath(os.path.expanduser("~"))
    def add(p):
        if any((p + "/").startswith(s + "/") for s in [*safe.box.SYSTEM, *out]): return
        if (home + "/").startswith(p + "/") or p == "/" or os.path.dirname(p) == home and os.path.basename(p) in (".local", ".config", ".ssh", ".cargo"): return
        out.append(p)
    while todo:
        p = todo.pop(); d = os.path.dirname(p); add(d); real = os.path.realpath(p); d = os.path.dirname(real)
        if "/node_modules/" in real: add(real[:real.index("/node_modules/") + 13])
        else: add(d); add(os.path.dirname(d)) if os.path.basename(d) == "bin" else None
        with open(real, "rb") as f: first = f.readline(300)
        if first.startswith(b"#!"):
            by = first[2:].decode("utf-8", "replace").split(); by = shutil.which(by[1]) if by and os.path.basename(by[0]) == "env" and len(by) > 1 else by[0] if by else None
            if by and os.path.exists(by) and by != p: todo.append(by)
    return [p for p in out if not any(p != q and (p + "/").startswith(q + "/") for q in out)]

def code():
    _, all_ = blocks(); wanted = a.more[:1]; n = 0
    if wanted and wanted[0] not in lsp.KNOWN and not (a.program and a.files): raise SystemExit(f"`{wanted[0]}` isn't known here. Name its server with --program, and with --files the ends of its files.")
    for name in wanted or lsp.KNOWN:
        programs, more, files = lsp.KNOWN.get(name, ([], {}, "")); p = a.program if wanted and a.program else next((x for x in programs if shutil.which(x)), None)
        path = p and shutil.which(p)
        if not path:
            if wanted: raise SystemExit(f"There is no {a.program or ' or '.join(programs)} here. Install one, or name it with --program.")
            continue
        path = os.path.abspath(path); args = [x for x in a.arg] or more.get(os.path.basename(p), []); n += 1
        all_[f"language {name}"] = f"language {name}\n  files {' '.join(a.files.split()) if a.files else files}\n  command {json.dumps([path, *args])}\n" + "".join(f"  see {s}\n" for s in sees(path)) + "".join(f"  {l}\n" for l in a.line); print(f"  {name}: {path}")
    if not n: raise SystemExit("There is no language server on this machine that is known here: " + ", ".join(x for v in lsp.KNOWN.values() for x in v[0]))
    save(all_); print("\nNow: harness restart")


# The rest

def check():
    if not a.tests: raise SystemExit("Name what has to hold: --tests \"python3 -m unittest\"")
    to = f"{pack.home}/agents/{a.agent}/checks"; line = json.dumps(["python3", ".coding.py", *[x for t in a.tests for x in ("--tests", t)], *[x for t in a.old_tests for x in ("--old-tests", t)]])
    if os.path.exists(to + "/developer"): raise SystemExit(f"{to}/developer is there already. First: setup.py off {a.agent} check")
    if not os.path.isdir(to): pack.made(to)
    os.makedirs(to + "/developer"); pack.made(to + "/developer"); shutil.copy2(CHECK, to + "/developer/.coding.py"); print(f"  {to}/developer")
    pack.lines(f"must developer with before run {line}"); print("\nNow: harness restart")

def remote_():
    url = one("the address of the repository"); _, all_ = blocks()
    if remote.public(url) != url: raise SystemExit("There is a key or a name in that address. Leave it out, and put the key into a file for --key.")
    if not re.match(r"(https://|ssh://|[\w.-]+@[\w.-]+:|file://|/|http://(localhost|127\.0\.0\.1)[:/])", url): raise SystemExit("That isn't an address over https or ssh.")
    key = ""
    if a.key:
        path = os.path.abspath(a.key)
        if not read(path).strip(): raise SystemExit(f"There is no key in {path}.")
        if os.stat(path).st_mode & 0o077: raise SystemExit(f"Others can read {path}. First: chmod 600 {path}")
        key = f"  key {path}\n"
    name = a.name or re.sub(r"[^\w.-]", "", re.split(r"[/:]", re.sub(r"^\w+://", "", url))[0].rsplit("@")[-1]) or "remote"
    all_ = {k: v for k, v in all_.items() if not k.startswith("remote ")}; all_["remote " + name] = f"remote {name}\n  url {url}\n{key}" + "".join(f"  {l}\n" for l in a.line); s = save(all_)
    try: at = remote.Remote(pack.at, Area(folder()), s.remote).there(s.remote["into"]); print(f"  it answers. Its `{s.remote['into']}` is " + (f"at {at[:12]}" if at else "not there"))
    except No as e: print(f"\nIT CAN'T BE USED YET: {e}")
    print(f"\n{a.agent} can push a branch there, and you are asked each time. Never {', '.join(s.remote['never'])}.\nNow: harness restart")

class Stay(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_): return None      # A key goes to the host you named and to no other.
asks = urllib.request.build_opener(Stay)
def forge():
    if len(a.more) != 3 or a.more[0] not in ("gitlab", "gitea") or not a.key: raise SystemExit("setup.py forge AGENT gitlab URL group/project --key FILE, or gitea in the place of gitlab")
    kind, url, repo = a.more; m = re.fullmatch(r"((?:https://|http://(?=localhost[:/]|127\.0\.0\.1[:/]))[\w.-]+(?::\d+)?)((?:/[\w.-]+)*)/?", url + "/")
    if not m or not re.fullmatch(r"[\w.-]+(/[\w.-]+)+", repo): raise SystemExit("The address is like https://gitlab.example.com, and the project like group/project.")
    key = read(a.key).strip(); name = f"forge-{a.agent}"; broker = pack.home + "/broker.settings"
    if not key or "\n" in key: raise SystemExit(f"There is no key in {a.key}.")
    if re.search(rf"(?m)^route {name}$", read(broker)): raise SystemExit(f"There is one already. First: setup.py off {a.agent} forge")
    # Whether the key fits is seen now and not at the first merge request. GitLab says the project's number, too.
    at = f"{m[1]}{m[2]}/api/v4/projects/{urllib.parse.quote(repo, safe='')}" if kind == "gitlab" else f"{m[1]}{m[2]}/api/v1/repos/{repo}"
    try: r = asks.open(urllib.request.Request(at, headers={"PRIVATE-TOKEN": key} if kind == "gitlab" else {"Authorization": f"token {key}"}), timeout=30); id = json.loads(r.read(4_000_000))["id"]
    except (OSError, ValueError, KeyError, http.client.HTTPException) as e: raise SystemExit(f"{m[1]} doesn't show {repo} for this key: {e}. Nothing is changed.")
    pack.made(f"{pack.home}/keys/{name}"); put(f"{pack.home}/keys/{name}", key); route = f"\nroute {name}\nupstream {m[1]}\nkey_header {'PRIVATE-TOKEN:' if kind == 'gitlab' else 'Authorization: token'}\nkey_file keys/{name}\n"
    pack.change(broker, lambda: put(broker, read(broker) + route)); print(f"  route {name}, in {broker}, with the key in {pack.home}/keys/{name}")
    if not os.path.isdir(pack.at): pack.made(pack.at)
    mine = f"{pack.at}/{name}.js"; put(mine, read(HERE + "/parts/forge.js").replace("https://forge.invalid", m[1]).replace('"forge"', f'"{name}"').replace('"../../../sdk', '"../sdk'))
    pack.part(mine, kind=kind, repo=repo, id=id, into=a.into or "main", **({"below": m[2]} if m[2] else {})); print(f"\n{a.agent} can open merge requests in {repo}, and you are asked each time.\nNow: harness restart")

def unforge():
    """Its route and key go, whatever else was written into that file since."""
    name = f"forge-{a.agent}"; broker = pack.home + "/broker.settings"; t = read(broker); left = re.sub(rf"\nroute {name}\n(?:(?!route )[^\n]+\n)*", "", t)
    if left != t: pack.change(broker, lambda: put(broker, left))
    if os.path.exists(p := f"{pack.home}/keys/{name}"): os.unlink(p)

def coder():
    if len(a.more) != 2 or not a.model or not a.route: raise SystemExit("setup.py coder AGENT NAME KIND --model MODEL --route ROUTE, with KIND one of codex, claude, opencode, pi")
    name, kind = a.more; p = shutil.which(a.program or kind) or stop(f"There is no program `{a.program or kind}` here."); p = os.path.abspath(p); _, all_ = blocks()
    if not re.search(rf"(?m)^route {re.escape(a.route.split('/')[0])}$", read(pack.home + "/broker.settings")): raise SystemExit(f"There is no `route {a.route}` in {pack.home}/broker.settings.")
    r, _, path = a.route.partition("/"); all_["coder " + name] = f"coder {name} {kind}\n  program {p}\n  model {a.model}\n  route {r}\n" + (f"  path /{path}\n" if path else "") + "".join(f"  see {s}\n" for s in sees(p)) + "".join(f"  {l}\n" for l in a.line); s = save(all_)
    if not a.ask: pack.lines(f'allow {pack.called}__coder with {{"name":"{name}"}}')
    c = s.coders[name]; print(f"\n{a.agent} can give tasks to `{name}`: {c['requests']} requests to {c['model']} and {c['seconds']} seconds at most for each. What they cost isn't in {a.agent}'s own limits.\nNow: harness restart")

def off():
    what = one("what"); _, all_ = blocks()
    if what == "check":
        pack.unline(r"must developer .*"); shutil.rmtree(f"{pack.home}/agents/{a.agent}/checks/developer", ignore_errors=True); print("Now: harness restart"); return
    if what == "plan": pack.unpart("plan-first"); print("Now: harness restart"); return
    if what == "rules": pack.unpart("project-rules"); print("Now: harness restart"); return
    if what == "forge": unforge(); pack.unpart(f"forge-{a.agent}"); print("Now: harness restart"); return
    left = {k: v for k, v in all_.items() if not (what == "code" and k.startswith("language ") or what == "remote" and k.startswith("remote ") or k == "coder " + what or k == "language " + what)}
    if what == "checkpoints": save(checkpoints="no")
    elif left == all_: raise SystemExit(f"There is no `{what}`. There are {', '.join(all_) or 'none'}")
    else: pack.unline(rf'allow \S+__coder with {{"name":"{re.escape(what)}"}}'); save(left)
    print("Now: harness restart")

def remove():
    origin = value("origin"); made = origin and folder() in pack.mine()["made"]
    if made and not a.erase:
        names, dirty = lacking(origin)
        if names or dirty: raise SystemExit("Nothing is taken away, because you would lose work:\n" + "".join(f"  the branch {shown(n)} has commits that your repository doesn't have: setup.py bring {a.agent} {shown(n)}\n" for n in names) + (f"  there are changes in {folder()} that aren't committed\n" if dirty else "") + "With --erase it all goes.")
    if os.path.exists(pack.at + "/dev") and (s := dev.Settings(pack.at + "/dev")).coders:
        import coders; j = coders.Coders(pack.at + "/coders", Area(folder()), s.coders, s).jobs
        for x in j.all(): x.over() or j.stop(x)
    was, to = pack.mine().get("was"), folder(); unforge(); pack.remove()
    if made and was: os.makedirs(to, exist_ok=True)      # What couldn't be taken away is told at the end.
    print("\nNow: harness restart"); pack.failed()

def one(what): return a.more[0] if a.more else stop(f"Name {what}: setup.py {a.what} {a.agent} …")
def stop(why): raise SystemExit(why)


p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument("what", choices=["worktree", "bring", "code", "check", "remote", "forge", "coder", "plan", "rules", "off", "remove"]); p.add_argument("agent"); p.add_argument("more", nargs="*")
for o, h in (("branch", "the branch it starts on, AGENT/work unless given"), ("at", "another folder for the copy"), ("program", "the program, by name or path"), ("files", "the ends of its files, such as \"py pyi\""), ("key", "a file with a key for the remote"), ("name", "what the remote is called"), ("into", "the branch that merge requests go into, main unless given"), ("model", "the model that the coder may ask"), ("route", "its route in broker.settings, with the start of its path")): p.add_argument("--" + o, help=h)
for o, h in (("arg", "one more argument for a language server"), ("line", "one more line for this block, such as `memory 1000`"), ("run", "a program that the agent may run, such as cargo"), ("tests", "a command that has to end well"), ("old-tests", "tests that have to hold as they were too")): p.add_argument("--" + o, action="append", default=[], help=h)
p.add_argument("--ask", action="store_true", help="have you asked before each task"); p.add_argument("--erase", action="store_true"); p.add_argument("--harness", default="harness", help="where the program is")
if __name__ == "__main__":
    a = p.parse_args(); pack = Pack("developer", a.agent, a.harness)
    try: {"worktree": worktree, "bring": bring, "code": code, "check": check, "remote": remote_, "forge": forge, "coder": coder, "plan": plan, "rules": rules, "off": off, "remove": remove}[a.what]()
    except (KeyboardInterrupt, EOFError): raise SystemExit("\nStopped.")
    except No as e: raise SystemExit(f"It didn't work: {e}.")
