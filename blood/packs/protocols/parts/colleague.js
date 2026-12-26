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
part({ about: "Writes to an agent of somebody else", needs: { reach: ["write *"], secrets: ["colleague"] } });

const DONE = { COMPLETED: "completed", FAILED: "failed", CANCELED: "canceled", REJECTED: "rejected", INPUT_REQUIRED: "it wants to know more", AUTH_REQUIRED: "it wants a sign-in, which only the owner can do" };
const name = host => String(host.config.name || "the other agent");
const ask = (host, method, params) => {
  if (!host.config.at) throw new Error("Where is it? The owner has to say `harness part set colleague at ADDRESS`");
  const r = host.fetch(String(host.config.at), { method: "POST", secret: "colleague", headers: { "content-type": "application/json", "A2A-Version": "1.0" }, body: { jsonrpc: "2.0", id: 1, method, params } });
  if (r.status !== 200) throw new Error(`It answered ${r.status}`);
  const said = r.json(); if (said.error) throw new Error(`It says ${said.error.code}: ${String(said.error.message).slice(0, 300)}`);
  return said.result;
};
const words = parts => (parts || []).map(p => p.text !== undefined ? p.text : p.data !== undefined ? JSON.stringify(p.data) : "(a file)").join("\n");
const told = (host, got) => {
  if (got.message) { host.set("open", null); return { answer: words(got.message.parts) } }
  const t = got.task || got, state = String(t.status && t.status.state).replace("TASK_STATE_", "");
  host.set("open", DONE[state] ? null : t.id);
  if (!DONE[state]) return { state: "It isn't done yet. Ask with colleague_answer later" };
  return { state: DONE[state], answer: [words((t.status.message || {}).parts), ...(t.artifacts || []).map(a => words(a.parts))].filter(Boolean).join("\n\n").slice(0, 20000) };
};

tool("colleague", "Writes to an agent of somebody else and brings its answer. It knows nothing of what you know, and it isn't your owner's.", { say: "string" }, ({ say }, host) =>
  told(host, ask(host, "SendMessage", { message: { messageId: `${host.now()}-${String(host.random()).slice(2)}`, role: "ROLE_USER", parts: [{ text: say }] } })),
  { ask: ({ say }, host) => `this sends to ${name(host)}: ${say}` });

tool("colleague_answer", "Looks whether the agent of somebody else has answered by now", {}, (_, host) => {
  const id = host.get("open"); if (!id) return { state: "Nothing is open" };
  return told(host, ask(host, "GetTask", { id }));
});
