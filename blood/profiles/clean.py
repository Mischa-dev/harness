#!/usr/bin/env python3
"""The way of somebody with nothing, walked on a machine with nothing: a plain Ubuntu in a folder, without a compiler, Python, root
or a network. The commands of the README are typed there as they stand, and then those of a year with it.

    clean.py ARCHIVE NEWER [--root FOLDER] [--arm64] [--json FILE]      `make archives` makes them. NEWER is a second build

Without --root it fetches Ubuntu's base (30 MB) from cdimage.ubuntu.com once, checks its sum, and keeps it in ~/.cache. With --arm64
everything runs through qemu-user, so its times say nothing."""
import argparse, hashlib, json, os, platform, pty, re, select, shutil, subprocess, sys, tarfile, tempfile, time, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
BASE = "https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release/ubuntu-base-24.04.3-base-{}.tar.gz"
GOAL = 300
# Does with the units in the folder what systemd would do with these few words. There is no Python there, so it is a script of sh.
SYSTEMCTL = r'''#!/bin/sh
# A stand-in for systemctl.
[ "$1" = --user ] && shift; what=$1; shift; mkdir -p /tmp/systemd; cd /tmp/systemd; units=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
now=; for a; do case $a in --now) now=1 ;; esac; done
lines() { sed -n "s/^Environment=\"\(.*\)\"\$/export \"\1\"/p; s/^$2=//p" "$units/$1" | sed 's/%%/%/g'; }
begin() { lines "$1" ExecStart > "$1.sh"; setsid sh "$1.sh" > "$1.log" 2>&1 < /dev/null & echo $! > "$1.pid"; }
alive() { [ -s "$1.pid" ] && grep -qs 'State:.[^Z]' "/proc/$(cat "$1.pid")/status"; }
end() { if alive "$1"; then lines "$1" ExecStop | sh > /dev/null; while alive "$1"; do sleep 0.01; done; fi; : > "$1.pid"; }
case $what in show-environment|daemon-reload) exit 0 ;; esac
for u; do case $u in --*) continue ;; esac
    case $what in
        is-enabled) [ -s "$u.on" ] || exit 1 ;;
        is-active) alive "$u" || exit 1 ;;
        enable) echo yes > "$u.on" ;;
        disable) : > "$u.on"; [ -z "$now" ] || end "$u" ;;
        start) begin "$u" ;;
        stop) end "$u" ;;
        restart) end "$u"; begin "$u" ;;
    esac
done
'''

def quickstart(arm):
    """The commands in the README under the heading for it, as they stand. On ARM64 the archive has another name."""
    text = open(ROOT + "/README.md", encoding="utf-8").read(); part = text[text.index("## Try it"):]; block = re.search(r"```sh\n(.*?)```", part, re.S)[1]
    return [l.strip().replace("x86_64", "arm64" if arm else "x86_64") for l in block.splitlines() if l.strip()]

def later(newer):
    """What is typed after that, what has to be answered, and what it ends with."""
    return [
        ('harness ask "And now?"', r"now", 0),
        ("echo yes | harness service install", r"on and running", 0),
        ("harness service status", r"starts by itself, running", 0),
        ("harness backup ~/ada.tar", r"ada\.tar", 0),
        (f"sh install.sh {newer}", r"^Updated: harness-\w+ 0\.1\.9 ", 0),
        ("harness restart && harness --version", r"harness 0\.1\.9", 0),
        ("harness log ada", r"Are you there\?", 0),
        ("harness update back && harness --version", r"harness 0\.1\.0", 0),
        (f"harness update {newer} && harness log ada", r"Are you there\?", 0),
        ("sh ~/harness/install.sh --remove", r"harness service remove", 1),
        ("echo yes | harness service remove", r"Done", 0),
        ("sh ~/harness/install.sh --remove", r"harness is gone", 0),
        # On a new day, with the old home put aside.
        (f"mv ~/.harness ~/before; sh install.sh {newer} && harness restore ~/ada.tar && harness log ada", r"Are you there\?", 0),
        ("harness up && harness ask 'Still there?' && harness stop", r"Still there", 0),
        ("sh ~/harness/install.sh --remove", r"harness is gone", 0),
    ]

def base(kind):
    """A folder with Ubuntu's base in it."""
    at = os.path.expanduser(f"~/.cache/harness-clean/{kind}")
    if os.path.exists(at + "/usr/bin/dash"): return at
    address = BASE.format(kind); name = address.rsplit("/", 1)[1]; get = lambda a: urllib.request.urlopen(a, timeout=120).read()
    want = re.search(rf"(?m)^([0-9a-f]{{64}}) [ *]{re.escape(name)}$", get(address.rsplit("/", 1)[0] + "/SHA256SUMS").decode())[1]; raw = get(address)
    if hashlib.sha256(raw).hexdigest() != want: raise SystemExit(f"{name} isn't what its checksum says.")
    os.makedirs(at, exist_ok=True); file = at + ".tar.gz"
    with open(file, "wb") as f: f.write(raw)
    subprocess.run(["tar", "xzf", file, "-C", at, "--no-same-owner"], check=True, stderr=subprocess.DEVNULL); os.remove(file); return at

