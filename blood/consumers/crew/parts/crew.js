// Several agents for one piece of work. A planner cuts it into tasks that say what they wait for. Workers do
// those at the same time, each in files of its own. Every result is checked by a worker who hasn't seen how it
// was made, and goes back once if it doesn't hold. In the end somebody puts it together and answers.
//
// All of it is one durable function: a kill in the middle, or a night in between, costs none of the work that
// was done, because each answer is in the agent's log.
//
//   part crew any
//   set crew at_once 4         workers at the same time
//   set crew check no          to trust the first result
//   set crew planner NAME      a model of its owner for the plan and the end
part({ about: "Cuts work into tasks for several workers and has each result checked", needs: { model: true, look: true, tools: ["*"] } });

const PLAN = `You plan work for a crew. Each worker sees only the task you write for it, and the reports of the tasks it waits for. Workers can look, find, write, edit, move, run and code in the same work area.
Cut the work into as few tasks as make sense, at most 8. Tasks that don't need each other run at the same time, so let a task wait only for what it uses. No two tasks that may run at the same time change the same file.
Write each task so that it can be done without asking: the goal, the paths, the exact form of the result, and what of the owner's words applies to it.
If the work is a question or so small that one agent does it at once, plan no tasks.`;
const TASKS = { name: "plan", description: "The plan.", parameters: { type: "object", required: ["tasks"], properties: { tasks: { type: "array", items: { type: "object", required: ["name", "task", "changes", "after"], properties: {
  name: { type: "string", description: "one word" }, task: { type: "string" },
  changes: { type: "array", items: { type: "string" }, description: "files and folders it may change. Empty if it only finds something out" },
  after: { type: "array", items: { type: "string" }, description: "names of tasks that have to be done before" } } } } } } };

// It hires nobody else: the loop would be over before they are done.
const alone = (host, text) => {
  const tools = host.look("tools").map(t => t.name).filter(n => n !== "delegate");
  const talk = [...host.look("earlier", 12), text];
  for (;;) {
    for (const n of host.news()) talk.push(`${n.from}: ${n.text}`);
    const r = host.ask({ messages: talk, tools });
    if (r.stop === "news") continue;
    if (!r.calls.length) return r.text;
    talk.push(r, host.run(r.calls));
  }
};

loop((turn, host) => {
  const planner = String(host.config.planner || ""), most = Math.max(1, Number(host.config.at_once || 4)), checks = host.config.check !== "no";
  const top = String(host.call("look", { path: "." })).slice(0, 4000);
  const p = host.ask({ model: planner, system: PLAN, tools: [TASKS], messages: [`The work area:\n${top}\n\nThe work:\n${turn.text}`] });
  const plan = p.calls.length && Array.isArray(p.calls[0].args.tasks) ? p.calls[0].args.tasks.slice(0, 8) : [];
  // A task that waits for one that doesn't exist, or for itself in a circle, waits for nothing.
  const names = plan.map(t => t.name);
  for (const t of plan) t.after = (t.after || []).filter(a => names.includes(a) && a !== t.name);
  if (plan.length < 2) return alone(host, turn.text);

  const done = {}, running = [];     // running: { task, worker, stage: "work" | "check" | "again" }
  let waiting = plan;
  const start = (task, stage, text, report) =>
    running.push({ task, stage, report, worker: host.start(text, { changes: stage === "check" ? [] : task.changes || [] }) });

  while (waiting.length || running.length) {
    let ready = waiting.filter(t => t.after.every(a => a in done));
    if (!ready.length && !running.length) ready = waiting.slice(0, 1);     // the plan goes in a circle
    ready = ready.slice(0, Math.max(0, most - running.length));
    waiting = waiting.filter(t => !ready.includes(t));
    for (const t of ready) try { start(t, "work", [t.task,
      ...t.after.filter(a => a in done).map(a => `Report of "${a}", which is done:\n${done[a]}`),
      `It is a part of this larger work, and others do the rest:\n> ${turn.text.replace(/\n/g, "\n> ")}`,
      "Report what you made and where, with every number and name that others need. Say what you couldn't do."].join("\n\n"));
    } catch (e) {
      // Such as two that change the same file: it goes later, when the other one is done.
      if (!running.length) done[t.name] = `Nobody could begin with it: ${e.message}`; else waiting.push(t);
    }
    if (!running.length) continue;
    // Whoever is done first goes on first.
    const r = host.waitAny(running.map(x => x.worker));
    const one = running.splice(running.findIndex(x => x.worker === r.worker), 1)[0], t = one.task;
    if (one.stage === "work" && checks && (t.changes || []).length) {
      start(t, "check", `Check somebody else's work. Change nothing. This was the task:\n\n${t.task}\n\nThis is their report:\n\n${r.report}\n\nLook at what is really there, and try it out where you can. End your report with a line that is only GOOD, or only WRONG after a list of what is wrong and how it can be seen.`, r.report);
    } else if (one.stage === "check" && /\bWRONG\W*$/.test(r.report)) {
      start(t, "again", `${t.task}\n\nThis was done before, with this report:\n${one.report}\n\nSomebody checked it and found:\n${r.report}\n\nPut right what is really wrong. Report what is there now, with every number and name that others need.`);
    } else done[t.name] = one.stage === "check" ? one.report : r.report;
  }

  return alone(host, `${turn.text}\n\n# What your crew did\n\n${plan.map(t => `## ${t.name}\nTask: ${t.task}\nReport: ${done[t.name]}`).join("\n\n")}\n\nLook whether all that was asked for is there and fits together. Do what is missing yourself. Then answer.`);
});
