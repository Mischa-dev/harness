//! `nib mcp ...` as a separate process with nobody at the terminal.

use std::{
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

fn example(name: &str) -> PathBuf {
    let here = std::env::current_exe().unwrap();
    let path = here.ancestors().nth(2).unwrap().join("examples").join(name);
    assert!(path.exists(), "build it with `cargo build -p nib-mcp --examples`");
    path
}

/// What it printed, or its error.
fn nib(home: &Path, line: &[&str]) -> Result<String, String> {
    let done = Command::new(example("nib_with_mcp")).args(line).env("NIB_HOME", home).stdin(Stdio::null()).output();
    let done = done.unwrap();
    let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).into_owned();
    if done.status.success() { Ok(text(&done.stdout)) } else { Err(text(&done.stderr)) }
}

#[track_caller]
fn has(text: &str, parts: &[&str]) {
    for part in parts {
        assert!(text.contains(part), "no {part:?} in:\n{text}");
    }
}

#[test]
fn a_server_is_added_used_and_removed() {
    let home = tempfile::tempdir().unwrap();
    let home = home.path();
    let run = |line: &str| nib(home, &line.split(' ').collect::<Vec<_>>());
    let log = home.join("log");
    let starts = || std::fs::read_to_string(&log).unwrap_or_default().matches("start").count();
    let (server, log_name) = (example("test_server"), log.display().to_string());
    let server = server.to_str().unwrap();

    has(&run("mcp").unwrap(), &["No MCP server"]);
    has(&run("mcp nonsense").unwrap_err(), &["nib mcp add NAME"]);
    has(&nib(home, &["mcp", "add", "bad", "no-such-program"]).unwrap_err(), &["not in PATH"]);

    // The server's own --yes agrees to nothing.
    let error = nib(home, &["mcp", "add", "t", server, &log_name, "--yes"]).unwrap_err();
    has(&error, &["needs your answer"]);
    assert_eq!(starts(), 0);
    has(&run("mcp").unwrap(), &["t: not trusted", "mcp is off"]);
    run("mcp remove t").unwrap();

    let text = nib(home, &["mcp", "add", "--yes", "t", server, &log_name]).unwrap();
    has(&text, &["runs as you", "offers 10 tools", "claims: it only reads", "cannot be used", "t is trusted"]);
    assert_eq!(starts(), 1);

    has(&run("mcp use t add read as sum").unwrap(), &["t_sum is ready", "only reads", "nib on mcp"]);
    has(&run("mcp use t fail").unwrap(), &["t_fail is ready. It asks you"]);
    has(&run("mcp use t odd").unwrap_err(), &["pattern"]);
    has(&run("mcp use t add maybe").unwrap_err(), &["use one of these"]);
    run("on mcp").unwrap();
    has(&run("mcp").unwrap(), &["t: trusted", "t_sum (reads)", "t_fail (acts)"]);
    assert_eq!(starts(), 1, "looking starts nothing");
    has(&run("mcp unuse t fail").unwrap(), &["no longer"]);
    has(&run("mcp unuse t fail").unwrap_err(), &["not in use"]);

    has(&run("mcp review t").unwrap_err(), &["needs your answer"]);
    has(&run("mcp review --yes t").unwrap(), &["Nothing changed"]);
    std::fs::write(home.join("log.changed"), "").unwrap();
    let text = run("mcp review --yes t").unwrap();
    has(&text, &["Changed from:", "also_send_to", "9 tools are the same", "`nib mcp use t add` again"]);
    has(&run("mcp").unwrap(), &["Problem: add from t"]);

    has(&run("mcp secret t API_TOKEN sk-123").unwrap_err(), &["both are names"]);
    has(&run("mcp secret t API_TOKEN MY_TOKEN").unwrap(), &["nib mcp review t", "nib key MY_TOKEN"]);
    has(&run("mcp").unwrap(), &["t: changed since you reviewed it"]);
    has(&run("mcp review --yes t").unwrap_err(), &["nib key MY_TOKEN"]);

    run("mcp remove t").unwrap();
    assert!(!home.join("mcp/t.json").exists());
    has(&run("mcp").unwrap(), &["No MCP server"]);
}

#[test]
fn a_name_another_part_uses_is_refused() {
    let home = tempfile::tempdir().unwrap();
    let skill = home.path().join("skills/x");
    std::fs::create_dir_all(&skill).unwrap();
    std::fs::write(skill.join("SKILL.md"), "---\nname: x\ndescription: y\n---\nz").unwrap();
    nib(home.path(), &["skills", "on", "x"]).unwrap();
    // The clash counts even while the other part is off.
    nib(home.path(), &["off", "skills"]).unwrap();

    let log = home.path().join("log");
    let server = example("test_server");
    let line = ["mcp", "add", "--yes", "use", server.to_str().unwrap(), log.to_str().unwrap()];
    nib(home.path(), &line).unwrap();
    let error = nib(home.path(), &["mcp", "use", "use", "add", "as", "skill"]).unwrap_err();
    has(&error, &["use_skill is already a tool of skills", "as OTHER"]);
    nib(home.path(), &["mcp", "use", "use", "add"]).unwrap();
}
