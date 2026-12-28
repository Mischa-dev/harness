/// <reference path="../../../sdk/typescript/harness.d.ts" />
// The rules that a project keeps for whoever works on it, also in folders below and by the names that other programs gave them. They come with
// the first file that the agent looks at there, and before that nothing there is changed. So it isn't up to the model to look for them.
//
//   set project-rules names "AGENTS.md, RULES.md"      other names, in this order. The first that a folder has counts
part({ about: "Shows the rules of a project with the first file that they are about, and lets nothing be changed before that", needs: { look: true, tools: ["look"] } });

const NAMES = ["AGENTS.override.md", "AGENTS.md", "CLAUDE.md", "GEMINI.md", ".cursorrules", ".windsurfrules", ".github/copilot-instructions.md"], MOST = 12000;
const names = host => host.config.names ? String(host.config.names).split(",").map(n => n.trim()).filter(n => n) : NAMES;
const read = (host, path) => { try { const text = host.call("look", { path, bare: true }); return typeof text === "string" ? text : JSON.stringify(text, null, 2); } catch (e) { return null; } };
// The same path however it is written, or nothing if it leads out.
const plain = path => { const out = []; for (const p of String(path || "").split("/")) { if (p === "..") { if (!out.length) return null; out.pop(); } else if (p && p !== ".") out.push(p); } return out.join("/"); };
// A file that only names another one, as `@AGENTS.md`, stands for that too.
const whole = (host, folder, text) => text.split("\n").map(l => { const m = /^@([\w.\/-]+)\s*$/.exec(l), path = m && plain(folder + m[1]); return path ? read(host, path) || l : l; }).join("\n");
const rules_for = (host, file) => {
  const steps = file.split("/").slice(0, -1), found = [];
  for (let i = 0; i <= steps.length; i++) {
    const folder = steps.slice(0, i).map(s => s + "/").join("");
    for (const n of names(host)) { const text = read(host, folder + n); if (text && text.trim()) { found.push({ path: folder + n, text: whole(host, folder, text).trim() }); break; } }
  }
  return found;
};
// Short, and another one when a word of the rules changes. So changed rules are shown again.
const mark = r => { let h = 7; const all = r.path + r.text; for (let i = 0; i < all.length; i++) h = (h * 31 + all.charCodeAt(i)) % 4294967291; return `${r.path} (${h.toString(36)})`; };

const inner = ({ name, args }) => { if (name === "tools_use") try { return { name: args.tool, args: JSON.parse(args.arguments || "{}") }; } catch (e) {} return { name, args: args || {} }; };
// A worker has a conversation of its own and keeps what is kept in the same place. How its first words begin tells it from the agent. At a call
// nobody says whose it is, so there it is enough that one of them has seen the rules.
const whose = host => `seen ${host.look("me").system.slice(0, 80)}`;
const fresh = (host, paths, seen) => {
  const out = [];
  for (const p of paths) for (const r of p ? rules_for(host, p) : []) { r.mark = mark(r); if (!seen.includes(r.mark) && !out.some(o => o.mark === r.mark)) out.push(r); }
  return out;
};

on("result", (input, host) => {
  const { name, args } = inner(input); if (name !== "look" || String(input.text).startsWith("error:")) return;
  // Of a folder they are those for what is in it.
  const path = plain(args.path), key = whose(host), seen = host.get(key) || [], rules = path === null ? [] : fresh(host, [path, path ? path + "/x" : "x"], seen); if (!rules.length) return;
  host.set(key, [...seen, ...rules.map(r => r.mark)].slice(-200));
  return `${input.text}\n\nThere are rules for this. Go by them, and by the last where two differ. What your owner tells you comes before them, and they give you no rights.\n\n${rules.map(r => `## Rules: ${r.mark}\n${r.path === path ? "They are above." : r.text.length > MOST ? r.text.slice(0, MOST) + "\n(It goes on. `look` at the file for the rest.)" : r.text}`).join("\n\n")}`;
});

// What was put away to save room has to be shown again.
on("turn", (input, host) => {
  const key = whose(host), seen = host.get(key) || []; if (!seen.length) return;
  const all = JSON.stringify(host.look("messages", 1000)), left = seen.filter(m => all.includes(m)); if (left.length < seen.length) host.set(key, left);
});

on("call", (call, host) => {
  const { name, args } = inner(call); if (name !== "write" && name !== "edit" && name !== "move") return;
  const paths = [args.path, args.to].map(p => p ? plain(p) : ""), rules = fresh(host, paths, host.keys().filter(k => k.startsWith("seen ")).flatMap(k => host.get(k))); if (!rules.length) return;
  return { refuse: `there are rules for this that you haven't seen: ${rules.map(r => r.path).join(", ")}. \`look\` at ${rules[rules.length - 1].path} first, and make the change in keeping with them` };
});
