/// <reference path="../../../sdk/typescript/harness.d.ts" />
// "If Eve hasn't answered by Thursday, tell me." A reminder alone doesn't know whether she has, and waiting for her alone never
// ends. This does both: it comes back at that time, and says whether anything from her has come here since.
//
//   part followup any
//   set followup evening 18:00     when a day is over, if only the day was said
part({ about: "Comes back to what somebody hasn't answered", needs: { look: true, tools: ["remind", "cancel"] } });

const MOST = 20;
const all = host => host.keys().filter(k => /^wait \d+$/.test(k)).sort((a, b) => Number(a.slice(5)) - Number(b.slice(5))).map(k => host.get(k));
// Names of keys with only a number in them say that somebody wrote, without a word of what they wrote.
const wrote = (w, host) => { const times = host.keys().filter(k => k.startsWith(w.n + ":")).map(k => Number(k.split(":")[1])); return times.length ? Math.max(...times) : 0 };
const show = (at, host) => new Date(at + host.look("me").offset * 60000).toISOString().slice(0, 16).replace("T", " ");
const key = w => `no answer ${w.n}`;
const forget = (w, host) => { host.remove("wait " + w.n); for (const k of host.keys()) if (k.startsWith(w.n + ":")) host.remove(k) };
// Once its time has come there is no reminder left to cancel.
const end = (w, host) => { if (host.look("due").some(d => d.key === key(w))) host.call("cancel", { key: key(w), sure: true }); forget(w, host) };
// What nobody settled in the week after its time isn't waited for any more.
const tidy = host => { for (const w of all(host)) if (w.by < show(host.now() - 7 * 24 * 3600000, host)) forget(w, host) };
// Reminders of an earlier life of this part may still be there, and a new one mustn't take the place of one of them.
const next = host => 1 + Math.max(host.get("last") || 0, ...host.look("due").map(d => Number((/^no answer (\d+)$/.exec(d.key) || [])[1] || 0)));
const evening = host => /^([01]\d|2[0-3]):[0-5]\d$/.test(host.config.evening) ? host.config.evening : "18:00";
// These come before the owner's words in a turn. A line break in them could begin a line that looks like the owner's.
const line = s => String(s).replace(/\s+/g, " ").trim();
const same = (a, b) => { const x = a.toLowerCase().trim(), y = b.toLowerCase().trim(); return x === y || y.split(/\s+/).includes(x) || x.split(/\s+/).includes(y) };

tool("follow_up", "Come back to it if somebody hasn't answered by a time: \"if Eve hasn't answered by Thursday, tell me\". It says then whether anything from them has come to you. Use it in place of `remind` and `wait_for` for this. With `settled` it ends, and with the same `who` and `about` it gets a new time.", {
  who: "string whose answer it is, by the name you know them by", about: "string what they should answer", "by?": "string YYYY-MM-DD or YYYY-MM-DD HH:MM, in your owner's time", "settled?": "string how it ended",
}, ({ who, about, by, settled }, host) => {
  who = line(who); about = line(about);
  const list = all(host), was = list.find(w => same(w.who, who) && w.about.toLowerCase() === about.toLowerCase()) || (settled ? list.filter(w => same(w.who, who)).length === 1 && list.find(w => same(w.who, who)) : null);
  if (settled) {
    if (!was) throw new Error(`you aren't waiting for that. You wait for: ${list.map(w => `${w.who} about ${w.about}`).join("; ") || "nobody"}`);
    end(was, host); return `You don't wait for ${was.who} any more.`;
  }
  const m = /^(\d{4}-\d\d-\d\d)(?:[ T](\d\d:\d\d))?$/.exec((by || "").trim());
  if (!m) throw new Error("say by when, as YYYY-MM-DD or YYYY-MM-DD HH:MM");
  if (!was && list.length >= MOST) throw new Error(`you wait for ${MOST} answers already. End one with \`settled\` first`);
  const at = `${m[1]} ${m[2] || evening(host)}`, n = was ? was.n : next(host), w = { n, who, about, by: at, since: host.now() };
  host.call("remind", { key: key(w), at, text: `[follow-up ${n}] By now ${who} should have answered: ${about}. Look where their answer would be, such as the mail, if you have a tool for that. If there is none, tell your owner in a line, and offer to ask again. If there is one, tell them what it comes down to. Then end this with \`follow_up\` and \`settled\`, or give it a new time.` });
  if (was) forget(was, host); else host.set("last", n);
  host.set("wait " + n, w);
  return `You come back to it on ${at} if it isn't settled before.`;
});

on("arrive", ({ from, trust }, host) => {
  if (trust === "owner" || !from) return;
  for (const w of all(host)) if (same(w.who, from) && !wrote(w, host)) host.set(`${w.n}:${host.now()}`, 1);
});

on("turn", ({ text }, host) => {
  // Most turns wait for nobody, and this is asked at each one.
  if (!host.keys().length) return;
  tidy(host);
  const list = all(host), out = [];
  for (const w of list) {
    const at = wrote(w, host), due = text.includes(`[follow-up ${w.n}]`);
    if (due) out.push(at ? `${w.who} has written to you, first on ${show(at, host)}. Whether that was the answer you have to see: ${w.about}.` : `Nothing from ${w.who} has come to you here since ${show(w.since, host)}. That says nothing about other places, such as a mailbox.`);
    else if (at && host.get("told " + w.n) !== at) { out.push(`You are waiting for ${w.who} until ${w.by}: ${w.about}. They have written now. If that settles it, say so with \`follow_up\` and \`settled\`.`); host.set("told " + w.n, at) }
  }
  for (const k of host.keys()) if (k.startsWith("told ") && !list.some(w => "told " + w.n === k)) host.remove(k);
  if (out.length) return out.join("\n");
});

command("waiting", "Whose answers it waits for. `done NUMBER` ends one", (text, host) => {
  tidy(host);
  const m = /^done\s+(\d+)$/.exec(text.trim()), list = all(host);
  if (m) { const w = list.find(x => x.n === Number(m[1])); if (!w) return `There is no ${m[1]}.`; end(w, host); return `It doesn't wait for ${w.who} any more.` }
  return list.map(w => `${w.n}. ${w.who}: ${w.about}. Until ${w.by}${wrote(w, host) ? ", and they have written" : ""}`).join("\n") || "It waits for nobody.";
});
