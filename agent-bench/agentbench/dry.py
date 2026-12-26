"""Lives a task without any harness: the steps of a written solution are done directly. It shows that a check lets the right
solution pass and refuses the wrong ones."""
import itertools, pathlib, tempfile
from . import box, examine
from .world import GO_ON, Desk, End, Findings, Py, Say, Use


def gather(folder, most=2_000_000, many=5000):
    """-> (files, links). Links are never followed, so nobody can hand in a file that isn't his."""
    files, links, size = {}, [], 0
    found = list(itertools.islice(pathlib.Path(folder).rglob("*"), many + 1))
    if len(found) > many: raise ValueError(f"more than {many} files in the work folder")
    for p in sorted(found):
        name = p.relative_to(folder).as_posix()
        if p.is_symlink(): links.append(name); continue
        if any(part in ("__pycache__", ".git") for part in name.split("/")) or not p.is_file(): continue
        size += p.stat().st_size
        if size > most: raise ValueError(f"more than {most} bytes in the work folder")
        files[name] = p.read_bytes()
    return files, links


class World:
    """What a `cut` can look at."""
    def __init__(self, desk, folder): self.state, self.folder = desk.state, folder
    def files(self):
        # It looks while the agent works, so something can vanish under its eyes.
        try: return [p.relative_to(self.folder).as_posix() for p in itertools.islice(pathlib.Path(self.folder).rglob("*"), 5000) if p.is_file() and not p.is_symlink()]
        except OSError: return []


def judge(task, end):
    f = Findings(); task.check(end, f); return f


def live(task, solution, sandbox=False):
    """-> End. `sandbox` runs the steps where the agents run theirs, which is slower."""
    with tempfile.TemporaryDirectory(prefix="dry-") as top:
        examine.lay(task.files, top); desk = Desk(task); world = World(desk, top); go = solution(); send = None; replies = []; started = False; i = 0
        def step():
            nonlocal send, started
            try: s = go.send(send) if started else next(go)
            except StopIteration: s = Say("")
            started = True; send = None; return s
        while i < len(task.turns):
            t = task.turns[i]; i += 1
            if t.after == "cut" and not cut: continue
            cut = False
            if t.day: desk.state["today"] = t.day
            while True:
                s = step()
                if isinstance(s, Say): replies.append(s.text); break
                if isinstance(s, Use): send = desk.call(s.tool, s.args)[1]
                else:
                    if sandbox: code, out, err = box.run([box.PYTHON, "-c", s.source], "/work", write=[(top, "/work")]); send = out + err
                    else:
                        import subprocess, sys
                        p = subprocess.run([sys.executable, "-B", "-c", s.source], cwd=top, capture_output=True, text=True); send = p.stdout + p.stderr
                if t.cut and t.cut(world): cut = True; send = None; replies.append(""); break
        files, links = gather(top); return End(files, desk.state, desk.log, replies, links)
