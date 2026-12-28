#!/usr/bin/env python3
"""What a restart of the machine does, with a real systemd: machine.py [WORDS]. The machine is a container in which systemd is the first
program, so it starts and ends as on a server, without a kernel of its own. `docker restart` is the restart and `docker kill` the power cut.

It needs Docker, and a network to build the image: CONTAINER_BASE is another
image to begin with, and MACHINE_BASE one that has systemd already, so that none is built. Where
systemd can't start it says why and runs nothing, unless MACHINE_REAL is set. The programs are those in HARNESS_BIN. The model is a
pretend one that runs in there too, so the machine has no network."""
import datetime, importlib.util, os, pathlib, re, shutil, subprocess, sys, tempfile, time
HERE = pathlib.Path(__file__).resolve().parent; BLOOD = HERE.parent; sys.dont_write_bytecode = True; sys.path.insert(0, str(BLOOD / "profiles"))
BIN = pathlib.Path(os.environ.get("HARNESS_BIN") or BLOOD / "bin/small").resolve(); NAME = f"harness-machine-{os.getpid()}"
WITH = "systemd systemd-sysv dbus-user-session libpam-systemd"
# The first program has to be able to write its groups, and Docker mounts them so that nobody can.
FIRST = "mount -o remount,rw /sys/fs/cgroup 2>/dev/null; exec /sbin/init"
FLAGS = ["--network", "none", "--cgroupns", "private", "--cap-add", "SYS_ADMIN", "--security-opt", "seccomp=unconfined", "--security-opt", "apparmor=unconfined", "--tmpfs", "/run", "--tmpfs", "/run/lock", "--tmpfs", "/tmp:exec", "-e", "container=docker", "--stop-signal", "SIGRTMIN+3"]
PRETEND = "[Service]\nExecStart=/usr/local/bin/fake 8099\n[Install]\nWantedBy=multi-user.target\n"

# A version that never starts. What else it is asked, the set beside it answers.
BAD = """[ "$1" != start ] || { echo "nobody knows why" >&2; exit 1; }
[ "$1" != --version ] || { echo harness 0.3.0; exit; }
for r in ~/harness ~/harness.swap; do [ "$(head -c 4 $r/bin/harness | tail -c 3)" != ELF ] || exec $r/bin/harness "$@"; done"""

def docker(*a, ok=True, seconds=600, stdin=""):
    r = subprocess.run(["docker", *map(str, a)], input=stdin, capture_output=True, text=True, timeout=seconds); assert not ok or r.returncode == 0, f"docker {' '.join(map(str, a))[:300]}\n{r.stdout[-2500:]}{r.stderr[-2500:]}"; return r.stdout + r.stderr
def until(what, look, seconds=60):
    end = time.time() + seconds
    while time.time() < end:
        got = look()
        if got: return got
        time.sleep(0.2)
    raise AssertionError(f"{what} didn't happen in {seconds} s")

class Machine:
    """sam has an account on it, an archive, and nothing that runs."""
    def __init__(self, image, files):
        docker("run", "-d", "--name", NAME, *FLAGS, image, "/bin/sh", "-c", FIRST); self.up()
        docker("exec", NAME, "useradd", "-m", "-u", "1500", "-s", "/bin/bash", "sam")
        for f in files: docker("cp", f, f"{NAME}:/home/sam/"); docker("exec", NAME, "chown", "-R", "sam", "/home/sam")
        docker("cp", BIN / "fake", f"{NAME}:/usr/local/bin/fake"); docker("exec", "-i", NAME, "sh", "-c", "cat > /etc/systemd/system/pretend.service && systemctl enable --now pretend", stdin=PRETEND); docker("exec", NAME, "loginctl", "enable-linger", "sam"); self.user()
    def up(self, seconds=60):
        """Until systemd says that it has started everything."""
        try: until("the start of the machine", lambda: docker("exec", NAME, "systemctl", "is-system-running", ok=False).strip() in ("running", "degraded"), seconds)
        except AssertionError as e: raise AssertionError(f"{e}. systemctl: {docker('exec', NAME, 'systemctl', 'is-system-running', ok=False).strip()[:300]} logs: {docker('logs', '--tail', '15', NAME, ok=False)[-1200:]}")
    def user(self): until("systemd for sam", lambda: self.type("systemctl --user is-system-running", ok=False).strip() in ("running", "degraded"))
    def type(self, line, ok=True, signed_in=True, seconds=200):
        return docker("exec", "-u", "sam", "-w", "/home/sam", "-e", "HOME=/home/sam", "-e", "USER=sam", *(["-e", "XDG_RUNTIME_DIR=/run/user/1500"] if signed_in else []), "-e", "PATH=/home/sam/harness/bin:/usr/bin:/bin", NAME, "sh", "-c", line, ok=ok, seconds=seconds)
    def pid(self, unit="harness"): return int(self.type(f"systemctl --user show -p MainPID --value {unit}").strip() or 0)
    def program(self): p = self.pid(); return self.type(f"readlink /proc/{p}/exe").strip() if p else ""
    def is_well(self): return "everyone is well" in self.type("harness health", ok=False)
    def well(self, seconds=60):
        try: until("everyone well", self.is_well, seconds)
        except AssertionError as e: raise AssertionError(f"{e}: {self.type('harness health; systemctl --user status harness; journalctl --user -u harness -n 20 --no-pager', ok=False)[-2500:]}")
    def restarts(self): docker("restart", NAME); self.up()
    def loses_power(self): docker("kill", NAME)
    def starts(self): docker("start", NAME); self.up()
    def close(self): docker("rm", "-f", "-v", NAME, ok=False)

