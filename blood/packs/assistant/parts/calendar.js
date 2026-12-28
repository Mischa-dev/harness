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

// A time as it stands on the clock of its `zone`: "Z", a name from the file, or none if it holds wherever one is.
const time = (v, name) => {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z?))?/.exec(v), zone = m && m[4] ? m[7] || (name || "").replace(/"/g, "") : "";
  return m && { at: Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)), whole: !m[4], zone };
};
const span = v => { const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?/.exec(v) || []; return ((+(m[1] || 0) * 7 + +(m[2] || 0)) * 24 * 60 + +(m[3] || 0) * 60 + +(m[4] || 0)) * MINUTE };
const shift = v => { const m = /^([+-])(\d\d)(\d\d)/.exec(v); return m ? (m[1] === "-" ? -1 : 1) * (m[2] * 60 + +m[3]) * MINUTE : 0 };
const rule = v => Object.fromEntries(v.split(";").map(p => p.split("=")));

const read = text => {
  const events = [], zones = {}; let e = null, z = null, part = null, main = "";
  for (const l of text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    const c = l.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/); if (c < 0) continue;
    const [name, ...more] = l.slice(0, c).split(";"), v = l.slice(c + 1), zone = (more.find(m => /^TZID=/i.test(m)) || "").slice(5);
    switch (name.toUpperCase()) {
      case "X-WR-TIMEZONE": main = v; break;
      case "BEGIN": if (v === "VEVENT") e = { not: [], also: [] }; else if (v === "VTIMEZONE") z = { parts: [] }; else if (z) { part = { also: [] }; z.parts.push(part) } break;
      case "END":
        if (v === "VEVENT") { if (e && e.start && e.status !== "CANCELLED") events.push(e); else if (e && e.instead) events.push({ ...e, start: null }); e = null }
        else if (v === "VTIMEZONE") { if (z && z.id && z.parts.length) zones[z.id] = z.parts; z = part = null }
        break;
      case "TZID": if (z) z.id = v; break;
      case "TZOFFSETFROM": if (part) part.from = shift(v); break;
      case "TZOFFSETTO": if (part) part.to = shift(v); break;
      case "RDATE": if (part) for (const x of v.split(",")) { const t = time(x); if (t) part.also.push(t.at) } else if (e) for (const x of v.split(",")) { const t = time(x, zone); if (t) e.also.push(t) } break;
      case "DTSTART": if (part) part.start = (time(v) || {}).at; else if (e) e.start = time(v, zone); break;
      case "RRULE": if (part) part.rule = rule(v); else if (e) e.rule = rule(v); break;
      case "DTEND": if (e) e.end = time(v, zone); break;
      case "DURATION": if (e && !z) e.long = span(v); break;
      case "SUMMARY": if (e) e.what = words(v); break;
      case "LOCATION": if (e) e.where = words(v); break;
      case "UID": if (e) e.id = v; break;
      case "STATUS": if (e) e.status = v; break;
      case "RECURRENCE-ID": if (e) e.instead = time(v, zone); break;
      case "EXDATE": if (e) for (const x of v.split(",")) { const t = time(x, zone); if (t) e.not.push(t) } break;
    }
  }
  return { events, zones, main };
};

// How far a zone is ahead of UTC when its clock shows `at`, or at that moment of UTC if `utc`. The file says when it changes.
const ahead = (parts, at, utc) => {
  let last = -Infinity, first = Infinity, now = 0, before = 0;
  const change = (p, wall) => {
    const t = utc ? wall - p.from : wall;
    if (t <= at && t >= last) { last = t; now = p.to }
    if (t < first) { first = t; before = p.from }
  };
  for (const p of parts) {
    change(p, p.start); for (const t of p.also) change(p, t);
    const r = p.rule; if (!r || r.FREQ !== "YEARLY" || !r.BYDAY) continue;
    const until = r.UNTIL ? time(r.UNTIL).at : Infinity, year = new Date(at).getUTCFullYear();
    for (const y of [year - 1, year]) {
      const m = +(r.BYMONTH || new Date(p.start).getUTCMonth() + 1) - 1, k = parseInt(r.BYDAY) || 1, day = DAYS.indexOf(r.BYDAY.slice(-2));
      const one = new Date(Date.UTC(y, k > 0 ? m : m + 1, k > 0 ? 1 : 0)), off = k > 0 ? (day - one.getUTCDay() + 7) % 7 + (k - 1) * 7 : -((one.getUTCDay() - day + 7) % 7) + (k + 1) * 7;
      const wall = one.getTime() + off * DAY + p.start % DAY; if (wall > p.start && wall - p.from <= until) change(p, wall);
    }
  }
  return last === -Infinity ? before : now;
};

// Turns a time into what the owner's clock shows then. The harness only knows how far that is ahead today, so the zone in the
// file that agrees with today's says what it is on another day. A zone that the file doesn't explain is taken for the owner's.
const clocks = ({ zones, main }, offset, now) => {
  const fits = z => z && ahead(z, now, true) === offset * MINUTE, mine = fits(zones[main]) ? zones[main] : Object.values(zones).find(fits);
  const utc = t => t.zone === "Z" ? t.at : zones[t.zone] ? t.at - ahead(zones[t.zone], t.at) : null;
  return t => { const u = utc(t); return u === null ? t.at : u + (mine ? ahead(mine, u, true) : offset * MINUTE) };
};

