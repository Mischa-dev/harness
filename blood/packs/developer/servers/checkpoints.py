"""The work area as it was, again and again. Each checkpoint is all files that git wouldn't ignore, also those that a program
changed and that were never committed. They are kept in a repository of our own, beside the agent's and not in it: its history,
its branches and its index are never touched, and nothing it says about filters or line ends counts."""
import json, os, re, time
from safe import Area, Failed, No, git, leads_out, shown, unseen

MOST = 60


class Checkpoints:
    def __init__(self, folder, area): self.at, self.area = folder, area
    def git(self, *args, **more): return git(f"--git-dir={self.at}", f"--work-tree={self.area.root}", *args, folder=self.area.root, **more)
    def ready(self):
        if os.path.exists(self.at + "/HEAD"): return
        new = self.at + ".new"; git("init", "--quiet", "--bare", "--template=", new); os.makedirs(new + "/info", exist_ok=True)
        # Every byte as it is, whatever a `.gitattributes` in the work says. This file has the last word.
        open(new + "/info/attributes", "w").write("* -text -eol -ident -filter -working-tree-encoding\n"); os.rename(new, self.at)
    def tree(self):
        """What is there now, as git calls it."""
        self.ready(); lock = self.at + "/index.lock"
        # Whoever held this was killed. We are the only ones here.
        if os.path.exists(lock) and time.time() - os.stat(lock).st_mtime > 130: os.unlink(lock)
        _, secret = self.area.rules(); self.git("add", "--all", "--", ":(top)", *unseen(secret)); return self.git("write-tree").decode().strip()
    def all(self):
        """The newest last: number, tree, when, and what was about to happen."""
        if not os.path.exists(self.at + "/HEAD"): return []
        out = [l.split("\x1f") for l in git(f"--git-dir={self.at}", "for-each-ref", "--sort=refname", "--format=%(refname:short)%1f%(tree)%1f%(authordate:unix)%1f%(contents:subject)", "refs/kept/").decode("utf-8", "replace").splitlines()]
        return sorted(({"number": int(r.split("/")[-1]), "tree": t, "when": int(w), "about": a} for r, t, w, a in out), key=lambda c: c["number"])
    def make(self, about="", now=None):
        """One more, or the last one if nothing is different since."""
        tree = now or self.tree(); there = self.all()
        if there and there[-1]["tree"] == tree: return {**there[-1], "fresh": False}
        n = there[-1]["number"] + 1 if there else 1; about = shown(" ".join(str(about).split()), 120) or "no words"
        commit = self.git("commit-tree", tree, data=about.encode()).decode().strip(); self.git("update-ref", f"refs/kept/{n:08d}", commit, "0" * 40)
        for old in there[:max(0, len(there) + 1 - MOST)]: self.git("update-ref", "-d", f"refs/kept/{old['number']:08d}")
        if n % 40 == 0: self.git("prune", "--expire=1.hour.ago")
        return {"number": n, "tree": tree, "when": int(time.time()), "about": about, "fresh": True}
    def find(self, number):
        there = self.all()
        for c in there:
            if c["number"] == number: return c
        raise No(f"there is no checkpoint {number}." + (f" There are {there[0]['number']} to {there[-1]['number']}" if there else " There is none yet"))

    def changed(self, a, b):
        """What `b` has different from `a`: (path, what it is there, its name in git)."""
        raw = self.git("diff-tree", "-r", "-z", "--raw", "--no-renames", "--no-abbrev", a, b).split(b"\0"); out = []
        for i in range(0, len(raw) - 1, 2): _, mode, _, blob, kind = raw[i].decode().split(); out.append((os.fsdecode(raw[i + 1]), "gone" if kind == "D" else mode, blob))
        return out
    def compare(self, number, paths=()):
        c = self.find(number); now = self.tree(); list_ = self.changed(c["tree"], now)
        text = self.git("diff-tree", "-p", "--no-ext-diff", "--no-textconv", "--no-renames", c["tree"], now, "--", *[f":(top,literal){p}" for p in paths]).decode("utf-8", "replace")
        return list_, text
    def nested(self):
        """Repositories in the work. Git only notes that they are there."""
        return [os.fsdecode(l.split(b"\t", 1)[1]) for l in self.git("ls-files", "-s", "-z").split(b"\0") if l.startswith(b"160000 ")]

    def back(self, number, paths=()):
        """Makes the files what they were then. What is there now becomes a checkpoint first, so this can be taken back too."""
        c = self.find(number); now = self.make(f"before going back to {number}"); rules = self.area.rules(); done, left = [], []
        want = [[x for x in p.split("/") if x not in ("", ".")] for p in paths]; todo = [t for t in self.changed(now["tree"], c["tree"]) if not want or any(t[0].split("/")[:len(w)] == w for w in want)]
        # What goes, goes first: a file may stand where a folder has to be.
        for path, mode, blob in sorted(todo, key=lambda t: t[1] != "gone"):
            why = self.area.why_not(path, rules)
            if not why and "160000" == mode: why = "it is a repository of its own"
            if why: left.append(f"{shown(path)}: {why}"); continue
            try:
                if mode == "gone": self.area.drop(path)
                else:
                    data = self.git("cat-file", "blob", blob, most=1 << 30)
                    if mode == "120000":
                        if leads_out(path, os.fsdecode(data)): left.append(f"{shown(path)}: it is a link that leads out"); continue
                        self.area.put(path, b"", link=os.fsdecode(data))
                    else: self.area.put(path, data, mode == "100755")
                done.append(path)
            except (No, OSError) as e: left.append(f"{shown(path)}: {e if isinstance(e, No) else e.strerror}")
        return now["number"], done, left
