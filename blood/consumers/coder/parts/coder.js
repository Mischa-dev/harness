// A loop for programming. The plain loop ends when the model says that it is done. This one has it shown:
// it runs the repository's own checks, and somebody who hasn't seen the work reads the change.
//
//   part coder any
//   must tests run python3 -m unittest       in the agent's settings: what has to hold. Then the harness itself checks it, on a
//                                            copy, and what it says goes. This is the only way to an answer that is `verified`
//   set coder check python3 -m unittest      without that, the command that has to pass. Without this too, one is looked for
//   set coder deep NAME                      a model of its owner that thinks harder. It reviews, and takes over
//                                            when the checks fail. It has to be in the agent's settings: `also NAME`
//   set coder reviews 2                      how often a change is read again after a remark. 0 for never
part({
  about: "Programs with checks and a review before it is done",
  needs: { model: true, look: true, tools: ["checks", "look", "find", "write", "edit", "move", "run", "git", "code", "remember", "recall", "more", "skill"] },
});

const REVIEWER = `You review a change to a program. Somebody else wrote it, and you see what was asked for, what changed, and what the checks say.
Look for what is wrong: behaviour that was asked for and is missing, cases that break now, a symptom hidden instead of a cause removed, and changes that nobody asked for.
What the program did before, and nobody complained about, is right: a limit that includes its end goes on including it.
Before you list something, name an input, what comes out now and what should come out, and where you know that from. Leave out what you can't show like that.
Don't mention style, and don't ask for more than was asked for.
Answer with APPROVED and nothing else, or with a short list of what has to change and why.`;

const CHANGES = ["write", "edit", "move"];
// Beyond this many bytes, old results go until half of it is left. That is done seldom and then thoroughly, because
// a provider has to read all again that comes after the first change, and charges for it.
const KEEP = 120000, HALF = 60000;
const LARGE = 1000;       // a result shorter than this isn't worth putting away

const tryTo = (f, other) => { try { return f() } catch (e) { return other === undefined ? "" : other } };
const size = m => typeof m === "string" ? m.length : JSON.stringify(m.parts).length;

// What a newcomer looks at first, so that no request is spent on it.
const survey = host => {
  const top = String(tryTo(() => host.call("look", { path: "." })));
  const out = ["Your work area:\n" + top.slice(0, 3000)];
  for (const name of ["AGENTS.md", "CONTRIBUTING.md"]) if (top.includes(name)) out.push(name + ":\n" + String(tryTo(() => host.call("look", { path: name }))).slice(0, 6000));
  return { top, text: out.join("\n\n") };
};

