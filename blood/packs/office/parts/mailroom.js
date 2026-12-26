/// <reference path="../../../sdk/typescript/harness.d.ts" />
// Says in words what a mail is that wants to go out, and to whom. It stands before every use of a tool, also by workers,
// scripts and other parts, and has the owner asked even where the server's file says that it may just act.
//
//   set mailroom server post            what the server is called that sends, if it isn't `post`
//   set mailroom only example.com,x.org  mails go to these domains and to nobody else, whatever anyone says
part({ about: "Asks you before a mail goes out, with who gets it and what it says" });

const inner = ({ name, args }) => {
  if (name !== "tools_use") return { name, args };
  try { return { name: args.tool, args: JSON.parse(args.arguments || "{}") } } catch (e) { return { name: args.tool, args: {} } }
};

on("call", (call, host) => {
  const { name, args } = inner(call);
  if (name !== `${host.config.server || "post"}__send`) return;
  const all = [...(args.to || []), ...(args.cc || [])], only = String(host.config.only || "").toLowerCase().split(",").map(d => d.trim()).filter(d => d);
  const wrong = only.length ? all.filter(a => !only.includes(String(a).toLowerCase().split("@").pop())) : [];
  if (wrong.length) return { refuse: `Your owner allows mails only to ${only.join(", ")}, and not to ${wrong.join(", ")}.` };
  const text = String(args.text || ""), few = text.length <= 600;
  return { ask: `A mail in your name to ${(args.to || []).join(", ")}${(args.cc || []).length ? `, with a copy to ${args.cc.join(", ")}` : ""}. Subject: “${args.subject || ""}”. ` +
    (args.again ? "The same went out before, and this sends it ONCE MORE. " : "") + (args.answers ? "It answers a mail. " : "") + "It can't be taken back. " + (few ? `It says:\n${text}` : `It has ${text.length} letters, which are all shown with the question.`) };
});
