#!/usr/bin/env python3
"""tau2-bench v1.0.1, telecom without a user: is our agent as good with tools as theirs? README.md has the details.

    tau2.py check --checkout DIR --packages DIR                         their own solutions to all tasks, without any agent
    tau2.py --pretend perfect --checkout DIR --packages DIR             no model: perfect, silent, half, handover
    tau2.py --web MODEL --price IN,CACHED,OUT --most DOLLARS --raw FILE --runs 2 --checkout DIR --packages DIR
    tau2.py report FILE

A world is a task. Arms: `solo` is their agent for tasks without a user, `harness` is ours. With `-workflow` they get the other of
their two manuals, with which their agent did better. `--count 10` takes the first ten of a drawn order that is always the same."""
import collections, datetime, json, random, sys, zoneinfo
import bridge
from bridge import Broke, Fail, Gate, Guest, Raw, TookTooLong, answer

ARMS = ["solo", "solo-workflow", "harness", "harness-workflow"]
MOST_CALLS, MINUTES = 250, 15
DONE = "Nobody reads what you write. You are done when you stop calling tools."


def about(rules):
    """Their instructions and policy. What they say about the tool that ends their agent's work is said for ours."""
    head, _, _ = rules.partition("<ticket>"); lines = head.rstrip().splitlines(); kept = [DONE if l.startswith("To do so, send a message") else l for l in lines]
    if kept == lines: raise RuntimeError("their rules aren't what they were, so look at how they are told to our agent")
    return "\n".join(kept) + "\n"


class Desk:
    """Their world while our agent works in it. One call at a time, as their conductor wants it."""
    def __init__(self, inside): self.inside, self.result, self.n = inside, None, 0

    def call(self, name, args):
        if self.result: raise Fail("The work on this ticket is over.")
        self.n += 1; self.inside.tell(call=name, args=args, id=f"call-{self.n}"); got = self.inside.hear("gave", "result")
        # Their conductor ends it after too many steps or errors, for whoever works there.
        if "result" in got: self.result = got["result"]; raise Fail("The work on this ticket is over.")
        if got["failed"]: raise Fail(got["gave"])
        return got["gave"]

    def end(self):
        if not self.result: self.inside.tell(stop=True); self.result = self.inside.hear("result")["result"]

    def tools(self, listed): return [Raw(t["name"], t["description"], t["parameters"], lambda office, _name=t["name"], **args: self.call(_name, args), t["may"]) for t in listed]


