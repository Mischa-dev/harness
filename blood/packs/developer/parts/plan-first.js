/// <reference path="../../../sdk/typescript/harness.d.ts" />
// A plan first, and nothing is changed before you say go.
//
//   plan: add a login          this message gets a plan. So does everything after /plan
//   go                         does it. Also "go, but keep the old name", or `do it`
//   /plan off                  no plan after all
//
//   set plan-first also dev__code, calendar      tools that only look, beside those of the harness. Name only such
//
// What isn't known to only look is refused, so a tool that comes later is refused too. This holds for workers, scripts and other parts as well.
part({ about: "Makes a plan when you say so, and lets nothing be changed before you say go", needs: {} });

const LOOKS = ["look", "find", "recall", "skill", "tools_find", "checks", "delegate"], GIT = ["status", "log", "diff", "files", "show"];
const planning = host => host.get("planning") === true;
const also = host => String(host.config.also || "").split(",").map(w => w.trim()).filter(w => w);

on("arrive", ({ text, trust }, host) => {
  if (trust !== "owner") return;
  if (/^plan:\s*\S/i.test(text)) host.set("planning", true);
  // Only as the whole message or before a comma, or "go through it again" would be a yes.
  else if (planning(host) && /^(go|go ahead|do it)\s*([.!,;:]|$)/i.test(text.trim())) { host.set("planning", false); host.set("agreed", true); }
});

on("turn", (input, host) => {
  if (planning(host)) return "You are making a plan, and until your owner says go every tool that changes something is refused. Look at all you need. Then answer with the plan: what you will change and where, how you will see that it works, and what you don't know. End with: Say `go`, and I do it.";
  if (host.get("agreed")) { host.remove("agreed"); return "Your owner has agreed to the plan. Do it now, with what they changed about it. If it turns out that something has to be done in another way, say so."; }
});

on("call", ({ name, args }, host) => {
  if (!planning(host)) return;
  const tool = name === "tools_use" ? String(args.tool) : name;
  if (LOOKS.includes(tool) || also(host).includes(tool) || (tool === "git" && GIT.includes(args.do)) || (tool === "say" && args.to === "owner")) return;
  return { refuse: "you are making a plan, and nothing is changed before your owner says go. Put it into the plan" };
});

command("plan", "Nothing is changed until you say go. /plan off ends it. For one message, begin it with plan:", (words, host) => {
  if (/^(off|no|stop)$/i.test(words.trim())) { host.remove("planning"); host.remove("agreed"); return "No plan. It may change things again, by your usual rules."; }
  host.set("planning", true);
  return `From now on nothing is changed. ${words.trim() ? "I didn't pass your words on, so say again" : "Say"} what you want, and \`go\` once you like the plan. \`/plan off\` ends it.`;
});
