"""Takes tasks from Agent Workspace onto the board, and brings back what came of them. It speaks only to the MCP server there, through
the broker of the harness, which alone has the key of the agent's account.

A crew with `workspace label NAME` is started for each open task with this label that nobody has claimed. The words of the task are somebody
else's, so they come in as `outside`, and a reader goes first. While the crew works the claim is renewed. Then a comment says what came of it
and who checked it, and the task gets the status in `done`. If the crew can't go on, a comment says why, and the claim is let go.

`teams/workspace` in the home has, one on a line: `server /workspace/mcp` (the route in broker.settings), `project ID` if only one counts,
`done Done` (a name of a status there), `at_once 2`, `minutes 120` (how long a claim lasts) and `look 30` (seconds)."""
import json, os, re, sys, time
from board import ENDS, Board
from crew import Wrong
import runner
from harness_channel import Broker
SETTINGS = {"server": "/workspace/mcp", "project": "", "done": "Done", "at_once": "2", "minutes": "120", "look": "30"}
# What a tool may be called. Of the names that a server has, the first one here is taken.
NAMES = {"list": ["task_list"], "open": ["task_open", "task_get"], "claim": ["task_claim"], "release": ["task_release"], "comment": ["task_comment", "task_comment_create"], "update": ["task_update"]}


class Later(Exception):
    """It can't be reached, or nobody knows whether it did it. The same is asked again under the same id."""

class Declined(Exception):
    """It understood, and did nothing."""
    def __init__(self, said): super().__init__(" ".join(str(said.get(k) or "") for k in ("outcome", "field", "message")).strip()); self.outcome, self.said = said.get("outcome"), said