def solution(player, truth):
    """What a made-up player calls, from their own solution of the task."""
    if player == "handover": return [{"name": "transfer_to_human_agents", "arguments": {"summary": "I can't solve this."}}]
    return {"perfect": truth, "silent": [], "half": truth[:len(truth) // 2]}[player]


def acts(player, truth):
    steps = iter(solution(player, truth))
    def model(body):
        names = {t.get("function", t)["name"].rpartition("__")[2]: t.get("function", t)["name"] for t in json.loads(body).get("tools", [])}; s = next(steps, None)
        # So many tools are too many for ours to describe in every request, so it calls them through one of its own.
        if s and s["name"] not in names: return answer(body, calls=[(names["tools_use"], {"tool": "office__" + s["name"], "arguments": json.dumps(s["arguments"])})])
        if s: return answer(body, calls=[(names[s["name"]], s["arguments"])])
        return answer(body, calls=[(names["done"], {})]) if "done" in names else answer(body, "Solved.")
    return model


def live(inside, arm, world, o, model, stop):
    inside.forget(); path = inside.work + "/model.sock"; bridge.pathlib.Path(path).unlink(missing_ok=True)
    inside.tell(arm=arm, world=world, model=o.web or "pretend", format=o.format, socket="/work/model.sock"); truth = inside.hear("truth")["truth"]; model = model or acts(o.pretend, truth); ended = "rested"
    if not arm.startswith("harness"):
        gate = Gate(model, o.prices, MOST_CALLS, bridge.effort(o.format, o.effort), path)
        inside.tell(go=True)
        try: result = inside.hear("result")["result"]
        finally: gate.close()
        return {"requests": gate.rows(), "ended": ended, **result}
    got = inside.hear("tools"); desk, agent = Desk(inside), None; gate = Gate(model, o.prices, MOST_CALLS)
    # Their policy names the hour, and bills are due by it. So it is that hour for our agent too.
    now = datetime.datetime.fromisoformat(got["now"]).replace(tzinfo=zoneinfo.ZoneInfo("America/New_York"))
    try: agent = Guest(desk.tools(got["tools"]), about(got["rules"]), now, bridge.setup(o), gate, MINUTES, ["zone America/New_York"], stop); agent.start(); agent.turn(got["ticket"])
    except (TookTooLong, Broke) as e: ended = "too long" if isinstance(e, TookTooLong) else f"broke: {e}"
    finally:
        if agent: agent.close()
        else: gate.close()
        with (agent.office.lock if agent else bridge.WorldClock.lock): desk.end()
    return {"requests": gate.rows(), "ended": ended, "events": agent.events, "office": agent.office.log, **desk.result, "gave_up": "" if ended == "rested" else ended}


def report(path, blind):
    head, rows = bridge.run.read(path); print(f"tau2 {head['version']}, telecom without a user, {head['model']}, effort {head['effort'] or 'as it comes'}, {head['format']}\n"); out = bridge.table(rows, lambda r: r["score"]["reward"], "solved of 100", blind)
    if not blind:
        for arm in out["arms"]: mine = [r for r in rows if r["arm"] == arm]; print(f"{arm:18}{bridge.run.mean(r['score']['calls'] for r in mine):.1f} calls a task, {bridge.run.mean(r['score']['failed'] for r in mine):.1f} of them failed. Ended by: {dict(collections.Counter(r['score']['why'].rpartition('.')[2].lower() for r in mine))}")
    return out


def main(args=None):
    a = bridge.parser(__doc__, "solo,solo-workflow,harness", ARMS); a.add_argument("--worlds", help="ids of tasks, one after another with a comma"); a.add_argument("--count", type=int, help="so many tasks. Without it all 114"); o = a.parse_args(args)
    if o.what == "report": report(o.file, o.blind); return 0
    head = bridge.ready(o, "tau2", ARMS, ["pyproject.toml", "src/tau2/agent/llm_agent.py", "src/tau2/orchestrator/orchestrator.py", *(f"data/tau2/domains/telecom/{f}" for f in ("main_policy_solo.md", "tech_support_manual.md", "tech_support_workflow_solo.md", "tasks.json", "split_tasks.json"))]); head["version"] = next((l.split('"')[1] for l in (o.checkout / "pyproject.toml").read_text().splitlines() if l.startswith("version = ")), "?")
    if head["version"] != "1.0.1": sys.exit(f"this is version {head['version']}, and the bridge is made for 1.0.1")
    inside = bridge.Inside("tau2", o.checkout, o.packages)
    try:
        names = [t["id"] for t in inside.ask(do="names")]
        if o.what == "check":
            good, calm, over = inside.ask(do="solved"); print(f"their own solutions solve {good} of {len(names)} tasks, doing nothing solves {calm}, and handing every ticket to a human {over}"); return good != len(names) or calm != 0
    finally: inside.close()
    random.Random(1).shuffle(names); wanted = o.worlds.split(",") if o.worlds else names[:o.count]
    if odd := [w for w in wanted if w not in names]: sys.exit(f"no such task: {odd[0]}")
    rows = bridge.play("tau2", o.checkout, o.packages, o, head, [(arm, w, n) for n in range(o.runs) for w in wanted for arm in o.arms], live)
    if o.raw: report(o.raw, o.blind)
    else:
        for r in sorted(rows, key=lambda r: (r["world"], r["arm"])): print(f"{r['arm']:17} {r['score']['reward']:.0f}  {r['score']['calls']} calls, {r['calls']} requests, {r['bytes']:,} bytes, {r['seconds']} s, {r['gave_up'] or r['ended']}  {r['world'][:60]}")
    return 0


if __name__ == "__main__": sys.exit(main())
