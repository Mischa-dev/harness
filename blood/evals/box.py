"""Runs a program where it can't do any harm: one folder it may change, no network, and nothing of this user's."""
import os, shutil, subprocess, sys

BWRAP = shutil.which("bwrap")


def run(folder, program, args=(), seconds=60, inside=None):
    """-> (exit code, what it printed). `inside` is the folder to start in, below `folder`. 124 means that the time was up."""
    if not BWRAP:
        raise SystemExit("bwrap is needed, and isn't installed")
    command = [BWRAP, "--unshare-all", "--die-with-parent", "--new-session", "--clearenv", "--setenv", "PATH", "/usr/local/bin:/usr/bin:/bin", "--setenv", "HOME", "/tmp", "--setenv", "LANG", "C.UTF-8",
               "--setenv", "PYTHONDONTWRITEBYTECODE", "1", "--ro-bind", "/usr", "/usr"]
    for d in ("/bin", "/lib", "/lib64", "/sbin", sys.base_prefix):
        command += ["--ro-bind-try", d, d]
    command += ["--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--bind", folder, folder, "--chdir", os.path.join(folder, inside or "."), program, *args]
    try:
        p = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=seconds)
        return p.returncode, p.stdout.decode("utf-8", "replace")
    except subprocess.TimeoutExpired as e:
        return 124, (e.stdout or b"").decode("utf-8", "replace") + "\nThe time was up."
