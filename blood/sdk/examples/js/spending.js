/// <reference path="./harness.d.ts" />
// What an agent spent on each day, as a panel. No model is asked, so it costs nothing.
part({ about: "Shows what this agent spent on each day", needs: { look: true } });

const DAY = 24 * 3600 * 1000, KEEP = 31;
const day = (host, back = 0) => new Date(host.now() + host.look("me").offset * 60000 - back * DAY).toISOString().slice(0, 10);
const dollars = millionths => "$" + (millionths / 1e6).toFixed(2);

// Each day has the most that was spent by then. The harness begins again at 0 when a day does.
const days = host => {
  const all = host.get("days") || {}, today = day(host);
  all[today] = Math.max(all[today] || 0, host.look("money").spent_today);
  return Object.fromEntries(Object.entries(all).sort().slice(-KEEP));
};

on("settle", (_, host) => { host.set("days", days(host)); });

// A command whose name begins with panel- gives something to look at. Each face of the harness draws it in its own way.
command("panel-spending", "What was spent on each day", (_, host) => {
  const all = Object.entries(days(host)).reverse(), since = day(host, 6), sum = list => list.reduce((n, d) => n + d[1], 0);
  return { panel: {
    title: "What was spent",
    numbers: [{ name: "Today", value: dollars(all[0][1]) }, { name: "The last 7 days", value: dollars(sum(all.filter(d => d[0] >= since))) }],
    table: { columns: ["Day", "Spent"], rows: all.map(([d, n]) => [d, dollars(n)]) },
    buttons: [{ label: "Ask what it was for", say: "What did you spend the most on in the last 7 days, and what could be cheaper?" }],
  } };
});
