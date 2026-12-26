"""A Chromium in a box, driven over two pipes: nobody else on this machine can talk to it, because no port is open.

In the box there is the browser, its own folder and the system's libraries. No home folder, no other program, and no network but the
gate of gate.py. When the program that started it ends, however that happens, so does all of this."""
import json, os, select, shutil, signal, subprocess, sys, time
from gate import No

HERE = os.path.dirname(os.path.abspath(__file__))
PROGRAMS = ("chromium", "chromium-browser", "google-chrome-stable", "google-chrome", "chrome", "chrome-headless-shell", "microsoft-edge-stable")
FLAGS = ("--remote-debugging-pipe --no-first-run --no-default-browser-check --disable-gpu --disable-dev-shm-usage --disable-breakpad --disable-extensions --disable-component-extensions-with-background-pages "
         "--disable-background-networking --disable-component-update --disable-domain-reliability --disable-sync --disable-default-apps --disable-client-side-phishing-detection --metrics-recording-only --no-pings --mute-audio "
         "--password-store=basic --use-mock-keychain --window-size=1280,1000 --hide-scrollbars --enable-blink-features=ComputedAccessibilityInfo "
         # A line on which a page could send without being seen, and features that ask its maker about pages.
         "--force-webrtc-ip-handling-policy=disable_non_proxied_udp --disable-quic --disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication,InterestFeedContentSuggestions,CertificateTransparencyComponentUpdater,DialMediaRouteProvider,Prerender2,HttpsUpgrades,HttpsFirstBalancedModeAutoEnable "
         "--js-flags=--max-old-space-size=768").split()
SEEN = "/usr /bin /lib /lib64 /lib32 /sbin".split()
OF_ETC = "fonts ssl pki ca-certificates ld.so.cache ld.so.conf ld.so.conf.d alternatives passwd group nsswitch.conf localtime chromium chromium.d".split()


def find(named=""):
    if named:
        if os.access(named, os.X_OK) and os.path.isfile(named): return named
        raise No(f"there is no program {named}, which is named as the browser")
    got = next(filter(None, map(shutil.which, PROGRAMS)), None)
    if not got: raise No("there is no Chromium here. The owner has to install one, or name it with a line `program /path` in the browser's settings")
    return got


def folders(program):
    """What the browser needs to see beside the system: the folder it is in, wherever its links lead. Never the whole of a home."""
    out, p = [], os.path.abspath(program)
    for _ in range(8):
        d = os.path.dirname(p)
        if not any(d == s or d.startswith(s + "/") for s in SEEN) and d not in out: out.append(d)
        if not os.path.islink(p): break
        p = os.path.normpath(os.path.join(d, os.readlink(p)))
    return out