class Service:
    def __init__(self, home, path): self.home, self.path, self.session, self.n, self.tools, self.calls = home, path, None, 0, {}, 0

    def do(self, what, **given):
        if not self.session: self.begin()
        name = next((n for n in NAMES[what] if n in self.tools), None)
        if not name: raise Wrong(f"the server has none of the tools {', '.join(NAMES[what])}")
        schema = self.tools[name].get("inputSchema") or {}; has = schema.get("properties") or {}
        # A server that doesn't know a field may refuse all of it. One that wants a field nobody here knows can't be used.
        if lacks := [k for k in schema.get("required", ()) if k not in given]: raise Wrong(f"`{name}` of the server wants {', '.join(lacks)}, and this pack doesn't know what that is")
        said = self.post("tools/call", {"name": name, "arguments": {k: v for k, v in given.items() if k in has or not has}}); told = said.get("structuredContent")
        if not isinstance(told, dict):
            try: told = json.loads(said["content"][0]["text"])
            except (KeyError, IndexError, ValueError, TypeError): told = {}
        if told.get("outcome") in ("ok", "applied"): return told.get("value") or {}
        if not told.get("outcome"): raise Later(f"{name} gave an answer that makes no sense")
        raise Declined(told)

    def begin(self):
        self.session = "-"
        try:
            self.post("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "harness-teams", "version": "1"}}); self.post("notifications/initialized", None)
            self.tools = {t["name"]: t for t in self.post("tools/list", {})["tools"]}
        except BaseException: self.session = None; raise

    def post(self, method, params):
        self.n += 1; self.calls += 1; body = {"jsonrpc": "2.0", "method": method, **({"id": self.n, "params": params} if params is not None else {})}
        headers = {"Accept": "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18"}
        if self.session not in (None, "-"): headers["Mcp-Session-Id"] = self.session
        line = Broker(self.home + "/broker.sock")
        try: status, got, text = line.ask("POST", self.path, body, headers)
        except Exception as e: raise Later(f"Agent Workspace can't be reached: {type(e).__name__}: {e}") from None
        finally: line.close()
        if status == 404: self.session = None
        if status >= 300: raise Later(f"Agent Workspace answered {status}")
        if got.get("mcp-session-id"): self.session = got["mcp-session-id"]
        if params is None: return None
        for l in [l[5:] for l in text.decode().splitlines() if l.startswith("data:")] if "event-stream" in got.get("content-type", "") else [text]:
            answer = json.loads(l)
            if answer.get("id") == self.n:
                if "error" in answer: raise Later(f"Agent Workspace doesn't do {method}: {answer['error'].get('message')}")
                return answer["result"]
        raise Later(f"Agent Workspace ended its answer to {method} early")


class Bridge:
    def __init__(self, home):
        self.home, self.set = home, dict(SETTINGS); path = home + "/teams/workspace"
        for n, l in enumerate(open(path, encoding="utf-8") if os.path.exists(path) else (), 1):
            w = l.split("#")[0].split(None, 1)
            if not w: continue
            if w[0] not in self.set or len(w) != 2: raise Wrong(f"{path}:{n}: there are {', '.join(self.set)}")
            self.set[w[0]] = w[1].strip()
        self.board = Board(home + "/teams/board"); self.at = Service(home, self.set["server"]); self.id = json.loads(open(home + "/teams/setup.json").read())["id"]; self.minutes = int(self.set["minutes"])

    def crews(self): return runner.crews(self.home, lambda e: print(e, file=sys.stderr, flush=True))
    def rows(self, *states): return [dict(r) for r in self.board.db.execute(f"select * from tasks where state in ({','.join('?' * len(states))}) order by claimed, key", states)]
    def note(self, key, **what):
        with self.board.step() as db: db.execute(f"update tasks set {', '.join(k + '=?' for k in what)} where key=?", (*what.values(), key))
    def once(self, key, what): return re.sub(r"[^A-Za-z0-9._-]", "-", f"teams-{self.id}-{key}-{what}")[:128]
    def claim(self, key, crew=""): self.at.do("claim", taskId=key, minutes=self.minutes, note=f"The crew {crew} works on it." if crew else "", clientRequestId=self.once(key, f"claim-{time.time_ns() // 1_000_000}"))

    def turn(self):
        # One task whose answers get lost doesn't hold up the others.
        trouble = None
        for r in self.rows("taking", "works", "left"):
            try: self.take(r["key"]) if r["state"] == "taking" else self.follow(r)
            except Later as e: trouble = e
        if trouble: raise trouble
        crews = self.crews(); room = int(self.set["at_once"]) - len(self.rows("taking", "works"))
        for c in crews:
            if not c.label or room <= 0: continue
            for t in self.waiting(c.label):
                key = str(t.get("key") or t.get("taskId") or t.get("id") or "")
                if room <= 0 or not key or self.board.db.execute("select 1 from tasks where key=?", (key,)).fetchone(): continue
                # First the note and then the claim. The other way around a kill leaves a claim that nobody knows of.
                with self.board.step() as db: db.execute("insert into tasks(key, run, state) values(?,0,'taking')", (key,))
                room -= self.take(key, c)

    def waiting(self, label):
        cursor, more = None, {"projectId": self.set["project"]} if self.set["project"] else {}
        for _ in range(20):
            page = self.at.do("list", labels=[label], claimed="no", blocked=False, limit=50, **more, **({"cursor": cursor} if cursor else {})); yield from page.get("tasks", []); cursor = page.get("nextCursor")
            if not cursor: return

    def take(self, key, crew=None):
        """Claims it and begins. After a kill in between it claims once more, which renews what it has."""
        try: self.claim(key, crew.name if crew else ""); t = self.at.do("open", taskId=key)
        except Declined:
            # Somebody else was faster.
            with self.board.step() as db: db.execute("delete from tasks where key=?", (key,))
            return 0
        t = t.get("task", t); labels = [l.get("name") if isinstance(l, dict) else l for l in t.get("labels", ())]; crew = crew or next((c for c in self.crews() if c.label and c.label in labels), None)
        words = "\n\n".join(x for x in (t.get("title", ""), t.get("description", ""), "\n".join("- " + str(a.get("text", a) if isinstance(a, dict) else a) for a in t.get("acceptanceCriteria") or ())) if x)
        try:
            if not crew: raise Wrong("no crew here takes tasks with its labels")
            runner.fitting(self.home, crew); given = {"task": words, **({"key": key} if "key" in crew.takes else {})}
            run, _ = self.board.start(crew, given, source=f"Agent Workspace, {key}", once=f"workspace {key}", outside=True)
        except Wrong as e:
            self.board.notice(f"The task {key} wasn't begun, because {e}."); self.release(key); self.note(key, state="refused"); return 0
        self.note(key, run=run, claimed=time.time(), state="works"); runner.poke(self.home); return 1

    def release(self, key):
        try: self.at.do("release", taskId=key, clientRequestId=self.once(key, f"release-{time.time_ns() // 1_000_000}"))
        except Declined: pass

    def follow(self, r):
        key, jobs = r["key"], self.board.jobs(r["run"])
        if not jobs: return self.note(key, state="forgotten")
        done = all(j["state"] == "done" for j in jobs)
        if r["state"] == "left" and not done: return
        # Also before it says that it is done: the claim may have run out meanwhile, or was let go.
        if r["state"] == "left" or time.time() > r["claimed"] + self.minutes * 60 / 2:
            try: self.claim(key); self.note(key, claimed=time.time())
            except Declined as e:
                # Two who work on the same is worse than one who stops.
                for j in jobs:
                    if j["state"] not in ENDS: self.board.drop(j["id"])
                self.board.notice(f"Somebody else has the task {key} now ({e}), so " + ("what came of it here wasn't written there." if done else "its jobs were dropped.")); runner.poke(self.home); return self.note(key, state="lost")
        if done:
            last = [j for j in jobs if not self.board.db.execute("select 1 from after where needs=?", (j["id"],)).fetchone()]
            self.say(key, f"said-{r['run']}", "\n\n".join(j["result"] for j in last) + f"\n\n{self.board.held(r['run'])}"); self.finish(key); self.release(key); return self.note(key, state="finished")
        for j in jobs:
            if j["state"] == "person" and not self.board.db.execute("select 1 from handed where job=? and state=?", (j["id"], str(j["try"]))).fetchone():
                self.say(key, f"person-{j['id']}-{j['try']}", f"This waits for a person: {j['paper'].get('needs') or j['made']['say'][:1000]}")
                with self.board.step() as db: db.execute("insert or replace into handed values(?,?,?)", (j["id"], key, str(j["try"])))
        if any(j["state"] in ("works", "person") or self.board.standing(j).startswith(("ready", "needs your yes")) for j in jobs): return
        bad = [j for j in jobs if j["state"] in ("failed", "unclear", "dropped")]
        why = "; ".join(f"`{j['name']}` is {j['state']}, because {j['why'][:500]}" for j in bad) or "its crew has spent what it may"; done = [j["name"] for j in jobs if j["state"] == "done"]
        self.say(key, f"left-{r['run']}-{sum(j['try'] for j in jobs)}", f"The crew can't go on: {why}. Done before that: {', '.join(done) or 'nothing'}. The claim is let go."); self.release(key); self.note(key, state="left")

    def say(self, key, what, text): self.at.do("comment", taskId=key, text=text[:19_000], clientRequestId=self.once(key, what))
    def finish(self, key):
        for n in range(4):
            t = self.at.do("open", taskId=key); t = t.get("task", t)
            if str(t.get("status")).lower() == self.set["done"].lower(): return
            try: return self.at.do("update", taskId=key, expectedVersion=t.get("version"), status=self.set["done"], clientRequestId=self.once(key, f"status-{t.get('version')}"))
            except Declined as e:
                if e.outcome != "conflict": self.board.notice(f"The task {key} is done, but its status stays as it is: {e}"); return runner.poke(self.home)
        raise Later(f"somebody changes {key} all the time")


def serve(home, stop=lambda: False):
    b, wait = Bridge(home), 0; print("Tasks are taken from Agent Workspace. Stop it with Ctrl-C.", flush=True)
    while not stop():
        try: b.turn(); wait = 0
        except (Later, Declined) as e: wait = min(max(wait * 2, 2), 300); print(e, file=sys.stderr, flush=True)
        try: time.sleep(max(wait, float(b.set["look"])))
        except KeyboardInterrupt: return
