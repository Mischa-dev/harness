/// <reference path="../sdk/typescript/harness.d.ts" />
// The simple arm: one plain list, whole and always in sight, and nothing else that remembers. The agent's notes,
// its search and what the runtime looks up for a turn are gone. What is left of the runtime is that it wakes the
// agent when a line of the list is due.
part({ about: "Keeps one plain list in sight, in place of all other memory", needs: { tools: ["remind", "cancel"] } });

const all = host => host.get("list") || [];
const GONE = ["remember", "forget", "recall", "more", "remind", "wait_for", "cancel", "rest"];

tool("write_down", "Put a line on your list. It is all that you know later on: what you promised, what has to happen, and facts somebody may ask for. The list is shown to you whole in every turn. A line with the same key is replaced. With `at` you also wake then.", {
  key: "string a few words that stay the same",
  text: "string the line, so that you still understand it in a month",
  "at?": "string when you wake for it, in your owner's time as YYYY-MM-DD HH:MM",
  "repeat?": "string once, daily, weekdays, weekly or a number of minutes",
}, ({ key, text, at, repeat }, host) => {
  const list = all(host), was = list.find(l => l.key === key);
  if (at) host.call("remind", { key, text, at, repeat: repeat || "once" });
  else if (was && was.at) try { host.call("cancel", { key }) } catch (e) { /* it had come already */ }
  const line = { key, text, at: at ? at + (repeat && repeat !== "once" ? `, ${repeat}` : "") : "" };
  host.set("list", was ? list.map(l => l === was ? line : l) : [...list, line]);
  return at ? `It is on your list, and you wake at ${line.at}.` : "It is on your list.";
});

tool("cross_out", "Take a line off your list, once it is done or not wanted any more.", { key: "string its key" }, ({ key }, host) => {
  const list = all(host), was = list.find(l => l.key === key);
  if (!was) throw new Error("there is no line with that key");
  if (was.at) try { host.call("cancel", { key }) } catch (e) { /* it had come already */ }
  host.set("list", list.filter(l => l !== was));
  return "It is off your list.";
});

on("turn", (_, host) => {
  const list = all(host);
  return list.length ? `Your list:\n${list.map(l => `- [${l.key}] ${l.text}${l.at ? ` (you wake: ${l.at})` : ""}`).join("\n")}` : "Your list is empty.";
});

// Nothing is looked up.
recall(() => "");

// The other ways to remember aren't offered, and what the agent is told about them is about the list.
on("ask", ({ system, tools }) => {
  if (!tools.length) return;
  return {
    tools: tools.filter(t => !GONE.includes(t)),
    system: system.replace("so anything to come back to needs a reminder", "so anything to come back to needs a line on your list")
      .replace(/- Keep what will matter later with `remember`[^\n]*/, "- Put what will matter later on your list with `write_down`: what is open, what you promised, facts, preferences. Correct a line that turns out wrong, and cross out what is done. Conversations end, the list stays."),
  };
});
