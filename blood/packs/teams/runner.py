"""What carries the jobs of the board to the agents, and looks what came of them. It speaks to the harness only through its socket,
as you do, and keeps nothing in its head: whatever it would lose if it were killed now is on the board or in the harness's log."""
import json, os, re, select, shlex, socket, sqlite3, sys, threading, time
sys.path.insert(0, os.environ.get("HARNESS_SDK") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "sdk", "python"))
from harness_channel import Line, plain
from board import Board, quoted
from crew import Crew, Wrong, before

# What an agent can do without anyone outside of its work area noticing. Whatever isn't named here counts as noticed.
INSIDE = {"look", "find", "write", "edit", "move", "run", "git", "recall", "more", "rest", "remember", "forget", "remind", "wait_for", "cancel", "skill", "learn", "delegate", "send_file"}
NEEDS = re.compile(r"(?m)^\W*NEEDS A PERSON:\s*(.+(?:\n.+)*)")
SHOWN = 6000   # The longest question that is asked in a chat. All of it has to be there before anyone can say yes.


class Trouble(Exception):
    """The harness says no to a line."""


class Harness:
    """Lines to the harness and back. A new connection for each, since it may have been restarted since."""
    def __init__(self, home): self.home, self.asked = home, 0
    def ask(self, seconds=15, **line):
        self.asked += 1; line["id"] = self.asked
        with Line(self.home) as l:
            l.send(line)
            for got in l.lines(seconds):
                if got.get("id") == line["id"]:
                    if got.get("trouble"): raise Trouble(got["trouble"])
                    return got
        raise OSError("the harness doesn't answer")
    def give(self, life, **line):
        """Has a life hear something, and comes back when it is on the disk."""
        with Line(self.home) as l:
            l.send({"new": life}); l.send({"to": life, **line})
            for got in l.lines(30):
                if got.get("kept") == line.get("key") and got.get("from", life) == life: return
                if got.get("trouble"): raise Trouble(got["trouble"])
        raise OSError("the harness doesn't answer")
    def asks(self, life, **line):
        """Has it hear something that ends in a question to the owner, and listens for that. Whoever answers fast is quicker than looking."""
        with Line(self.home) as l:
            l.send({"new": life}); l.send({"to": life, **line})
            for got in l.lines(3):
                if got.get("trouble"): raise Trouble(got["trouble"])
                if "needs_yes" in got and got.get("from") == life: return [{**got, "call": got["needs_yes"]}]
        return []
    def stop(self, life):
        with Line(self.home) as l: l.send({"to": life, "stop": True}); list(l.lines(0.3))
    def life(self, name, last=1000):
        """What happened in it, oldest first."""
        out, to = [], {}
        while True:
            got = self.ask(show="life", of=name, last=last, **to); out = got.get("things", []) + out
            if not got.get("first") or got["first"] == to.get("before") or not got.get("things"): return out
            to = {"before": got["first"]}
    def agent(self, name): return self.ask(show="agent", of=name)
    def wake(self, agent):
        """Has it read its settings again."""
        with Line(self.home) as l: l.send({"wake": agent}); list(l.lines(0.3))
    def erase(self, life):
        with Line(self.home) as l:
            l.send({"remove": life})
            for got in l.lines(15):
                if got.get("removed") or got.get("trouble"): return


def setting(home, agent, name):
    """The last line `name VALUE` of an agent's settings, or nothing."""
    try: text = open(f"{home}/agents/{agent}/settings", encoding="utf-8").read()
    except OSError: return ""
    found = re.findall(rf"(?m)^{name}[ \t]+([^#\n]+)", text); return found[-1].strip() if found else ""

def files_of(home):
    """The folder that an agent works in. Without `files` in its settings each job gets a new one of its own."""
    seen = {}
    def of(agent):
        f = setting(home, agent, "files"); seen["n"] = seen.get("n", 0) + 1; return os.path.realpath(f) if f else f"own {agent} {seen['n']}"
    return of

