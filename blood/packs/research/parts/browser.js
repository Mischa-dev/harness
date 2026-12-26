/// <reference path="../../../sdk/typescript/harness.d.ts" />
// Shows you what a page wants to send before it goes: to which site, how, and every value in it. It stands before each use of
// the tools `browser__send` and `browser__attach`, also by workers, scripts and other parts, and has you asked even where the
// server's file says that they may just act. Only a line `allow browser__send` of yours lets them pass without a question. What is shown comes from the page, so your agent doesn't get to see it.
part({ about: "Shows you what the browser wants to send, and asks you", needs: { tools: ["*"] } });

const inner = ({ name, args }) => {
  if (name !== "tools_use") return { name, args: args || {} };
  try { return { name: args.tool, args: JSON.parse(args.arguments || "{}") } } catch (e) { return { name: args.tool, args: {} } }
};

on("call", (call, host) => {
  const { name, args } = inner(call), m = /^(browser[a-z0-9-]*)__(send|attach)$/.exec(String(name));
  if (!m) return;
  const look = of => { const got = host.call(`${m[1]}__look`, { for: "what it is about", of }); return typeof got === "string" ? got : JSON.stringify(got) };
  if (m[2] === "attach") {
    let where = ""; try { where = look("tabs") } catch (e) {}
    if (!where.startsWith("tab 1")) return { refuse: "No page is open in the browser." };
    return { ask: "A file of the work area goes into a form in the browser. The page can take it as soon as it is there.", shows: `The file: ${args.path}\nThe page:\n${where}` };
  }
  if (!/^[`\s]*[0-9a-f]{12}[`\s]*$/.test(String(args.what))) return { refuse: "`what` is the mark of 12 letters and digits that `do` gave you." };
  let what = ""; try { what = look(String(args.what)) } catch (e) {}
  // This is how the browser begins to tell of something that waits. Anything else is no question to put to you.
  if (!/^(It (goes to|looks something up at) https?:|EXACTLY THIS )/.test(what)) return { refuse: "Nothing with that mark is waiting to be sent." };
  return { ask: "The browser wants to send something, once, with the sign-ins that you gave it.", shows: what };
});
