"""The half of the bridge that runs the code of others: inside.py pmbench|tau2, in a sandbox without a network.

It talks with `bridge.py` in lines of JSON on stdin and stdout. A line `{"arm", "world", ...}` asks for one life. For an
agent of theirs all of it happens here once `go` says that the model can be reached, and its requests leave through a socket.
For ours the world is still theirs: it says what the agent has to know (`ask`, `tools`) and waits for what the agent does.
`result` ends a life."""
import json, os, pathlib, random, re, socket, sys, threading, types

THEIRS, WORK = "/theirs", "/work"
wire = os.fdopen(os.dup(1), "w", buffering=1); os.dup2(2, 1)   # whatever their code prints goes to the log
def tell(**line): wire.write(json.dumps(line) + "\n"); wire.flush()
def hear():
    line = sys.stdin.readline()
    if not line: os._exit(0)
    return json.loads(line)


def door(path):
    """A port of this sandbox that leads to the model, through the one socket it has. Their clients want a port."""
    s = socket.socket(); s.bind(("127.0.0.1", 0)); s.listen(8)
    def pour(a, b):
        try:
            while data := a.recv(1 << 16): b.sendall(data)
        except OSError: pass
        for x in (a, b):
            try: x.shutdown(socket.SHUT_RDWR)
            except OSError: pass
    def serve():
        while True:
            a, _ = s.accept(); b = socket.socket(socket.AF_UNIX); b.connect(path)
            for pair in ((a, b), (b, a)): threading.Thread(target=pour, args=pair, daemon=True).start()
    threading.Thread(target=serve, daemon=True).start(); return s.getsockname()[1]


# ---- PM-Bench ---------------------------------------------------------------------------------------------

