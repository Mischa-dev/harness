"""The one branch that goes to the one place the owner named, after a yes for exactly that commit.

It is brought into a repository of our own first, one that has no settings, hooks or helpers of anybody, and goes out from there. The key
is in a file of the owner's, or git uses the owner's own ssh. The agent sees neither."""
import os, re, subprocess, sys, urllib.parse
from safe import ENV, HERE, Failed, No, branch, git, shown

# What the other side says is somebody else's words, and nobody reads them before the agent does. So it only hears which of these it is.
OURS = (("(?i)authentication failed|could not read username|permission denied|error: 40[13]", "it doesn't take the key"), ("(?i)could not resolve|failed to connect|couldn't connect|unable to connect|connection (refused|timed out)|network is unreachable", "it can't be reached"),
        (r"(?i)repository '[^']*' not found|error: 404|does not (exist|appear to be a git repo)|repository not found", "there is no such repository there, or the key may not see it"), (r"\[rejected\]|stale info", "somebody else pushed to it meanwhile"), (r"\[remote rejected\]|hook declined", "it refused, by a rule of its own"))


class Remote:
    def __init__(self, folder, area, conf): self.at, self.said, self.area, self.conf = folder + "/out.git", folder + "/said", area, conf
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
        try: return git(f"--git-dir={self.at}", *[x for s in c for x in ("-c", s)], *args, env=env, ok=ok, seconds=seconds)
        except Failed as e:
            with open(os.open(self.said, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f: f.write(f"{e}\n")
            raise Failed(f"{next((w for r, w in OURS if re.search(r, str(e))), 'something went wrong')}. What it said is for your owner to read, in {self.said}") from None

    def bring(self, commit):
        if not os.path.exists(self.at + "/HEAD"): git("init", "--quiet", "--bare", "--template=", f"--object-format={'sha256' if len(commit) == 64 else 'sha1'}", self.at)
        ref = f"refs/going/{commit}"; carry(self.area, commit, self.at, git(f"--git-dir={self.at}", "for-each-ref", "--format=%(objectname)", "refs/sent/").decode().split()); git(f"--git-dir={self.at}", "update-ref", ref, commit); return ref

    def tips(self, *names):
        """The branches on the other side, or only these, with the commit that each is at."""
        try: out = self.line("ls-remote", "--refs", "--", self.conf["url"], *(f"refs/heads/{n}" for n in names or ["*"]), seconds=60).decode("utf-8", "replace")
        except Failed as e: raise No(f"{self.conf['name']} can't be asked: {e}") from None
        return {m[2]: m[1] for m in re.finditer(r"(?m)^([0-9a-f]{40,64})\trefs/heads/(.+)$", out)}
    def there(self, name): return self.tips(name).get(name)

    def has(self, now):
        """What the other side has already, as commits that are here too. What the owner has and never pushed isn't among them."""
        tips, into = self.tips(), self.conf.get("into", "main"); some = set(tips.values())
        have = {l.split()[0] for l in self.mine("cat-file", "--batch-check", data="".join(s + "\n" for s in some).encode()).decode().splitlines() if " commit " in l} if some else set()
        if into in tips and tips[into] not in have:
            # Others went on there. Where ours leaves theirs is only seen with both at hand.
            ref = self.bring(now); to = f"refs/there/{into}"
            try: self.line("fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules", "--no-auto-maintenance", "--", self.conf["url"], f"+refs/heads/{into}:{to}")
            except Failed as e: raise No(f"{self.conf['name']} can't be asked: {e}") from None
            else: have |= set(git(f"--git-dir={self.at}", "merge-base", "--all", now, to, ok=(0, 1)).decode().split())
            finally: git(f"--git-dir={self.at}", "update-ref", "-d", ref)
        return have

    def meant(self, name, commit):
        """The commit that a branch is at, if it is the one that was named."""
        self.allowed(name); now = self.commit(name)
        if not re.fullmatch(r"[0-9a-f]{7,64}", str(commit or "")) or not now.startswith(commit): raise No(f"`{name}` is at {now[:12]} now. Name that commit, so that your owner says yes to exactly that")
        return now

    def preview(self, name, commit):
        """What would go out, for the owner to read. All of it is what the agent and others wrote, so it is told as such."""
        now = self.meant(name, commit); span = "".join(f"{x}\n" for x in [now, *("^" + h for h in self.has(now))]).encode()
        log = self.mine("log", "--no-show-signature", "-n", "30", "--format=%h %an: %s", "--stdin", data=span).decode("utf-8", "replace").splitlines(); count = int(self.mine("rev-list", "--count", "--stdin", data=span))
        # Of every commit, since what one of them brings and a later one takes away goes out too.
        files, all_ = self.mine("log", "--no-show-signature", "--format=", "-z", "-c", "--name-status", "--no-renames", "--stdin", data=span).split(b"\0"), {}
        for how, path in zip(files[::2], files[1::2]): all_[path] = "".join(dict.fromkeys(how.decode().strip() + all_.get(path, "")))
        names = [f"{how} {shown(path.decode('utf-8', 'surrogateescape'), 120)}" for path, how in sorted(all_.items())]
        return {"branch": name, "commit": now, "to": public(self.conf["url"]), "commits": [shown(l, 160) for l in log], "more_commits": max(0, count - len(log)), "files": names[:40], "more_files": max(0, len(names) - 40)}

    def push(self, name, commit):
        now = self.meant(name, commit); before = self.there(name)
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