class Machine:
    """A plain Ubuntu, on which `sam` has a folder with what they fetched, and a model answers at a port."""
    def __init__(self, root, files, fake, arm=False):
        self.arm = arm; self.top = tempfile.mkdtemp(prefix="clean-"); self.home = self.top + "/home"; os.makedirs(self.home); os.makedirs(self.top + "/pretend"); self.root = root
        for f in files: shutil.copy(f, self.home)
        shutil.copy(fake, self.top + "/pretend/fake")
        for n, t in (("systemctl", SYSTEMCTL), ("loginctl", "#!/bin/sh\necho no\n")): open(f"{self.top}/pretend/{n}", "w").write(t); os.chmod(f"{self.top}/pretend/{n}", 0o755)
        open(self.top + "/passwd", "w").write("root:x:0:0:root:/root:/bin/sh\nsam:x:1000:1000:Sam:/home/sam:/bin/bash\n")
    def command(self, *words):
        b = ["bwrap", "--unshare-all", "--die-with-parent", "--uid", "1000", "--gid", "1000", "--ro-bind", self.root, "/", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--tmpfs", "/home", "--bind", self.home, "/home/sam",
             "--ro-bind", self.top + "/pretend", "/mnt", "--ro-bind", self.top + "/passwd", "/etc/passwd", "--chdir", "/home/sam", "--clearenv", "--setenv", "HOME", "/home/sam", "--setenv", "USER", "sam",
             "--setenv", "PATH", "/usr/local/bin:/usr/bin:/bin:/mnt", "--setenv", "TERM", "xterm", "--setenv", "LANG", "C.UTF-8", *words]
        if not self.arm: return b
        magic = r":qemu-aarch64:M::\x7fELF\x02\x01\x01\x00\x00\x00\x00\x00\x00\x00\x00\x00\x02\x00\xb7\x00:\xff\xff\xff\xff\xff\xff\xff\x00\xff\xff\xff\xff\xff\xff\xff\xff\xfe\xff\xff\xff:" + (shutil.which("qemu-aarch64-static") or "") + ":F"
        # In a namespace of its own, so nothing on this machine changes. That needs Linux 6.7.
        return ["unshare", "-Urm", "sh", "-c", 'mount -t binfmt_misc none /proc/sys/fs/binfmt_misc && printf %s "$0" > /proc/sys/fs/binfmt_misc/register && exec "$@"', magic, *b]
    def close(self): shutil.rmtree(self.top, ignore_errors=True)

def walk(m, steps, limit):
    """Types all of them in one shell, as a person would, and answers what came of each."""
    text = "/mnt/fake 11434 > /tmp/fake.log 2>&1 &\nwhile ! grep -q ready /tmp/fake.log; do sleep 0.01; done\nmkdir ~/.out\n"
    for i, (command, _, _) in enumerate(steps): text += f"echo $(date +%s%N) > ~/.out/{i}.from\n{{ {command}\n}} > ~/.out/{i}.said 2>&1 < /dev/null; echo $? $(date +%s%N) > ~/.out/{i}.to\n"
    p = subprocess.run(m.command("/bin/sh", "-c", text), capture_output=True, text=True, timeout=limit); out = []; read = lambda f: open(f"{m.home}/.out/{f}", encoding="utf-8", errors="replace").read()
    for i, (command, want, status) in enumerate(steps):
        try: code, end = map(int, read(f"{i}.to").split()); said = read(f"{i}.said"); ms = (end - int(read(f"{i}.from"))) / 1e6
        except (OSError, ValueError): out.append({"command": command, "ok": False, "ms": 0, "said": f"never got there: {p.stderr[-500:]}"}); break
        out.append({"command": command, "ok": code == status and bool(re.search(want, said, re.M)), "ms": round(ms, 1), "code": code, "said": said})
    return out

