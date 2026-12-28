"""A place without a network, in which only named folders can be seen. Needs `bwrap` and user namespaces.

It is made of two shells. The outer one gives a process table of its own, complete, so that a harness that has a sandbox itself
can put that inside. The inner one hides the files. Nobody inside is root outside of it."""
import functools, os, pathlib, shutil, subprocess, sys

SYSTEM = ["--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64", "--symlink", "usr/sbin", "/sbin"]
# What starts a sandbox gets nothing of what the runner has around it, such as a key, and no terminal either: Ctrl-C there would end the
# harness and not the runner, and what a program types into a terminal is typed by whoever sits at it.
APART = {"env": {"PATH": os.environ.get("PATH") or "/usr/local/bin:/usr/bin:/bin"}, "start_new_session": True}
PYTHON = "/usr/bin/python3" if os.path.exists("/usr/bin/python3") else "/usr/local/bin/python3"


def command(inner, cwd, read=(), write=(), env=None):
    """`read` and `write` are folders or files, or pairs of (outside, inside)."""
    c = ["unshare", "--user", "--map-root-user", "--pid", "--fork", "--kill-child=SIGKILL", "--mount-proc", "bwrap", "--unshare-user", "--uid", "1000", "--gid", "1000",
         "--unshare-net", "--unshare-ipc", "--unshare-uts", "--hostname", "localhost", "--die-with-parent", "--clearenv", *SYSTEM]
    for p in ("/etc/ssl", "/etc/ca-certificates", "/etc/alternatives", "/etc/localtime"): c += ["--ro-bind-try", p, p]
    c += ["--bind", "/proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--ro-bind-data", "9", "/etc/passwd", "--dir", "/home/user"]
    for how, those in (("--ro-bind", read), ("--bind", write)):
        for p in those:
            a, b = p if isinstance(p, tuple) else (p, p); c += [how, str(a), str(b)]
    for k, v in {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": "/home/user", "LANG": "C.UTF-8", "TZ": "UTC", "TERM": "dumb", "PYTHONDONTWRITEBYTECODE": "1", **(env or {})}.items(): c += ["--setenv", k, str(v)]
    # bwrap reads the made-up list of users from descriptor 9.
    return ["/bin/sh", "-c", 'exec 9<<X\nuser:x:1000:1000:user:/home/user:/bin/sh\nX\nexec "$@"', "sh", *c, "--chdir", str(cwd), *map(str, inner)]


def run(inner, cwd, read=(), write=(), env=None, stdin=b"", seconds=30, most=4_000_000):
    """-> (exit code, what it printed, what it complained about). 124 if the time was up."""
    limits = ["prlimit", "--as=4000000000", "--nproc=4096", f"--fsize={most * 8}"]
    p = subprocess.Popen(command([*limits, *inner], cwd, read, write, env), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, **APART)
    try: out, err = p.communicate(stdin, timeout=seconds); code = p.returncode
    except subprocess.TimeoutExpired: p.kill(); out, err = p.communicate(); code = 124
    return code, out[:most].decode("utf-8", "replace"), err[:most].decode("utf-8", "replace")


@functools.cache
def missing():
    """Why no sandbox can be made here, or an empty string."""
    for t in ("unshare", "bwrap", "prlimit"):
        if not shutil.which(t): return f"`{t}` isn't installed"
    code, out, err = run(["/bin/sh", "-c", "echo ok; ls /proc | grep -c '^[0-9]'"], "/tmp", seconds=20)
    return "" if code == 0 and out.startswith("ok") else f"a sandbox can't be made: {err.strip()[:300]}"
