#!/usr/bin/env python3
"""A job: one program, once, in one place, on a copy of the work. It has a folder of its own with all that is known about it, and a
keeper: a process that stays with it to its end, so that it doesn't matter what becomes of the server that began it.

    jobs.py keep FOLDER      looks after one job. Only this program itself says that

What is written down before something is done decides what is said after a crash: a job that may have begun and whose end nobody
saw is `unknown`, and never `failed` or done again."""
import fcntl, json, os, re, shutil, signal, stat, subprocess, sys, time
import backends, bundle
from backends import Unknown
from walls import Area, No, parts_of, shown

OVER = ("ended", "stopped", "failed", "unknown")
PATIENCE = 60       # So long nobody has to know what became of a job, before it is said that nobody knows.
MOST_KEPT = 30


class Settings:
    """`places`: what the owner allows. `work FOLDER` at its top, then a place after the other."""
    NUMBERS = {"seconds": (1, 86400, 600), "memory": (16, 1 << 20, 4096), "processes": (1, 32768, 512), "cpus": (0.1, 512, 2), "output": (1, 1000, 20), "at_once": (1, 64, 2)}
    def __init__(self, path):
        self.path, self.work, self.settings, self.harness, self.agent, self.tell, self.places = path, "", "", "harness", "", True, {}; now = None
        for n, l in enumerate(open(path, encoding="utf-8"), 1):
            name, _, value = l.strip().partition(" "); value = value.strip()
            if not name or name.startswith("#"): continue
            try:
                if name == "place":
                    who, kind = value.split()
                    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,30}", who) or kind not in backends.KINDS or who in self.places: raise ValueError
                    now = self.places[who] = {"name": who, "kind": kind, "run": [], "env": {}, "see": [], "ssh": [], "aside": None, "network": "none", "box": True, "engine": "docker", "image": "", "host": "", "route": "", "about": "", "reach": [], "ports": [], "outlives": False, "broker": os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(path))), "broker.sock"), **{k: v[2] for k, v in self.NUMBERS.items()}}
                elif now is None:
                    if name == "tell": self.tell = {"yes": True, "no": False}[value]
                    elif name in ("work", "settings", "harness", "agent"): setattr(self, name, value)
                    else: raise ValueError
                elif name in self.NUMBERS:
                    low, high, _ = self.NUMBERS[name]; v = float(value) if name == "cpus" else int(value)
                    if not low <= v <= high: raise ValueError
                    now[name] = v
                elif name == "env": k, _, v = value.partition("="); assert re.fullmatch(r"[A-Za-z_]\w*", k); now["env"][k] = v
                elif name in ("run", "see"): now[name].append(value)
                elif name == "reach" and now["kind"] == "box": now["reach"].append(value)
                elif name == "port" and now["kind"] == "box":
                    low, _, high = value.partition("-"); now["ports"].append([int(low), int(high or low)])
                    if not 1024 <= now["ports"][-1][0] <= now["ports"][-1][1] <= 65535: raise ValueError
                elif name == "ssh": now["ssh"] += value.split()
                elif name == "aside": now["aside"] = (now["aside"] or []) + value.split()
                elif name in ("box", "outlives"): now[name] = {"yes": True, "no": False}[value]
                elif name in ("engine", "image", "host", "route", "about", "network"): now[name] = value
                else: raise ValueError
            except (ValueError, KeyError, AssertionError): raise No(f"line {n} of {path} makes no sense: {shown(l.strip())}") from None
        for p in self.places.values():
            p["aside"] = [".git", *p["aside"]] if p["aside"] is not None else bundle.ASIDE
            # The program that lets a box get to some hosts, and people to some of its ports. The harness has it beside itself.
            p["through"] = os.path.join(os.path.dirname(os.path.realpath(shutil.which(self.harness) or self.harness)), "harness-reach") if p["reach"] or p["ports"] else ""
            p["reached"] = os.path.join(os.path.dirname(self.settings), "reached") if self.settings else ""
            for need in {"container": ["image"], "ssh": ["host"], "cloud": ["route"]}.get(p["kind"], []):
                if not p[need]: raise No(f"the place `{p['name']}` needs a line `{need}`")
            if p["image"].startswith("-") or p["network"].startswith("-"): raise No(f"the place `{p['name']}` has a line that begins with a dash")


