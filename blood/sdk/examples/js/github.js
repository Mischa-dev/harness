/// <reference path="./harness.d.ts" />
// Opens pull requests for what the agent has committed, and reads issues and pull requests.
//
//   harness part add github.js
//   harness part set github repo owner/name
//
// and the key, as a `route github` in broker.settings with `upstream https://api.github.com`.
// It needs `git yes`. Set `into` if the branch to merge into isn't `main`.
part({
  about: "Opens pull requests on GitHub, and reads what is said there",
  needs: { tools: ["git", "look"], reach: ["talk api.github.com"], secrets: ["github"] },
});

const API = "https://api.github.com";
// The last line of its commits. A branch that ends in anything else has work of somebody else on it.
const MARK = "Proposed-by: harness";
const HEADERS = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "harness" };

const where = host => {
  const { repo, into } = host.config;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo || "")) throw new Error("Which repository? The owner has to say `harness part set github repo owner/name`");
  return { repo, into: String(into || "main") };
};
const path = name => name.split("/").map(encodeURIComponent).join("/");
const asks = (repo, at, more) => ({ url: `${API}/repos/${repo}/${at}`, secret: "github", headers: HEADERS, ...more });

/** All of these at once, as what they say. `missing` stands for what isn't there. */
const all = (host, wants) => {
  const out = [];
  for (let i = 0; i < wants.length; i += 16) {
    const some = wants.slice(i, i + 16);
    host.fetchAll(some).forEach((r, n) => {
      if (r.failed) throw new Error(`GitHub can't be reached: ${r.failed}`);
      if (r.status === 404 && (some[n].method || "GET") === "GET") return out.push(null);
      if (r.status >= 300) throw new Error(`GitHub said ${r.status} to ${some[n].method || "GET"} ${some[n].url.slice(API.length)}: ${r.text.slice(0, 300)}`);
      out.push(r.text ? r.json() : null);
    });
  }
  return out;
};
const one = (host, repo, at, more) => all(host, [asks(repo, at, more)])[0];
const send = (host, repo, at, body, method) => one(host, repo, at, { method: method || "POST", body });

const git = (host, what) => {
  const said = host.call("git", what);
  if (!said.startsWith("[exit 0]\n")) throw new Error(said);
  if (said.includes(" bytes left out]\n")) throw new Error("That is too much for one pull request");
  return said.slice(9);
};

