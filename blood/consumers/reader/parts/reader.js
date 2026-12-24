// An agent without a conversation. Each time, the model sees four things: who it is, what is wanted, its desk,
// and what its last program returned. The desk is one page that it writes again at every step. What isn't on it
// is gone, unless a program goes and gets it. So a request is as large after a thousand steps as after one.
//
//   part reader any
//   set reader desk 6000       the size of the page
//   set reader result 6000     how much of a program's result is shown
part({
  about: "Works with one page of memory and programs, instead of a conversation",
  needs: { model: true, look: true, tools: ["code", "look", "find", "write", "edit", "move", "run", "recall", "more", "remember", "forget"] },
});

const HOW = `You have no conversation to look back on. Each time you see only this: what is wanted, your desk, your last steps in short, and what your last program returned. You work by writing programs.

Every reply is one call: \`step\`, with your desk and a program, or \`finish\` with the answer. Don't say what you are going to do: do it.

The desk takes the place of the one you see now, and what you leave out is forgotten. The program is JavaScript and ends with return. It has these functions, each of one object, and they return text or parsed JSON:
TOOLS
No imports and no async. Do as much as possible in one program: read several files, change them and check the change. Its result has little room, so return what you need to know, and of something long the part that matters.

As soon as your desk and the last result show that all that is wanted is done, call \`finish\`. One check is enough. Don't do again what your last steps did already.`;

const STEP = { name: "step", description: "Take the next step.", inputs: {
  desk: "string what you know so far, with exact numbers, names and paths, what you changed, and what comes next",
  program: "string the JavaScript program to run now",
} };

const FINISH = { name: "finish", description: "All that is wanted is done, or can't be done. This ends your work.", inputs: { answer: "string for whoever asked, in their words" } };

const MOST_STEPS = 60;
const cut = (text, most) => text.length <= most ? text : text.slice(0, Math.floor(most * 0.75)) + `\n[${text.length - most} characters left out. Return less, or ask for this part]\n` + text.slice(text.length - Math.floor(most / 4));
const line = (text, most) => text.replace(/\s+/g, " ").trim().slice(0, most);

loop((turn, host) => {
  const room = Number(host.config.desk || 6000), shown = Number(host.config.result || 6000);
  const me = host.look("me");
  const tools = host.look("tools").filter(t => t.name !== "code").map(t => `- ${t.name}(${Object.entries(t.parameters.properties || {}).map(([k, v]) => k + ((t.parameters.required || []).includes(k) ? "" : "?") + ": " + (v.type || "any")).join(", ")}): ${t.description}`).join("\n");
  const system = `${me.system}\n\n${HOW.replace("TOOLS", tools)}`;
  const wanted = [turn.text], steps = [];
  // Its page from last time, so that "and the other one?" means something.
  let desk = host.get("desk") || "(empty)", result = "(no program has run yet)", wrong = 0;
  for (let n = 1; n <= MOST_STEPS; n++) {
    for (const m of host.news()) wanted.push(`Since then, from ${m.from}: ${m.text}`);
    const r = host.ask({ system, tools: [STEP, FINISH], messages: [
      `# What is wanted\n${wanted.join("\n\n")}\n\n# Your desk\n${desk}\n\n# Your last steps\n${steps.slice(-8).join("\n") || "(none)"}\n\n# What your last program returned\n${result}`] });
    if (r.stop === "news") continue;
    const step = r.calls[0];
    if (!step || step.name === "finish") {
      const answer = step ? String(step.args.answer || "") : r.text;
      if (!answer.trim() && wrong++ < 3) { result = "(you said nothing. Take a step, or answer)"; continue }
      host.set("desk", cut(`Last time I was asked:\n${wanted.join("\n")}\n\nI answered:\n${answer}\n\nMy desk then:\n${desk}`, room));
      return answer;
    }
    if (step.args.desk) desk = cut(String(step.args.desk), room);
    const program = String(step.args.program || "");
    const done = host.run([["code", { program }]]).parts[0].result, before = result;
    result = (done.failed ? "It failed: " : "") + cut(done.text, shown);
    if (result === before) result += "\n(That is the same as the last time. Do something else, or answer)";
    steps.push(`${n}. ${line(program, 160)} -> ${line(result, 120)}`);
  }
  return `I stopped after ${MOST_STEPS} steps without an end. This is how far I got:\n\n${desk}`;
});