def by_hand(m, install, limit):
    """`harness` in a terminal, for the first time, with the answers of somebody who has a model on their machine."""
    text = f"/mnt/fake 11434 > /tmp/fake.log 2>&1 & sleep 0.2; {install} > /dev/null && exec $HOME/harness/bin/harness"
    answers = [(r"or an address", "3"), (r"Its address", "http://127.0.0.1:11434/v1"), (r"no key, press enter", ""), (r"What the provider calls it", "pretend"), (r"your first agent", ""), (r"it should call you", "Sam"), (r"Your time zone", ""), (r"shouldn't write", ""), (r"/help.*\n?.*/help", "Are you there?")]
    pid, fd = pty.fork()
    if pid == 0: c = m.command("/bin/sh", "-c", text); os.execvp(c[0], c)
    seen, all_, begin, typed = "", "", time.monotonic(), 0
    try:
        while time.monotonic() - begin < limit:
            if select.select([fd], [], [], 0.3)[0]:
                try: b = os.read(fd, 65536)
                except OSError: break
                if not b: break
                t = b.decode("utf-8", "replace"); seen += t; all_ += t; continue
            if typed < len(answers) and re.search(answers[typed][0], seen):
                seen = ""; os.write(fd, answers[typed][1].encode()); time.sleep(0.05); os.write(fd, b"\r" if typed == len(answers) - 1 else b"\n"); typed += 1
            # Once as it was typed, and once as this model says it back.
            elif typed == len(answers) and len(re.findall("Are you there", seen)) >= 2: return {"ok": True, "questions": len(answers) - 1, "ms": round((time.monotonic() - begin) * 1000), "said": all_}
        return {"ok": False, "questions": typed, "ms": 0, "said": all_}
    finally:
        try: os.kill(pid, 15)
        except OSError: pass
        os.waitpid(pid, 0); os.close(fd)

FIRST = ("is in /home/sam/harness", "", "Your harness is in", "Are you there", "Everything looks right")
def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument("archive"); p.add_argument("newer"); p.add_argument("--root"); p.add_argument("--arm64", action="store_true")
    p.add_argument("--fake", default=ROOT + "/bin/small/fake"); p.add_argument("--json"); p.add_argument("--show", action="store_true", help="all that it said"); a = p.parse_args()
    root = os.path.abspath(a.root) if a.root else base("arm64" if a.arm64 or platform.machine() == "aarch64" else "amd64"); limit = 900 if a.arm64 else 240; begin = quickstart("arm64" in os.path.basename(a.archive))
    # Both builds lie beside each other for sam, with one list of their sums.
    with tempfile.TemporaryDirectory() as t:
        open(t + "/SHA256SUMS", "w").write("".join(open(os.path.dirname(os.path.abspath(f)) + "/SHA256SUMS").read() for f in (a.archive, a.newer)))
        files = [a.archive, a.newer, os.path.dirname(os.path.abspath(a.archive)) + "/install.sh", t + "/SHA256SUMS"]; steps = [*zip(begin, FIRST, [0] * 9), *later(os.path.basename(a.newer))]
        if len(begin) != len(FIRST): raise SystemExit(f"The README has {len(begin)} commands to begin with, and this knows what {len(FIRST)} have to answer.")
        m = Machine(root, files, a.fake, a.arm64)
        try: before = set(os.listdir(m.home)); out = walk(m, steps, limit); left = sorted(set(os.listdir(m.home)) - {".out", *before})
        finally: m.close()
        for r in out: print(f"{'ok  ' if r['ok'] else 'FAIL'} {r['ms']:8.0f} ms  {r['command']}"); (a.show or not r["ok"]) and print("      " + r["said"].strip().replace("\n", "\n      "))
        m = Machine(root, files, a.fake, a.arm64)
        try: sys.stdout.flush(); hand = by_hand(m, begin[0], 120)
        finally: m.close()
    print(f"{'ok  ' if hand['ok'] else 'FAIL'} {hand['ms']:8.0f} ms  harness, by hand, with {hand['questions']} questions"); (a.show or not hand["ok"]) and print(hand["said"][-3000:])
    # What is meant to stay: the homes, the backup, and the empty folders of systemd.
    whole = sum(r["ms"] for r in out[:len(begin)]) / 1000; odd = set(left) - {".harness", "before", "ada.tar", ".config"}; good = all(r["ok"] for r in out) and len(out) == len(steps) and hand["ok"] and whole < GOAL and not odd
    print(f"\nFrom the archive to the first answer and the doctor: {len(begin)} commands, {whole:.1f} s. The goal is {GOAL} s, with reading and fetching, which nobody measured.\nLeft at the end beside what was fetched: {', '.join(left) or 'nothing'}")
    if a.json: json.dump({"commands": len(begin), "seconds": round(whole, 2), "goal": GOAL, "steps": [{k: r[k] for k in ("command", "ok", "ms")} for r in out], "by_hand": {k: hand[k] for k in ("ok", "ms", "questions")}}, open(a.json, "w"), indent=1)
    return 0 if good else 1

if __name__ == "__main__": sys.exit(main())