def fitting(home, crew):
    """What can be known beforehand about whether these agents can do this."""
    for j in crew.jobs:
        if j["by"] and not os.path.exists(f"{home}/agents/{j['by']}/settings"): raise Wrong(f"job `{j['name']}` is for {j['by']}, and there is no such agent. harness new {j['by']} makes one")
        if j["all"]:
            for x in before(j, crew.jobs):
                if x["must"] and (not setting(home, x["by"], "files") or os.path.realpath(setting(home, x["by"], "files")) != os.path.realpath(setting(home, j["by"], "files") or "/")):
                    raise Wrong(f"job `{j['name']}` has `must all before`, but {x['by']} works in another folder than {j['by']}. Give both the same `files` in their settings")


def seen_of(h, j):
    """What the harness says about the try that has this job now. Only what came after our last words to it counts."""
    name, paper = j["life"], j["paper"]; turns = [t for t in paper.get("turns", [])]; mark = opening(j, len(turns))
    things = h.life(name); at = next((i for i in range(len(things) - 1, -1, -1) if things[i]["kind"] == "said" and things[i]["who"] == "you" and things[i]["text"].startswith(mark)), None)
    if at is None: return {"there": False, "gone": paper.get("told", -1) >= len(turns), "rests": paper.get("told", -1) >= len(turns), "things": things}
    a = h.agent(name); me = a["agent"]; after = things[at + 1:]; begun = next((i for i, t in enumerate(things) if t["kind"] == "said" and t["who"] == "you" and t["text"].startswith(opening(j, 0))), 0)
    said = [t for t in after if t["kind"] == "said" and t["who"] == name]; notes = [t["text"] for t in after if t["kind"] == "note"]; calls = [t for t in things[begun:] if t["kind"] == "call"]
    out = {"there": True, "cost": me.get("total", 0) / 1e6, "acts": [], "outside": any(t.get("outside") or t["kind"] in ("outside", "reader") for t in things)}
    for t in calls:
        try: given = json.loads(t["text"])
        except ValueError: given = {}
        if t["tool"] in ("write", "edit", "move"): out.setdefault("changed", []); p = given.get("path", "?"); out["changed"] += [p] if p not in out["changed"] else []
        if t["tool"] not in INSIDE and not (t["tool"] == "say" and given.get("to") in ("owner", "")): out["acts"].append(t["tool"] + (f" to {given['to']}" if t["tool"] == "say" and given.get("to") else ""))
    last = next((n for n in reversed(notes) if n.startswith(("you stopped it", "it gave up", "goes on"))), "")
    if me.get("questions"): q = me["questions"][0]; out["held"] = f"it needs your yes for {q['tool']}"
    elif me.get("paused"): out["held"] = f"it is paused, because {me['paused']}"
    idle = not me.get("busy") and not me.get("workers") and not me.get("questions")
    if idle and last.startswith("you stopped it"): return {**out, "rests": True, "ended": "stopped", "words": said[-1]["text"] if said else ""}
    if idle and last.startswith("it gave up"): return {**out, "rests": True, "ended": "gave up", "words": said[-1]["text"] if said else ""}
    # Whoever set itself a reminder means to go on.
    if not idle or me.get("paused") or not said or after_words(after, name) or any(d["at"] and not d.get("paused") for d in a.get("due", ())): return out
    p = h.ask(show="proof", of=name)
    if j["made"]["must"] and p.get("stage") != "done": return out
    words = whole(h, name, said[-1]); out |= {"rests": True, "words": words, "verdict": p.get("verdict", "") if j["made"]["must"] or p.get("verdict") else "", "work": p.get("work", ""), "checks": p.get("checks") or []}
    out["found"] = "; ".join(f"{c['name']}: {c['outcome']}{' (' + c['said'][-300:].strip() + ')' if c.get('said') and c['outcome'] != 'passed' else ''}" for c in out["checks"] if c["outcome"] != "passed")
    if m := NEEDS.search(words): out["needs"] = m[1].strip()[:2000]
    return out

def after_words(things, name):
    """Whether something was still done after its last words, so that they weren't the last."""
    i = max((i for i, t in enumerate(things) if t["kind"] == "said" and t["who"] == name), default=-1); return any(t["kind"] in ("call", "result") for t in things[i + 1:])

def whole(h, name, thing):
    if not thing.get("cut"): return thing["text"]
    return next((t["text"] for t in h.ask(show="entry", of=name, n=thing["n"]).get("things", []) if t["kind"] == "said"), thing["text"])

def opening(j, turn): return f"Job {j['id']}, try {j['try']}" + (f", answer {turn}:" if turn else "")


