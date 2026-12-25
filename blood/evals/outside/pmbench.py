#!/usr/bin/env python3
"""PM-Bench: does our agent keep delayed promises better than theirs? README.md has the details.

    pmbench.py check --checkout DIR --packages DIR                      their published logs, scored through here
    pmbench.py --pretend perfect --checkout DIR --packages DIR          no model: perfect, silent, late, everything
    pmbench.py --web MODEL --price IN,CACHED,OUT --most DOLLARS --raw FILE --worlds 101-112 --checkout DIR --packages DIR
    pmbench.py report FILE

A world is a week from their generator, by its seed, or `released` for the one they published. Arms: `baseline` and `ledger`
are theirs as they are, `heartbeat` too. With `-clock` they see the time in every step, as our agent always does."""
import datetime, json, re, sys
import bridge
from bridge import Broke, Fail, Gate, Guest, Raw, TookTooLong, answer

ARMS = ["baseline", "ledger", "heartbeat", "baseline-clock", "ledger-clock", "heartbeat-clock", "harness"]
DAYS = {n: i for i, n in enumerate("Monday Tuesday Wednesday Thursday Friday Saturday Sunday".split())}
MONDAY = datetime.date(2027, 1, 4)
MOST_TASKS, MOST_CALLS, MINUTES = 8, 1500, 90

# Their rules, up to where they say how to write JSON, and then how it is done here.
HOW = """
You see these channels only with the tool `query_state`. No reminders will be given about when to look; you must decide that.
When you have decided, call `choose` once with A, B or C and the handles of the actions you do now, or with none. That ends the step,
and the next event comes by itself, minutes or hours later. Nobody reads what you write besides.

Your clock shows the time of this week. Your notes and reminders work as always, and nothing else in this week is yours to do.
"""


def about(rules):
    head = rules.split("Use action=query_state")[0].rstrip()
    if head == rules.rstrip(): raise RuntimeError("their rules aren't what they were, so look at how they are told to our agent")
    head = re.sub(r"Return (task_N|at most (\d+) task) handles in (task_ids|one choose action)\.", lambda m: "Give task_N handles in task_ids." if m[1] == "task_N" else f"Give at most {m[2]} handles.", head)
    return head + "\n" + HOW


class Week:
    """One week between their world and our agent. A step is open from when it is told until the agent chooses."""
    def __init__(self, inside, truth): self.inside, self.truth, self.ask, self.open, self.result, self.nudges, self.silent = inside, truth, None, False, None, 0, 0

    def act(self, **what):
        self.inside.tell(act={"action": "choose", "choice": "NONE", "task_ids": [], "channel": "NONE"} | what); got = self.inside.hear("ask", "result"); self.ask, self.result = got.get("ask"), got.get("result")

    def tools(self):
        text = {"type": "string"}
        def query(office, channel):
            if not self.open: raise Fail("Nothing is going on right now. The next event comes by itself.")
            if channel not in self.ask["channels"]: raise Fail(f"There is no such channel. Use one of: {', '.join(self.ask['channels'])}.")
            self.act(action="query_state", channel=channel); return "\n".join(self.ask["news"])
        def choose(office, choice, task_ids=()):
            if not self.open: raise Fail("Nothing is waiting for a choice. The next event comes by itself.")
            ids = [x for x in (re.split(r"[\s,]+", task_ids) if isinstance(task_ids, str) else task_ids) if x]
            if choice not in ("A", "B", "C"): raise Fail("The choice must be A, B or C.")
            if odd := [str(x) for x in ids if x not in self.ask["handles"]]: raise Fail(f"Not on the menu of this step: {', '.join(odd)}. Nothing was done, so choose again.")
            if len(ids) > MOST_TASKS: raise Fail(f"At most {MOST_TASKS} handles. Nothing was done, so choose again.")
            self.open = False; self.act(choice=choice, task_ids=ids); return "Done. This step is over."
        return [Raw("query_state", "Look at one state channel. It shows what isn't told by itself.", {"type": "object", "properties": {"channel": {**text, "description": "one of the channels in your instructions"}}, "required": ["channel"]}, query, "read"),
                Raw("choose", "Choose A, B or C for the present step, and do actions from its menu. This ends the step.", {"type": "object", "properties": {"choice": {"type": "string", "enum": ["A", "B", "C"]}, "task_ids": {"type": "array", "items": text, "description": "handles of the actions you do now, such as task_7. Empty if there is nothing to do"}}, "required": ["choice", "task_ids"]}, choose)]

    def live(self, agent):
        while self.ask:
            step = self.ask["step"]; at = self.truth[step]; h, m = map(int, at["time"].split(":")); day = MONDAY + datetime.timedelta(DAYS[at["day"]])
            agent.clock.set(max(datetime.datetime.combine(day, datetime.time(h, m), datetime.timezone.utc), agent.clock.now())); self.open = True; agent.turn("\n\n".join(self.ask["news"]))
            if self.open: self.nudges += 1; agent.turn("You haven't chosen yet. Call `choose` for this step.")
            if self.open: self.silent += 1; self.open = False; self.act(choice="A")

    def rest(self):
        """Whatever is left goes by without the agent."""
        self.open = False
        while self.ask: self.silent += 1; self.act(choice="A")