class Job:
    def __init__(self, folder):
        self.folder, self.id = folder, os.path.basename(folder); self.spec = json.load(open(folder + "/job.json", encoding="utf-8")); self.owner = self.spec["owner"]
    def path(self, name): return f"{self.folder}/{name}"
    def save(self, **more):
        self.spec.update(more)
        with open(self.path("job.json.new"), "w", encoding="utf-8") as f: json.dump(self.spec, f); f.flush(); os.fsync(f.fileno())
        os.replace(self.path("job.json.new"), self.path("job.json"))
    def said(self):
        try: return os.path.getsize(self.path("output"))
        except OSError: return 0
    def tail(self, n):
        try:
            with open(self.path("output"), "rb") as f: f.seek(max(0, self.said() - n)); return f.read().decode("utf-8", "replace")
        except OSError: return ""
    def kept(self):
        """Whether somebody looks after it. The lock goes with whoever holds it, however that ends."""
        try: f = open(self.path("lock"), "a")
        except OSError: return False
        try: fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB); return False
        except OSError: return True
        finally: f.close()
    def over(self): return self.spec["state"] in OVER and self.spec.get("done", False)


class Jobs:
    """All jobs of one agent, in one folder."""
    def __init__(self, folder, settings): self.folder, self.set = folder, settings; os.makedirs(folder, mode=0o700, exist_ok=True)
    def all(self):
        out = []
        for n in os.listdir(self.folder):
            if re.fullmatch(r"[0-9a-f]{16}", n):
                try: out.append(Job(f"{self.folder}/{n}"))
                except (OSError, ValueError, KeyError): pass
        return sorted(out, key=lambda j: j.spec["number"])
    def find(self, number):
        for j in self.all():
            if j.spec["number"] == number: return j
        raise No(f"there is no job {number}")

    def start(self, place, command, area, dir="", seconds=None, mounts=(), files={}, **more):
        """Writes down what is to be done, and has somebody look after it. `files` are put beside the work, for the program to read."""
        with open(self.folder + "/.lock", "a") as l:
            fcntl.flock(l, fcntl.LOCK_EX); there = self.all()
            if len([j for j in there if not j.over() and j.spec["place"] == place["name"] and j.spec["state"] != "unknown"]) >= place["at_once"]: raise No(f"there are {place['at_once']} jobs in `{place['name']}` already. Wait for one, or stop one")
            for j in [j for j in there if j.over() and not j.spec.get("left")][:-MOST_KEPT]: backends.wipe(j.folder)
            id = os.urandom(8).hex(); new = f"{self.folder}/new-{id}"; os.mkdir(new, 0o700)
            try:
                have, left = bundle.pack(area, new + "/in.tar", aside=place["aside"])
                if dir and not any(p.startswith(dir + "/") for p in have): raise No(f"there is no folder `{shown(dir)}`")
                spec = {"number": max([j.spec["number"] for j in there] + [0]) + 1, "owner": self.set.agent, "place": place["name"], "conf": place, "command": command, "dir": dir, "at": area.root, "seconds": min(seconds or place["seconds"], place["seconds"]), "mounts": list(mounts),
                        "state": "new", "why": "", "code": None, "asked": time.time(), "have": have, "left_out": left, "watch": None if place["outlives"] else who(os.getppid()), "tell": [self.set.harness, "tell", self.set.agent, "jobs"] if self.set.tell and self.set.agent else None, **more}
                if files: spec["mounts"] += ["--ro-bind", f"{self.folder}/{id}/files", "/given"]
                for n, text in files.items():
                    os.makedirs(os.path.dirname(f"{new}/files/{n}"), exist_ok=True)
                    with open(f"{new}/files/{n}", "w", encoding="utf-8") as f: f.write(text)
                with open(new + "/job.json", "w", encoding="utf-8") as f: json.dump(spec, f)
                os.rename(new, f"{self.folder}/{id}")
            except BaseException: backends.wipe(new); raise
        j = Job(f"{self.folder}/{id}"); self.keep(j); return j

    def keep(self, job):
        """A process of its own, that nobody ends together with this one."""
        r, w = os.pipe()
        with open(job.path("log"), "ab") as log: subprocess.Popen([sys.executable, "-B", os.path.abspath(__file__), "keep", job.folder, str(w)], stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True, pass_fds=[w], cwd="/")
        os.close(w); os.read(r, 1); os.close(r)       # It has the lock now, or is gone.

    def mend(self):
        """What a crash left: jobs that nobody looks after any more, and folders that were never whole."""
        for n in os.listdir(self.folder):
            if n.startswith("new-") and time.time() - os.stat(f"{self.folder}/{n}").st_mtime > 600: backends.wipe(f"{self.folder}/{n}")
        for j in self.all():
            if not j.over() and not j.kept(): self.keep(j)

    def again(self, job):
        """Nobody knew what became of it. The other machine may answer by now."""
        if job.spec["state"] != "unknown" or job.spec["conf"]["kind"] not in ("ssh", "cloud") or not job.spec.get("began"): return job
        job.save(state="running", done=False, got=False, asked_again=True); self.keep(job); return self.wait(job, 30)

    def wait(self, job, seconds):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            job = Job(job.folder)
            if job.over(): break
            time.sleep(0.05)
        return Job(job.folder)

    def stop(self, job, seconds=30):
        open(job.path("stop"), "w").close()
        if not job.over() and not job.kept(): self.keep(job)
        return self.wait(job, seconds)


