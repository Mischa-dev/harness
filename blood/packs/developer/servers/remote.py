"""The one branch that goes to the one place the owner named, after a yes for exactly that commit.

It is brought into a repository of our own first, one that has no settings, hooks or helpers of anybody, and goes out from there. The key
is in a file of the owner's, or git uses the owner's own ssh. The agent sees neither."""
import os, re, subprocess, sys, urllib.parse
from safe import ENV, HERE, Failed, No, branch, git, shown


class Remote:
    def __init__(self, folder, area, conf): self.at, self.area, self.conf = folder + "/out.git", area, conf
    def mine(self, *args, **more):
        """Git in the agent's repository, in the sandbox and without a network."""
        return theirs(self.area, *args, **more)
    def commit(self, name):
        try: return self.mine("rev-parse", "--verify", "--quiet", "--end-of-options", f"refs/heads/{branch(name)}^{{commit}}").decode().strip()
        except Failed: raise No(f"there is no branch `{shown(name)}`") from None
    def allowed(self, name):
        for p in self.conf.get("never", ["main", "master"]):
            if name == p: raise No(f"`{name}` is not for you to push. Start a branch of your own")
        return branch(name)

    def line(self, *args, ok=(0,), seconds=300):
        """Git that may use the network. What it may do there is in this line, and in the owner's own settings if there is no key of ours."""
        url = self.conf["url"]; c = ["protocol.allow=never", "protocol.https.allow=always", "protocol.ssh.allow=always", "http.followRedirects=false"]; env = {k: os.environ[k] for k in ("HTTPS_PROXY", "https_proxy", "SSL_CERT_FILE", "GIT_SSL_CAINFO", "LD_LIBRARY_PATH") if k in os.environ}
        if url.startswith("http://"): c.append("protocol.http.allow=always")
        if url.startswith(("file://", "/")): c.append("protocol.file.allow=always")
        if self.conf.get("key"): c += ["credential.helper=", f"credential.helper=!{quoted(sys.executable)} -I {quoted(HERE + '/key.py')} {quoted(self.conf['key'])} {quoted(url)}"]
        else: env.update({"HOME": os.path.expanduser("~"), "PATH": os.environ.get("PATH", ENV["PATH"]), **{k: os.environ[k] for k in ("SSH_AUTH_SOCK",) if k in os.environ}})
        env["GIT_SSH_COMMAND"] = "ssh -o BatchMode=yes -o ClearAllForwardings=yes -o ForwardAgent=no" + "".join(" " + quoted(x) for x in self.conf.get("ssh", [])); env["GIT_SSH_VARIANT"] = "ssh"
        return git(f"--git-dir={self.at}", *[x for s in c for x in ("-c", s)], *args, env=env, ok=ok, seconds=seconds)

    def bring(self, commit):
        if not os.path.exists(self.at + "/HEAD"): git("init", "--quiet", "--bare", "--template=", f"--object-format={'sha256' if len(commit) == 64 else 'sha1'}", self.at)
        ref = f"refs/going/{commit}"; carry(self.area, commit, self.at, git(f"--git-dir={self.at}", "for-each-ref", "--format=%(objectname)", "refs/sent/").decode().split()); git(f"--git-dir={self.at}", "update-ref", ref, commit); return ref

    def there(self, name):
        """The commit that a branch is at on the other side, or nothing if there is no such branch."""
        try: out = self.line("ls-remote", "--refs", "--", self.conf["url"], f"refs/heads/{name}", seconds=60).decode()
        except Failed as e: raise No(f"{self.conf['name']} can't be asked: {str(e)[:300]}") from None
        for l in out.splitlines():
            sha, _, ref = l.partition("\t")
            if ref == f"refs/heads/{name}" and re.fullmatch(r"[0-9a-f]{40,64}", sha): return sha
        return None

    def preview(self, name, commit):
        """What would go out, for the owner to read. All of it is what the agent and others wrote, so it is told as such."""
        self.allowed(name); now = self.commit(name)
        if not re.fullmatch(r"[0-9a-f]{7,64}", str(commit or "")) or not now.startswith(commit): raise No(f"`{name}` is at {now[:12]} now. Name that commit, so that your owner says yes to exactly that")
        base = next((b for b in (f"refs/remotes/home/{self.conf.get('into', 'main')}", f"refs/heads/{self.conf.get('into', 'main')}") if self.mine("rev-parse", "--verify", "--quiet", b, ok=(0, 1)).strip()), None)
        span = [f"{base}..{now}"] if base else [now]
        log = self.mine("log", "--no-show-signature", "-n", "30", "--format=%h %an: %s", "--end-of-options", *span).decode("utf-8", "replace").splitlines(); count = int(self.mine("rev-list", "--count", "--end-of-options", *span))
        files = self.mine("diff-tree", "-r", "-z", "--name-status", "--no-renames", *([base, now] if base else ["--root", "--no-commit-id", now])).split(b"\0"); names = [f"{files[i].decode()} {shown(files[i + 1].decode('utf-8', 'surrogateescape'), 120)}" for i in range(0, len(files) - 1, 2)]
        return {"branch": name, "commit": now, "to": public(self.conf["url"]), "commits": [shown(l, 160) for l in log], "more_commits": max(0, count - len(log)), "files": names[:40], "more_files": max(0, len(names) - 40)}

    def push(self, name, commit):
        p = self.preview(name, commit); now = p["commit"]; before = self.there(name)
        if before == now: return f"`{name}` is at {now[:12]} on {self.conf['name']} already. Nothing was sent."
        ref = self.bring(now)
        # One branch by its full name on both sides. No force, no tags, no options for the other side, and only if it is still where we saw it.
        try: said = self.line("push", "--porcelain", "--no-follow-tags", "--no-signed", "--no-verify", "--no-thin", f"--force-with-lease=refs/heads/{name}:{before or ''}", "--", self.conf["url"], f"{ref}:refs/heads/{name}") if self.ahead(before, now) else None
        except No as e:
            try: after = self.there(name)
            except No: raise No(f"NOBODY KNOWS whether `{name}` went out: the connection broke, and {self.conf['name']} doesn't answer now. Look there before you try again") from None
            if after == now: return f"`{name}` is at {now[:12]} on {self.conf['name']} now, although the connection broke at the end."
            raise No(f"`{name}` didn't go out, and it is there as it was. {str(e)[:500]}") from None
        finally:
            try: git(f"--git-dir={self.at}", "update-ref", "-d", ref)
            except No: pass
        if said is None: raise No(f"`{name}` on {self.conf['name']} has commits that aren't in yours, and nobody forces a push here. Take another name, or let your owner bring them here")
        git(f"--git-dir={self.at}", "update-ref", f"refs/sent/{name}", now); return f"`{name}` is at {now[:12]} on {self.conf['name']} now."

    def ahead(self, before, now):
        if not before: return True
        try: self.mine("merge-base", "--is-ancestor", before, now); return True
        except Failed: return False


