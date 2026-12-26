/// <reference path="../../../sdk/typescript/harness.d.ts" />
// What its owner corrects becomes a note, and so does a no to one of its questions. They are ordinary notes, so
// `harness memory` shows, changes and forgets them. A note made from someone else's words waits for the owner's yes.
//
//   part corrections any
//   set corrections insist no       doesn't send it back when it kept no note of a correction
//   set corrections outside mark    keeps notes made after reading a page or a mail at once, and only tells you
part({ about: "Keeps what you correct as notes, and asks before someone else's words become one", needs: { look: true, tools: ["remember", "forget"] } });

const MOST = 20, FROM_OUTSIDE = "A reader's account of words from outside", OWNER = "Your owner (";
const cut = (s, n) => { s = String(s); return s.length > n ? s.slice(0, n) + "…" : s };
const words = s => String(s).toLowerCase().split(/[^a-z0-9\u00c0-\uffff]+/).filter(w => w.length > 2);
const newest = messages => { let from = 0; messages.forEach((m, i) => { if (m.role === "user" && m.parts[0] && (m.parts[0].text || "").startsWith("Now: ")) from = i }); return messages.slice(from) };
const texts = (messages, begin) => { const out = []; for (const m of messages) for (const p of m.parts) if (m.role === "user" && (p.text || "").startsWith(begin)) out.push(p.text.split("\n").slice(1).map(l => l.replace(/^> /, "")).join("\n")); return out };

// The name of such a key is the time at which a tool brought words from outside. Only names are read, so this part stays clean.
on("result", ({ outside }, host) => { if (outside) { for (const k of host.keys()) if (/^\d+$/.test(k)) host.remove(k); host.set(String(host.now()), 1) } });

// 0: nothing from outside. 1: earlier in what is in sight. 2: in this very turn.
const outside = (host, all, turn) => {
  const heard = since => host.keys().some(k => /^\d+$/.test(k) && Number(k) >= since);
  return texts(turn, FROM_OUTSIDE).length || turn.length && heard(turn[0].at) ? 2 : texts(all, FROM_OUTSIDE).length || all.length && heard(all[0].at) ? 1 : 0;
};
// Most of it was said by the owner just now, and nothing in it is an address or a number that they never said.
const theirs = (text, turn) => {
  const own = texts(turn, OWNER).join("\n").toLowerCase(), has = words(own), all = words(text);
  return all.length > 0 && all.filter(w => has.includes(w)).length >= all.length * 0.7 && !text.split(/\s+/).some(w => /@|:\/\/|\d{5,}|\w\.[a-z]{2,}/i.test(w) && !own.includes(w.toLowerCase().replace(/[.,;:!?]+$/, "")));
};

tool("remember", "Keep a fact for later conversations. A note with the same key is replaced. What your owner corrects goes under a key that begins with `rule`, with the reason if they gave one.", { key: "string", text: "string" }, ({ key, text }, host) => {
  if (host.get("allowed") === key) { host.remove("allowed"); return host.call("remember", { key, text }) }
  const all = host.look("messages", 400), turn = newest(all), from = outside(host, all, turn);
  if (from === 0 || theirs(text, turn)) return host.call("remember", { key, text });
  if (from === 2 && host.config.outside !== "mark") {
    const held = host.keys().filter(k => k.startsWith("held:"));
    if (held.length >= MOST && !held.includes("held:" + key)) throw new Error(`${MOST} notes wait for your owner already, who sees them with /notes`);
    host.set("held:" + key, { key, text, at: host.now() });
    return `It isn't kept yet, since you read words from outside in this turn. Your owner decides: /notes yes ${key}. Say so in a line if it matters.`;
  }
  const said = host.call("remember", { key, text });
  host.set("told:" + key, { key, text: cut(text, 300) });
  return said;
}, { replaces: true });