def who(pid):
    """A process, told from a later one with the same number."""
    try: s = open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split(); return [pid, "" if s[0] in "ZX" else s[19]]
    except OSError: return [pid, ""]


def keep(folder, ready):
    lock = open(folder + "/lock", "a")
    try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError: return
    job = Job(folder)
    if job.over(): return
    os.write(ready, b"1"); os.close(ready); s = job.spec; place = backends.KINDS[s["conf"]["kind"]](s["conf"])
    try: end = follow(job, place)
    except No as e: end = ("failed", str(e), None) if s["state"] in ("new", "bringing") else ("unknown", str(e), None)
    except Exception as e:
        # A mistake of ours is no reason to leave somebody waiting, or to claim more than is known.
        import traceback; traceback.print_exc(); end = ("failed" if s["state"] in ("new", "bringing") else "unknown", f"this pack has a mistake in it ({type(e).__name__}, see {folder}/log)", None)
    state, why, code = end; job.save(state="ending", outcome=[state, why, code], ended=time.time())
    finish(job, place, state)


def follow(job, place):
    s = job.spec
    if s["state"] == "ending": return s["outcome"]
    if s["state"] in ("new", "bringing"):
        # A keeper that is killed while the work is on its way has begun nothing. Whoever comes next does this again.
        job.save(state="bringing"); tries = 0
        while True:
            if why := asked_to_stop(job): return "stopped", why, None
            try: place.put(job); break
            except Unknown as e:
                if (tries := tries + 1) > 2: return "failed", f"it never began: {e}", None
                time.sleep(1)
        # From here on it may have begun, whatever happens to us.
        job.save(state="running", began=time.time(), clock=time.clock_gettime(time.CLOCK_BOOTTIME))
        try: place.begin(job)
        except No as e: return "failed", str(e), None
        except Unknown: pass
    silent = None
    with open(job.path("output"), "ab") as out:
        while True:
            late = time.clock_gettime(time.CLOCK_BOOTTIME) - s["clock"]; why = asked_to_stop(job) or ("time" if late > s["seconds"] or late < 0 else "")
            if why:
                try: place.stop(job); (how, w, code), data = place.look(job, 0)
                except Unknown as e: return "unknown", f"it was to be stopped ({why}), and nobody can say whether it was: {e}", None
                out.write(data[:max(0, room(job))]); out.flush()
                # It may have come to its end by itself just before.
                return ("ended", "", code) if how == "ended" and code is not None and code >= 0 and s["conf"]["kind"] in ("ssh", "cloud") else ("stopped", why, None)
            try: (how, w, code), data = place.look(job, 0.5 if place.kind in ("box", "container") else 2); silent = None
            except Unknown as e:
                silent = silent or time.monotonic()
                if time.monotonic() - silent > (5 if s.get("asked_again") else int(os.environ.get("HARNESS_JOBS_PATIENCE") or PATIENCE)): return "unknown", f"it began, and then {e}", None
                time.sleep(1); continue
            if data:
                left = room(job); out.write(data[:max(0, left)]); out.flush()
                if len(data) > left: s["full"] = True
            if s.get("full"):
                try: place.stop(job)
                except Unknown as e: return "unknown", f"it said too much, and nobody can say whether it was stopped: {e}", None
                return "stopped", "output", None
            if how != "running": return ("unknown", f"it began, and then nobody saw how it ended: {w}", None) if how == "lost" else (how, w, code)


def room(job): return (job.spec["conf"]["output"] << 20) - job.said()

def asked_to_stop(job):
    if os.path.exists(job.path("stop")): return "asked"
    w = job.spec["watch"]; return "harness" if w and who(w[0]) != w else ""


