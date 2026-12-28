/// <reference path="../../../sdk/typescript/harness.d.ts" />
// Writes to one agent of somebody else by the Agent2Agent protocol, version 1.0, and brings its answer.
//
//   harness part add packs/protocols/parts/colleague.js
//   harness part set colleague at https://bo.example.com/     the address in its card, under JSONRPC
//   harness part set colleague name Bo's agent
//
// The key that they gave you goes to the broker, in broker.settings:
//
//   route colleague
//   upstream https://bo.example.com
//   key_header Authorization: Bearer
//   key_file keys/colleague
//
// What it says is from outside, so a reader goes first. Each message needs your yes.
part({ about: "Writes to an agent of somebody else", needs: { reach: ["talk $at"], secrets: ["colleague"] } });

const DONE = { COMPLETED: "completed", FAILED: "failed", CANCELED: "canceled", REJECTED: "rejected", INPUT_REQUIRED: "it wants to know more", AUTH_REQUIRED: "it wants a sign-in, which only the owner can do" };
const name = host => String(host.config.name || "the other agent");
const LOST = "nobody knows whether it got there", MOST = 8;
const ask = (host, method, params) => {
  if (!host.config.at) throw new Error("Where is it? The owner has to say `harness part set colleague at ADDRESS`");
  let r, said;
  try { r = host.fetch(String(host.config.at), { method: "POST", secret: "colleague", headers: { "content-type": "application/json", "A2A-Version": "1.0" }, body: { jsonrpc: "2.0", id: 1, method, params } }) } catch (e) {
    // What the harness refused never went out.
    if (String(e.message).startsWith("this part ") || String(e.message).startsWith("`")) throw e;
    return LOST;
  }
  if (r.status >= 500) return LOST;
  if (r.status !== 200) throw new Error(`It answered ${r.status}`);
  try { said = r.json() } catch { return LOST }
  if (said.error) throw new Error(`It says ${said.error.code}: ${String(said.error.message).slice(0, 300)}`);
  return said.result || LOST;
};
const words = parts => (parts || []).map(p => p.text !== undefined ? p.text : p.data !== undefined ? JSON.stringify(p.data) : "(a file)").join("\n");
// What it hasn't answered yet, and what it asked back. The oldest is forgotten when there are too many.
const open = host => { const o = host.get("open"); return !o ? [] : typeof o === "string" ? [{ id: o }] : o };
const told = (host, got) => {
  if (got.message) return { answer: words(got.message.parts) };
  const t = got.task || got, id = String(t.id), state = String(t.status && t.status.state).replace("TASK_STATE_", ""), more = state === "INPUT_REQUIRED";
  const rest = open(host).filter(o => o.id !== id);
  host.set("open", DONE[state] && !more ? rest : [...rest, { id, context: t.contextId, more }].slice(-MOST));
  if (!DONE[state]) return { state: "It isn't done yet. Ask with colleague_answer later" };
  return { state: DONE[state], answer: [words((t.status.message || {}).parts), ...(t.artifacts || []).map(a => words(a.parts))].filter(Boolean).join("\n\n").slice(0, 20000), ...(more ? { task: id } : {}) };
};

tool("colleague", "Writes to an agent of somebody else and brings its answer. It knows nothing of what you know, and it isn't your owner's. If it wanted to know more, give `task` with what you say to that.", { say: "string", "task?": "string" }, ({ say, task }, host) => {
  const to = task && open(host).find(o => o.id === task);
  if (task && !to) throw new Error("There is no such task. Leave `task` out");
  // The same words again after an answer that got lost are the same message, so the other side counts them once.
  const lost = host.get("lost"), messageId = lost && lost.say === say && lost.task === (task || "") ? lost.id : `${host.now()}-${String(host.random()).slice(2)}`;
  const got = ask(host, "SendMessage", { message: { messageId, role: "ROLE_USER", parts: [{ text: say }], ...(to ? { taskId: to.id, ...(to.context ? { contextId: to.context } : {}) } : {}) } });
  if (got === LOST) { host.set("lost", { say, task: task || "", id: messageId }); return { state: "Nobody knows whether it got there. Say exactly the same again: it counts once" } }
  host.set("lost", null);
  return told(host, got);
}, { ask: ({ say }, host) => `this sends to ${name(host)}: ${say}` });

tool("colleague_answer", "Looks whether the agent of somebody else has answered by now", {}, (_, host) => {
  const all = open(host).filter(o => !o.more); if (!all.length) return { state: "Nothing is open" };
  const out = all.map(o => { const got = ask(host, "GetTask", { id: o.id }); return got === LOST ? { state: "It can't be reached now. Ask again later" } : told(host, got) });
  return out.length === 1 ? out[0] : { answers: out };
});