const checkOf = (host, top) => {
  if (host.config.check) return String(host.config.check).split(" ").filter(Boolean);
  const has = name => top.split("\n").some(l => l.trim().split(" ")[0].replace("/", "") === name);
  if (has("Cargo.toml")) return ["cargo", "test", "--quiet"];
  if (has("package.json")) return ["node", "--test"];
  if (has("Makefile") && /^test:/m.test(String(tryTo(() => host.call("look", { path: "Makefile" }))))) return ["make", "test"];
  const about = has("pyproject.toml") ? String(tryTo(() => host.call("look", { path: "pyproject.toml" }))) : "";
  const pytest = /pytest/.test(about) || has("conftest.py") || has("pytest.ini") || !!tryTo(() => host.call("find", { text: "import pytest" })).includes("import pytest");
  if (pytest) return ["python3", "-m", "pytest", "-q", "-x", "-p", "no:cacheprovider", ...(has("src") ? ["-o", "pythonpath=src"] : [])];
  if (/(^|\s)(tests?\/|test_\w+\.py)/m.test(top)) return ["python3", "-m", "unittest", ...(/(^|\s)tests\//m.test(top) ? ["discover", "-s", "tests", "-t", "."] : [])];
  return null;
};

loop((turn, host) => {
  const { top, text } = survey(host);
  // What was said before, so that "and the other one?" means something. It keeps its place when old results go.
  const talk = [...host.look("earlier", 12), text, turn.text];
  const asked = [turn.text];
  const before = {};                 // each file it touched, as it was
  let answer = "";                   // what it said before the review
  const deep = String(host.config.deep || "");
  // What the owner said has to hold is checked by the harness. It isn't for this loop to say what counts as passed.
  let failed = 0, check = checkOf(host, top), unproven = "", stale = false, unread = false, reviews = 0, rounds = 0, report = "";
  const most = host.config.reviews === undefined ? 2 : Number(host.config.reviews);

  for (;;) {
    for (const n of host.news()) { talk.push(`${n.from}: ${n.text}`); asked.push(n.text) }
    // The oldest long results go first. The model can look again.
    let all = talk.reduce((n, m) => n + size(m), 0);
    if (all > KEEP) for (let i = 2; i < talk.length - 4 && all > HALF; i++) {
      if (!talk[i].parts) continue;
      for (const p of talk[i].parts) if (p.result && p.result.text.length > LARGE) { all -= p.result.text.length; p.result.text = "(put away to make room. Look again if you need it)" }
    }

    const r = host.ask({ model: deep && failed ? deep : "", messages: talk, tools: true });
    if (r.stop === "news") continue;
    if (r.calls.length) {
      for (const c of r.calls) {
        if (CHANGES.includes(c.name)) for (const path of [c.args.path, c.args.to]) if (path && !(path in before)) before[path] = tryTo(() => host.call("look", { path }), null);
      }
      const results = host.run(r.calls);
      results.parts.forEach((p, i) => { if (!p.result.failed && (CHANGES.includes(r.calls[i].name) || r.calls[i].name === "code")) { stale = true; unread = true } });
      talk.push(r, results);
      continue;
    }
    if (r.stop === "length") { talk.push(r, "That was too long and was cut off. Go on in smaller pieces."); continue }
    if (r.text === "" && !r.calls.length && rounds++ < 2) { talk.push("Go on, or say what you did."); continue }

    // It says that it is done.
    const owners = stale && tryTo(() => host.call("checks", {}), null);   // There is no such tool without a `must`.
    if (stale && (owners || check)) {
      stale = false;
      let bad = false;
      if (owners) {
        const v = owners;
        bad = v.verdict === "failed";
        report = v.checks.map(c => `${c.name}: ${c.outcome}\n${c.said}`).join("\n\n");
      } else {
        const said = tryTo(() => String(host.call("run", { program: check[0], args: check.slice(1), seconds: 300 })), null);
        const none = said !== null && /no tests ran|Ran 0 tests|^# tests 0$/im.test(said);
        bad = said !== null && !none && !said.startsWith("[exit 0]");
        report = said === null ? `\`${check.join(" ")}\` can't be run here.` : `$ ${check.join(" ")}\n${said.slice(0, 200)}\n${said.slice(-2500)}`;
        unproven = said === null ? `\`${check.join(" ")}\` couldn't be run, so nothing here is tested.` : none ? `\`${check.join(" ")}\` found no tests, so nothing here is tested.` : bad ? `\`${check.join(" ")}\` still fails.` : "";
      }
      if (bad && rounds < 8) {
        rounds++; failed++;
        talk.push(r, `You aren't done: the checks fail.\n\n${report}\n\nIf that was so before your change and has nothing to do with it, say so.`);
        continue;
      }
    }
    if (unread && reviews < most) {
      unread = false; reviews++;
      const change = Object.keys(before).map(path => {
        const now = tryTo(() => host.call("look", { path }), null);
        if (now === before[path]) return "";
        return before[path] === null ? `New file ${path}:\n${now}` : now === null ? `Deleted: ${path}` : difference(path, String(before[path]), String(now));
      }).filter(Boolean).join("\n\n");
      if (change) {
        const v = host.ask({ model: deep, system: REVIEWER, messages: [`What was asked for:\n${asked.join("\n\n")}\n\nWhat changed:\n${change.slice(0, 60000)}\n\nThe checks:\n${report || "There are none."}`] });
        if (v.stop !== "news" && v.text.trim() && !/^\W*APPROVED/.test(v.text)) {
          answer = r.text;
          talk.push(r, `Somebody read your change and says:\n\n${v.text}\n\nLook into each point. Put right what is really wrong, and leave the rest.`);
          continue;
        }
      }
    }
    // Whatever the model makes of it, this loop saw what it saw. With the owner's checks the harness adds what is so.
    const seal = text => unproven ? `${text}\n\n(${unproven})` : text;
    if (!answer) return seal(r.text);
    // Whoever asked for this knows nothing of a review.
    const last = host.ask({ messages: [`You were asked:\n${asked.join("\n\n")}\n\nYou did it, and wrote:\n${answer}\n\nThen a colleague had remarks, and after those you wrote:\n${r.text}\n\nWrite the one message for whoever asked: what was wrong, what you changed, how you know that it works, and what is left. Say nothing about the review.`] });
    return seal(last.text || r.text);
  }
});

// The changed lines with a few around them.
const difference = (path, a, b) => {
  const x = a.split("\n"), y = b.split("\n");
  let from = 0, end = 0;
  while (from < x.length && from < y.length && x[from] === y[from]) from++;
  while (end < x.length - from && end < y.length - from && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;
  const a1 = x.slice(from, x.length - end), b1 = y.slice(from, y.length - end), out = [];
  // Longest common lines, for pieces small enough.
  if (a1.length * b1.length > 250000) out.push(...a1.map(l => "-" + l), ...b1.map(l => "+" + l));
  else {
    const t = Array.from({ length: a1.length + 1 }, () => new Array(b1.length + 1).fill(0));
    for (let i = a1.length - 1; i >= 0; i--) for (let j = b1.length - 1; j >= 0; j--) t[i][j] = a1[i] === b1[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
    let i = 0, j = 0;
    while (i < a1.length || j < b1.length) {
      if (i < a1.length && j < b1.length && a1[i] === b1[j]) { out.push(" " + a1[i]); i++; j++ }
      else if (i < a1.length && (j >= b1.length || t[i + 1][j] >= t[i][j + 1])) out.push("-" + a1[i++]);
      else out.push("+" + b1[j++]);
    }
  }
  return `${path}, from line ${from + 1}:\n` + [...x.slice(Math.max(0, from - 8), from).map(l => " " + l), ...out, ...x.slice(x.length - end, x.length - end + 8).map(l => " " + l)].join("\n");
};
