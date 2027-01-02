// @ts-check
// A list that the owner keeps with /todo, without a model, and that the agent can read and add to.
import { part, tool, command, on, serve } from "./harness-part.mjs";

part({ about: "Keeps a list of what is to do" });

/** @param {Host} host @returns {string[]} */
const list = host => host.get("list") ?? [];
const shown = all => all.map((text, i) => `${i + 1}. ${text}`).join("\n") || "Nothing to do.";

command("todo", "Shows the list. `/todo buy tea` adds something, and `/todo done 2` takes it off", (words, host) => {
  const all = list(host), done = words.match(/^done (\d+)$/);
  if (done) {
    const [text] = all.splice(Number(done[1]) - 1, 1);
    if (!text) return `There is no number ${done[1]}.`;
    host.set("list", all);
    return `Done: ${text}`;
  }
  if (words) host.set("list", [...all, words]);
  return shown(list(host));
});

tool("todo_add", "Adds something to the owner's list of what is to do", { text: "string in a few words" }, ({ text }, host) => {
  host.set("list", [...list(host), text]);
  return "It is on the list.";
});

// The agent knows the list whenever it starts to work.
on("turn", (_, host) => list(host).length ? `The owner's list of what is to do:\n${shown(list(host))}` : null);

serve();