def finish(job, place, state):
    """Brings back what there is, and takes everything else away. Each step may have been done before."""
    s = job.spec; note = ""
    if state in ("ended", "stopped") and not s.get("got"):
        try:
            backends.wipe(job.path("back")); backends.wipe(job.path("back.new")); have, left = place.get(job, job.path("back.new")); os.rename(job.path("back.new"), job.path("back"))
            job.save(change=bundle.changes(s["have"], have), not_back=left)
        except (No, Unknown, OSError) as e: note = f"what it made couldn't be brought back: {e}"; job.save(change=None)
        job.save(got=True)
    if state != "unknown" or place.kind in ("box", "container"):
        for n in range(3):
            try: place.clear(job); s["left"] = ""; break
            except (No, Unknown) as e: s["left"] = str(e); time.sleep(n)
    else: s["left"] = "nobody could look"
    if os.path.exists(job.path("in.tar")) and not s["left"] and not s.get("keep_in"): os.unlink(job.path("in.tar"))
    if not s["left"]: backends.wipe(job.path("work"))
    # The one who waits for it reads this. Whoever doesn't is told.
    job.save(state=state, why=s["outcome"][1] + (("; " if s["outcome"][1] else "") + note if note else ""), code=s["outcome"][2], done=True)
    if s["tell"] and s["watch"] and asked_to_stop(job) != "harness" and not os.path.exists(job.path("heard")):
        time.sleep(0.3)
        if not os.path.exists(job.path("heard")):
            try: subprocess.run(s["tell"], input=summary(job).encode(), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60)
            except (OSError, subprocess.TimeoutExpired): pass


def summary(job):
    """What became of it, in words of ours. Nothing that the program said is in here."""
    s = job.spec; took = max(0, (s.get("ended") or time.time()) - s.get("began", s["asked"])); at = f"Job {s['number']} at `{s['place']}`"
    if not job.over(): return f"{at} is " + ({"new": "about to begin", "bringing": "about to begin", "ending": "ending"}.get(s["state"]) or f"running, for {took:.0f} seconds now, of {s['seconds']} at most") + "."
    code = s["code"]; how = {"asked": "because somebody said so", "time": f"after its {s['seconds']} seconds were over", "output": f"because it said more than {s['conf']['output']} MB", "memory": f"because it took more than {s['conf']['memory']} MB of memory", "harness": "because the harness ended"}
    if s["state"] == "ended": out = f"{at} ended with {code} after {took:.0f} seconds." if code is not None and code >= 0 else f"{at} was killed by signal {-code if code else '?'} after {took:.0f} seconds."
    elif s["state"] == "stopped": first, _, rest = s["why"].partition("; "); out = f"{at} was stopped {how.get(first, first)}." + (f" But {rest}." if rest else "")
    elif s["state"] == "failed": out = f"{at} never ran: {s['why']}."
    else: out = f"{at}: NOBODY KNOWS what became of it. {s['why'][:1].upper() + s['why'][1:]}. It may have done all, some or nothing of its work. Look at what it was to change before you start it again."
    if s.get("left"): out += f" Something of it may still be at `{s['place']}`: {s['left']}."
    return out


def bring(job, area, paths):
    """What a job changed, into the work area: each file on its own, by the walls, and only if it is here as it was when the job began."""
    c = job.spec.get("change")
    if not job.over(): raise No("it isn't over yet")
    if not c: raise No("there is nothing of it to bring")
    want = [parts_of(p) for p in paths]; names = [p for p in sorted(c) if any(parts_of(p)[:len(w)] == w for w in want)]
    if not names: raise No("it changed no files of that name")
    rules, done, left, back = area.rules(), [], [], Area(job.path("back"))
    for p in names:
        why = area.why_not(p, rules); now = area.is_now(p); is_ = now and (["link", now[1]] if now[0] == "link" else ["file", bundle.digest(now[1]), now[2]] if now[0] == "file" else [now[0]]); then = back.is_now(p)
        new = None if c[p] == "gone" else ["link", then[1]] if then and then[0] == "link" else ["file", bundle.digest(then[1]), then[2]] if then else 0
        if new == 0: why = why or "it isn't kept any more"
        if not why and is_ == new: done.append(p); continue       # It was brought before.
        if not why and is_ != job.spec["have"].get(p): why = "it was changed here since the job began"
        if why: left.append(f"{shown(p)}: {why}"); continue
        try:
            if c[p] == "gone": area.drop(p)
            elif then[0] == "link": area.put(p, b"", link=then[1])
            else: area.put(p, then[1], then[2])
            done.append(p)
        except (No, OSError) as e: left.append(f"{shown(p)}: {e if isinstance(e, No) else e.strerror}")
    return (f"{len(done)} files are as the job left them" + (":\n" + bundle.told({p: c[p] for p in done}) if done else ".")) + ("\n\nNOT brought:\n" + "\n".join(left[:40]) if left else ""), bool(done)


if __name__ == "__main__" and len(sys.argv) == 4 and sys.argv[1] == "keep":
    signal.signal(signal.SIGHUP, signal.SIG_IGN); keep(sys.argv[2], int(sys.argv[3]))
