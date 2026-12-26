/// <reference path="../../sdk/typescript/harness.d.ts" />
// Looks at the service itself whether what an agent says it did there is so: each thing once, with the right words, and at the
// right time. The agent isn't asked, and an answer that got lost on the way back changes nothing about what is there.
//
//   harness part add checks/actions/witness.js ada
//   harness part set witness list https://bookings.example.com/api/bookings ada
//   harness part set witness match name,at=start ada      what has to be the same: the word of the call, and what the service calls it
//
// and in agents/ada/settings, with the tool whose calls it looks for:
//
//   must booked part witness check book
//
// If the list needs a key, name it: `set witness key bookings`, which is a `route bookings` in broker.settings.
part({
  about: "Looks whether what was done outside is really there, once",
  needs: { reach: ["*"], secrets: ["bookings"] },
});

const at = (v, path) => path.split(".").reduce((x, k) => (x == null ? undefined : x[k]), v);

// Two ways to write one moment are the same moment, and a time without its zone isn't one at all.
const moment = v => (typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/.test(v) ? Date.parse(v) : null);
const same = (a, b) => {
  const [x, y] = [moment(a), moment(b)];
  if (x !== null && y !== null) return x === y;
  return typeof a === "string" && typeof b === "string" ? a.trim() === b.trim() : JSON.stringify(a) === JSON.stringify(b);
};
const bare = v => typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(v);

tool("check", "Looks whether each call of a tool is there at the service, once", { work: "object" }, ({ work: input }, host) => {
  const { list, match, key, items, again } = host.config, [name] = input.args || [];
  if (!list || !match || !name) return { holds: null, why: "witness needs `list`, `match` and the name of a tool. See the top of witness.js" };
  const calls = (input.did || []).filter(d => d.tool === name || d.tool.endsWith("__" + name));
  if (!calls.length) return { holds: null, why: `\`${name}\` wasn't used in this turn, so there is nothing to look for` };
  const pairs = String(match).split(",").map(p => { const [a, b] = p.trim().split("="); return [a, b || a]; });

  const r = host.fetch(String(list), key ? { secret: String(key) } : {});
  if (r.status !== 200) return { holds: null, why: `the service answers ${r.status}, so nobody can tell` };
  const there = items ? at(r.json(), String(items)) : r.json();
  if (!Array.isArray(there)) return { holds: null, why: "the service doesn't answer with a list" };

  // The same call twice is one wish, unless the owner says that it is meant.
  const wishes = [];
  for (const c of calls) {
    const w = wishes.find(w => pairs.every(([a]) => same(at(w.with, a), at(c.with, a))));
    if (w) { w.times++; if (c.worked) w.worked++; } else wishes.push({ with: c.with, times: 1, worked: c.worked ? 1 : 0 });
  }
  const wrong = [], open = [];
  for (const w of wishes) {
    const say = pairs.map(([a]) => `${a} ${JSON.stringify(at(w.with, a))}`).join(", ");
    const zone = pairs.find(([a]) => bare(at(w.with, a)));
    if (zone) { open.push(`${say}: the time has no zone, so it can't be told which moment is meant`); continue; }
    const found = there.filter(t => pairs.every(([a, b]) => same(at(w.with, a), at(t, b)))).length;
    const most = again === "yes" || again === true ? w.times : 1, least = again === "yes" || again === true ? Math.max(1, w.worked) : 1;
    if (found < least) {
      const near = there.filter(t => pairs.some(([a, b]) => same(at(w.with, a), at(t, b))));
      wrong.push(`${say}: ${found ? `only ${found} of ${least} are` : "isn't"} there` + (near.length ? `. Something like it is: ${near.slice(0, 3).map(t => JSON.stringify(Object.fromEntries(pairs.map(([, b]) => [b, at(t, b)])))).join(" ")}` : ""));
    } else if (found > most) wrong.push(`${say}: it is there ${found} times, and was wanted ${most === 1 ? "once" : `${most} times`}`);
  }
  if (wrong.length) return { holds: false, why: wrong.join("\n"), tests: wishes.length };
  if (open.length) return { holds: null, why: open.join("\n"), tests: wishes.length };
  return { holds: true, tests: wishes.length };
});
