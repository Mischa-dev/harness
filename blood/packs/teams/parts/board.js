// Lets the board of the teams pack speak to its owner through this agent, wherever they talk to it. No model has a hand in it.
//
//   /board        what is on the board now
//
// The two other words are for the board itself. `tell` gives words back as they are. `ask` sends them to `board:yes`, and that takes
// the owner's yes, which the harness asks for. The board doesn't believe the letter, but the answer in the harness's log.
part({ about: "The board of your crews: what they do, and what needs your yes", needs: { tools: ["say"] } });

command("board", "What your crews are doing", (words, host) => {
  const all = String(words || "").trim(), at = all.search(/\s/), what = at < 0 ? all : all.slice(0, at), rest = at < 0 ? "" : all.slice(at + 1);
  if (what === "tell") return rest;
  if (what === "ask") { try { host.call("say", { to: "board:yes", text: rest }) } catch (e) { return "" } return "" }
  try { host.call("say", { to: "board:look", text: "list" }) } catch (e) { return "The board can't be asked: " + e.message }
  return "";
});
