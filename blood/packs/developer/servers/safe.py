"""Git, as this pack uses it: with your rights, and on a repository that may have been made by anybody. Nothing that the repository says
is ever run: no hooks, no filters, no monitor, no settings of its own that name a program. What works on the agent's repository
runs in the sandbox on top of that."""
import os, re, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__)); EXECUTION = os.path.join(os.path.dirname(os.path.dirname(HERE)), "execution")
if not os.path.isdir(EXECUTION + "/servers"): sys.exit(f"The pack `execution` has to lie beside this one, in {EXECUTION}.")
sys.path.insert(1, EXECUTION + "/servers"); sys.path.insert(2, EXECUTION)
import box
from walls import Area, No, leads_out, parts_of, shown

NEVER = ["core.hooksPath=/dev/null", "core.fsmonitor=false", "core.attributesFile=/dev/null", "core.excludesFile=/dev/null", "core.sshCommand=false", "core.pager=cat", "core.editor=false", "core.askPass=false", "commit.gpgSign=false", "gc.auto=0", "maintenance.auto=false", "protocol.ext.allow=never",
         "color.ui=false", "core.quotePath=false", "core.autocrlf=false", "diff.external=", "submodule.recurse=false", "fetch.recurseSubmodules=false", "push.recurseSubmodules=no", "advice.addEmbeddedRepo=false", "credential.helper=", "safe.directory=*", "uploadpack.packObjectsHook="]
ENV = {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": "/nonexistent", "LC_ALL": "C.UTF-8", "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_TERMINAL_PROMPT": "0", "GIT_OPTIONAL_LOCKS": "0", "GIT_NO_LAZY_FETCH": "1", "GIT_PAGER": "cat",
       "GIT_AUTHOR_NAME": "harness", "GIT_AUTHOR_EMAIL": "harness@localhost", "GIT_COMMITTER_NAME": "harness", "GIT_COMMITTER_EMAIL": "harness@localhost"}


class Failed(No):
    def __init__(self, why, code=1): super().__init__(why); self.code = code


def git(*args, data=None, folder="/", seconds=120, env={}, ok=(0,), most=40_000_000, inside=None):
    """Git with these arguments and nothing that anybody else wrote. `inside` is folders it runs with in the sandbox, as (path, whether it may change)."""
    line = ["git", *[x for s in NEVER for x in ("-c", s)], *args]; e = {**ENV, **env}
    if inside is not None:
        mounts = [x for path, writes in inside for x in ("--bind" if writes else "--ro-bind", path, path)]
        line = box.line(line, env={k: v for k, v in e.items() if k not in ("PATH", "HOME")}, mounts=mounts, folder=folder); e = {}
    try: r = subprocess.run(line, input=data, stdin=subprocess.DEVNULL if data is None else None, capture_output=True, cwd=folder if inside is None else "/", env=e, timeout=seconds)
    except FileNotFoundError: raise No("git isn't installed") from None
    except subprocess.TimeoutExpired: raise No(f"git took more than {seconds} seconds") from None
    if r.returncode not in ok: raise Failed(f"git says: {shown(r.stderr.decode('utf-8', 'replace').strip()[-600:], 600)}", r.returncode)
    if len(r.stdout) > most: raise No("git had too much to say")
    return r.stdout


def branch(name):
    """The name of a branch and nothing else: no option, no other kind of ref, no range."""
    name = str(name or "")
    if not re.fullmatch(r"[A-Za-z0-9_][\w./+-]{0,200}", name, re.A) or ".." in name or "//" in name or "/." in name or "@{" in name or name.endswith(("/", ".", ".lock")) or ".lock/" in name or name in ("HEAD", "FETCH_HEAD") or name.startswith("refs/"): raise No(f"`{shown(name, 80)}` isn't the name of a branch")
    return name


def unseen(secret):
    """What is secret, as something that git leaves out, by the same rules as hands/git.blood."""
    out = []
    for s in secret:
        p = re.sub(r"([\\*?\[])", r"\\\1", "/".join(s)); out += [f":(exclude,top,glob)**/{p}", f":(exclude,top,glob)**/{p}/**"]
        if s == [".env"]: out += [":(exclude,top,glob)**/.env.*", ":(exclude,top,glob)**/.env.*/**"]
    return out