def theirs(area, *args, **more): return git(f"--git-dir={area.root}/.git", *args, folder=area.root, inside=[(area.root + "/.git", False)], **more)

def carry(area, commit, to, have=()):
    """The commit and all before it, out of the agent's repository into another. Only that: no tags, no branch, and nothing of its settings. Theirs is only
    read, and in the sandbox. A `git fetch` would have it say how it is read. What is in `have` on both sides isn't packed again."""
    known = [h for h in have if commit != h and ok(area, h)]; pack = theirs(area, "pack-objects", "--revs", "--stdout", "--quiet", "--delta-base-offset", data="".join(f"{x}\n" for x in [commit, *["^" + k for k in known]]).encode(), most=1 << 31, seconds=300)
    git(f"--git-dir={to}", *(["unpack-objects", "-q"] if len(pack) < 1_000_000 else ["index-pack", "--stdin", "--fix-thin"]), data=pack, seconds=300)
    # Whole, or it isn't used: everything that the commit needs is there now.
    git(f"--git-dir={to}", "rev-list", "--objects", "--quiet", commit, *(["--not", *known] if known else []), seconds=300)
def ok(area, commit):
    try: theirs(area, "cat-file", "-e", commit + "^{commit}"); return True
    except Failed: return False


def quoted(s): return "'" + s.replace("'", "'\\''") + "'"
def public(url):
    """An address without what may be a key in it."""
    u = urllib.parse.urlsplit(url); return url if not u.netloc or "@" not in u.netloc or u.scheme == "ssh" else urllib.parse.urlunsplit((u.scheme, u.netloc.rsplit("@", 1)[1], u.path, "", ""))