/** The branch that is current, and each file that it changes since `into`. */
const changes = (host, into) => {
  const [head, ...open] = git(host, { do: "status" }).split("\n");
  const branch = head.replace(/^## /, "").replace(/\.\.\..*/, "");
  if (branch === into) throw new Error(`The work is on \`${into}\` itself. Start a branch for it with git, and commit it there`);
  if (branch.startsWith("HEAD ")) throw new Error("There is no current branch");
  if (open.some(l => l && !l.startsWith("??"))) throw new Error("Not all is committed yet");
  const files = git(host, { do: "files", of: `${into}...HEAD` }).split("\n").filter(Boolean).map(l => {
    const [, , mode, was, is, kind, name] = /^:(\d+) (\d+) (\w+) (\w+) (\w)\t(.*)$/.exec(l) || [];
    if (!name || name.startsWith('"')) throw new Error(`This can't be sent: ${l}`);
    if (kind !== "D" && !mode.startsWith("100")) throw new Error(`${name} isn't a plain file`);
    return { name, mode, was, is, gone: kind === "D", fresh: kind === "A" };
  });
  if (!files.length) throw new Error(`There is nothing on \`${branch}\` that isn't on \`${into}\``);
  return { branch, files };
};

/** Nobody else's work may be undone, so each file has to be there as it was here before. */
const same = (host, repo, commit, files, into) => {
  const folder = f => f.name.includes("/") ? f.name.slice(0, f.name.lastIndexOf("/")) : "";
  const folders = [...new Set(files.map(folder))];
  const lists = all(host, folders.map(d => asks(repo, `contents/${path(d)}?ref=${commit}`)));
  for (const f of files) {
    const there = (lists[folders.indexOf(folder(f))] || []).find(x => x.path === f.name);
    if (f.fresh ? there : !there || there.sha !== f.was) throw new Error(`${f.name} is another on GitHub than it was here. The owner has to bring \`${into}\` up to date first`);
  }
};

tool("propose_change", "Opens a pull request on GitHub with what is committed on the current branch. If there is one for this branch, it gets the new commits.", {
  title: "string",
  text: "string what was wrong, what changed and how you know that it works",
}, ({ title, text }, host) => {
  const { repo, into } = where(host);
  const { branch, files } = changes(host, into);
  const texts = files.map(f => f.gone ? "" : host.call("look", { path: f.name, bare: true }));

  const [base, there] = all(host, [asks(repo, `git/ref/heads/${path(into)}`), asks(repo, `git/ref/heads/${path(branch)}`)]);
  if (!base) throw new Error(`There is no \`${into}\` in ${repo}, or the key may not see it`);
  let [root, parent] = [base.object.sha, base.object.sha];
  if (there) {
    parent = there.object.sha;
    const last = one(host, repo, `git/commits/${parent}`);
    if (!last.message.trimEnd().endsWith(MARK)) throw new Error(`Somebody else has worked on \`${branch}\` there. Use a branch with another name`);
    root = one(host, repo, `compare/${root}...${parent}?per_page=1`).merge_base_commit.sha;
  }
  same(host, repo, root, files, into);

  const blobs = all(host, texts.map((content, i) => files[i].gone ? null : asks(repo, "git/blobs", { method: "POST", body: { content, encoding: "utf-8" } })).filter(Boolean));
  const tree = files.map(f => {
    if (f.gone) return { path: f.name, mode: "100644", type: "blob", sha: null };
    // What GitHub calls it says whether it is what was committed, to the last byte.
    if (blobs.shift().sha !== f.is) throw new Error(`${f.name} isn't text, or isn't as it was committed`);
    return { path: f.name, mode: f.mode, type: "blob", sha: f.is };
  });
  const whole = send(host, repo, "git/trees", { base_tree: one(host, repo, `git/commits/${root}`).tree.sha, tree });
  const commit = send(host, repo, "git/commits", { message: `${title}\n\n${text}\n\n${MARK}`, tree: whole.sha, parents: [parent] });
  if (there) send(host, repo, `git/refs/heads/${path(branch)}`, { sha: commit.sha }, "PATCH");
  else send(host, repo, "git/refs", { ref: `refs/heads/${branch}`, sha: commit.sha });

  const [owner] = repo.split("/");
  const open = one(host, repo, `pulls?state=open&head=${owner}:${encodeURIComponent(branch)}&base=${encodeURIComponent(into)}`);
  const pull = open.length ? open[0] : send(host, repo, "pulls", { title, body: text, head: branch, base: into });
  return { number: pull.number, files: files.length };
}, {
  ask: ({ title }, host) => {
    const { repo, into } = where(host);
    const { branch, files } = changes(host, into);
    const names = files.slice(0, 10).map(f => f.name).join(", ") + (files.length > 10 ? ` and ${files.length - 10} more` : "");
    return `this sends \`${branch}\` to ${repo} as a pull request into \`${into}\`, "${title}", with ${names}`;
  },
});

tool("read_github", "Reads an issue or a pull request: what it says, what others said to it, and whether its checks passed.", {
  number: "integer",
}, ({ number }, host) => {
  const { repo } = where(host);
  const [it, said, pull, reviews, lines] = all(host, [`issues/${number}`, `issues/${number}/comments?per_page=50`, `pulls/${number}`, `pulls/${number}/reviews?per_page=50`, `pulls/${number}/comments?per_page=50`].map(at => asks(repo, at)));
  if (!it) throw new Error(`There is no number ${number} in ${repo}`);
  const by = x => ({ by: x.user && x.user.login, says: x.body });
  const out = { title: it.title, state: pull && pull.merged ? "merged" : it.state, ...by(it), comments: said.map(by) };
  if (pull) {
    const runs = one(host, repo, `commits/${pull.head.sha}/check-runs?per_page=100`);
    out.reviews = reviews.map(r => ({ ...by(r), gives: r.state }));
    out.at_lines = lines.map(c => ({ ...by(c), file: c.path, line: c.line }));
    out.checks = (runs ? runs.check_runs : []).map(c => ({ name: c.name, result: c.conclusion || c.status }));
    out.conflicts = pull.mergeable === false;
  }
  return out;
}, { reads: true });
