// Write a part of the harness as a program for Node. This one file is all there is to it: keep it beside your program.
//
//   import { part, tool, serve } from "./harness-part.mjs";
//   part({ about: "Greets people." });
//   tool("greet", "Says hello to someone", { who: "string who to greet" }, ({ who }) => `Hello ${who}.`);
//   serve();
//
// These are the words that a part in one .js file has too. Here you have all of Node, and may use `async` functions.
// docs/parts.md says what each does. What you write with console.log goes to `harness part log NAME`.
import { readSync, writeSync } from "node:fs";
import { format } from "node:util";
import { basename, dirname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const me = { about: {}, sections: [], tools: {}, commands: {}, routines: {}, on: {}, recall: null, loop: null };
const MOMENTS = ["arrive", "turn", "ask", "call", "result", "settle", "forget"];
const need = (ok, what) => { if (!ok) throw new TypeError(what) };

// The lines to the harness go to the output, and nothing else may.
const pause = new Int32Array(new SharedArrayBuffer(4));
const write = (to, text) => {
  let left = Buffer.from(text);
  while (left.length) try { left = left.subarray(writeSync(to, left)) } catch (e) { if (e.code !== "EAGAIN") throw e; Atomics.wait(pause, 0, 0, 1) }
};
for (const how of ["log", "info", "debug", "warn", "error"]) console[how] = (...words) => write(2, format(...words) + "\n");
process.stdout.write = text => { write(2, text); return true };

/** The harness said no, or what you asked for went wrong. You can catch it and go on. */
export class Failed extends Error { name = "Failed" }
/** This play is over: it waits for something, or the owner said stop. Let it pass. */
class Stopped extends Error { name = "Stopped" }

export const part = about => { need(about && typeof about === "object", "part() takes an object, such as part({ about: \"what it does\" })"); me.about = about };
export const tool = (name, description, inputs, run, more) => {
  need(typeof run === "function", "tool() takes a name, a description, its inputs and a function: tool(\"greet\", \"Greets someone\", { who: \"string\" }, ({ who }) => ...)");
  need(!me.tools[name], `there are two tools called \`${name}\``);
  for (const key of Object.keys(more ?? {})) need(["reads", "replaces", "ask"].includes(key), `a tool may have reads, replaces and ask after its function, and not \`${key}\``);
  me.tools[name] = { description, inputs: schema(name, inputs ?? {}), run, more: more ?? {} };
};
export const command = (name, about, run) => { need(typeof run === "function", "command() takes a name, what it is for, and a function"); need(!me.commands[name], `there are two commands called \`${name}\``); me.commands[name] = { about, run } };
export const every = (when, name, run) => { need(typeof run === "function", "every() takes a time, a name and a function: every(\"08:00\", \"greeting\", host => ...)"); me.routines[name] = { when: String(when), run } };
export const on = (moment, run) => {
  need(MOMENTS.includes(moment), `there is no moment called \`${moment}\`. There are arrive, turn, ask, call, result, settle and forget`);
  need(typeof run === "function", "on() takes a moment and a function");
  (me.on[moment] ??= []).push(run);
};
export const section = text => { me.sections.push(String(text)) };
export const recall = run => { need(typeof run === "function", "recall() takes a function"); me.recall = run };
export const loop = run => { need(typeof run === "function", "loop() takes a function"); me.loop = run };

const schema = (tool, inputs) => {
  if (inputs.type === "object" && inputs.properties) return inputs;
  const properties = {}, required = [];
  for (const [key, given] of Object.entries(inputs)) {
    const name = key.endsWith("?") ? key.slice(0, -1) : key;
    if (typeof given === "string") {
      const [type] = given.split(" ", 1), one = type.replace(/\[\]$/, "");
      need(["string", "number", "integer", "boolean", "object"].includes(one), `the input \`${name}\` of \`${tool}\` has no type I know. Write "string", "number", "integer", "boolean", "object" or "string[]", and then what it is`);
      properties[name] = one === type ? { type } : { type: "array", items: { type: one } };
      if (given.length > type.length) properties[name].description = given.slice(type.length + 1);
    } else properties[name] = Array.isArray(given) ? { type: "string", enum: given } : given;
    if (name === key) required.push(name);
  }
  return { type: "object", properties, required };
};

let kept = Buffer.alloc(0);
const chunk = Buffer.alloc(65_536);
/** Waits for the next line. Nothing else of this program runs meanwhile, so nothing goes on between two plays. */
const hear = () => {
  for (const all = [kept]; ;) {
    const last = all[all.length - 1], end = last.indexOf(10);
    if (end >= 0) {
      kept = last.subarray(end + 1);
      all[all.length - 1] = last.subarray(0, end);
      return JSON.parse(Buffer.concat(all).toString());
    }
    let n = 0;
    try { n = readSync(0, chunk) } catch (e) { if (e.code === "EAGAIN") { Atomics.wait(pause, 0, 0, 1); continue } if (e.code !== "EOF") throw e }
    if (!n) process.exit(0); // The harness is gone, or has no more use of this program.
    all.push(Buffer.from(chunk.subarray(0, n)));
  }
};
const say = line => write(1, JSON.stringify(line) + "\n");

let stopped = null, playing = false;
const ask = (op, more) => {
  if (stopped) throw new Stopped(stopped);
  need(playing, "`host` works only inside the functions of a part, not while its file is read");
  say({ ask: { op, ...more } });
  const got = hear();
  if ("stop" in got) throw new Stopped(stopped = got.stop);
  if ("failed" in got) throw new Failed(got.failed);
  return got.given ?? null;
};

export const host = {
  config: {},
  call: (name, args) => ask("call", { name, args: args ?? {} }),
  run: calls => ask("run", { calls: calls.map(c => Array.isArray(c) ? { id: "", name: c[0], args: c[1] ?? {} } : { id: c.id ?? "", name: c.name, args: c.args ?? {} }) }),
  fetch: (url, more) => { const r = ask("fetch", { url, ...more }); return { ...r, json: () => JSON.parse(r.text) } },
  fetchAll: asks => ask("fetch", { all: asks.map(a => typeof a === "string" ? { url: a } : a) }).map(r => ({ ...r, json: () => JSON.parse(r.text) })),
  ask: q => ask("ask", typeof q === "string" ? { messages: [q] } : Array.isArray(q.tools) ? { ...q, tools: q.tools.map(t => typeof t === "string" ? t
    : { name: t.name, description: t.description ?? "", parameters: t.parameters ?? schema(t.name, t.inputs ?? {}) }) } : q),
  get: key => ask("get", { key }), set: (key, value) => { ask("set", { key, value: value ?? null }) },
  remove: key => { ask("set", { key, value: null }) }, keys: () => ask("keys"),
  now: () => ask("now"), random: () => ask("random"),
  say: (text, to) => host.call("say", { to: to ?? "owner", text: String(text) }),
  wake: text => { ask("wake", { text: String(text) }) },
  recall: words => host.call("recall", { words }),
  file: id => ask("file", { id }),
  give: data => ask("give", { data }), beside: id => { ask("beside", { id }) }, paid: cost => { ask("paid", { cost }) },
  look: (what, most) => ask("look", { what, most: most ?? 20 }),
  sleep: minutes => { host.until(host.now() + minutes * 60_000) }, until: at => { ask("until", { at: Math.trunc(Number(at)) }) },
  start: (task, more) => ask("start", { task, changes: more?.changes ?? [] }), wait: worker => ask("wait", { worker }), waitAny: workers => ask("wait", { any: workers }),
  news: () => ask("news"),
  work: (task, more) => host.wait(host.start(task, more)),
};

const text = v => v === undefined || v === null || v === false ? null : String(v);

const describe = () => ({
  about: me.about, sections: me.sections, on: Object.keys(me.on), recall: !!me.recall, loop: !!me.loop,
  tools: Object.entries(me.tools).map(([name, t]) => ({ name, description: t.description ?? "", inputs: t.inputs, reads: !!t.more.reads, replaces: !!t.more.replaces, asks: t.more.ask !== undefined })),
  commands: Object.entries(me.commands).map(([name, c]) => ({ name, about: String(c.about ?? "") })),
  routines: Object.entries(me.routines).map(([name, r]) => ({ name, when: r.when })),
});

const play = async (what, name, input) => {
  if (what === "describe") return describe();
  if (what === "tool") return me.tools[name].run(input, host);
  if (what === "asks") { const a = me.tools[name].more.ask; const why = typeof a === "function" ? await a(input, host) : a; return Array.isArray(why) ? why : text(why) }
  if (what === "command" && !me.commands[name] || what === "every" && !me.routines[name]) throw new Failed(`\`${name}\` isn't on any more`);
  if (what === "command") return me.commands[name].run(input, host);
  if (what === "every") return me.routines[name].run(host);
  if (what === "recall" || what === "loop") return me[what](input, host);
  const all = me.on[name] ?? [];
  if (name === "call") {
    for (const f of all) {
      const r = await f(input, host);
      if (r) { need(r.refuse || r.ask, "on(\"call\") may return { refuse: \"why\" } or { ask: \"why\" }, or nothing to let it pass"); return r }
    }
    return null;
  }
  if (name === "arrive" || name === "ask") {
    let changed = false;
    for (const f of all) { const r = await f(input, host); if (r?.drop) return r; if (r) { changed = true; Object.assign(input, r) } }
    return changed ? input : null;
  }
  if (name === "result") {
    let changed = null;
    for (const f of all) { const r = await f(input, host); if (r !== undefined && r !== null) input.text = changed = typeof r === "string" ? r : JSON.stringify(r) }
    return changed;
  }
  const said = [];
  for (const f of all) { const r = text(await f(input, host)); if (r) said.push(r) }
  return said.join("\n\n") || null;
};

/** What went wrong, and the last line of the part's own that led there. */
const problem = e => {
  const out = { error: e instanceof Failed ? e.message : String(e) }, self = fileURLToPath(import.meta.url), here = dirname(self) + sep;
  for (const [, at, line] of String(e?.stack ?? "").matchAll(/(?:file:\/\/)?(\/[^\s():]+):(\d+):\d+/g))
    if (at !== self && at.startsWith(here) && !at.includes("/node_modules/")) return { ...out, line: Number(line), file: relative(here, at) || basename(at) };
  return out;
};

// The part failed before it got to serve(), or in something it didn't wait for.
process.on("uncaughtException", e => { console.error(e); say(problem(e)); process.exit(1) });

/** Answers the harness until it has no more use of this program. Call it last. */
export const serve = async () => {
  for (;;) {
    const p = hear();
    [host.config, stopped, playing] = [p.config ?? {}, null, p.play !== "describe"];
    let end;
    // A part that caught the stop and went on has no say any more.
    try { const done = await play(p.play, p.name, p.input); end = { done: stopped ? null : done ?? null }; JSON.stringify(end) }
    catch (e) {
      if (e instanceof Stopped || stopped) end = { done: null };
      else { if (!(e instanceof Failed)) console.error(e); end = problem(e) }
    }
    playing = false;
    say(end);
  }
};
