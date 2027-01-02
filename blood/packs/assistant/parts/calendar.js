/// <reference path="../../../sdk/typescript/harness.d.ts" />
// Looks into a calendar by its private address, which Google and Outlook give you in the settings of a calendar
// ("secret address in iCal format"). It only reads. That address is a key, so the broker keeps it. For
// https://calendar.google.com/calendar/ical/me%40example.com/private-0123/basic.ics write in broker.settings
//
//   route calendar
//   upstream https://calendar.google.com
//   key_path /calendar/ical/me%40example.com/
//   key_file /home/you/.harness/calendar.key        with private-0123 in it
//
//   part calendar any
//   set calendar host outlook.office365.com         if it isn't Google's
//   set calendar file calendar.ics                  the last piece of the address, if it isn't basic.ics
part({ about: "Looks into your calendar", needs: { reach: ["calendar.google.com", "outlook.office365.com", "outlook.live.com"], secrets: ["calendar"] } });

const MINUTE = 60000, DAY = 24 * 60 * MINUTE;
const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const two = n => String(n).padStart(2, "0");
const words = s => s.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();

// All times are kept as if the owner's clock were UTC. A time in another zone than the owner's is taken as theirs:
// a calendar names its zones, and only the operating system knows what they mean.
const time = (v, offset) => {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?/.exec(v);
  return m && { at: Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) + (m[7] ? offset * MINUTE : 0), whole: !m[4] };
};

const read = (text, offset) => {
  const events = []; let e = null;
  for (const l of text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    const c = l.indexOf(":"); if (c < 0) continue;
    const name = l.slice(0, c).split(";")[0].toUpperCase(), v = l.slice(c + 1);
    if (name === "BEGIN" && v === "VEVENT") e = { not: [] };
    else if (name === "END" && v === "VEVENT") { if (e && e.start && e.status !== "CANCELLED") events.push(e); else if (e && e.instead) events.push({ ...e, start: null }); e = null }
    else if (!e) continue;
    else if (name === "DTSTART") e.start = time(v, offset);
    else if (name === "DTEND") e.end = time(v, offset);
    else if (name === "SUMMARY") e.what = words(v);
    else if (name === "LOCATION") e.where = words(v);
    else if (name === "UID") e.id = v;
    else if (name === "STATUS") e.status = v;
    else if (name === "RECURRENCE-ID") e.instead = time(v, offset);
    else if (name === "EXDATE") for (const x of v.split(",")) { const t = time(x, offset); if (t) e.not.push(t.at) }
    else if (name === "RRULE") { e.rule = {}; for (const p of v.split(";")) { const [k, x] = p.split("="); e.rule[k] = x } }
  }
  return events;
};

// Whether an event that repeats is on the day that begins at `day`.
const falls = (r, first, day) => {
  const start = first - first % DAY, d = new Date(day), s = new Date(start), n = +(r.INTERVAL || 1), days = (day - start) / DAY;
  const months = (d.getUTCFullYear() - s.getUTCFullYear()) * 12 + d.getUTCMonth() - s.getUTCMonth();
  const by = r.BYDAY ? r.BYDAY.split(",") : null, name = DAYS[d.getUTCDay()];
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  // `2TU` is the second Tuesday, and `-1FR` the last Friday.
  const nth = () => by.some(b => { if (b.slice(-2) !== name) return false; const k = +b.slice(0, -2) || 0; return !k || (k > 0 ? Math.ceil(d.getUTCDate() / 7) === k : Math.ceil((last - d.getUTCDate() + 1) / 7) === -k) });
  const date = () => r.BYMONTHDAY ? r.BYMONTHDAY.split(",").some(x => (+x > 0 ? +x : last + 1 + +x) === d.getUTCDate()) : by ? nth() : d.getUTCDate() === s.getUTCDate();
  if (r.FREQ === "DAILY") return days % n === 0 && (!by || by.includes(name));
  if (r.FREQ === "WEEKLY") return (by || [DAYS[s.getUTCDay()]]).includes(name) && Math.floor((days + (s.getUTCDay() + 6) % 7) / 7) % n === 0;
  if (r.FREQ === "MONTHLY") return months % n === 0 && date();
  if (r.FREQ === "YEARLY") return months % (12 * n) === 0 && date();
  return false;
};

const between = (events, from, to) => {
  const out = [], moved = events.filter(e => e.instead);
  for (const e of events) {
    if (!e.start) continue;
    const long = e.end ? e.end.at - e.start.at : e.start.whole ? DAY : 0;
    const add = at => { if (at < to && at + Math.max(long, 1) > from) out.push({ at, end: at + long, whole: e.start.whole, what: e.what || "(no title)", where: e.where || "" }) };
    if (!e.rule) { add(e.start.at); continue }
    const until = e.rule.UNTIL ? time(e.rule.UNTIL, 0) : null, clock = e.start.at % DAY;
    let count = +(e.rule.COUNT || 0), day = e.start.at - clock;
    // Only one that ends after a number of times has to be counted from its beginning.
    if (!count) day = Math.max(day, from - from % DAY - Math.ceil(long / DAY) * DAY);
    for (; day < to && !(until && day > until.at); day += DAY) {
      if (!falls(e.rule, e.start.at, day)) continue;
      const at = day + clock;
      if (!e.not.includes(at) && !moved.some(m => m.id === e.id && m.instead.at === at)) add(at);
      if (count && !--count) break;
    }
  }
  return out.sort((a, b) => a.at - b.at);
};

tool("calendar", "Look into your owner's calendar: what is on, from now or from a day on.", {
  "days?": "integer how many, 1 if you don't say and at most 60", "from?": "string a day such as 2026-05-31, today if you don't say",
}, ({ days, from }, host) => {
  const offset = host.look("me").offset, now = host.now() + offset * MINUTE;
  const start = from ? (time(from.replace(/-/g, ""), 0) || {}).at : now;
  if (start === undefined) throw new Error("`from` is a day such as 2026-05-31");
  const r = host.fetch(`https://${host.config.host || "calendar.google.com"}/${host.config.file || "basic.ics"}`, { secret: "calendar" });
  if (r.status !== 200) throw new Error(`the calendar answered with ${r.status}. Its private address may be wrong or have changed`);
  const list = between(read(r.text, offset), start, start - start % DAY + Math.min(Math.max(days || 1, 1), 60) * DAY);
  if (!list.length) return "Nothing is on.";
  const clock = t => { const d = new Date(t); return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}` };
  let day = ""; const out = [];
  for (const e of list) {
    const d = new Date(Math.max(e.at, start - start % DAY)), name = `${DAYS[d.getUTCDay()]} ${d.toISOString().slice(0, 10)}`;
    if (name !== day) { day = name; out.push(name) }
    out.push(`  ${e.whole ? "all day" : e.end > e.at ? `${clock(e.at)}-${clock(e.end)}` : clock(e.at)}  ${e.what}${e.where ? `, ${e.where}` : ""}`);
  }
  return out.join("\n");
}, { reads: true });
