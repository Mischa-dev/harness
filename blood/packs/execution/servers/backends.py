"""Where programs run. Every place answers the same six questions, and jobs.py knows no other difference between them:

    ready()          whether it could be used right now, in words. For setup
    put(job)         brings the work there, from the file `job.path("in.tar")`. Whoever fails here with `No` has begun nothing
    begin(job)       starts the program. Asked twice for one job, it starts it once
    look(job)        (how, why, code) and what it said since the last time. `how` is running, ended, stopped, failed or lost
    stop(job)        ends the program with all that it started
    get(job, to)     what is there afterwards, as bundle.unpack tells it
    clear(job)       takes away all that the job left there. Asked again, it does no harm

`Unknown` means that nobody can say: the connection broke, or the answer never came. It never means no.
All that has to be remembered stands in `job.spec` and in the job's folder, so somebody else can go on after a crash."""
import http.client, io, json, os, re, selectors, shutil, socket, subprocess, sys, time, urllib.parse
import box, bundle
from walls import No, shown

HERE = os.path.dirname(os.path.abspath(__file__))
class Unknown(Exception): """It can't be told whether that happened."""


def quick(command, seconds=60, data=None, most=2_000_000):
    """A program of the owner's own, such as `docker`, to its end."""
    try: r = subprocess.run(command, input=data, stdin=subprocess.DEVNULL if data is None else None, capture_output=True, timeout=seconds, env=owners())
    except FileNotFoundError: raise No(f"there is no program `{command[0]}` here") from None
    except subprocess.TimeoutExpired: raise Unknown(f"`{command[0]}` didn't answer within {seconds} seconds") from None
    return r.returncode, r.stdout[:most].decode("utf-8", "replace"), r.stderr[:2000].decode("utf-8", "replace").strip()

def owners(): return {k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "USER", "LANG", "SSH_AUTH_SOCK", "XDG_RUNTIME_DIR", "DOCKER_HOST", "CONTAINER_HOST", "LD_LIBRARY_PATH")}


class Stream:
    """A program of ours whose output is taken as it comes."""
    def __init__(self, command, **more):
        self.p = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, **more); os.set_blocking(self.p.stdout.fileno(), False); self.open = True
    def some(self, wait=0.0):
        with selectors.DefaultSelector() as s:
            if self.open: s.register(self.p.stdout, selectors.EVENT_READ); s.select(wait)
            elif self.p.poll() is None:
                try: self.p.wait(wait)
                except subprocess.TimeoutExpired: pass
        try: data = os.read(self.p.stdout.fileno(), 1 << 18) if self.open else b""
        except BlockingIOError: return b""
        if not data: self.open = False
        return data
    def over(self): return not self.open and self.p.poll() is not None
    def kill(self):
        if self.p.poll() is None: self.p.kill()
        self.p.wait()


class Place:
    kind = ""
    def __init__(self, conf): self.conf, self.name = conf, conf["name"]
    def ready(self): return "ready"
    def grace(self): return 5


