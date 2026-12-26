/// <reference path="../../../sdk/typescript/harness.d.ts" />
// Opens a merge request on GitLab, or a pull request on Gitea or Forgejo, for a branch that was pushed, and reads what is said to it.
// A project of GitLab is asked for by its number, since the broker lets no path through that has a `%2F` in it.
// For GitHub there is sdk/examples/js/github.js.
//
// `setup.py forge` makes a copy of this file with your host in it, since a part can only reach what stands in its own text.
//
// By the documents of GitLab (doc/api/merge_requests.md and discussions.md, read on 2026-12-26) and of Gitea 1.22.0
// (templates/swagger/v1_json.tmpl). Forgejo keeps to Gitea's.
part({ about: "Opens merge requests at https://forge.invalid, and reads what is said there", needs: { reach: ["talk https://forge.invalid"], secrets: ["forge"] } });

const HOST = "https://forge.invalid";
const conf = host => {
  const { kind, repo, into } = host.config, base = String(host.config.below || "");
  if (kind !== "gitlab" && kind !== "gitea") throw new Error("Which kind? The owner has to run setup.py forge");
  if (!/^[\w.-]+(\/[\w.-]+)+$/.test(repo || "")) throw new Error("Which project? The owner has to run setup.py forge");
  return { lab: kind === "gitlab", into: String(into || "main"), at: kind === "gitlab" ? `${base}/api/v4/projects/${Number(host.config.id)}` : `${base}/api/v1/repos/${repo}` };
};
const ask = (host, path, body) => {
  const r = host.fetch(HOST + path, { secret: "forge", headers: { accept: "application/json" }, ...(body ? { method: "POST", body } : {}) });
  if (r.status === 404) return null;
  if (r.status >= 300) throw new Error(`It answered ${r.status} to ${body ? "POST" : "GET"} ${path}: ${r.text.slice(0, 300)}`);
  return r.json();
};
const open_one = (host, c, branch) => {
  // Anybody can have a fork with a branch of the same name. Ours is in the project itself.
  if (c.lab) return (ask(host, `${c.at}/merge_requests?state=opened&per_page=100&source_branch=${encodeURIComponent(branch)}&target_branch=${encodeURIComponent(c.into)}`) || []).find(m => m.source_project_id === m.target_project_id);
  for (let page = 1; page < 20; page++) {
    const some = ask(host, `${c.at}/pulls?state=open&limit=50&page=${page}`) || [], it = some.find(p => p.head && p.head.ref === branch && p.base && p.base.ref === c.into && p.head.repo_id === p.base.repo_id);
    if (it || !some.length) return it;
  }
};
const NAME = /^[A-Za-z0-9_][A-Za-z0-9_.\/+-]*$/;

tool("open_request", "Opens a merge request (a pull request) for a branch that you have pushed. If one is open for it already, you get that one.", { branch: "string", title: "string", text: "string what was wrong, what changed, and how you know that it works" }, ({ branch, title, text }, host) => {
  const c = conf(host); if (!NAME.test(branch)) throw new Error("That isn't the name of a branch");
  const there = open_one(host, c, branch); if (there) return { number: c.lab ? there.iid : there.number, fresh: false };
  const made = ask(host, `${c.at}/${c.lab ? "merge_requests" : "pulls"}`, c.lab ? { source_branch: branch, target_branch: c.into, title, description: text } : { head: branch, base: c.into, title, body: text });
  if (!made) throw new Error("There is no such project there, or the key may not see it");
  return { number: c.lab ? made.iid : made.number, fresh: true };
}, { ask: ({ branch, title }, host) => `this opens a merge request at ${HOST} in ${host.config.repo}, from \`${branch}\` into \`${conf(host).into}\`: “${title}”` });

tool("read_request", "Reads a merge request or pull request: its state, what others said to it and to which line, and whether its checks passed.", { number: "integer" }, ({ number }, host) => {
  const c = conf(host), it = ask(host, `${c.at}/${c.lab ? "merge_requests" : "pulls"}/${number}`); if (!it) throw new Error(`There is no number ${number}`);
  if (c.lab) {
    const talk = ask(host, `${c.at}/merge_requests/${number}/discussions?per_page=100`) || [], runs = ask(host, `${c.at}/merge_requests/${number}/pipelines?per_page=1`) || [];
    return { title: it.title, says: it.description, by: it.author && it.author.username, state: it.state, can_merge: it.detailed_merge_status, conflicts: !!it.has_conflicts, checks: runs.length ? runs[0].status : "none",
      said: [].concat(...talk.map(d => d.notes || [])).filter(n => !n.system).map(n => ({ by: n.author && n.author.username, says: n.body, ...(n.position ? { file: n.position.new_path, line: n.position.new_line } : {}), ...(n.resolvable ? { done: !!n.resolved } : {}) })) };
  }
  const said = ask(host, `${c.at}/issues/${number}/comments`) || [], reviews = ask(host, `${c.at}/pulls/${number}/reviews?limit=50`) || [], lines = [].concat(...reviews.filter(r => r.comments_count !== 0).slice(0, 20).map(r => ask(host, `${c.at}/pulls/${number}/reviews/${r.id}/comments`) || []));
  const checks = it.head && it.head.sha ? ask(host, `${c.at}/commits/${it.head.sha}/status`) : null, by = x => ({ by: x.user && x.user.login, says: x.body });
  return { title: it.title, says: it.body, by: it.user && it.user.login, state: it.merged ? "merged" : it.state, conflicts: it.mergeable === false, checks: checks && (checks.statuses || []).length ? checks.state : "none",
    said: [...said.map(by), ...reviews.map(r => ({ ...by(r), gives: r.state })), ...lines.map(l => ({ ...by(l), file: l.path, line: l.position }))] };
}, { reads: true });