const CORRECTS = /(^|[.!?\n]\s*)(no[,.! ]|nope|wrong\b|not (like )?(that|this)\b|that('s| is| was) (wrong|not)|from now on|next time|in future|never\b|always\b|stop \w+ing|don'?t (ever )?\w+|i (told|asked) you|i (prefer|meant|don'?t want|don'?t like)|nee[,.! ]|fout\b|niet zo|voortaan|volgende keer|nooit\b|altijd\b|ik (bedoel|wil niet|had liever)|nein[,.! ]|falsch|ab jetzt|nächstes mal|nie\b|immer\b)/i;
on("arrive", ({ trust, text }, host) => { if (trust === "owner" && !text.startsWith("/") && CORRECTS.test(text)) host.set("corrected", true) });
on("turn", (_, host) => { if (host.keys().includes("corrected")) return "This may be a correction. If it holds for the next time too, keep it with `remember` under a key that begins with `rule`: what to do, when it holds, and why if they said it. If it changes a rule that you have, use that one's key." });

on("settle", (_, host) => {
  const turn = newest(host.look("messages", 400)), did = [];
  for (const m of turn) for (const p of m.parts) if (p.call) did.push(p.call.name);
  // What is held against it is only the call that the owner has seen, and only if the runtime says so.
  for (const t of texts(turn, "the runtime (")) {
    const no = /^Your earlier call to (\S+) \(([\s\S]*)\): The owner said no\./.exec(t);
    if (no) { const day = new Date(host.now() + host.look("me").offset * 60000).toISOString().slice(0, 10); try { note("no " + no[1], `On ${day} your owner said no to ${no[1]} ${cut(no[2], 300)}. Don't ask for the same again unless they bring it up.`, host) } catch (e) { console.log(e.message) } }
  }
  if (!host.keys().includes("corrected")) return;
  host.remove("corrected");
  if (host.config.insist !== "no" && !did.includes("remember")) return "Your owner may have corrected you, and you kept no note. If it holds for the next time too, keep it with `remember` now, under a key that begins with `rule`. Then give your answer again, whole. If it holds only this once, just give your answer again.";
});

// A command's call comes to the tool above too, which can't see that the owner has said yes.
const note = (key, text, host) => { host.set("allowed", key); return host.call("remember", { key, text }) };

const held = host => host.keys().filter(k => k.startsWith("held:")).sort().map(k => host.get(k));
every("20:30", "notes from outside", host => {
  const wait = held(host), told = host.keys().filter(k => k.startsWith("told:")).sort().map(k => host.get(k));
  for (const t of told) host.remove("told:" + t.key);
  const out = [];
  if (wait.length) out.push(`I'd keep these, but I had read a page or a mail when I wrote them. /notes yes KEY or /notes no KEY:\n${wait.map(n => `- ${n.key}: ${cut(n.text, 300)}`).join("\n")}`);
  if (told.length) out.push(`I noted these after I had read something from outside. /notes forget KEY takes one away:\n${told.map(n => `- ${n.key}: ${n.text}`).join("\n")}`);
  return out.join("\n\n") || null;
});

command("notes", "What it noted, and what waits for your yes: yes KEY, no KEY, change KEY: TEXT, forget KEY", (text, host) => {
  const [, what, rest] = /^(\S*)\s*([\s\S]*)$/.exec(text.trim()), wait = held(host), notes = host.look("notes");
  if (!what) return [...wait.map(n => `waits for your yes: ${n.key}: ${n.text}`), ...notes.map(n => `${n.key}: ${n.text}`)].join("\n") || "There are no notes.";
  if (what === "change") {
    const at = rest.indexOf(":"); if (at < 1 || !rest.slice(at + 1).trim()) return "/notes change KEY: the new text";
    const key = rest.slice(0, at).trim(); if (!notes.some(n => n.key === key)) return `There is no note "${key}".`;
    note(key, rest.slice(at + 1).trim(), host); return "Changed.";
  }
  const key = rest.trim(), one = wait.find(n => n.key === key);
  if (what === "yes") { if (!one) return `Nothing called "${key}" waits.`; note(one.key, one.text, host); host.remove("held:" + key); return "Noted."; }
  if (what === "no") { if (!one) return `Nothing called "${key}" waits.`; host.remove("held:" + key); return "Dropped."; }
  if (what === "forget") { if (!notes.some(n => n.key === key)) return `There is no note "${key}".`; host.call("forget", { key }); return "Forgotten. What was said is still in the log."; }
  return "/notes, /notes yes KEY, /notes no KEY, /notes change KEY: TEXT, /notes forget KEY";
});
