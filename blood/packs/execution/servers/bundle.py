"""The work, as one file that goes to another place, and what came of it there. What comes back was made by programs that
nobody trusts, so it is taken apart by hand: only plain files, folders and links that stay inside, by their names, with
a limit on how many and how much."""
import hashlib, io, os, stat, tarfile
from walls import No, leads_out, parts_of, shown

MOST_BYTES, MOST_FILES = 1_000_000_000, 200_000
# What is made anew anywhere, and a repository's own things, stay here.
ASIDE = [".git", "node_modules", "target", "__pycache__", ".pytest_cache", ".venv"]


def digest(data): return hashlib.sha256(data).hexdigest()
def what(st, data=None, link=None): return ["link", link] if link is not None else ["file", digest(data), st & 0o111 != 0]


def pack(area, to, aside=ASIDE, most=MOST_BYTES):
    """Writes the work area to the file `to`, without what is secret, and answers what was in it."""
    have, size, left = {}, 0, []
    with tarfile.open(to, "w", format=tarfile.PAX_FORMAT) as out:
        for path, st, fd in area.walk(aside=aside):
            name = os.path.basename(path); info = tarfile.TarInfo(path); info.mtime = int(st.st_mtime)
            if stat.S_ISDIR(st.st_mode): info.type, info.mode = tarfile.DIRTYPE, 0o755; out.addfile(info)
            elif stat.S_ISLNK(st.st_mode):
                link = os.readlink(name, dir_fd=fd)
                if leads_out(path, link): left.append(path); continue
                info.type, info.linkname = tarfile.SYMTYPE, link; have[path] = what(0, link=link); out.addfile(info)
            elif stat.S_ISREG(st.st_mode):
                size += st.st_size
                if size > most: raise No(f"the work area has more than {most >> 20} MB in it. Name folders that stay behind with `aside`")
                try: f = os.fdopen(os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd), "rb")
                except OSError: left.append(path); continue
                with f: data = f.read(most + 1)
                info.size, info.mode = len(data), 0o755 if st.st_mode & 0o111 else 0o644; have[path] = what(st.st_mode, data); out.addfile(info, io.BytesIO(data))
            else: left.append(path)
    return have, left


def unpack(source, to, most=MOST_BYTES, most_files=MOST_FILES, strip=0):
    """Takes a tar apart into the empty folder `to`. `source` is a file that is read from its start to its end, once. It answers what was
    there, as `pack` does, and what was left out."""
    have, left, size, n = {}, [], 0, 0; os.makedirs(to, mode=0o700, exist_ok=True)
    try: tar = tarfile.open(fileobj=source, mode="r|", errorlevel=2)
    except tarfile.TarError: raise No("what came back is no archive") from None
    try:
        for m in tar:
            n += 1; name = "/".join(parts_of(m.name)[strip:])
            if n > most_files: raise No(f"more than {most_files} files came back")
            if not name: continue
            if m.name.startswith("/") or ".." in parts_of(name) or "\0" in name: left.append(name); continue
            at = os.path.join(to, name)
            # The folder is empty at the start and links are made last, so nothing here leads anywhere else.
            if m.isdir(): _folder(to, name); continue
            if m.issym():
                if leads_out(name, m.linkname): left.append(name)
                else: have[name] = what(0, link=m.linkname)
                continue
            if m.islnk() and "/".join(parts_of(m.linkname)[strip:]) in have:
                first = "/".join(parts_of(m.linkname)[strip:])
                if have[first][0] == "file":
                    data = open(os.path.join(to, first), "rb").read(); size += len(data)
                    if size > most: raise No(f"more than {most >> 20} MB came back")
                    _folder(to, os.path.dirname(name)); _write(at, data, have[first][2]); have[name] = list(have[first])
                continue
            if not m.isreg(): left.append(name); continue
            size += m.size
            if size > most: raise No(f"more than {most >> 20} MB came back")
            data = tar.extractfile(m).read(); _folder(to, os.path.dirname(name)); _write(at, data, m.mode & 0o111 != 0); have[name] = what(m.mode, data)
    except (tarfile.TarError, EOFError): raise No("what came back is broken in the middle") from None
    except OSError as e: raise No(f"what came back can't be kept here: {e.strerror}") from None
    for name, w in have.items():
        if w[0] == "link":
            _folder(to, os.path.dirname(name)); at = os.path.join(to, name)
            if os.path.lexists(at): left.append(name)
            else: os.symlink(w[1], at)
    return have, left


def _folder(to, name): os.makedirs(os.path.join(to, name) if name else to, mode=0o755, exist_ok=True)
def _write(at, data, runs):
    if os.path.lexists(at): os.unlink(at)
    with os.fdopen(os.open(at, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o755 if runs else 0o644), "wb") as f: f.write(data)


def seen(folder, most=MOST_BYTES, aside=ASIDE):
    """The same of a folder on this machine that a program worked in: what is there now, and what doesn't count."""
    have, left, size, n = {}, [], 0, 0
    for at, dirs, names in os.walk(folder):
        dirs.sort(); below = os.path.relpath(at, folder); below = "" if below == "." else below + "/"
        for d in list(dirs):
            if d in aside: dirs.remove(d)
            elif os.path.islink(f"{at}/{d}"): dirs.remove(d); names.append(d)
        for name in names:
            path, full = below + name, f"{at}/{name}"; st = os.lstat(full); n += 1
            if n > MOST_FILES: raise No(f"more than {MOST_FILES} files are there now")
            if stat.S_ISLNK(st.st_mode):
                link = os.readlink(full)
                if leads_out(path, link): left.append(path)
                else: have[path] = what(0, link=link)
            elif stat.S_ISREG(st.st_mode):
                size += st.st_size
                if size > most: raise No(f"more than {most >> 20} MB are there now")
                try: f = os.fdopen(os.open(full, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb")
                except OSError: left.append(path); continue
                with f: have[path] = what(st.st_mode, f.read())
            else: left.append(path)
    return have, left


def changes(before, now):
    """What is different: {path: "new" | "changed" | "gone"}."""
    out = {p: "new" if p not in before else "changed" for p, w in now.items() if before.get(p) != w}
    return {**out, **{p: "gone" for p in before if p not in now}}


def told(change, most=40):
    names = sorted(change); lines = [f"{change[p]}: {shown(p)}" for p in names[:most]]
    return "\n".join(lines + ([f"and {len(names) - most} more"] if len(names) > most else []))
