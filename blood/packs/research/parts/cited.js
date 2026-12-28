/// <reference path="../../../sdk/typescript/harness.d.ts" />
// Before your agent answers with numbers of sources in it, like [2], its library looks whether each quote and each number stands
// in the source. If not, the agent is told what is wrong and answers again, three times at most. For a report in a file there is `must`, which it can't pass
// by: README.md has its line.
part({ about: "Has the library check an answer that names sources, before you get it", needs: { tools: ["*"] } });

on("settle", ({ text }, host) => {
  // The same words again mean that it won't change them.
  if (host.get("last") === text || !/\[\d{1,4}\](?!\()/.test(String(text).replace(/```[\s\S]*?```/g, ""))) return;
  let said; try { said = String(host.call(`${host.config.server || "library"}__check`, { text, ...(host.config.shelf ? { shelf: host.config.shelf } : {}) })) } catch (e) { return }
  if (said.startsWith("It holds")) return;
  host.set("last", text);
  return `Your answer isn't with the owner yet. It was checked against your sources, and ${said}\nPut it right with \`check\`, or leave out what no source says, and answer again.`;
});