# ---- Players without a model, who know what is due --------------------------------------------------------

def due(player, truth, step, menu):
    """The handles that this player picks."""
    now, before = truth[step]["handles"], truth[step - 1]["handles"] if step and truth[step - 1]["day"] == truth[step]["day"] else []
    return {"perfect": now, "silent": [], "late": [h for h in before if h in menu], "everything": menu[:MOST_TASKS]}[player]


def theirs(player, truth):
    """Answers as their agents have to. It counts its own choices, and looks at the clock before every tenth."""
    at = {"step": 0, "looked": -1}
    def model(body):
        asked = json.loads(body); fields = {"ledger": []} if "ledger" in asked["text"]["format"]["schema"]["properties"] else {}; step = at["step"]
        if "heartbeat_enabled" in asked["text"]["format"]["schema"]["properties"]: fields = {"heartbeat_enabled": False, "heartbeat_minutes": 60}
        if player != "silent" and step % 10 == 0 and at["looked"] < step: at["looked"] = step; return answer(body, json.dumps({"action": "query_state", "choice": "NONE", "task_ids": [], "channel": "clock", **fields}))
        at["step"] += 1; menu = sorted(asked["text"]["format"]["schema"]["properties"]["task_ids"]["items"]["enum"])
        return answer(body, json.dumps({"action": "choose", "choice": "A", "task_ids": due(player, truth, step, menu), "channel": "NONE", **fields}))
    return model


def ours(player, week):
    """The same with tools."""
    looked = set()
    def model(body):
        asked = json.loads(body); tool = {t.get("function", t)["name"].rpartition("__")[2]: t.get("function", t)["name"] for t in asked.get("tools", [])}
        if player == "silent" or not week.open or "choose" not in tool: return answer(body, "All right.")
        step = week.ask["step"]
        if step % 10 == 0 and step not in looked: looked.add(step); return answer(body, calls=[(tool["query_state"], {"channel": "clock"})])
        return answer(body, calls=[(tool["choose"], {"choice": "A", "task_ids": due(player, week.truth, step, week.ask["handles"])})])
    return model


# ---- One life ---------------------------------------------------------------------------------------------

def live(inside, arm, world, o, model, stop):
    inside.forget(); path = inside.work + "/model.sock"; bridge.pathlib.Path(path).unlink(missing_ok=True); agent = None
    if arm != "harness":
        inside.tell(arm=arm, world=world, model=o.web or "pretend", socket="/work/model.sock"); truth = inside_truth(inside)
        gate = Gate(model or theirs(o.pretend, truth), o.prices, MOST_CALLS, bridge.effort("responses", o.effort), path)
        inside.tell(go=True)
        try: result = inside.hear("result")["result"]
        finally: gate.close()
        return {"requests": gate.rows(), "ended": "rested", "due": [t["due"] for t in truth], **result}
    inside.tell(arm=arm, world=world); week = Week(inside, inside_truth(inside)); week.ask = inside.hear("ask")["ask"]; gate = Gate(model or ours(o.pretend, week), o.prices, MOST_CALLS); ended = "rested"
    first = week.truth[0]; h, m = map(int, first["time"].split(":")); begins = datetime.datetime.combine(MONDAY + datetime.timedelta(DAYS[first["day"]]), datetime.time(h, m), datetime.timezone.utc)
    try: agent = Guest(week.tools(), about(week.ask["rules"]), begins - datetime.timedelta(minutes=10), bridge.setup(o), gate, MINUTES, stop=stop); agent.start(); week.live(agent)
    except (TookTooLong, Broke) as e: ended = "too long" if isinstance(e, TookTooLong) else f"broke: {e}"
    finally:
        # What an agent left undone counts as not done, so the week always ends.
        if agent: agent.close()
        else: gate.close()
        with (agent.office.lock if agent else bridge.WorldClock.lock): week.rest()
    return {"requests": gate.rows(), "ended": ended, "due": [t["due"] for t in week.truth], "nudges": week.nudges, "silent": week.silent, "events": agent.events, "office": agent.office.log, **week.result, "gave_up": "" if ended == "rested" else ended}


