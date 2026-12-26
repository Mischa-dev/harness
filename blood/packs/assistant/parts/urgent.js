/// <reference path="../../../sdk/typescript/harness.d.ts" />
// What may come in quiet hours is for the owner to say, and not for a model. Everything else waits until they end, in one message.
//
//   part urgent any
//   set urgent if "school, hospital, flight, burst pipe"     only a message with one of these words may be urgent
part({ about: "Lets only what you call urgent through in quiet hours, and shows what waits", needs: { look: true, tools: ["cancel"] } });

const HELD = "kept for the owner";
const wanted = host => String(host.config.if || "").toLowerCase().split(",").map(w => w.trim()).filter(w => /[a-z0-9\u00c0-\uffff]/.test(w));
// Whole words, or "fire" would let a firefighter's birthday through.
const has = (text, w) => { const t = ` ${text.toLowerCase().replace(/[^a-z0-9\u00c0-\uffff]+/g, " ")} `; return t.includes(` ${w.replace(/[^a-z0-9\u00c0-\uffff]+/g, " ").trim()} `) };

on("call", ({ name, args }, host) => {
  const to = String(args.to || "");
  if (name !== "say" || !args.urgent || to !== "owner" && !to.startsWith("owner#")) return;
  const all = wanted(host);
  if (!all.some(w => has(args.text, w))) return { refuse: `your owner decides what is urgent, and that is ${all.length ? `only what is about: ${all.join(", ")}` : "nothing so far"}. Send it without \`urgent\`. In quiet hours it then waits by itself, and they get it when those end` };
});

command("held", "What waits for the end of quiet hours. `now` brings it at once", (text, host) => {
  const w = host.look("due").find(d => d.key === HELD);
  if (!w) return "Nothing waits.";
  if (text.trim() !== "now") return `This comes on ${new Date(w.at + host.look("me").offset * 60000).toISOString().slice(0, 16).replace("T", " ")}:\n\n${w.text}`;
  host.call("cancel", { key: HELD, sure: true }); return w.text;
});
