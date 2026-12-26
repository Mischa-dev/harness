/// <reference path="../../../sdk/typescript/harness.d.ts" />
// What an agent finds of its past comes from the server SERVER here, and no longer from the harness. If that server is away,
// the harness looks in the log itself, as it always did. `setup.py memory AGENT` writes this for one agent.
part({ about: "Looks up the past in the memory SERVER, and tells it what is new", needs: { look: true, tools: ["SERVER__search", "SERVER__keep", "SERVER__drop", "SERVER__count"] } });

const MOST = 6, ROOM = 2400;
// The agent would be offered the server's tools like any others, and could write into its memory past everything that guards
// it. So they are taken out of what it is offered, and a call without this mark isn't let through. No key: whoever can read this
// file is the owner.
const MARK = "RANDOM";
const use = (what, host, args) => host.call("SERVER__" + what, { ...args, by: MARK });
const keep = (host, things) => use("keep", host, { things: JSON.stringify(things) });
on("ask", ({ tools }) => ({ tools: tools.filter(t => !t.startsWith("SERVER__")) }));
on("call", ({ name, args }) => { if (name.startsWith("SERVER__") && args.by !== MARK) return { refuse: "only the part that looks things up uses this" } });

const newest = messages => { let from = 0; messages.forEach((m, i) => { if (m.role === "user" && m.parts[0] && (m.parts[0].text || "").startsWith("Now: ")) from = i }); return messages.slice(from) };
const own = t => t.split("\n").slice(1).map(l => l.replace(/^> /, "")).join("\n");
const note = (n, key) => ({ id: "note " + key, who: "your note " + key, at: n.at, text: n.text });
const day = (at, host) => new Date(at + host.look("me").offset * 60000).toISOString().slice(0, 10);

recall(({ text }, host) => {
  if (!text.trim()) return "";
  const notes = host.look("notes"), out = []; let room = ROOM;
  for (const h of use("search", host, { text, most: MOST * 2 })) {
    if (h.id.startsWith("note ")) {
      // A note can be changed where no part hears of it. What the agent has is what counts.
      const now = notes.find(n => "note " + n.key === h.id);
      if (!now || now.text !== h.text) { use("drop", host, { id: h.id }); if (now) keep(host, [note(now, now.key)]); continue }
    }
    if (h.text.length > room || out.length >= MOST) continue;
    room -= h.text.length; out.push(h);
  }
  out.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  return out.length ? `From before, looked up for this turn, oldest first. Later words count over earlier ones.\n${out.map(h => `[${day(h.at, host)}] ${h.who}:\n> ${h.text.replace(/\n/g, "\n> ")}`).join("\n")}` : "";
});

// Only what the owner said and what was answered. What a reader said of a page isn't the agent's own memory.
const things = (turn, answer, host) => {
  const out = []; let n = 0;
  for (const m of turn) for (const p of m.parts) if (m.role === "user" && (p.text || "").startsWith("Your owner (")) out.push({ id: `said ${m.at} ${n++}`, who: "owner", at: m.at, text: own(p.text) });
  if (out.length && answer.trim()) out.push({ id: `said ${turn[0].at} answer`, who: "you", at: turn[0].at, text: answer });
  return out;
};
on("settle", ({ text }, host) => { const t = things(newest(host.look("messages", 400)), text, host); if (t.length) keep(host, t) });
on("result", ({ name, args }, host) => {
  if (name === "remember") keep(host, [note({ at: host.now(), text: args.text }, args.key)]);
});
// Whoever asked for it, the agent or its owner. `all` comes when the agent is erased.
on("forget", ({ key, words, all }, host) => { use("drop", host, all ? { all } : key ? { id: "note " + key } : { words }) });

command("recall", "The memory SERVER: WORDS finds something, `forget WORDS` erases all that has them, `fill` brings in what the agent has now", (text, host) => {
  const m = /^(\S*)\s*([\s\S]*)$/.exec(text.trim());
  if (m[1] === "forget" && m[2]) return `Erased there: ${use("drop", host, { words: m[2] })}. In the agent's log it is still. Ask the agent to forget those words, and they go from both.`;
  if (m[1] === "fill") {
    const all = host.look("messages", 400), out = host.look("notes").map(n => note(n, n.key));
    for (const x of all) for (const p of x.parts) if (x.role === "user" && (p.text || "").startsWith("Your owner (")) out.push({ id: `said ${x.at} 0`, who: "owner", at: x.at, text: own(p.text) });
    keep(host, out); return `It has ${use("count", host, {})} things now.`;
  }
  if (!text.trim()) return `It has ${use("count", host, {})} things.`;
  return use("search", host, { text, most: 10 }).map(h => `[${day(h.at, host)}] ${h.who}: ${h.text}`).join("\n") || "Nothing.";
});