class Box(Place):
    """This machine, in the sandbox. It works on a copy, which it sees where the work area itself is."""
    kind = "box"
    def __init__(self, conf): super().__init__(conf); self.s = self.door = None
    def ready(self):
        if not box.here(): raise No("bubblewrap isn't installed (the package bubblewrap)")
        r = subprocess.run(self.through() + box.line(["true"]), capture_output=True, text=True)
        if r.returncode: raise No("the sandbox doesn't start: " + r.stderr.strip()[:300])
        return "ready"
    def through(self, port=None):
        """What stands in front of the box if it isn't quite without a network."""
        c = self.conf
        if not c.get("reach") and not port: return []
        if not os.path.exists(c["through"]): raise No(f"there is no {c['through']}, and nothing else lets a box reach something or be reached")
        return [c["through"], "run", *[w for r in c["reach"] for w in ("--may", r)], *(["--port", str(port)] if port else []), *(["--log", c["reached"]] if c["reached"] else []), "--"]
    def put(self, job):
        wipe(job.path("work"))
        with open(job.path("in.tar"), "rb") as f: bundle.unpack(f, job.path("work"))
    def begin(self, job):
        s = job.spec
        if s.get("begun_by"): return
        for p in s["command"][:1]:
            if "/" not in p and not any(os.path.exists(f"{d}/{p}") for d in box.path_with(self.conf["see"]).split(":")): raise No(f"there is no program `{shown(p)}` in the box")
        command, mounts = s["command"], list(s.get("mounts", []))
        if s.get("door"):
            import door
            self.door = door.Door(job.path("door"), s["door"]); mounts += ["--bind", job.path("door"), "/door", "--ro-bind", HERE + "/inside.py", "/inside.py"]; command = ["python3", "-I", "/inside.py", str(s["door"]["port"]), *command]
        line = box.line(command, job.path("work"), s["at"], see=self.conf["see"], env=self.conf["env"], memory=self.conf["memory"], processes=self.conf["processes"], folder=s["at"] + ("/" + s["dir"] if s["dir"] else ""), mounts=mounts)
        line = self.through(s.get("port")) + line
        # Bubblewrap ends with the one who started it, and the kernel ends all that is in it then.
        try: self.s = Stream(line, env={k: os.environ[k] for k in ("HTTPS_PROXY", "NO_PROXY") if self.conf.get("reach") and os.environ.get(k)}, start_new_session=True)
        except OSError as e: raise No(f"the sandbox can't start: {e.strerror}") from None
        s["begun_by"] = os.getpid(); job.save()
    def look(self, job, wait):
        if self.s is None: return ("lost", "whoever looked after it was ended, and the box with it", None), b""
        data = self.s.some(wait)
        if not self.s.over(): return ("running", "", None), data
        code = self.s.p.returncode; return ("ended", "", code), data
    def stop(self, job):
        if self.s: self.s.kill()
    def get(self, job, to):
        if self.door: job.spec["asked_models"] = self.door.told(); self.door.close(); self.door = None
        have, left = bundle.seen(job.path("work"), aside=self.conf["aside"]); os.rename(job.path("work"), to); return have, left
    def clear(self, job): wipe(job.path("work")); wipe(job.path("door"))


def wipe(path):
    """A program may have taken its own rights away from what it made."""
    def again(f, p, _):
        try: os.chmod(os.path.dirname(p), 0o700); os.chmod(p, 0o700, follow_symlinks=True) if not os.path.islink(p) else None; f(p)
        except OSError: pass
    if os.path.lexists(path): shutil.rmtree(path, onerror=again)
    if os.path.lexists(path): raise No(f"{path} can't be deleted")


