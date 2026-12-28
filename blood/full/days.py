"""Lets the real harness live through days in a second: a home whose clock can be moved while it is stopped.

`later(days=2)` stops it, moves its clock on and starts it again, which is a machine that was off for two days. `days.c`
stands in front of the C library and adds so many seconds to what the clock on the wall says. Nothing of the harness is changed."""
import datetime, os, subprocess, sys, tempfile, threading, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pretend import Home

BUILDS = threading.Lock()
def shim():
    """Built once for each change of days.c, beside nothing that is kept."""
    source = os.path.join(os.path.dirname(os.path.abspath(__file__)), "days.c"); at = f"{tempfile.gettempdir()}/harness-days-{os.getuid()}-{int(os.stat(source).st_mtime)}.so"
    with BUILDS:
        if not os.path.exists(at):
            new = f"{at}.{os.getpid()}"; subprocess.run(["cc", "-shared", "-fPIC", "-O1", "-o", new, source, "-ldl"], check=True); os.replace(new, at)
    return at

class Days(Home):
    """`at` is when it begins, such as 2026-03-02 09:00 in UTC."""
    def __init__(self, brain, agent="", at="2026-03-02 09:00", **more):
        begin = datetime.datetime.strptime(at, "%Y-%m-%d %H:%M").replace(tzinfo=datetime.timezone.utc).timestamp()
        # Only this home has another day. Other tests run beside this one, in the same process, and they have today.
        self.shift = int(begin - time.time()); super().__init__(brain, agent, env={"LD_PRELOAD": shim(), "HARNESS_DAYS": str(self.shift)}, **more)
    def now(self): return datetime.datetime.fromtimestamp(time.time() + self.shift, datetime.timezone.utc)
    def move(self, **by): self.shift += int(datetime.timedelta(**by).total_seconds()); self.env["HARNESS_DAYS"] = str(self.shift)
    def until_clock(self, at): self.move(seconds=(datetime.datetime.strptime(at, "%Y-%m-%d %H:%M").replace(tzinfo=datetime.timezone.utc) - self.now()).total_seconds())
    def later(self, at=None, kill=False, **by):
        """Off, and on again at that time."""
        self.kill() if kill else self.stop()
        self.until_clock(at) if at else self.move(**by)
        return self.start()
