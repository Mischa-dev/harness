// The script a model would write for the rehearsal-conflict question.
// Fixture input: this tests the runner and the host, not a model's ability to write it.
const week = "2031-04-07";
const reh = await rehearsals.list({ week_start: week });
let page = 1;
const rows = [];
while (page) {
  const r = await calendar.list({ week_start: week, page });
  rows.push(...r.events);
  page = r.next_page;
}
const latest = new Map();
for (const e of rows) {
  const prev = latest.get(e.id);
  if (!prev || e.rev > prev.rev) latest.set(e.id, e);
}
const live = [...latest.values()].filter((e) => e.status !== "cancelled");
const nights = [];
for (const r of reh.rehearsals) {
  const n = live.filter((e) => e.start_ms < r.end_ms && r.start_ms < e.end_ms).length;
  if (n > 0) nights.push({ date: r.local_date, conflicts: n });
}
return { nights };