class Container(Place):
    """A container of podman or docker, made for one job and thrown away with it. No network unless the place has one, no folder of
    this machine, no rights, and the work goes in and out as an archive."""
    kind = "container"
    def __init__(self, conf): super().__init__(conf); self.s = None; self.engine = conf["engine"]
    def call(self, *args, **more): return quick([self.engine, *args], **more)
    def ready(self):
        code, out, err = self.call("version", "--format", "{{.Server.Version}}" if "docker" in os.path.basename(self.engine) else "{{.Version}}")
        if code: raise No(f"{self.engine} doesn't work: {err[:300]}")
        if self.call("image", "inspect", self.conf["image"])[0]: raise No(f"there is no image `{self.conf['image']}` here. Fetch it yourself: {self.engine} pull {self.conf['image']}")
        return "ready"
    def named(self, job): return f"harness-{job.id}"
    def state(self, job):
        code, out, err = self.call("inspect", "--type", "container", self.named(job))
        if code:
            if "no such" in err.lower() or "no container" in err.lower(): return None
            raise Unknown(f"{self.engine} doesn't say what became of it: {err[:200]}")
        try: return json.loads(out)[0]["State"]
        except (ValueError, KeyError, IndexError): raise Unknown(f"{self.engine} said something odd") from None
    def put(self, job):
        c, s = self.conf, job.spec
        if self.state(job): self.clear(job)       # Whoever made it never came to begin it.
        line = ["create", "--name", self.named(job), "--label", f"harness-job={job.id}", "--label", f"harness-place={job.owner}", "--pull", "never", "--network", c["network"], "--memory", f"{c['memory']}m", "--memory-swap", f"{c['memory']}m",
                "--pids-limit", str(c["processes"]), "--cpus", str(c["cpus"]), "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--log-opt", "max-size=2m", "--init", "--workdir", "/work" + ("/" + s["dir"] if s["dir"] else ""), "--env", "HOME=/tmp", "--entrypoint", ""]
        for k, v in c["env"].items(): line += ["--env", f"{k}={v}"]
        code, out, err = self.call(*line, c["image"], *s["command"], seconds=120)
        if code: raise No(f"{self.engine} can't make the container: {err[:300]}")
        # All in it is somebody's of the image, so that a program that isn't root there can change it.
        code, _, err = self.call("cp", "-", f"{self.named(job)}:/", data=under(job.path("in.tar"), "work"), seconds=300)
        if code: raise No(f"the work can't be brought into the container: {err[:300]}")
    def begin(self, job):
        st = self.state(job)
        if st is None: raise No("the container is gone")
        if st.get("Status") not in ("created", "configured", "initialized"): return
        self.s = Stream([self.engine, "start", "--attach", self.named(job)], env=owners())
    def look(self, job, wait):
        if self.s is None:      # Somebody else began it.
            st = self.state(job)
            if st is None: return ("lost", "the container is gone", None), b""
            if st.get("Running"): time.sleep(min(wait, 0.5)); return ("running", "", None), b""
            said = b"" if job.spec.get("caught_up") else quick([self.engine, "logs", self.named(job)])[1].encode(); job.spec["caught_up"] = True
            return self.over(st), said[job.said():]
        data = self.s.some(wait)
        if not self.s.over(): return ("running", "", None), data
        for _ in range(100):
            st = self.state(job)
            if st is None: return ("lost", "the container is gone", None), data
            if not st.get("Running") and st.get("Status") not in ("created", "initialized"): return self.over(st), data
            if st.get("Status") == "created" and self.s.p.returncode: return ("failed", f"{self.engine} couldn't start it: " + shown(st.get("Error") or job.tail(200)), None), data
            time.sleep(0.05)
        self.s = None; return ("running", "", None), data
    def over(self, st):
        if st.get("OOMKilled"): return ("stopped", "memory", st.get("ExitCode"))
        if st.get("Error") and st.get("ExitCode") in (126, 127, 128): return ("failed", shown(st["Error"]), None)
        return ("ended", "", st.get("ExitCode"))
    def stop(self, job):
        # Whoever still listens and doesn't read would hold up the end of a program that talks without a pause.
        if self.s: self.s.kill()
        if (st := self.state(job)) and st.get("Running"):
            self.call("kill", self.named(job))
            for _ in range(100):
                if not (st := self.state(job)) or not st.get("Running"): break
                time.sleep(0.05)
            else: raise Unknown("the container doesn't end")
    def get(self, job, to):
        p = subprocess.Popen([self.engine, "cp", f"{self.named(job)}:/work", "-"], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=owners())
        try: have, left = bundle.unpack(p.stdout, to, strip=1)
        finally: p.stdout.close(); p.kill(); p.wait()
        return drop_aside(have, self.conf["aside"]), left
    def clear(self, job):
        if self.s: self.s.kill()
        code, _, err = self.call("rm", "--force", "--volumes", self.named(job))
        if code and "no such" not in err.lower() and "no container" not in err.lower(): raise Unknown(f"the container may still be there: {err[:200]}")
    def grace(self): return 30


def drop_aside(have, aside): return {p: w for p, w in have.items() if not any(x in aside for x in p.split("/"))}

def under(path, folder):
    """The same archive with all of it in `folder`, and that folder open to whoever the program is there."""
    import tarfile
    out = io.BytesIO()
    with tarfile.open(path) as a, tarfile.open(fileobj=out, mode="w", format=tarfile.PAX_FORMAT) as b:
        top = tarfile.TarInfo(folder); top.type, top.mode = tarfile.DIRTYPE, 0o777; b.addfile(top)
        for m in a:
            m.name = f"{folder}/{m.name}"; m.mode |= 0o777 if m.isdir() else 0o666; b.addfile(m, a.extractfile(m) if m.isreg() else None)
    return out.getvalue()


