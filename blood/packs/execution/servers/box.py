"""The sandbox on this machine: bubblewrap, with the same walls as the harness's own (hands/command.blood). A program in it sees
the machine's programs, read-only, one folder that is its work, an empty /tmp, and nothing else: no home, no network, no
other processes, no keys and no variables but those that are written down here."""
import os, resource, shutil

SYSTEM = ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/etc", "/nix/store", "/run/current-system"]
PATH = "/run/current-system/sw/bin:/usr/local/bin:/usr/bin:/bin"


def path_with(see): return ":".join([PATH, *[p for s in see for p in (s.rstrip("/") + "/bin", s.rstrip("/"))]])

def here(program="bwrap"): return shutil.which(program) or ("/usr/bin/bwrap" if os.path.exists("/usr/bin/bwrap") else None)

def line(command, work=None, at=None, writes=True, see=(), env={}, cover=(), mounts=(), memory=4096, processes=1024, tmp=1024, folder=None, bwrap=None):
    """The whole command. `work` is shown at `at`. `cover` are paths below it that are hidden, as (path, whether a folder)."""
    at = at or work
    out = [bwrap or here() or "bwrap", "--die-with-parent", "--new-session", "--unshare-all", "--cap-drop", "ALL", "--clearenv",
           "--setenv", "PATH", path_with(see), "--setenv", "HOME", "/tmp", "--setenv", "LANG", "C.UTF-8", "--setenv", "PYTHONDONTWRITEBYTECODE", "1"]
    for k, v in env.items(): out += ["--setenv", k, str(v)]
    for s in SYSTEM: out += ["--ro-bind-try", s, s]
    out += ["--dev", "/dev", "--proc", "/proc", "--size", str(tmp << 20), "--tmpfs", "/tmp", "--remount-ro", "/proc"]
    for s in see: out += ["--ro-bind-try", s, s]
    if work: out += ["--bind" if writes else "--ro-bind", work, at]
    for path, is_folder in cover: out += ["--tmpfs", f"{at}/{path}", "--remount-ro", f"{at}/{path}"] if is_folder else ["--ro-bind", "/dev/null", f"{at}/{path}"]
    out += [*mounts, "--remount-ro", "/", "--chdir", folder or at or "/tmp", "--"]
    prlimit = next((p for p in ("/usr/bin/prlimit", "/run/current-system/sw/bin/prlimit") if os.path.exists(p)), None)      # The second is NixOS.
    if prlimit: out += [prlimit, f"--data={memory << 20}", f"--nproc={processes}", "--core=0", "--nofile=4096:", "--"]
    return [*out, *command]