def test_it_is_put_there_and_systemd_runs_it(m):
    m.type(f"sh install.sh {m.one} && echo sk-pretend | harness init http://127.0.0.1:8099 pretend && harness ask 'The word is marzipan'")
    # What `harness up` started makes room for systemd.
    assert "on and running" in m.type("echo yes | harness service install"); m.well(); out = m.type("harness service status"); assert "starts by itself, running" in out and "linger" not in out, out
    assert m.program() == "/home/sam/harness/bin/harness" and "marzipan" in m.type("harness log ada")

def test_programs_that_are_killed_come_back(m):
    for what in ("harness", "broker"):
        before = m.pid(); m.type(f"pkill -KILL -x {what}"); until(f"{what} again", lambda: m.pid() and (what == "broker" or m.pid() != before), 40)
        # The broker is started by whoever needs it next.
        assert "Again" in until("an answer", lambda: m.type("harness ask 'Again'", ok=False)); m.well()

def test_after_a_restart_of_the_machine_everyone_is_there_and_nobody_signed_in(m):
    # Only the first look goes in, and it is root's: `is_well` would be somebody who types something.
    m.type("harness ask 'Before the restart'"); began = m.pid(); m.restarts(); until("the harness by itself", lambda: docker("exec", NAME, "pgrep", "-u", "sam", "-x", "harness", ok=False).strip()); m.well()
    said = m.type("harness log ada"); assert "marzipan" in said and "Before the restart" in said, said; assert "After it" in m.type("harness ask 'After it'") and m.pid()

def test_a_power_cut_loses_nothing_and_a_reminder_that_fell_into_it_comes_once(m):
    now = datetime.datetime.now(datetime.timezone.utc); at = (now + datetime.timedelta(seconds=75)).replace(second=0, microsecond=0)
    if (at - now).total_seconds() < 15: at += datetime.timedelta(minutes=1)
    m.type(f"harness reminders ada add bread '{at:%Y-%m-%d %H:%M}' 'Take the bread out' && harness reminders ada add later '2031-05-05 08:00' 'Renew the passport'")
    # A message is taken while the model can't be reached, and then the power goes.
    docker("exec", NAME, "systemctl", "stop", "pretend"); docker("exec", "-d", "-u", "sam", "-e", "HOME=/home/sam", NAME, "/home/sam/harness/bin/harness", "ask", "The oven is at 220"); until("the message", lambda: "you: The oven" in m.type("harness log ada")); assert "Take the bread out" not in m.type("harness log ada"); m.loses_power(); time.sleep(max(0, (at - datetime.datetime.now(datetime.timezone.utc)).total_seconds()) + 5); m.starts()
    said = until("the reminder", lambda: (lambda s: s if "Take the bread out" in s else "")(m.type("harness log ada", ok=False))); m.well(); time.sleep(3); said = m.type("harness log ada"); left = m.type("harness reminders ada")
    # The pretend model says again what it was told, so the message is there twice: once as it came, and once in the answer.
    assert said.count("The oven is at 220") == 2 and "marzipan" in said and "Renew the passport" in left and re.search(r"bread: last came .*, done", left), (said[-1500:], left)
    m.restarts(); m.well(); time.sleep(3); assert m.type("harness log ada").count("it was time for bread") == 1, "it came again"

def test_without_lingering_it_waits_until_somebody_signs_in(m):
    docker("exec", NAME, "loginctl", "disable-linger", "sam"); assert "loginctl enable-linger" in m.type("harness service status", ok=False); m.restarts(); time.sleep(5)
    assert not docker("exec", NAME, "pgrep", "-u", "sam", "-x", "harness", ok=False).strip(); docker("exec", NAME, "loginctl", "enable-linger", "sam"); m.user(); m.well()

