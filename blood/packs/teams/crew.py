"""A crew as its owner writes it down: who does what, after what, and what has to hold then. One setting on a line, as everywhere
in the harness, so a change to it can be read in Git. README.md lists all words.

    takes version version
    job notes
      by writer
      must there file notes/{version}.md
      say Write notes/{version}.md about what changed.
    job read
      by person Mara
      after notes
      say Read notes/{version}.md. Can it go out?
"""
import hashlib, json, re

NAME = r"[a-z0-9][a-z0-9-]{0,39}"
# What a value may look like. Those of the second kind can be anybody's words, so only an owner gives them.
SAFE = {"number": r"-?\d{1,15}(\.\d{1,9})?", "date": r"\d{4}-\d\d-\d\d", "version": r"v?\d{1,9}(\.\d{1,9}){0,4}", "id": r"([A-Z]{1,10}-)?[0-9a-f-]{1,64}"}
OWNERS = {"word": r"[A-Za-z0-9][A-Za-z0-9._/@:+-]{0,99}", "text": r"(?s).{1,4000}"}
MOST_JOBS, MOST_TRIES, LONGEST = 40, 5, 30 * 86400
SPAN = {"m": 60, "h": 3600, "d": 86400}


class Wrong(Exception):
    """What is wrong with a crew or with what it was given, in words for its owner."""


def digest(value): return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()

def span(text):
    m = re.fullmatch(r"(\d{1,4})([mhd])", text)
    if not m or not 0 < int(m[1]) * SPAN[m[2]] <= LONGEST: raise Wrong(f"`{text}` isn't a time such as 30m, 2h or 3d, and 30 days is the longest")
    return int(m[1]) * SPAN[m[2]]

def holes(text): return re.findall(r"\{([a-z][a-z0-9_]*)\}", text)

def fill(text, values): return re.sub(r"\{([a-z][a-z0-9_]*)\}", lambda m: values.get(m[1], m[0]), text)

def fits(kind, value):
    return value in kind.split("|") if "|" in kind else bool(re.fullmatch({**SAFE, **OWNERS}[kind], value))