class Runner:
    def __init__(self, home, at_once=4, lead="", asks=False, said=lambda text: print(text, flush=True)):
        self.home, self.at_once, self.lead, self.asks, self.said = home, at_once, lead, asks, said
        self.h, self.board, self.files, self.turn = Harness(home), Board(home + "/teams/board"), files_of(home), threading.Lock()

    def once(self):
        """Looks at everything one time, and says whether something moved."""
        moved = False
        with self.turn:
            for l in self.board.lives():
                j = self.board.job(l["job"])
                if j is None or j["state"] != "works" or j["try"] != l["try"]: moved |= self.leave(l["name"])
            for j in self.board.jobs(states=("works",)): moved |= bool(self.safely(self.look, j))
            for j in self.board.ready(self.at_once, self.files):
                got = self.board.begin(j["id"]); moved |= bool(got)
                if got and got["state"] == "works": self.safely(self.look, got)
            self.board.overdue(); self.board.spent(); self.ask_for_yes(); self.tell()
        return moved

    def safely(self, do, j):
        """One job that breaks something here mustn't hold up the others. It stays as it is, and is looked at again."""
        try: return do(j)
        except OSError: raise
        except Exception as e: self.said(f"job {j['id']}: {type(e).__name__}: {e}")

    def leave(self, life):
        """A try that no longer counts. Nothing else begins in its files before it rests."""
        a = self.h.agent(life)["agent"]
        if a.get("busy") or a.get("workers") or a.get("questions"): self.h.stop(life); a = self.h.agent(life)["agent"]
        if a.get("busy") or a.get("workers"): return False
        self.board.ended(life); return True

    def look(self, j):
        late = self.board.clock() > j["until"]; seen = seen_of(self.h, j)
        if not seen["there"] and not seen["gone"]:
            try: self.hand(j, seen["things"])
            except Trouble as e: seen = {"rests": True, "refused": str(e)}
            else: return True
        elif seen["there"] and j["paper"].get("told", -1) < len(j["paper"].get("turns", [])): self.board.told(j["id"], j["try"], len(j["paper"].get("turns", [])))
        if late and seen.get("held") and not seen.get("rests"): late = False   # It is a person who takes long, and not the agent.
        if late and not seen.get("rests"): self.h.stop(j["life"]); seen = seen_of(self.h, j)
        got = self.board.saw(j["id"], j["try"], seen, late); return bool(got and got["state"] != "works")

    def hand(self, j, things):
        """Tells a life what to do. First what only a reader may see, and the rest once that was read. Looking comes before telling: a
        line that is sent again under its key counts once, but what `must` hold with it would count again."""
        turns, hears = j["paper"].get("turns", []), j["paper"].get("hears", [])
        if not turns:
            outside = sum(t["kind"] == "outside" for t in things); read = sum(t["kind"] == "reader" for t in things)
            for i, (what, text) in enumerate(hears):
                if i >= outside: self.h.give(j["life"], news=text or "(nothing)", key=f"j{j['id']}-{j['try']}-h{i}", **{"from": what})
            if read < len(hears): return
        text = f"{opening(j, len(turns))} {turns[-1]}" if turns else j["paper"]["words"]
        self.h.give(j["life"], say=text, key=f"j{j['id']}-{j['try']}-{len(turns)}", must=j["made"]["must"])
        self.board.told(j["id"], j["try"], len(turns))

    # Words to the owner, by way of the lead agent's part. No model has a hand in it.

    def tell(self):
        for n in self.board.db.execute("select * from notices where sent=0 order by id").fetchall():
            self.said(n["text"] + "\n")
            if self.lead: self.h.give(self.lead, say="/board tell " + n["text"], key=f"board-note-{n['id']}-{int(n['at'])}")
            with self.board.step() as db: db.execute("update notices set sent=1 where id=?", (n["id"],))

    def question(self, j):
        m = j["made"]; hears = "".join(f"\n\nIt also hears, through a reader ({k}):\n{quoted(v)}" for k, v in self.board.hears(j))
        return plain(f"Job {j['id']} ({j['name']}) may begin, code {self.board.code(j)}. {m['by']} would hear this:\n\n{self.board.words(j)}{hears}\n\nIt has to hold: {'; '.join(m['must']) or 'nothing'}. It changes: {'anything in its folder' if m['changes'] is None else ', '.join(m['changes']) or 'nothing'}.").strip()

    def ask_for_yes(self):
        """Asks for each job that waits for a yes. The question is one that the harness itself asks the owner, about words that this program wrote."""
        for j in self.board.jobs(states=("open",)):
            if not self.board.standing(j).startswith("needs your yes"): continue
            code = self.board.code(j); row = self.board.db.execute("select * from asked where job=? and code=?", (j["id"], code)).fetchone(); text = self.question(j)
            if not self.asks or not self.lead or len(text) > SHOWN:
                if not row:
                    with self.board.step() as db: db.execute("insert into asked values(?,?,?,-1,?)", (j["id"], code, "", self.board.clock()))
                    self.board.notice(f"Job {j['id']} ({j['name']}) waits for your yes, in a terminal: teams.py yes {j['id']}")
                continue
            if not row:
                with self.board.step() as db: db.execute("insert into asked values(?,?,?,0,?)", (j["id"], code, text, self.board.clock()))
                row = self.board.db.execute("select * from asked where job=? and code=?", (j["id"], code)).fetchone()
            if row["call"] == 0:
                # Sent again after a kill it is the same message, and counts once.
                self.find(row, self.h.asks(self.lead, say="/board ask " + text, key=f"board-yes-{j['id']}-{code}-{int(row['at'])}")); row = self.board.db.execute("select * from asked where job=? and code=?", (j["id"], code)).fetchone()
            if row["call"] > 0: self.answer(j, row)
            elif row["call"] == 0 and self.board.clock() > row["at"] + 60: self.forget(row)   # Nobody saw the question come up. It is asked anew.

    def find(self, row, came):
        """Which question of the harness this is. It has to be about these very words, or a yes to it says nothing about the job."""
        for q in came or self.h.agent(self.lead)["agent"].get("questions", ()):
            try: given = json.loads(q["with"])
            except ValueError: continue
            if q["tool"] == "say" and given.get("to") == "board:yes" and given.get("text") == row["text"]:
                with self.board.step() as db: db.execute("update asked set call=? where job=? and code=?", (q["call"], row["job"], row["code"]))
                return

    def forget(self, row):
        with self.board.step() as db: db.execute("delete from asked where job=? and code=?", (row["job"], row["code"]))

    def answer(self, j, row):
        if any(q["call"] == row["call"] for q in self.h.agent(self.lead)["agent"].get("questions", ())): return
        got = [t for t in self.h.life(self.lead) if t["kind"] == "answer" and t.get("call") == row["call"]]
        if not got: return self.forget(row)   # It ran out. Whoever didn't look is asked again.
        try:
            if got[-1]["yes"]: self.board.allow(j["id"], row["code"], f"by you, asked by {self.lead}")
            else: self.board.drop(j["id"]); self.board.notice(f"Job {j['id']} ({j['name']}) was dropped, because you said no. teams.py again {j['id']} brings it back.")
        except Wrong as e: self.said(str(e))
        self.forget(row)

    # What comes from agents and from reminders, to `board:start` and `board:look`.

    def heard(self, to, text, id_):
        """A letter to the board. The harness asked the owner before it let one of an agent out, or the owner planned it."""
        if to == "yes": return   # What counts is the answer in the harness's log, and not that a letter came.
        try:
            if to == "look": return self.board.notice(listing(self.board))
            if to != "start": raise Wrong(f"nothing here is called {to}")
            words = shlex.split(text.split("start ", 1)[1] if text.split(None, 1)[:1] == ["start"] else text)
            name, given = words[0], dict(w.split("=", 1) for w in words[1:])
            crew = crew_of(self.home, name); fitting(self.home, crew); self.board.start(crew, given, source="a letter", once=f"letter {id_}", outside=True)
        except (Wrong, ValueError, IndexError) as e: self.board.notice(f"Nothing was started by `{text[:200]}`, because {e}.")

    def run(self, stop=lambda: False):
        """Goes on until it is stopped. It sleeps while nothing happens: the harness wakes it, and so does teams.py."""
        poke = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM); at = self.home + "/teams/poke"
        if os.path.exists(at): os.remove(at)
        poke.bind(at); wait, soon, lines = 0, 0.2, []
        try:
            while not stop():
                try:
                    watched = {*(f"{j['made']['by']}:" for j in self.board.jobs() if j["made"]["by"]), *([self.lead] if self.lead else [])}
                    # A line to the harness watches one name, and the last one that it was told. So each has its own.
                    for w in sorted(watched): lines.append(Line(self.home)); lines[-1].send({"watch": w})
                    while not stop():
                        while self.once(): soon = 0.2
                        wait = 0; busy = bool(self.board.lives()) or any(self.board.standing(j).startswith("needs your yes") for j in self.board.jobs(states=("open",)))
                        if any(f"{j['made']['by']}:" not in watched for j in self.board.jobs(states=("works",))): break
                        soon = 0.2 if self.sleep(lines, poke, soon if busy else self.until()) else min(soon * 2, 30)
                except Trouble as e: self.said(f"the harness says: {e}"); time.sleep(2)
                except sqlite3.Error as e: self.said(f"the board: {e}"); time.sleep(2)
                except OSError: wait = min(max(wait * 2, 0.5), 30); select.select([poke], [], [], wait); drain(poke)
                finally:
                    for l in lines: l.wire.close()
                    lines = []
        finally:
            poke.close()
            if os.path.exists(at): os.remove(at)

    def until(self):
        ends = [j["until"] for j in self.board.jobs(states=("person",)) if j["until"]]; return max(1, min([3600, *(e - self.board.clock() + 1 for e in ends)]))

    def sleep(self, lines, poke, seconds):
        """Until something happens that may matter, or for so long. A life says that it rests a moment before its check is written down, so
        after such a line the next look comes soon, and each one after that later."""
        end = time.time() + seconds
        while (left := end - time.time()) > 0:
            if not (ready := select.select([poke, *(l.wire for l in lines)], [], [], left)[0]): return False
            if poke in ready: drain(poke); return True
            heard = []
            for l in lines:
                if l.wire not in ready: continue
                more = l.wire.recv(65536)
                if not more: raise OSError("the harness ended")
                l.rest += more; *whole, l.rest = l.rest.split(b"\n"); heard += whole
            if any(k in v for v in map(json.loads, heard) for k in ("resting", "needs_yes", "answered", "paused", "proof")): return True