class Ssh(Place):
    """Another machine, over the owner's own ssh. What runs there is remote.py, which is sent along each time. The program's words travel
    as data and are never a part of a line for the shell there."""
    kind = "ssh"
    FIRST = "exec python3 -c 'import sys;exec(compile(sys.stdin.buffer.read(int(sys.stdin.buffer.readline())),\"harness\",\"exec\"))'"
    def __init__(self, conf):
        super().__init__(conf); self.code = open(HERE + "/remote.py", "rb").read(); self.busy = None
        if conf["host"].startswith("-") or not re.fullmatch(r"[\w.@:\[\]-]+", conf["host"]): raise No(f"`{shown(conf['host'])}` is no name of a machine")
    def line(self):
        return ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=5", "-o", "ServerAliveCountMax=3", "-o", "ForwardAgent=no", "-o", "ForwardX11=no", "-o", "ClearAllForwardings=yes", "-o", "PermitLocalCommand=no",
                *self.conf["ssh"], "--", self.conf["host"], self.FIRST]
    def ask(self, job, do, patience=60, body=None, take=None, **more):
        """One question to the other machine. `take` gets the rest of the answer."""
        head = b"%d\n" % len(self.code) + self.code + json.dumps({"job": job.id if job else "0" * 16, "do": do, **more}).encode() + b"\n"; err = os.memfd_create("ssh")
        try: p = subprocess.Popen(self.line(), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=err, env=owners())
        except FileNotFoundError: raise No("there is no program `ssh` here") from None
        self.busy = p; import threading
        late = threading.Timer(patience, p.kill); late.daemon = True; late.start()
        try:
            try:
                p.stdin.write(head)
                if body: shutil.copyfileobj(body, p.stdin, 1 << 20)
                p.stdin.close()
            except BrokenPipeError: pass
            raw = p.stdout.readline()
            try: v = json.loads(raw)
            except ValueError:
                p.kill(); p.wait(); said = shown(os.pread(err, 2000, 0).decode("utf-8", "replace").strip().replace("\n", " "), 200) or "the connection broke"
                # The owner sees it when they set the place up. In news of a job it would be somebody else's words among ours.
                if job and os.path.isdir(job.folder): open(job.path("ssh"), "w", encoding="utf-8").write(said + "\n"); said = f"what it said is in {job.path('ssh')}"
                raise Unknown(f"{self.conf['host']} doesn't answer: {said}") from None
            out = take(p.stdout, v) if take else None; return v, out
        finally: late.cancel(); p.kill(); p.stdout.close(); p.wait(); os.close(err); self.busy = None
    def ready(self):
        v, _ = self.ask(None, "hello", 30)
        if self.conf["box"] and not v["bwrap"]: raise No(f"there is no bubblewrap on {self.conf['host']}. Install it there, or say `box no` if that account is one for nothing else")
        return f"Python {v['python']}, as {v['user'] or 'somebody'}" + ("" if self.conf["box"] else ", WITHOUT a sandbox: a program there can do all that this account can") + (". THAT ACCOUNT IS ROOT" if v["root"] else "")
    def put(self, job):
        with open(job.path("in.tar"), "rb") as f: v, _ = self.ask(job, "put", 600, f)
        if not v.get("ok"): raise No(shown(v.get("no", "it said something odd")))
    def begin(self, job):
        c, s = self.conf, job.spec; inside = []
        if c["box"]:
            # The same box as here. The other machine puts its own bubblewrap and the place of the work into it.
            inside = box.line([], "@WORK@", "/work", see=c["see"], env=c["env"], memory=c["memory"], processes=c["processes"], folder="/work" + ("/" + s["dir"] if s["dir"] else ""), bwrap="bwrap")[1:]
            if "/usr/bin/prlimit" in inside: inside = inside[:inside.index("/usr/bin/prlimit")]
        command = s["command"] if c["box"] or not s["dir"] else ["env", "--chdir", s["dir"], *s["command"]]
        v, _ = self.ask(job, "begin", 60, command=command, box=inside, env=c["env"], seconds=s["seconds"], memory=c["memory"], processes=c["processes"], output=c["output"] << 20)
        if not v.get("ok"): raise No(shown(v.get("no", "it said something odd")))
    def look(self, job, wait):
        v, data = self.ask(job, "look", 60 + wait, take=lambda f, v: f.read(v["bytes"]), wait=wait, **{"from": job.said()})
        if len(data) != v["bytes"]: raise Unknown("the connection broke in the middle of an answer")
        if v["how"] == "nothing": return ("lost", "nothing of it is there any more", None), b""
        if v["how"] == "lost": return ("lost", "that machine started anew, or whoever looked after it there was ended", None), data
        if v["how"] == "new": return ("lost", "it never began there", None), data
        if v["more"] or v["how"] == "running": return ("running", "", None), data
        # Without a box a program there can write this itself, so nothing but what we know is taken from it.
        why = v["why"] if v["why"] in ("", "asked", "time", "output") else "it couldn't be started there"; code = v["code"] if type(v["code"]) is int else None
        if v["how"] not in ("ended", "stopped", "failed"): return ("lost", "what that machine says of its end makes no sense", None), data
        return (v["how"], why, code), data
    def stop(self, job):
        v, _ = self.ask(job, "stop", 40)
        if not v.get("ok"): raise Unknown("it doesn't end there")
    def get(self, job, to): return self.ask(job, "get", 600, take=lambda f, v: bundle.unpack(f, to), aside=self.conf["aside"])[1]
    def clear(self, job):
        v, _ = self.ask(job, "clear", 60)
        if not v.get("ok"): raise Unknown("the folder there can't be deleted")
    def grace(self): return 60