def test_an_update_under_systemd_and_back(m):
    out = m.type(f"harness update {m.new}"); assert "Updated: harness-" in out and "is well" in out, out; assert "0.1.9" in m.type("harness --version") and m.program() == "/home/sam/harness/bin/harness"; m.well(); assert "starts by itself, running" in m.type("harness service status")
    m.restarts(); m.well(); assert "marzipan" in m.type("harness log ada")
    # Somebody who came by `su` isn't told where their systemd is. Nothing is stopped then that couldn't be started again.
    before = m.pid(); assert "can't be reached from here" in m.type("harness restart", ok=False, signed_in=False) and m.pid() == before
    out = m.type("harness update back", signed_in=False); assert "Back: harness-" in out and "0.1.0" in m.type("harness --version"), out; m.well(); assert m.program() == "/home/sam/harness/bin/harness"

def test_one_that_doesnt_start_goes_back_under_systemd(m):
    out = m.type(f"harness update {m.bad}; echo ended with $?", ok=False); assert "The programs of before are back" in out and "ended with 1" in out and "0.1.0" in m.type("harness --version"), out; m.well(); assert m.program() == "/home/sam/harness/bin/harness" and "starts by itself, running" in m.type("harness service status") and "marzipan" in m.type("harness log ada")

def test_a_power_cut_in_the_middle_of_an_update(m):
    """At the start there is a whole set, and it runs. The next command goes on with the rest."""
    went = subprocess.Popen(["docker", "exec", "-u", "sam", "-w", "/home/sam", "-e", "HOME=/home/sam", "-e", "XDG_RUNTIME_DIR=/run/user/1500", "-e", "PATH=/home/sam/harness/bin:/usr/bin:/bin", NAME, "sh", "-c", f"harness update {m.new}"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    until("the exchange", lambda: "TRIAL" in m.type("ls harness", ok=False)); m.loses_power(); went.wait(); m.starts(); m.well(); assert "0.1.9" in m.type("harness --version") and "TRIAL" in m.type("ls harness") and "marzipan" in m.type("harness log ada")
    out = m.type(f"harness update {m.new}"); assert "goes on first" in out and "already" in out, out; m.well(); assert m.type("ls -d harness*").split() == ["harness", "harness.last"] or ".tar.gz" in m.type("ls -d harness*"); assert "TRIAL" not in m.type("ls harness"); assert "Back: " in m.type("harness update back"); m.well()

def test_and_away(m):
    assert "service remove" in m.type("sh harness/install.sh --remove", ok=False); m.type("echo yes | harness service remove"); until("the end", lambda: not docker("exec", NAME, "pgrep", "-u", "sam", "-x", "harness", ok=False).strip(), 20)
    out = m.type("sh harness/install.sh --remove"); assert "harness is gone" in out and "harness.last is gone" in out and "still in" in out, out; m.restarts(); time.sleep(2); assert not docker("exec", NAME, "pgrep", "-u", "sam", "-x", "harness", ok=False).strip()

def not_run(why): print(f"NOT RUN: {why}"); sys.exit(bool(os.environ.get("MACHINE_REAL")))

if __name__ == "__main__":
    words = "_".join(sys.argv[1:]); bad = 0; image = os.environ.get("MACHINE_BASE")
    if "Server Version" not in (docker("info", ok=False) if shutil.which("docker") else ""): not_run("there is no Docker here, and a real systemd isn't started on the machine that you work on")
    spec = importlib.util.spec_from_file_location("test_update", BLOOD / "profiles/test_update.py"); update = importlib.util.module_from_spec(spec); sys.modules["test_update"] = update; spec.loader.exec_module(update)
    with tempfile.TemporaryDirectory() as t:
        top = pathlib.Path(t); every = [update.archive(top, "0.1.0"), update.archive(top, "0.1.9"), update.archive(top, "0.3.0", harness=BAD)]; sums = top / "SHA256SUMS"; sums.write_text("".join((a.parent / "SHA256SUMS").read_text() for a in every))
        if not image: docker("build", "--network", "host", "-t", NAME, "-", stdin=f"FROM {os.environ.get('CONTAINER_BASE', 'ubuntu:24.04')}\nRUN apt-get update -q && apt-get install -qy --no-install-recommends {WITH} procps && rm -rf /var/lib/apt/lists/*\n", seconds=1500)
        m = None
        try:
            try: m = Machine(image or NAME, [BLOOD / "profiles/install.sh", sums, *every])
            except AssertionError as e: not_run(f"systemd doesn't start in a container here. {e}")
            m.one, m.new, m.bad = [a.name for a in every]
            for n, f in list(globals().items()):
                # They build on each other, so the first one is always done.
                if not n.startswith("test_") or words not in n and n != "test_it_is_put_there_and_systemd_runs_it": continue
                began = time.time()
                try: f(m); print(f"ok    {n[5:].replace('_', ' ')} ({time.time() - began:.1f}s)", flush=True)
                except Exception as e: bad += 1; print(f"FAIL  {n[5:].replace('_', ' ')}\n      {type(e).__name__}: {str(e)[:3500]}", flush=True)
        finally:
            docker("rm", "-f", "-v", NAME, ok=False)
            if not image: docker("rmi", "-f", NAME, ok=False)
    sys.exit(bool(bad))
