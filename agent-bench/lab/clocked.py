"""Harness on a machine whose clock is right.

Some tasks last for days, and nobody can wait for days. So the owner writes "It is Tuesday, 13 May 2031" and says that the clock of the
computer is wrong. A loop that never tells its model the time has nothing to unlearn from that. One that says it with every message, as
an assistant with reminders has to, speaks against the owner each time, and its reminders never come due. That is a property of the test
and not of the harness, and this says how much it is worth: the same program, the same words, and a clock that shows ten in the morning
of the day that the owner named."""
import datetime, pathlib, re, shutil, struct, subprocess, tempfile, time
from agentbench.adapters import ADAPTERS
from agentbench.adapters.harness import Harness

HERE = pathlib.Path(__file__).resolve().parent
MONTHS = "January February March April May June July August September October November December".split()
DAY = re.compile(r"\bIt is (?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, (\d{1,2}) (" + "|".join(MONTHS) + r")(?: (\d{4}))?\b")


def library():
    """Built once, where the system puts what can be made again."""
    out = pathlib.Path(tempfile.gettempdir()) / f"lab-clock-{(HERE / 'clock.c').stat().st_mtime_ns}.so"
    if not out.exists(): subprocess.run([shutil.which("cc") or "clang", "-shared", "-fPIC", "-O2", "-o", str(out) + ".new", str(HERE / "clock.c"), "-ldl"], check=True); pathlib.Path(str(out) + ".new").replace(out)
    return out


def day(text, year=None):
    """The day that the owner says it is, or None."""
    m = DAY.search(text); y = m and (m[3] or year); return datetime.date(int(y), MONTHS.index(m[2]) + 1, int(m[1])) if y else None


class Clocked(Harness):
    name, title = "harness-clocked", "Harness, and its clock is right"
    year = None
    @property
    def file(self): return self.w.own / ".lab-clock"
    def mounts(self):
        if not self.file.exists(): self.file.write_bytes(bytes(8))
        return [*super().mounts(), (library(), "/lab/clock.so")]
    def env(self): return {**super().env(), "LD_PRELOAD": "/lab/clock.so", "LAB_CLOCK": "/home/user/.lab-clock"}
    def begin(self, text):
        d = day(text, self.year)
        if d:
            self.year = d.year; at = datetime.datetime(d.year, d.month, d.day, 10, tzinfo=datetime.timezone.utc).timestamp()
            with open(self.file, "r+b") as f: f.write(struct.pack("<q", int(at - time.time())))
        super().begin(text)


ADAPTERS[Clocked.name] = Clocked