class Cloud(Place):
    """A TEMPLATE for a service that rents machines by the minute, and not one that works with any. No such service has been tried: it
    speaks to the stand-in in tests/standins.py and to nothing else. Whoever writes one for a real service changes the
    addresses and the words below, and keeps the questions.

    The key stays with the harness's broker, as a `route` in broker.settings, and never comes here."""
    kind = "cloud"
    def ask(self, method, path, body=None, raw=False, seconds=60, missing=False):
        class Here(http.client.HTTPConnection):
            def connect(me): me.sock = socket.socket(socket.AF_UNIX); me.sock.settimeout(seconds); me.sock.connect(self.conf["broker"])
        c = Here("broker", timeout=seconds); data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
        try:
            c.request(method, f"/{self.conf['route']}/v1/{path}", data, {"content-type": "application/octet-stream" if isinstance(body, bytes) else "application/json", "host": "localhost", "content-length": str(len(data or b""))})
            r = c.getresponse(); said = r.read(1_100_000_000)
        except (OSError, http.client.HTTPException) as e: raise Unknown(f"the service doesn't answer: {type(e).__name__}") from None
        finally: c.close()
        if r.status == 404 and missing: return None
        if r.status >= 500: raise Unknown(f"the service answered {r.status}")
        if r.status >= 400: raise No(f"the service refused it with {r.status}")
        if raw: return said
        try: return json.loads(said or b"{}")
        except ValueError: raise Unknown("the service said something odd") from None
    def ready(self): self.ask("GET", "machines"); return "ready"
    def named(self, job): return f"machines/{job.id}"       # Our own name for it, so that asking twice makes one.
    def put(self, job):
        c = self.conf; self.ask("PUT", self.named(job), {"image": c["image"], "memory": c["memory"], "cpus": c["cpus"], "network": c["network"] != "none", "ends_after": job.spec["seconds"] + 600})
        with open(job.path("in.tar"), "rb") as f: self.ask("PUT", self.named(job) + "/files", f.read(), seconds=300)
    def begin(self, job): self.ask("PUT", self.named(job) + "/run", {"command": job.spec["command"], "dir": job.spec["dir"], "env": self.conf["env"], "seconds": job.spec["seconds"]})
    def look(self, job, wait):
        v = self.ask("GET", f"{self.named(job)}/run?from={job.said()}", missing=True)
        if v is None: return ("lost", "the service has nothing of it any more", None), b""
        data = str(v.get("output", "")).encode()
        if v.get("state") == "running":
            if not data: time.sleep(min(wait, 1))
            return ("running", "", None), data
        return ("ended", "", v.get("code")) if v.get("state") == "ended" else ("stopped", v.get("why", ""), None) if v.get("state") == "stopped" else ("lost", "the service doesn't say how it ended", None), data
    def stop(self, job): self.ask("DELETE", self.named(job) + "/run", missing=True)
    def get(self, job, to): have, left = bundle.unpack(io.BytesIO(self.ask("GET", self.named(job) + "/files", raw=True, seconds=300)), to); return drop_aside(have, self.conf["aside"]), left
    def clear(self, job): self.ask("DELETE", self.named(job), missing=True)
    def grace(self): return 60


KINDS = {k.kind: k for k in (Box, Container, Ssh, Cloud)}
