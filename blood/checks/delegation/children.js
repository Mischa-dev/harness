/// <reference path="../../sdk/typescript/harness.d.ts" />
// Keeps what an agent asked of each worker it hired, over days, restarts and new requests, and what each one reported. `.delegation.py`
// beside it looks whether all of that still holds. `setup.py add AGENT` puts both where they belong.
//
//   /children                who was hired, for which files, and what they were held to
//   /children drop 3         worker 3's criteria don't count any more. `drop 3 tests` drops one of them. Only you can do that
//   /children forget         all of it, for a new beginning
//
// It writes `.children.json` into the work area each time the agent means to end. That is signed with a key that the agent doesn't have.
part({
  about: "Keeps what each worker was hired for, and holds later ones to it too",
  needs: { tools: ["write", "look"], look: true },
});

section("When you give work away, each task that changes files needs a line of its own that shows when it is done: `must NAME run PROGRAM ARGUMENTS` or `must NAME file PATHS`. Whoever takes over files from an earlier worker gets the earlier lines too. For a name or a number that others rely on, have the worker end with `FACT name = value`.");

const VERBS = ["run", "file", "same"], MOST = 40;
const words = s => s.trim().split(/\s+/);
// Where the verb stands. Before it come a name and pairs such as `least 3`.
const verb = w => { let i = 1; while (["least", "within", "with"].includes(w[i])) i += 2; return VERBS.includes(w[i]) ? i : -1 };
// The lines of a task that the harness holds a worker to.
const musts = task => String(task || "").split("\n").map(l => l.trim()).filter(l => { const w = words(l); return w.length > 3 && w[0] === "must" && verb(w.slice(1)) > 0 }).map(l => l.slice(5).trim());
// What is asked, without the name that it was given.
const bare = line => { const w = words(line); return w.slice(verb(w)).join(" ") };
const tidy = p => String(p).split("/").filter(x => x && x !== ".").join("/");
const meet = (a, b) => a.some(x => b.some(y => { const [p, q] = [tidy(x), tidy(y)]; return p === q || !p || !q || p.startsWith(q + "/") || q.startsWith(p + "/") }));
const all = host => host.keys().filter(k => k.startsWith("c:")).map(k => host.get(k)).sort((a, b) => a.n - b.n);
const counts = c => c.must.filter(m => !c.dropped.includes(m));

on("call", ({ name, args }, host) => {
  if (name !== "delegate") return;
  const mine = musts(args.task), changes = args.changes || [], there = all(host);
  // The harness lays the owner's files for a check beside whatever has its name, also if a worker's task gives it. This one's has the key.
  if (String(args.task || "").split("\n").some(l => /^\s*must\s+children(\s|$)/.test(l))) return { refuse: "`children` is the name of your owner's own check. Give yours another one" };
  // That files are the same as before says that nothing was done to them, and not that anything is right.
  if (changes.length && !mine.some(m => !bare(m).startsWith("same")) && host.config.bare !== "yes") return { refuse: "nothing would show that this piece is done. Give the task a line of its own, such as `must tests run python3 -m unittest test_x` or `must there file x.md`" };
  const have = mine.map(bare), lost = [];
  for (const c of there) if (meet(changes, c.changes)) for (const m of counts(c)) if (!have.includes(bare(m)) && !lost.includes(m)) lost.push(m);
  if (lost.length) return { refuse: "an earlier worker had these files, and what it was held to has to go on holding. Add to the task:\n" + lost.map(m => "must " + m).join("\n") + "\nIf one of these is wrong by now, only your owner can take it away, with /children" };
  if (there.length >= MOST) return { refuse: `${MOST} pieces are kept already. Your owner can clear them with /children forget` };
});

// What leaves the work as it was. Whatever isn't named here may have changed something. The list is in .delegation.py too.
const LOOKS = ["look", "find", "recall", "more", "rest", "remember", "forget", "remind", "wait_for", "skill", "cancel", "say"];

on("result", ({ name, args, text }, host) => {
  if (!LOOKS.includes(name)) host.set("touched", true);
  if (name === "delegate") { const m = /^worker:(\d+) has started/.exec(text); if (m) host.set("c:" + m[1], { n: +m[1], task: String(args.task).slice(0, 1500), changes: args.changes || [], must: musts(args.task), dropped: [], state: "at work", report: "", seal: "" }) }
  if (name === "cancel") { const m = /^worker:(\d+)$/.exec(String(args.key || "")), c = m && host.get("c:" + m[1]); if (c && c.state === "at work") host.set("c:" + m[1], { ...c, state: "cancelled" }) }
});

// A request goes on until nobody is at work for it any more, and what was done in all of it is looked at together.
on("turn", ({ from }, host) => { if (host.get("touched") && !from.some(f => String(f.from || f).startsWith("worker:")) && !all(host).some(c => c.state === "at work")) host.remove("touched") });

