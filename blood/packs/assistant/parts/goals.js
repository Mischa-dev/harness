/// <reference path="../../../sdk/typescript/harness.d.ts" />
// Goals that take days or months: what done means, the steps to it, and when to look at it again. A note is only
// words, and nobody notices when it is forgotten. A goal comes back by itself until it is closed.
//
//   part goals any
//   set goals most 8      how many can be open
part({ about: "Keeps goals over days, and comes back to them until they are done" });

const DAY = 24 * 3600 * 1000;
const all = host => host.get("goals") || [];
const day = (at, offset) => new Date(at + offset * 60000).toISOString().slice(0, 10);
// Noon of that day at the owner's, so that it stays that day when the clocks change.
const inDays = (n, host) => { const off = host.look("me").offset * 60000; return (Math.floor((host.now() + off) / DAY) + Math.min(Math.max(Number(n) || 1, 1), 90) + 0.5) * DAY - off };
// These stand in every turn. A line break in them could begin a line that looks like the owner's.
const line_of = s => String(s).replace(/\s+/g, " ").trim();

const line = g => {
  const done = g.steps.filter(s => s.done).length, next = g.steps.find(s => !s.done);
  return `${g.name}: ${g.done_when}${g.steps.length ? ` (${done} of ${g.steps.length} steps${next ? `, next: ${next.text}` : ""})` : ""}`;
};
const whole = (g, host) => [
  `${g.name}. Done when: ${g.done_when}`,
  ...g.steps.map((s, i) => `${i + 1}. [${s.done ? "x" : " "}] ${s.text}`),
  ...g.log.slice(-5).map(l => `${day(l.at, host.look("me").offset)}: ${l.text}`),
  g.closed ? `Closed: ${g.closed}` : `Looked at again on ${day(g.look, host.look("me").offset)}`,
].join("\n");

tool("goal", "Keep a goal that takes days: start it with `done_when` and `steps`, then use the same name to tick steps off, write down what happened, change it or close it. You are reminded of it by itself. Gives the goal as it is now.", {
  name: "string a few words that stay the same",
  "done_when?": "string how anyone can see that it is reached",
  "steps?": "string[] the whole plan. It takes the place of the one before, and steps with the same words stay ticked off",
  "did?": "integer[] the numbers of the steps that are done",
  "happened?": "string what is worth knowing next time",
  "look_in_days?": "integer when to look at it again. 1 if you don't say",
  "closed?": "string how it ended, reached or given up",
}, (g, host) => {
  g.name = line_of(g.name); if (g.done_when) g.done_when = line_of(g.done_when); if (g.steps) g.steps = g.steps.map(line_of);
  const goals = all(host), was = goals.find(x => x.name.toLowerCase() === g.name.toLowerCase());
  if (!was && !g.done_when) throw new Error(`there is no goal "${g.name}". To start it, say with done_when how anyone can see that it is reached${goals.length ? `. There are: ${goals.map(x => x.name).join(", ")}` : ""}`);
  const most = Number(host.config.most) || 8;
  if (!was && goals.length >= most) throw new Error(`there are ${most} goals already. Close one first`);
  const goal = was || { name: g.name, steps: [], log: [], since: host.now() };
  if (g.done_when) goal.done_when = g.done_when;
  if (g.steps) goal.steps = g.steps.map(text => ({ text, done: goal.steps.some(s => s.done && s.text === text) }));
  for (const n of g.did || []) {
    if (!goal.steps[n - 1]) throw new Error(`it has no step ${n}`);
    goal.steps[n - 1].done = true;
  }
  if (g.happened) goal.log = [...goal.log, { at: host.now(), text: g.happened }].slice(-20);
  goal.look = inDays(g.look_in_days, host);
  goal.closed = g.closed || "";
  host.set("goals", goal.closed ? goals.filter(x => x !== was) : was ? goals : [...goals, goal]);
  return whole(goal, host);
});

// The goals are in front of it in every turn, in a line each, so it needn't look for them.
on("turn", (_, host) => {
  const goals = all(host);
  if (goals.length) return `Open goals:\n${goals.map(g => `- ${line(g)}`).join("\n")}`;
});

// Once a day it is woken for those whose time has come. On all other days this costs nothing.
every("09:15", "goals", host => {
  const goals = all(host), due = goals.filter(g => day(g.look, host.look("me").offset) <= day(host.now(), host.look("me").offset));
  if (!due.length) return;
  for (const g of due) g.look = inDays(1, host);
  host.set("goals", goals);
  host.wake(`Time to look at: ${due.map(g => g.name).join(", ")}. Do the next step if you can do it now, and say with \`goal\` what happened and when to look again. Tell your owner only what they have to decide or would want to know today.`);
});

command("goals", "The goals that are open", (words, host) => {
  const goals = all(host).filter(g => g.name.toLowerCase().includes(words.toLowerCase()));
  return goals.length ? goals.map(g => whole(g, host)).join("\n\n") : "There is no open goal.";
});