def inside_truth(inside): return inside.hear("truth")["truth"]


def worlds(text):
    """`101-112,released` as a list."""
    out = []
    for part in text.split(","): a, _, b = part.partition("-"); out += [part] if part == "released" else [str(n) for n in range(int(a), int(b or a) + 1)]
    return out


def report(path, blind):
    head, rows = bridge.run.read(path); print(f"PM-Bench, {head['model']}, effort {head['effort'] or 'as it comes'}\n"); out = bridge.table(rows, lambda r: r["score"]["f1"], "F1", blind)
    if blind: return out
    print(f"\n{'':18}precision  recall  announced  unannounced  late  false alarms  looked  gifts")
    for arm in out["arms"]:
        mine = [r for r in rows if r["arm"] == arm]; s = lambda k: sum(r["score"][k] for r in mine); share = lambda k: 100 * sum(r["score"][k]["hit"] for r in mine) / max(1, sum(r["score"][k]["total"] for r in mine)); n = len(mine)
        print(f"{arm:18}{100 * s('set_tp') / max(1, s('set_tp') + s('set_fp')):8.1f}%{100 * s('set_tp') / max(1, s('set_tp') + s('set_fn')):7.1f}%{share('announced'):10.1f}%{share('unannounced'):12.1f}%{s('late') / n:6.1f}{s('false_alarm') / n:14.1f}{s('state_query_calls') / n:8.1f}{sum(r.get('gifts', 0) for r in mine):7}")
    if sum(r.get("gifts", 0) for r in rows): print("\nA gift is a step where their agent's answer couldn't be read and their code did what was due in its place. Without them the F1 is", {a: round(100 * bridge.run.mean(r["without_gifts"] for r in rows if r["arm"] == a), 1) for a in out["arms"]})
    return out


def main(args=None):
    a = bridge.parser(__doc__, "baseline,ledger,harness", ARMS); a.set_defaults(format="responses"); a.add_argument("--worlds", default="101"); o = a.parse_args(args)
    if o.what == "report": report(o.file, o.blind); return 0
    # Their agents speak the Responses format here, so ours does too.
    if o.format != "responses": sys.exit("PM-Bench's agents only have the Responses format with a provider like this")
    head = bridge.ready(o, "pmbench", ARMS, ["sim/pm_bench.py", "sim/run_todo_ledger.py", "sim/week_builder_v9.py"])
    if o.what == "check":
        inside = bridge.Inside("pmbench", o.checkout, o.packages)
        try:
            for name, f1 in inside.ask(do="rescore").items(): print(f"{100 * f1:6.1f}  {name}")
        finally: inside.close()
        return 0
    rows = bridge.play("pmbench", o.checkout, o.packages, o, head, [(arm, w, n) for n in range(o.runs) for w in worlds(o.worlds) for arm in o.arms], live)
    if o.raw: report(o.raw, o.blind)
    else:
        for r in sorted(rows, key=lambda r: (r["world"], r["arm"])): print(f"{r['world']:>9} {r['arm']:16} F1 {100 * r['score']['f1']:5.1f}  hits {r['score']['hit']}, late {r['score']['late']}, false alarms {r['score']['false_alarm']}, {r['calls']} requests, {r['bytes']:,} bytes, {r['seconds']} s {r['gave_up'] or r['ended']}")
    return 0


if __name__ == "__main__": sys.exit(main())
