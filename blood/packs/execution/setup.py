#!/usr/bin/env python3
"""Says where the programs of one of your agents may run, and takes it away again. You run this yourself, never an agent.

    setup.py box AGENT NAME [--run PROGRAM …]              this machine, in the sandbox, on a copy
    setup.py container AGENT NAME IMAGE [--run PROGRAM …]  a container of docker or podman, made anew each time
    setup.py ssh AGENT NAME HOST [--run PROGRAM …]         another machine, over your own ssh
    setup.py cloud AGENT NAME ROUTE                        A TEMPLATE. It works with no service as it is
    setup.py off AGENT NAME                                not that one any more
    setup.py jobs AGENT [stop NUMBER]                      what runs and ran, or an end to one
    setup.py remove AGENT                                  takes away all that it put here, with its jobs

It writes into the home of your harness (~/.harness, or HARNESS_HOME), and shows what. README.md has the limits you can set with --line."""
import argparse, json, os, re, shutil, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.dont_write_bytecode = True; sys.path[:0] = [HERE + "/servers", HERE]
import backends, jobs
from backends import Unknown
from install import Pack, put, read
from walls import Area, No
MAY = {"start": "ask", "job": "read", "stop": "read", "bring": "act"}


def work():
    own = re.search(r"(?m)^files (.+)$", read(pack.settings)); return os.path.join(f"{pack.home}/agents/{a.agent}", own[1].strip() if own else "files")

def blocks():
    """The file with places as its top and one text for each place."""
    t = read(pack.at + "/places"); top, *rest = re.split(r"(?m)^(?=place )", t); return top, {b.split()[1]: b for b in rest}

def save(top, all_):
    for l in list(pack.mine()["lines"]):
        if l.startswith("allow ") and not any(f'"{n}"' in l for n in all_): pack.unline(re.escape(l))
    if not all_: raise SystemExit(f"That was the last place. `setup.py remove {a.agent}` takes the rest away.")
    old = read(pack.at + "/places"); put(pack.at + "/places", top + "".join(all_.values())); pack.note("made", pack.at)
    try: s = jobs.Settings(pack.at + "/places")
    except No as e: put(pack.at + "/places", old); raise SystemExit(f"{e}")
    # What a program says that had no network is about the work and nothing else. Otherwise a reader goes first, as with a web page: also
    # over what `stop` and `bring` answer, because the program chose the names of its files. And over the log of a server with a port here: any website that is open in the owner's
    # browser may ask it for whatever words it likes.
    apart = all(p["kind"] == "box" and not p["reach"] and not p["ports"] or p["kind"] == "container" and p["network"] == "none" for p in s.places.values())
    pack.server("places", HERE + "/servers/places.py", MAY, trusted=("start", "job", "stop", "bring") if apart else (), seconds=360, env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": os.path.expanduser("~"), "HARNESS_HOME": pack.home, **{k: os.environ[k] for k in ("SSH_AUTH_SOCK", "DOCKER_HOST", "CONTAINER_HOST", "XDG_RUNTIME_DIR", "LD_LIBRARY_PATH") if os.environ.get(k)}, **{k: os.environ.get(k) or os.environ[k.lower()] for k in ("HTTPS_PROXY", "NO_PROXY") if any(p["reach"] for p in s.places.values()) and (os.environ.get(k) or os.environ.get(k.lower()))}})
    return s

def add():
    kind, name = a.what, a.more[0] if a.more else kind_name(a.what); top, all_ = blocks(); more = []
    if kind == "container": more = [f"engine {a.engine or next((e for e in ('podman', 'docker') if shutil.which(e)), 'podman')}", f"image {need(1, 'the image')}"]
    if kind == "ssh": more = [f"host {need(1, 'the machine')}"]
    if kind == "cloud": more = [f"route {need(1, 'the route in broker.settings')}"]
    top = f"# What each line means: packs/execution/README.md\nagent {a.agent}\nwork {work()}\nsettings {pack.settings}\nharness {shutil.which(a.harness) or a.harness}\n" + "".join(l + "\n" for l in top.splitlines() if l.startswith("tell "))
    all_[name] = f"place {name} {kind}\n" + "".join(f"  {l}\n" for l in [*more, *[f"run {r}" for r in a.run], *a.line])
    s = save(top, all_); print(f"  {pack.at}/places"); p = s.places[name]
    try: print(f"  `{name}`: {backends.KINDS[kind](p).ready()}")
    except (No, Unknown) as e: print(f"\n`{name}` CAN'T BE USED YET: {e}.")
    if not a.ask: pack.lines(f'allow {pack.called}__start with {{"place":"{name}"}}')
    pack.part(HERE + "/parts/jobs.js", **({} if pack.called == "places" else {"server": pack.called}))
    print(f"\n{a.agent} can run {', '.join(p['run']) or 'NOTHING YET (add --run PROGRAM)'} at `{name}` now, for {p['seconds']} seconds and with {p['memory']} MB at most.\nNow: harness restart")

def kind_name(kind): return {"box": "here"}.get(kind, kind)
def need(n, what):
    if len(a.more) <= n: raise SystemExit(f"Name {what}: setup.py {a.what} {a.agent} NAME …")
    return a.more[n]

def off():
    top, all_ = blocks()
    if not a.more or a.more[0] not in all_: raise SystemExit(f"There is no such place. There are {', '.join(all_) or 'none'}")
    del all_[a.more[0]]; save(top, all_); print(f"  `{a.more[0]}` is gone from {pack.at}/places\nNow: harness restart")

def theirs(): return jobs.Jobs(pack.at + "/jobs", jobs.Settings(pack.at + "/places"))
def list_jobs():
    if not os.path.exists(pack.at + "/places"): raise SystemExit(f"{a.agent} has no places.")
    all_ = theirs()
    if a.more[:1] == ["stop"]: print(jobs.summary(all_.stop(all_.find(int(need(1, "its number")))))); return
    for j in all_.all(): print(jobs.summary(all_.again(j)))

def remove():
    if os.path.exists(pack.at + "/places"):
        all_ = theirs(); all_.mend()
        for j in all_.all():
            if not j.over(): print("  " + jobs.summary(all_.stop(j, 60)))
        lost = [j for j in map(all_.again, all_.all()) if j.spec.get("left")]
        for j in lost: print(f"  LEFT BEHIND: something of job {j.spec['number']} may still be at `{j.spec['place']}` ({j.spec['conf'].get('host') or j.spec['conf']['kind']}), called {j.id}")
    pack.remove(); print("\nNow: harness restart"); pack.failed()


p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument("what", choices=["box", "container", "ssh", "cloud", "off", "jobs", "remove"]); p.add_argument("agent"); p.add_argument("more", nargs="*")
p.add_argument("--run", action="append", default=[], help="a program it may start there. `*` is any"); p.add_argument("--line", action="append", default=[], help="one more line for this place, such as `memory 1000`"); p.add_argument("--engine", help="docker or podman, by name or path")
p.add_argument("--ask", action="store_true", help="have you asked before each start"); p.add_argument("--harness", default="harness", help="where the program is")
if __name__ == "__main__":
    a = p.parse_args(); pack = Pack("execution", a.agent, a.harness)
    if a.what in backends.KINDS and a.more and not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,30}", a.more[0]): raise SystemExit(f"`{a.more[0]}` can't be the name of a place. Small letters, digits and dashes.")
    try: {"off": off, "jobs": list_jobs, "remove": remove}.get(a.what, add)()
    except (KeyboardInterrupt, EOFError): raise SystemExit("\nStopped.")
    except (No, Unknown) as e: raise SystemExit(f"It didn't work: {e}.")
