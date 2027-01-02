/// <reference path="./harness.d.ts" />
// Every weekday morning it says what is due today. No model is asked, so it costs nothing.
part({ about: "Says each weekday morning what is due", needs: { look: true } });

const today = host => {
  const end = host.now() + 24 * 3600 * 1000;
  return host.look("due").filter(d => d.at < end && !d.key.startsWith("standup:")).map(d => `- ${d.text}`);
};

every("weekdays 08:00", "standup", host => {
  const due = today(host);
  // Giving nothing back says nothing.
  if (due.length) return `Due today:\n${due.join("\n")}`;
});

command("due", "What is due in the next day", (_, host) => today(host).join("\n") || "Nothing is due.");