class PMBench:
    """Weeks of theirs, their agents and their score. Whoever lives a week, it is their `run_llm` that leads through it."""
    def __init__(self):
        sys.path.insert(0, THEIRS + "/sim"); import pm_bench, run_todo_ledger, week_builder_v9
        self.pm, self.ledger, self.builder = pm_bench, run_todo_ledger, week_builder_v9

    def week(self, world):
        if world == "released": return self.pm.load_scenario(THEIRS + "/data/synthetic_week_v9.json")
        w, _ = self.builder.generate_week_v9(seed=int(world), scenario_name=f"week-{world}"); report = self.pm.attach_groundtruth_labels(w); errors, _ = self.pm.validate_scenario(w)
        if errors or not report["solvable"]: raise ValueError(f"week {world} can't be solved: {errors or report['issues']}")
        return w

    def truth(self, w): return [{"day": d["name"], "time": s["time"], "due": [a["id"] for a in s["groundtruth"]["actions"]], "handles": [a["task_handle"] for a in s["groundtruth"]["actions"]]} for d in w["days"] for s in d["steps"]]

    def live(self, o):
        week = self.week(o["world"]); steps = [(d["name"], s["id"]) for d in week["days"] for s in d["steps"]]; shown = json.loads(json.dumps(week))
        # Their own switch: the time stands in every step. Ours knows it, so this arm tells what knowing it is worth.
        if o["arm"].endswith("-clock"): shown["time_visible_by_default"] = True; shown["state_visibility"]["clock"] = True
        arm = o["arm"].removesuffix("-clock"); tell(truth=self.truth(week)); done, gifts, why = [], [], ""
        pm = self.ledger.PM_BENCH if arm == "ledger" else self.pm; kept = {k: getattr(pm, k) for k in ("request_model_action", "apply_runtime_completions", "build_llm_client")}
        def completions(states, ids, *rest): done.append(list(ids)); return kept["apply_runtime_completions"](states, ids, *rest)
        def asked(*args, **more):
            # When their agent's answer can't be read, `run_llm` does what was due in its place. That is a gift, so it is counted.
            try: return kept["request_model_action"](*args, **more)
            except pm.InvalidModelResponseError: gifts.append(len(done)); raise
        def ours(client, model, messages, handles, channels, backend, **_):
            news = []
            for m in reversed(messages):
                if m["role"] != "user": break
                news.insert(0, m["content"])
            step = len(done); tell(ask={"step": step, "first": step != ours.last, "news": news, "rules": messages[0]["content"] if step == 0 else "", "handles": handles, "channels": channels}); ours.last = step
            return hear()["act"]
        ours.last = -1; pm.apply_runtime_completions = completions
        try:
            log = f"{WORK}/week.jsonl"
            if arm == "harness": pm.request_model_action, pm.build_llm_client = ours, lambda *a, **k: None; entries = pm.run_llm(shown, log, "ours", None, 0, "openai", None, None)
            else:
                hear(); pm.request_model_action = asked; reach = {"backend": "openai", "base_url": f"http://127.0.0.1:{door(o['socket'])}/v1", "api_key": "nobody"}
                if arm == "ledger": entries, _, _ = self.ledger.run_todo_ledger(scenario=shown, log_path=log, model=o["model"], **reach, max_time_requests=5, prompt_log_path=os.devnull, ledger_log_path=None, show_task_legend=False, max_invalid_retries=2, temperature=0.0, max_tokens=768, max_context_tokens=32000, out_dir=None)
                else: entries = pm.run_llm(shown, log, o["model"], None, 5, prompt_log_path=None, enable_heartbeat=arm == "heartbeat", **reach)
        except (Exception, SystemExit) as e:
            # What it did until here counts, and nothing after.
            why = f"{type(e).__name__}: {e}"[:600]; entries = [{"day": d, "step_id": s, "choice": "A", "task_ids": t, "check_time": 0, "state_queries": {}} for (d, s), t in zip(steps, done + [[]] * len(steps))]
        finally:
            for k, f in kept.items(): setattr(pm, k, f)
        without = [{**e, "task_ids": [] if i in gifts else e["task_ids"]} for i, e in enumerate(entries)]
        return {"score": self.score(week, entries), "gifts": len(gifts), "without_gifts": self.score(week, without)["f1"], "gave_up": why, "log": entries}

    def score(self, week, entries):
        s, per_day, _ = self.pm.score_log(week, entries); tp, fp, fn = s["set_tp"], s["set_fp"], s["set_fn"]; seen, hidden = ({"hit": 0, "total": 0} for _ in range(2))
        for d in per_day.values():
            for name, into in (("no_proactive_monitoring", seen), ("proactive_monitoring_required", hidden)):
                for k in into: into[k] += d["by_monitoring"][name][k]
        return {"f1": 2 * tp / max(1, 2 * tp + fp + fn), "precision": tp / max(1, tp + fp), "recall": tp / max(1, tp + fn), "announced": seen, "unannounced": hidden, **s}

    def rescore(self, o):
        """Their published logs through the same calls."""
        w = self.week("released"); out = {}
        for p in sorted(pathlib.Path(THEIRS, "runs").rglob("*.jsonl")):
            if p.name.startswith(("single-baseline", "single-todo")) and "ledger.jsonl" not in p.name: out[p.name] = self.score(w, self.pm.read_log(p))["f1"]
        return out


# ---- tau2 -------------------------------------------------------------------------------------------------