def drain(sock):
    while select.select([sock], [], [], 0)[0]: sock.recv(64)

def poke(home):
    """Tells a runner that something is new on the board. If none runs, the next one sees it."""
    s = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM)
    try: s.connect(home + "/teams/poke"); s.send(b"1")
    except OSError: pass
    finally: s.close()

def crew_of(home, name):
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,39}", name): raise Wrong(f"no crew is called `{name[:60]}`")
    try: text = open(f"{home}/teams/crews/{name}.crew", encoding="utf-8").read()
    except FileNotFoundError: raise Wrong(f"there is no crew `{name}` in {home}/teams/crews") from None
    return Crew(name, text)

def crews(home, wrong):
    """All that can be read. One that is broken doesn't hold up the others, and `wrong` hears of it."""
    out = []
    for f in sorted(os.listdir(home + "/teams/crews")):
        try: out += [crew_of(home, f[:-5])] if f.endswith(".crew") else []
        except Wrong as e: wrong(str(e))
    return out

def listing(board, everything=False):
    out = []
    for r in board.runs():
        jobs = board.jobs(r["id"])
        if not jobs or not everything and all(j["state"] in ("done", "dropped") for j in jobs): continue
        out.append((f"{r['crew']} (run {r['id']})" if r["crew"] else "by itself") + (f", ${sum(j['cost'] for j in jobs):.4f}" if any(j["cost"] for j in jobs) else ""))
        for j in jobs:
            who = j["made"]["person"] or j["made"]["by"]; how = {"verified": "done, checked", "person": "done, says a person", "": "done, nobody checked it"}.get(j["verdict"], "done, " + j["verdict"]) if j["state"] == "done" else board.standing(j)
            out.append(f"  {j['id']:>3} {j['name']:<14} {who:<12} {how}" + (f" ({j['note']})" if j["note"] and j["state"] == "works" else "") + (f", try {j['try']}" if j["try"] > 1 else ""))
    return "\n".join(out) or "Nothing is on the board."
