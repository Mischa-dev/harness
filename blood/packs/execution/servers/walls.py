"""The work area of an agent, and what its owner keeps from it. The programs of this pack run with your rights and not in the
harness's sandbox, so they ask here before they read or change a file for the agent. The rules are those of walls/policy.blood,
read from the agent's settings each time, so a change of yours counts at once.

No link is ever followed on the way to a file, whatever changes in between."""
import errno, os, re, stat

PROTECTED = [".github", "tests"]
SECRET = [".env", ".git", ".ssh", ".aws", ".config/gcloud", ".npmrc", ".pypirc", ".netrc"]
MOST_PIECES, DEPTH = 200_000, 100


class No(Exception):
    """Something isn't done, in words for whoever asked."""


def shown(name, most=300):
    """A name that can't pass for anything else, such as the start of a new line."""
    text = os.fsencode(name).decode("utf-8", "replace") if isinstance(name, str) else name.decode("utf-8", "replace")
    text = "".join(c if c.isprintable() else "?" for c in text)
    return text if len(text) <= most else text[:most] + "…"


def parts_of(path): return [p for p in path.split("/") if p not in ("", ".")]
def among(parts, wall): return parts[:len(wall)] == wall


class Area:
    def __init__(self, root, settings=None, least=()):
        self.root, self.settings, self.least = os.path.realpath(root), settings, list(least)

    def rules(self):
        """What is protected and what is secret, from the agent's settings as they are now."""
        guarded, secret = list(PROTECTED), list(SECRET)
        if self.settings:
            try: lines = open(self.settings, encoding="utf-8").read().splitlines()
            except OSError: raise No("the agent's settings can't be read, so nothing is done") from None
            for l in lines:
                name, _, value = l.strip().partition(" "); value = value.strip()
                if name == "protect": guarded.append(value)
                elif name == "unprotect": guarded = [g for g in guarded if g != value]
                elif name == "secret": secret.append(value)
        return [parts_of(g) for g in guarded], [parts_of(s) for s in secret + self.least]

    @staticmethod
    def is_secret(parts, secret):
        for wanted in secret:
            for at in range(len(parts)):
                if parts[at:at + len(wanted)] == wanted: return True
                if wanted == [".env"] and parts[at].startswith(".env."): return True
        return False

    def why_not(self, path, rules=None, changing=True):
        """Why this may not be read or changed, or nothing."""
        guarded, secret = rules or self.rules(); parts = parts_of(path)
        if not parts or ".." in parts or path.startswith("/") or "\0" in path: return "that isn't a path in the work area"
        if self.is_secret(parts, secret): return "your owner keeps that from you"
        if changing and any(among(parts, g) for g in guarded): return "your owner protects that"
        return ""

    def folder(self, parts, make=False):
        """A folder of the work area, opened one step after the other and never through a link."""
        fd = os.open(self.root, os.O_RDONLY | os.O_DIRECTORY)
        try:
            for p in parts:
                if make:
                    try: os.mkdir(p, 0o755, dir_fd=fd)
                    except FileExistsError: pass
                below = os.open(p, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd); os.close(fd); fd = below
            return fd
        except OSError as e:
            os.close(fd)
            if e.errno in (errno.ELOOP, errno.ENOTDIR): raise No(f"`{shown('/'.join(parts))}` leads over a link or a file") from None
            raise

    def walk(self, aside=(), rules=None, start=()):
        """Everything that isn't secret, as (path, what it is, an open folder it is in). Links are told and not followed."""
        _, secret = rules or self.rules(); seen = 0
        def below(fd, parts):
            nonlocal seen
            if len(parts) > DEPTH: raise No("there are too many folders in each other")
            for e in sorted(os.scandir(fd), key=lambda e: e.name):
                here = [*parts, e.name]; seen += 1
                if seen > MOST_PIECES: raise No(f"there are more than {MOST_PIECES} files")
                if e.name in aside or "/".join(here) in aside or self.is_secret(here, secret): continue
                st = os.stat(e.name, dir_fd=fd, follow_symlinks=False); yield "/".join(here), st, fd
                if stat.S_ISDIR(st.st_mode):
                    try: inner = os.open(e.name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
                    except OSError: continue
                    try: yield from below(inner, here)
                    finally: os.close(inner)
        fd = self.folder(list(start))
        try: yield from below(fd, list(start))
        finally: os.close(fd)

    def secrets(self, aside=(".git",)):
        """What there is that is secret, as (path, whether it is a folder), so that a box can cover it up."""
        _, secret = self.rules(); out, seen, todo = [], 0, [[]]
        while todo:
            at = todo.pop()
            try: fd = self.folder(at)
            except (OSError, No): continue
            try:
                for e in os.scandir(fd):
                    seen += 1; here = [*at, e.name]
                    if seen > MOST_PIECES: raise No(f"there are more than {MOST_PIECES} files")
                    is_dir = e.is_dir(follow_symlinks=False)
                    if self.is_secret(here, secret):
                        if not e.is_symlink(): out.append(("/".join(here), is_dir))
                    elif is_dir and e.name not in aside: todo.append(here)
            finally: os.close(fd)
        return sorted(out)

    def read(self, path, most=64_000_000):
        *above, name = parts_of(path); fd = self.folder(above)
        try:
            f = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
            with os.fdopen(f, "rb") as f:
                st = os.fstat(f.fileno())
                if not stat.S_ISREG(st.st_mode): raise No(f"`{shown(path)}` isn't a plain file")
                if st.st_size > most: raise No(f"`{shown(path)}` is too large")
                return f.read(most + 1), st.st_mode & 0o111 != 0
        finally: os.close(fd)

    def is_now(self, path):
        """What is there: ("file", bytes, whether it runs), ("link", where to), ("folder",), ("other",) or nothing."""
        *above, name = parts_of(path)
        try: fd = self.folder(above)
        except (OSError, No): return None
        try:
            st = os.stat(name, dir_fd=fd, follow_symlinks=False)
            if stat.S_ISLNK(st.st_mode): return ("link", os.readlink(name, dir_fd=fd))
            if stat.S_ISDIR(st.st_mode): return ("folder",)
            if not stat.S_ISREG(st.st_mode): return ("other",)
        except FileNotFoundError: return None
        finally: os.close(fd)
        return ("file", *self.read(path))

    def put(self, path, data, runs=False, link=None):
        """Makes or replaces one file, whole or not at all."""
        *above, name = parts_of(path); fd = self.folder(above, make=True); new = f".{os.urandom(6).hex()}.new"
        try:
            try:
                there = os.stat(name, dir_fd=fd, follow_symlinks=False)
                if stat.S_ISDIR(there.st_mode): raise No(f"`{shown(path)}` is a folder here")
            except FileNotFoundError: pass
            if link is not None: os.symlink(link, new, dir_fd=fd)
            else:
                with os.fdopen(os.open(new, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o755 if runs else 0o644, dir_fd=fd), "wb") as f: f.write(data)
            os.replace(new, name, src_dir_fd=fd, dst_dir_fd=fd)
        except BaseException:
            try: os.unlink(new, dir_fd=fd)
            except OSError: pass
            raise
        finally: os.close(fd)

    def drop(self, path):
        """Deletes one file or link, and the folders above it that are empty then."""
        parts = parts_of(path)
        try: fd = self.folder(parts[:-1])
        except FileNotFoundError: return
        try: os.unlink(parts[-1], dir_fd=fd)
        except FileNotFoundError: pass
        finally: os.close(fd)
        for n in range(len(parts) - 1, 0, -1):
            fd = self.folder(parts[:n - 1])
            try: os.rmdir(parts[n - 1], dir_fd=fd)
            except OSError: return
            finally: os.close(fd)


def leads_out(path, target):
    """Whether a link at `path` could lead out of the folder that all of it is in. The folders above it are real ones, so it may go up at
    its start. What it names after that may be a link itself, and up from there is anywhere."""
    parts = parts_of(target); up = next((n for n, p in enumerate(parts) if p != ".."), len(parts))
    return target.startswith("/") or "\0" in target or up >= len(parts_of(path)) or ".." in parts[up:]