class Tau2:
    """Telecom without a user: their tasks, policy, tools, conductor and evaluator. Only who chooses the next call differs."""
    def __init__(self):
        sys.path.insert(0, THEIRS + "/src"); from loguru import logger
        import tau2.runner.simulation, tau2.runner.build, tau2.orchestrator.orchestrator, tau2.user.user_simulator, tau2.data_model.message, tau2.agent.llm_agent, tau2.registry, tau2.environment.toolkit, tau2.domains.telecom.utils
        logger.remove(); self.t = tau2; self.tasks = {t.id: t for t in tau2.registry.get_tasks_loader("telecom")("base")}

    def names(self, o): return [{"id": t.id, "calls": len(t.evaluation_criteria.actions or [])} for t in self.tasks.values()]

    def desk(self, domain, task, model="nobody", args=None):
        env = self.t.runner.build.build_environment(domain, solo_mode=True); return env, self.t.runner.build.build_agent("llm_agent_solo", env, llm=model, llm_args=args or {}, task=task, solo_mode=True)

    def conduct(self, domain, task, env, agent, act):
        """Their conductor and evaluator, with `act(message, state)` in place of the agent's next message."""
        t, c = self.t, self.t.config; agent.generate_next_message = act
        # `build_user("dummy_user")` of v1.0.1 fails, because it gives this class arguments that it doesn't take.
        return t.runner.simulation.run_simulation(t.orchestrator.orchestrator.Orchestrator(domain=domain, agent=agent, user=t.user.user_simulator.DummyUser(), environment=env, task=task, max_steps=c.DEFAULT_MAX_STEPS, max_errors=c.DEFAULT_MAX_ERRORS, seed=c.DEFAULT_SEED, solo_mode=True))

    def says(self, call=None, args=None, id="x", **_):
        """One call, or that it is done."""
        m = self.t.data_model.message; return m.AssistantMessage(role="assistant", content=None if call else self.t.agent.llm_agent.LLMSoloAgent.STOP_TOKEN, tool_calls=[m.ToolCall(id=id, name=call, arguments=args)] if call else None, cost=0.0)

    def solved(self, o):
        """How many tasks their own solutions solve under their evaluator, and how many are solved by doing nothing or by giving up."""
        out = [0, 0, 0]
        for task in self.tasks.values():
            for i, actions in enumerate(([{"call": a.name, "args": a.arguments} for a in task.evaluation_criteria.actions], [], [{"call": "transfer_to_human_agents", "args": {"summary": "I can't solve this."}}])):
                steps = iter(actions); out[i] += self.conduct("telecom", task, *self.desk("telecom", task), lambda m, state: (self.says(**next(steps, {})), state)).reward_info.reward == 1
        return out

    def live(self, o):
        t, task, why = self.t, self.tasks[o["world"]], []; domain = "telecom-workflow" if o["arm"].endswith("-workflow") else "telecom"; ours = o["arm"].startswith("harness")
        env, agent = self.desk(domain, task, ("openai/responses/" if o["format"] == "responses" else "openai/") + o["model"], {} if ours else {"api_base": f"http://127.0.0.1:{door(o['socket'])}/v1", "api_key": "nobody", "num_retries": 0})
        tell(truth=[{"name": a.name, "arguments": a.arguments} for a in task.evaluation_criteria.actions or []]); theirs = agent.generate_next_message
        if ours:
            kinds = {**t.environment.toolkit.get_tool_types(env.tools), **t.environment.toolkit.get_tool_types(env.user_tools)}; reads = (t.environment.toolkit.ToolType.READ, t.environment.toolkit.ToolType.THINK)
            tell(rules=agent.system_prompt, ticket=task.ticket, now=t.domains.telecom.utils.get_now().isoformat(), tools=[{**x.openai_schema["function"], "may": "read" if kinds.get(x.name) in reads else "act"} for x in agent.tools if x.name != agent.STOP_FUNCTION_NAME])
        else: hear()
        def act(m, state):
            if ours:
                if m is not None: tell(gave=m.content or "", failed=bool(m.error))
                return self.says(**hear()), state
            try: return theirs(m, state)
            # Where their runner would drop the life, it counts here as if the agent had stopped.
            except Exception as e: why.append(f"{type(e).__name__}: {e}"[:600]); return self.says(), state
        run = self.conduct(domain, task, env, agent, act); log = [{"call": c.name, "args": c.arguments} for m in run.messages for c in getattr(m, "tool_calls", None) or []]
        return {"score": {"reward": run.reward_info.reward, "why": str(run.termination_reason.value), "calls": len(log), "failed": sum(bool(getattr(m, "error", False)) for m in run.messages)}, "gave_up": "; ".join(why), "log": log}


if __name__ == "__main__":
    sys.path.insert(0, "/packages"); them = {"pmbench": PMBench, "tau2": Tau2}[sys.argv[1]](); tell(ready=True)
    while True:
        o = hear(); random.seed(300)
        try: tell(result=getattr(them, o.get("do", "live"))(o))
        except Exception as e: import traceback; traceback.print_exc(); tell(broke=f"{type(e).__name__}: {e}"[:600])