// Whether an event that repeats is on the day that begins at `day`. With BYSETPOS only some of the days of its week, month or year count.
const falls = (r, first, day) => {
  if (!fits(r, first, day)) return false;
  if (!r.BYSETPOS) return true;
  const d = new Date(day), y = d.getUTCFullYear(), m = d.getUTCMonth(), all = [];
  const [from, to] = r.FREQ === "YEARLY" ? [Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1)] : r.FREQ === "WEEKLY" ? [day - into(r, d) * DAY, day - into(r, d) * DAY + 7 * DAY] : r.FREQ === "MONTHLY" ? [Date.UTC(y, m, 1), Date.UTC(y, m + 1, 1)] : [day, day + DAY];
  for (let x = from; x < to; x += DAY) if (fits(r, first, x)) all.push(x);
  return r.BYSETPOS.split(",").some(p => all[+p > 0 ? +p - 1 : all.length + +p] === day);
};
// How many days of its week are over, which begins on Monday if the rule doesn't say.
const into = (r, d) => (d.getUTCDay() - Math.max(DAYS.indexOf(r.WKST || "MO"), 0) + 7) % 7;
const fits = (r, first, day) => {
  const start = first - first % DAY, d = new Date(day), s = new Date(start), n = +(r.INTERVAL || 1), days = (day - start) / DAY;
  const months = (d.getUTCFullYear() - s.getUTCFullYear()) * 12 + d.getUTCMonth() - s.getUTCMonth();
  const by = r.BYDAY ? r.BYDAY.split(",") : null, name = DAYS[d.getUTCDay()];
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  // `2TU` is the second Tuesday, and `-1FR` the last Friday.
  const nth = () => by.some(b => { if (b.slice(-2) !== name) return false; const k = +b.slice(0, -2) || 0; return !k || (k > 0 ? Math.ceil(d.getUTCDate() / 7) === k : Math.ceil((last - d.getUTCDate() + 1) / 7) === -k) });
  const date = () => r.BYMONTHDAY ? r.BYMONTHDAY.split(",").some(x => (+x > 0 ? +x : last + 1 + +x) === d.getUTCDate()) : by ? nth() : d.getUTCDate() === s.getUTCDate();
  if (r.BYMONTH && !r.BYMONTH.split(",").includes(String(d.getUTCMonth() + 1))) return false;
  if (r.FREQ === "DAILY") return days % n === 0 && (!by || by.includes(name));
  if (r.FREQ === "WEEKLY") return (by || [DAYS[s.getUTCDay()]]).includes(name) && Math.floor((days + into(r, s)) / 7) % n === 0;
  if (r.FREQ === "MONTHLY") return months % n === 0 && date();
  if (r.FREQ === "YEARLY") return (r.BYMONTH || d.getUTCMonth() === s.getUTCMonth()) && (d.getUTCFullYear() - s.getUTCFullYear()) % n === 0 && date();
  return false;
};

const between = (events, from, to, here) => {
  const out = [], moved = new Set(events.filter(e => e.instead).map(e => `${e.id} ${here(e.instead)}`));
  for (const e of events) {
    if (!e.start) continue;
    const { zone, whole } = e.start, long = e.end ? here(e.end) - here(e.start) : e.long || (whole ? DAY : 0), not = e.not.map(here);
    const add = at => { if (at < to && at + Math.max(long, 1) > from) out.push({ at, end: at + long, whole, what: e.what || "(no title)", where: e.where || "" }) };
    for (const t of e.also.map(here)) if (!not.includes(t) && !moved.has(`${e.id} ${t}`)) add(t);
    if (!e.rule) { add(here(e.start)); continue }
    const until = e.rule.UNTIL ? time(e.rule.UNTIL) : null, end = until ? here(until) + (until.whole ? DAY - 1 : 0) : Infinity, clock = e.start.at % DAY;
    let count = +(e.rule.COUNT || 0), day = e.start.at - clock;
    // It repeats by the clock where it was made, which may be a day off from here. Only one that ends after a number of times
    // has to be counted from its beginning.
    if (!count) day = Math.max(day, from - from % DAY - Math.ceil(long / DAY) * DAY - DAY);
    for (; day < to + DAY; day += DAY) {
      if (!falls(e.rule, e.start.at, day)) continue;
      const at = here({ at: day + clock, zone }); if (at > end) break;
      if (!not.includes(at) && !moved.has(`${e.id} ${at}`)) add(at);
      if (count && !--count) break;
    }
  }
  return out.sort((a, b) => a.at - b.at);
};

tool("calendar", "Look into your owner's calendar: what is on, from now or from a day on.", {
  "days?": "integer how many, 1 if you don't say and at most 60", "from?": "string a day such as 2026-05-31, today if you don't say",
}, ({ days, from }, host) => {
  const offset = host.look("me").offset, now = host.now() + offset * MINUTE;
  const start = from ? (time(from.replace(/-/g, "")) || {}).at : now;
  if (start === undefined) throw new Error("`from` is a day such as 2026-05-31");
  const r = host.fetch(`https://${host.config.host || "calendar.google.com"}/${host.config.file || "basic.ics"}`, { secret: "calendar" });
  if (r.status !== 200) throw new Error(`the calendar answered with ${r.status}. Its private address may be wrong or have changed`);
  const file = read(r.text), list = between(file.events, start, start - start % DAY + Math.min(Math.max(days || 1, 1), 60) * DAY, clocks(file, offset, host.now()));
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