class Crew:
    def __init__(self, name, text):
        if not re.fullmatch(NAME, name): raise Wrong(f"a crew can't be called `{name}`. Small letters, digits and - are fine")
        self.name, self.text, self.about, self.takes, self.limit, self.every, self.on, self.label, self.jobs = name, text, "", {}, 0.0, "", None, "", []
        job = None
        for n, words, more in self._lines(text):
            try: job = self._job(job, words, more) if job and words[0] != "job" else self._new(words) if words[0] == "job" else self._top(words)
            except Wrong as e: raise Wrong(f"{name}.crew:{n}: {e}") from None
        try: self._whole()
        except Wrong as e: raise Wrong(f"{name}.crew: {e}") from None

    @staticmethod
    def _lines(text):
        """Each line with its number, and for a bare `say` the lines below that stand further in."""
        lines, i = text.split("\n"), 0
        while i < len(lines):
            line, n, i = lines[i], i + 1, i + 1
            if not line.strip() or line.strip().startswith("#"): continue
            deep, more = len(line) - len(line.lstrip()), []
            if line.strip() == "say":
                while i < len(lines) and (not lines[i].strip() or len(lines[i]) - len(lines[i].lstrip()) > deep): more.append(lines[i]); i += 1
                edge = min((len(l) - len(l.lstrip()) for l in more if l.strip()), default=0); more = [l[edge:].rstrip() for l in more]
            yield n, line.strip().split(None, 1) + ([] if " " in line.strip() else [""]), "\n".join(more).strip()

    def _top(self, words):
        what, rest = words[0], words[1].strip()
        if what == "about": self.about = rest
        elif what == "limit":
            if not re.fullmatch(r"\d{1,5}(\.\d{1,4})?", rest): raise Wrong("`limit` is an amount in dollars, such as 2.50")
            self.limit = float(rest)
        elif what == "every":
            if not rest: raise Wrong("`every` needs a time: daily 08:00, weekdays 08:00, weekly 2027-01-04 08:00 or a line of cron")
            self.every = rest
        elif what == "takes":
            m = re.fullmatch(r"([a-z][a-z0-9_]*)\s+(\S+)(?:\s*=\s*(.+))?", rest)
            if not m: raise Wrong("write `takes NAME KIND`, and ` = VALUE` behind it if it can be left out")
            kind = m[2]
            if kind != "outside" and "|" not in kind and kind not in {**SAFE, **OWNERS}: raise Wrong(f"there is no kind `{kind}`. There are {', '.join([*SAFE, *OWNERS])}, outside, and a choice such as low|high")
            if m[1] in self.takes: raise Wrong(f"`{m[1]}` is there twice")
            if m[3] is not None and (kind == "outside" or not fits(kind, m[3].strip())): raise Wrong(f"`{m[3]}` is no {kind}")
            self.takes[m[1]] = (kind, m[3].strip() if m[3] else None)
        elif what == "on":
            name, *pairs = rest.split() or [""]
            if not re.fullmatch(NAME, name) or self.on: raise Wrong("write `on EVENT NAME=path.in.its.json`, once")
            self.on = {"event": name, "gives": {}, "if": {}}
            for p in pairs:
                k, eq, path = p.partition("=")
                if not eq or not path: raise Wrong(f"`{p}` isn't NAME=path")
                self.on["if" if k.startswith("if:") else "gives"][k[3:] if k.startswith("if:") else k] = path
        elif what == "workspace":
            m = re.fullmatch(r"label\s+(\S.*)", rest)
            if not m: raise Wrong("write `workspace label NAME`: tasks with this label are taken from Agent Workspace")
            self.label = m[1]
        else: raise Wrong(f"there is no `{what}` here. Before the first `job` there are about, takes, limit, every, on and workspace")

    def _new(self, words):
        name = words[1].strip()
        if not re.fullmatch(NAME, name): raise Wrong(f"a job can't be called `{name}`")
        if any(j["name"] == name for j in self.jobs): raise Wrong(f"there are two jobs called `{name}`")
        self.jobs.append({"name": name, "by": "", "person": "", "after": [], "changes": None, "must": [], "all": False, "yes": False, "tries": 2, "within": 7200, "hears": [], "say": ""})
        return self.jobs[-1]

    def _job(self, j, words, more):
        what, rest = words[0], words[1].strip()
        if what == "by":
            m = re.fullmatch(r"person\s+(\S.*)", rest)
            if m: j["person"] = m[1]
            elif re.fullmatch(r"[A-Za-z0-9_-]{1,48}", rest) and rest != "person": j["by"] = rest
            else: raise Wrong("`by` is the name of an agent, or `person` and a name")
        elif what == "after": j["after"] += [a for a in rest.split() if a not in j["after"]]
        elif what == "changes": j["changes"] = [] if rest == "nothing" else (j["changes"] or []) + rest.split()
        elif what == "must" and rest == "all before": j["all"] = True
        elif what == "must":
            if not re.fullmatch(r"[A-Za-z0-9_-]+\s+\S.*", rest): raise Wrong("write `must NAME run PROGRAM`, as in an agent's settings, or `must all before`")
            j["must"].append(rest)
        elif what == "yes": j["yes"] = True
        elif what == "tries":
            if not rest.isdigit() or not 1 <= int(rest) <= MOST_TRIES: raise Wrong(f"`tries` is 1 to {MOST_TRIES}")
            j["tries"] = int(rest)
        elif what == "within": j["within"] = span(rest)
        elif what == "hears": j["hears"] += rest.split()
        elif what == "say": j["say"] = more or rest
        else: raise Wrong(f"there is no `{what}` in a job. There are by, after, changes, must, yes, tries, within, hears and say")
        return j

    def _whole(self):
        if not self.jobs: raise Wrong("there is no `job` in it")
        if len(self.jobs) > MOST_JOBS: raise Wrong(f"it has {len(self.jobs)} jobs, and {MOST_JOBS} is the most")
        names = [j["name"] for j in self.jobs]
        for j in self.jobs:
            at = f"job `{j['name']}`"
            if not j["by"] and not j["person"] or j["by"] and j["person"]: raise Wrong(f"{at} needs one `by`")
            if not j["say"]: raise Wrong(f"{at} has no `say`, so nobody knows what to do")
            if j["person"] and (j["must"] or j["all"] or j["yes"]): raise Wrong(f"{at} is for a person, so nothing of `must` and `yes` can hold them")
            for a in j["after"]:
                if a not in names: raise Wrong(f"{at} waits for `{a}`, and there is no such job")
            if j["all"] and not j["after"]: raise Wrong(f"{at} has `must all before`, and nothing comes before it")
            for text in [j["say"], *j["must"], *(j["changes"] or [])]:
                for h in holes(text):
                    if h not in self.takes: raise Wrong(f"{at} uses {{{h}}}, and no `takes` says what that is")
                    if self.takes[h][0] == "outside": raise Wrong(f"{at} uses {{{h}}}, which is somebody else's words, as if they were yours. Write `hears {h}`, and a reader goes first")
            for h in j["hears"]:
                if self.takes.get(h, ("",))[0] != "outside": raise Wrong(f"{at} hears `{h}`, and no `takes {h} outside` is there")
            for text in j["must"]:
                if any(self.takes[h][0] == "text" for h in holes(text)): raise Wrong(f"{at} has a `text` in a `must`. Only values without spaces can stand there")
        circle(self.jobs)
        if self.every and any(d is None and k != "outside" for k, d in self.takes.values()): raise Wrong("nobody is there to give values when it starts by the clock, so each `takes` needs ` = VALUE`")
        if self.label and (self.takes.get("task", ("",))[0] != "outside" or any(d is None and k not in ("task", "key") for k, (_, d) in self.takes.items())): raise Wrong("`workspace` needs `takes task outside`, and ` = VALUE` for all else but `key`")
        for k in (self.on or {"gives": {}})["gives"]:
            if k not in self.takes: raise Wrong(f"`on` gives `{k}`, and no `takes` says what that is")
            if self.takes[k][0] in OWNERS: raise Wrong(f"`{k}` comes with an event, so anybody could have written it. Its kind has to be one of {', '.join(SAFE)}, a choice or outside")

    def values(self, given, outside=False):
        """What it was started with, looked at. `outside`: it didn't come from the owner."""
        out = {}
        for k in given:
            if k not in self.takes: raise Wrong(f"`{self.name}` takes no `{k}`")
        for k, (kind, other) in self.takes.items():
            v = given.get(k)
            if v is None and kind == "outside": continue
            v = other if v is None else str(v)
            if v is None: raise Wrong(f"`{self.name}` needs `{k}`, which is a {kind}")
            if kind == "outside": out[k] = v[:20_000]; continue
            if outside and kind in OWNERS and v != other: raise Wrong(f"`{k}` is a {kind}, and that has to come from you")
            if not fits(kind, v): raise Wrong(f"`{k}` isn't a {kind}: {v[:60]!r}")
            out[k] = v
        return out

    def made(self, values):
        """The jobs with the values in them."""
        plain = {k: v for k, v in values.items() if self.takes[k][0] != "outside"}
        jobs = [{**j, "say": fill(j["say"], plain), "must": [fill(m, plain) for m in j["must"]], "changes": None if j["changes"] is None else [fill(c, plain) for c in j["changes"]], "hears": {h: values[h] for h in j["hears"] if h in values}} for j in self.jobs]
        for j in jobs:
            if j["all"]: j["must"] = everything(j, jobs)
        return jobs


def circle(jobs):
    """Says which jobs wait for each other in a circle."""
    after, done = {j["name"]: j["after"] for j in jobs}, set()
    def walk(n, path):
        if n in path: raise Wrong("these wait for each other in a circle: " + " -> ".join([*path[path.index(n):], n]))
        if n in done: return
        for a in after[n]: walk(a, [*path, n])
        done.add(n)
    for n in after: walk(n, [])

def before(j, jobs):
    """All that had to be done for it, however far back, in the order of the crew."""
    by, out, left = {x["name"]: x for x in jobs}, set(), list(j["after"])
    while left:
        n = left.pop()
        if n not in out: out.add(n); left += by[n]["after"]
    return [x for x in jobs if x["name"] in out]

def everything(j, jobs):
    """What it has to pass, with all that those before it had to pass. That held once, and what came later may have broken it."""
    own = [m.split(None, 1) for m in j["must"]]; out = {n: rest for n, rest in own}
    for x in before(j, jobs):
        for m in x["must"]:
            n, rest = m.split(None, 1)
            if out.get(n, rest) != rest: n = f"{x['name']}-{n}"
            out[n] = rest
    return [f"{n} {rest}" for n, rest in out.items()]
