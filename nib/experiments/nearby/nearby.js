// The same rule as candidate/src/main.rs, as one file for `hearth set context own`.
const { question, now } = await brief();
const day = text => Date.parse(text + "T00:00:00Z") / 86400000;
const today = day(now.day);
const distance = n => {
  const [from, until] = [day(n.days[0]) - today, day(n.days[1]) - today];
  return from <= 0 && 0 <= until ? 0 : Math.min(Math.abs(from), Math.abs(until));
};

const saved = await notes({ limit: 500 });
const near = saved.filter(n => n.days && distance(n) <= 21).sort((a, b) => distance(a) - distance(b));
const found = (await search({ words: question, limit: 40 })).filter(p => p.kind === "note");

// Nearby dates, then shared words, then the newest, up to 4 KB.
const chosen = new Map();
let room = 4000;
for (const note of [...near, ...found, ...saved]) {
  if (chosen.has(note.id)) continue;
  room -= note.text.length + 40;
  if (room < 0) break;
  chosen.set(note.id, true);
}
return { use: [...chosen.keys(), ...(await messages({ limit: 12 })).map(m => m.id)] };
