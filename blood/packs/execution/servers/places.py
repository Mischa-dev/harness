#!/usr/bin/env python3
"""Runs programs where the owner allows it, for an agent: an MCP server with nothing but Python 3.9.

    places.py FOLDER      with `places` in it. ../README.md says how it is set up, and what the lines are

The agent names a place, a program and what to give it. Which machine that is, which image, which programs, how long and how large
stands in the owner's file, and nothing the agent says changes it."""
import json, os, sys
import bundle, jobs, mcp
from backends import Unknown
from walls import Area, No, parts_of, shown

PIECE = 8000
START = ("Run a program in a place that your owner set up: {}. It gets a copy of your work area, so nothing here changes until you `bring` it. There is no shell: `args` are given as they are. "
         "It goes on by itself if it takes longer than `wait`, and you are told when it is over.")
TOOLS = [
    mcp.tool("start", START, {"place": ("string", ""), "program": ("string", ""), "args?": ("strings", ""), "dir?": ("string", "a folder of the work area"), "seconds?": ("integer", "its limit, if the place's own is too long"), "wait?": ("integer", "seconds to wait for its end, 20 unless given, at most 300")}),
    mcp.tool("job", "What a job does or did: its state, the end of what it said, and which files it changed. Without `number`, all of them.", {"number?": ("integer", ""), "from?": ("integer", "the byte of its output to read from"), "wait?": ("integer", "seconds to wait for its end, at most 300")}),
    mcp.tool("stop", "Stop a job, with all that it started.", {"number": ("integer", "")}),
    mcp.tool("bring", "Bring files that a job made or changed into your work area.", {"number": ("integer", ""), "paths": ("strings", "files or folders, or `.` for all")}),
]


class Server:
    def __init__(self, folder):
        self.folder = folder; self.set = jobs.Settings(folder + "/places"); self.area = Area(self.set.work, self.set.settings); self.jobs = jobs.Jobs(folder + "/jobs", self.set); self.jobs.mend()

    def told(self, job, start=None, body=True):
        out = [jobs.summary(job)]; size = job.said()
        if job.over():
            open(job.path("heard"), "w").close(); c = job.spec.get("change")
            if c: out.append("Files that are different there. `bring` takes them here:\n" + bundle.told(c))
            elif c == {}: out.append("It changed no files.")
            if job.spec.get("not_back"): out.append(f"{len(job.spec['not_back'])} things stay there, such as links that lead out: {shown(job.spec['not_back'][0])}")
        if body and size:
            at = max(0, size - PIECE) if start is None else max(0, min(start, size))
            with open(job.path("output"), "rb") as f: f.seek(at); said = f.read(PIECE).decode("utf-8", "replace")
            out.append(f"What it said, bytes {at} to {min(size, at + PIECE)} of {size}:\n{said}")
        elif body: out.append("It has said nothing.")
        return mcp.text("\n\n".join(out))

    def start(self, a):
        p = self.set.places.get(a.get("place"))
        if not p: raise No(f"there is no place `{shown(str(a.get('place')))}`. There are {', '.join(self.set.places)}")
        program, args = a.get("program") or "", a.get("args") or []
        if not program or program.startswith("-") or "\0" in program or any("\0" in x for x in args): raise No("that is no program")
        if program not in p["run"] and "*" not in p["run"]: raise No(f"in `{p['name']}` you may only run {', '.join(p['run']) or 'nothing yet'}")
        dir = "/".join(parts_of(a.get("dir") or ""))
        if dir and (why := self.area.why_not(dir, changing=False)): raise No(f"`dir`: {why}")
        return self.told(self.jobs.wait(self.jobs.start(p, [program, *args], self.area, dir, max(1, a["seconds"]) if a.get("seconds") else None), max(0, min(300, a.get("wait", 20)))))

    def job(self, a):
        if a.get("number") is None: return mcp.text("\n".join(jobs.summary(j) + " " + shown(" ".join(j.spec["command"]), 80) for j in self.jobs.all()[-20:]) or "There are no jobs yet.")
        j = self.jobs.find(a["number"])
        if not j.over() and not j.kept(): self.jobs.keep(j)
        j = self.jobs.again(j)
        return self.told(self.jobs.wait(j, max(0, min(300, a.get("wait") or 0))), a.get("from"))

    def stop(self, a): return self.told(self.jobs.stop(self.jobs.find(a["number"])), body=False)

    def bring(self, a):
        """Each file on its own, by the walls, and only if it is here as it was when the job began."""
        j = self.jobs.find(a["number"]); c = j.spec.get("change")
        if not j.over(): raise No("it isn't over yet")
        if not c: raise No("there is nothing of it to bring")
        want = [parts_of(p) for p in a.get("paths") or []]; names = [p for p in sorted(c) if any(parts_of(p)[:len(w)] == w for w in want)]
        if not names: raise No("it changed no files of that name")
        rules, done, left, back = self.area.rules(), [], [], Area(j.path("back"))
        for p in names:
            why = self.area.why_not(p, rules); now = self.area.is_now(p); is_ = now and (["link", now[1]] if now[0] == "link" else ["file", bundle.digest(now[1]), now[2]] if now[0] == "file" else [now[0]]); then = back.is_now(p)
            new = None if c[p] == "gone" else ["link", then[1]] if then and then[0] == "link" else ["file", bundle.digest(then[1]), then[2]] if then else 0
            if new == 0: why = why or "it isn't kept any more"
            if not why and is_ == new: done.append(p); continue       # It was brought before.
            if not why and is_ != j.spec["have"].get(p): why = "it was changed here since the job began"
            if why: left.append(f"{shown(p)}: {why}"); continue
            try:
                if c[p] == "gone": self.area.drop(p)
                elif then[0] == "link": self.area.put(p, b"", link=then[1])
                else: self.area.put(p, then[1], then[2])
                done.append(p)
            except (No, OSError) as e: left.append(f"{shown(p)}: {e if isinstance(e, No) else e.strerror}")
        return mcp.text((f"{len(done)} files are as the job left them" + (":\n" + bundle.told({p: c[p] for p in done}) if done else ".")) + ("\n\nNOT brought:\n" + "\n".join(left[:40]) if left else ""), failed=not done)

    def use(self, name, a):
        try: return {"start": self.start, "job": self.job, "stop": self.stop, "bring": self.bring}[name](a)
        except No as e: return mcp.text(str(e)[:1].upper() + str(e)[1:] + ".", True)
        except Unknown as e: return mcp.text(f"Nobody can say: {e}.", True)


def tools(set_):
    about = "; ".join(f"`{p['name']}` ({p['about'] or p['kind']}: {', '.join(p['run'][:8]) or 'nothing'})" for p in set_.places.values()) or "none yet"
    return [{**t, "description": t["description"].format(about)} if t["name"] == "start" else t for t in TOOLS]

def main(folder):
    try: s = Server(folder)
    except (No, OSError) as e: sys.exit(f"{e}")
    for line in sys.stdin.buffer:
        try: m = json.loads(line)
        except ValueError: continue
        if (r := mcp.answer(m, "places", tools(s.set), s.use)) is not None: mcp.say(r)

if __name__ == "__main__": main(os.path.realpath(sys.argv[1]))