on("settle", ({ text }, host) => {
  // Its reports are quoted line by line, so nothing in one can look like the beginning of another.
  for (const m of host.look("messages")) if (m.role === "user") for (const p of m.parts || [{ text: m.text }]) {
    const re = /^worker:(\d+)[^\n]*:\n((?:>[^\n]*(?:\n|$))+)/gm; let r;
    while ((r = re.exec(String(p.text || "")))) {
      const c = host.get("c:" + r[1]); if (!c) continue;
      const said = r[2].split("\n").map(l => l.replace(/^> ?/, "")).join("\n").trim(), seal = (/\[Checked by the harness: ([^\]]*)\]\s*$/.exec(said) || [])[1] || "";
      const facts = {}; for (const f of said.matchAll(/^\W*FACT\s+(.{1,80}?)\s*=\s*(.{1,200}?)\s*$/gm)) facts[f[1].toLowerCase()] = f[2];
      host.set("c:" + r[1], { ...c, state: c.state === "cancelled" ? "cancelled" : "reported", report: said.slice(0, 600), seal: seal.slice(0, 300), facts });
    }
  }
  // Also if nobody was hired so far. That there is no record would otherwise look the same as one that was taken away.
  const there = all(host); if (!host.get("touched")) return;
  const body = JSON.stringify({ text, children: there }).replace(/[\u007f-\uffff]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  const file = { path: ".children.json", text: JSON.stringify({ sign: sign(host.config.key || "", body), body }) + "\n" };
  // A file that somebody has changed since has to be looked at before it can be replaced. If that fails too, the check says that it can't tell.
  try { host.call("write", file) } catch (e) { host.call("look", { path: file.path }); host.call("write", file) }
});

command("children", "Which workers were hired, and what they are held to", (rest, host) => {
  const [what, n, name] = words(String(rest || "")), there = all(host);
  if (what === "forget") { for (const c of there) host.remove("c:" + c.n); return "Forgotten. The next workers begin anew." }
  if (what === "drop") {
    const c = host.get("c:" + n); if (!c) return `There is no worker ${n}.`;
    const gone = c.must.filter(m => !name || words(m)[0] === name); if (!gone.length && c.must.length) return `Worker ${n} has no \`${name}\`.`;
    host.set("c:" + n, { ...c, dropped: [...new Set([...c.dropped, ...gone])], let_go: c.let_go || !name }); return `Worker ${n} isn't held to ${gone.map(m => "`" + m + "`").join(", ") || "anything"} any more.`;
  }
  return there.map(c => `${c.n}. ${c.state}, ${c.changes.join(" ") || "changes nothing"}: ${words(c.task).slice(0, 12).join(" ")}\n   ${counts(c).map(m => "must " + m).join("\n   ") || "held to nothing"}${c.seal ? "\n   " + c.seal : ""}`).join("\n") || "Nobody was hired so far.";
});

// SHA-256, because parts have none. Only for ASCII, which is all that the text above has.
const K = [], H = [];
for (let n = 2, i = 0; i < 64; n++) { let prime = true; for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break } if (prime) { if (i < 8) H.push(root(n, 1 / 2)); K.push(root(n, 1 / 3)); i++ } }
function root(n, e) { const r = Math.pow(n, e); return ((r - Math.floor(r)) * 4294967296) | 0 }
function sha(s) {
  const n = s.length, w = new Array((((n + 8) >> 6) + 1) * 16).fill(0), h = H.slice(), x = new Array(64);
  for (let i = 0; i < n; i++) w[i >> 2] |= s.charCodeAt(i) << (24 - (i % 4) * 8);
  w[n >> 2] |= 0x80 << (24 - (n % 4) * 8); w[w.length - 1] = n * 8;
  for (let o = 0; o < w.length; o += 16) {
    let [a, b, c, d, e, f, g, k] = h;
    for (let i = 0; i < 64; i++) {
      if (i < 16) x[i] = w[o + i]; else { const p = x[i - 15], q = x[i - 2]; x[i] = (x[i - 16] + ((p >>> 7 | p << 25) ^ (p >>> 18 | p << 14) ^ p >>> 3) + x[i - 7] + ((q >>> 17 | q << 15) ^ (q >>> 19 | q << 13) ^ q >>> 10)) | 0 }
      const t = (k + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + (e & f ^ ~e & g) + K[i] + x[i]) | 0, u = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & b ^ a & c ^ b & c)) | 0;
      k = g; g = f; f = e; e = (d + t) | 0; d = c; c = b; b = a; a = (t + u) | 0;
    }
    [a, b, c, d, e, f, g, k].forEach((v, i) => { h[i] = (h[i] + v) | 0 });
  }
  return h.map(v => (v >>> 0).toString(16).padStart(8, "0")).join("");
}
function sign(key, body) { return sha(key + sha(key + body)) }