def box(place, more=()):
    """The walls, as arguments of bubblewrap."""
    line = ["--unshare-user", "--unshare-pid", "--unshare-ipc", "--unshare-uts", "--unshare-net", "--die-with-parent", "--new-session", "--clearenv", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp"]
    if os.getuid() == 0: line.remove("--unshare-user")   # Root needs none for this, and one would keep the browser from making its own.
    for p in SEEN:
        if os.path.islink(p): line += ["--symlink", os.readlink(p), p]
        elif os.path.isdir(p): line += ["--ro-bind", p, p]
    for p in OF_ETC: line += ["--ro-bind-try", f"/etc/{p}", f"/etc/{p}"]
    if not any(sys.base_prefix == s or sys.base_prefix.startswith(s + "/") for s in SEEN): line += ["--ro-bind", sys.base_prefix, sys.base_prefix]
    for p in more: line += ["--ro-bind", p, p]
    return line + ["--dir", "/home/browser", "--ro-bind", HERE + "/inside.py", "/box/inside.py", "--bind", place, "/browser", "--setenv", "HOME", "/home/browser", "--setenv", "PATH", "/usr/local/bin:/usr/bin:/bin", "--setenv", "LANG", "C.UTF-8", "--chdir", "/browser"]


class Gone(Exception):
    """The browser ended in the middle."""


class Chromium:
    def __init__(self, place, program, gate, root=False, see=(), bwrap="bwrap", language="", window=None):
        """`place` is the folder that it keeps, with `profile` in it. `gate` is the socket of the gate, in that folder too."""
        if not shutil.which(bwrap): raise No("Bubblewrap isn't installed, and the browser doesn't run without its box")
        self.log, self.rest, self.n, self.answers, self.events, self.dead = open(place + "/said", "wb"), b"", 0, {}, [], False
        here, to = os.pipe(); back, there = os.pipe()
        def ends(): os.dup2(here, 60); os.dup2(there, 61); os.dup2(60, 3); os.dup2(61, 4); os.closerange(5, 64)
        flags = [*FLAGS, *([] if window else ["--headless=new"]), "--user-data-dir=/browser/profile", "--proxy-server=http://127.0.0.1:3128", "--proxy-bypass-list=<-loopback>"] + ([f"--lang={language}"] if language else [])
        # Its own sandbox stays on. Only root has to do without, or wherever the owner says that it can't be set up.
        if root: flags.append("--no-sandbox")
        python = sys.executable if os.path.exists(sys.executable) else shutil.which("python3")
        self.p = subprocess.Popen([shutil.which(bwrap), *box(place, [*folders(program), *see]), *(window[1] if window else ()), "--", os.path.realpath(python), "-IB", "/box/inside.py", "/browser/" + os.path.basename(gate), "3128", program, *flags, "about:blank"],
                                  preexec_fn=ends, close_fds=False, stdin=subprocess.DEVNULL, stdout=self.log, stderr=self.log, cwd="/")
        os.close(here); os.close(there); self.to, self.back = to, back; os.set_blocking(self.to, False)

    def send(self, method, session=None, **params):
        self.n += 1; line = memoryview(json.dumps({"id": self.n, "method": method, "params": params, **({"sessionId": session} if session else {})}).encode() + b"\0")
        while line:
            try: line = line[os.write(self.to, line):]
            except BlockingIOError: self.hear(0.02)   # It may be waiting for us to listen.
            except OSError: self.died()
        return self.n

    def died(self):
        self.dead = True; raise Gone()

    def hear(self, seconds):
        """Takes in what it has said, for so long at most."""
        if not select.select([self.back], [], [], max(0, seconds))[0]: return
        try: got = os.read(self.back, 1 << 20)
        except OSError: got = b""
        if not got: self.died()
        *whole, self.rest = (self.rest + got).split(b"\0")
        for line in whole:
            v = json.loads(line)
            if "id" in v: self.answers[v["id"]] = v
            else: self.events.append(v)

    def why(self):
        try: return open(self.log.name, errors="replace").read()[-1500:]
        except OSError: return ""

    def memory(self):
        """What all of its processes take together, in MB, with what they share counted once."""
        below, total = {self.p.pid}, 0; parents = {}
        for d in os.listdir("/proc"):
            if d.isdigit():
                try: parents[int(d)] = int(open(f"/proc/{d}/stat").read().rsplit(")", 1)[1].split()[1])
                except (OSError, ValueError, IndexError): pass
        for _ in range(12): below |= {p for p, q in parents.items() if q in below}
        for p in below:
            try: total += int(next(l for l in open(f"/proc/{p}/smaps_rollup") if l.startswith("Pss:")).split()[1])
            except (OSError, StopIteration, ValueError): pass
        return total // 1024

    def close(self, kindly=True):
        """Lets it write down its cookies first."""
        if kindly and not self.dead:
            try:
                self.send("Browser.close"); end = time.monotonic() + 5
                while time.monotonic() < end: self.hear(0.2)
            except (Gone, OSError): pass
        if self.p.poll() is None:
            try: self.p.wait(1 if kindly else 0.01)
            except subprocess.TimeoutExpired: self.p.send_signal(signal.SIGKILL); self.p.wait()
        self.dead = True
        for fd in (self.to, self.back): 
            try: os.close(fd)
            except OSError: pass
        self.log.close()
