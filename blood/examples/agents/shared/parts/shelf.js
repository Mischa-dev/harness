// A reading list that outlives the conversation.
part({ about: "Keeps a list of what to read" });

const all = host => host.get("shelf") ?? [];

tool("shelve", "Puts something on the reading list", { title: "string", why: "string" }, ({ title, why }, host) => {
  const list = all(host).filter(x => x.title !== title);
  host.set("shelf", [...list, { title, why }]);
  return `${list.length + 1} on the list`;
});

command("shelf", "The reading list", (_, host) => all(host).map(x => `- ${x.title}: ${x.why}`).join("\n") || "Nothing is on the list.");
