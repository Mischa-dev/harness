//! The real program, killed at the worst moments and started again.
#![cfg(unix)]

use std::{
    io::{BufRead, BufReader, Write},
    path::Path,
    process::{Command, Output, Stdio},
};

fn nib(home: &Path) -> Command {
    let mut c = Command::new(env!("CARGO_BIN_EXE_nib"));
    c.env_clear().env("NIB_HOME", home).env("PATH", std::env::var_os("PATH").unwrap_or_default()).stdin(Stdio::null());
    c
}

fn run(home: &Path, args: &[&str]) -> String {
    let out = nib(home).args(args).output().unwrap();
    assert!(out.status.success(), "{args:?}: {}", text(&out));
    text(&out)
}

fn text(out: &Output) -> String {
    format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr))
}

fn home() -> tempfile::TempDir {
    let home = tempfile::tempdir().unwrap();
    std::fs::write(
        home.path().join("local.toml"),
        "zone = \"UTC\"\n[model]\nprotocol = \"offline\"\n[features]\nmessages = true\n\
         [contacts.ana]\nvia = \"practice\"\naddress = \"ana@practice\"\n",
    )
    .unwrap();
    home
}

fn inbox(home: &Path) -> usize {
    std::fs::read_to_string(home.join("practice-inbox.jsonl")).unwrap_or_default().lines().count()
}

/// Ask for a message. Nobody is there to approve it, so it waits as action 1.
fn waiting(home: &Path) {
    assert!(run(home, &["ask", "Tell Ana I am running late"]).contains("waits for the person's approval as action 1"));
    assert_eq!(inbox(home), 0);
}

fn crash(home: &Path, at: &str) {
    let out = nib(home).args(["actions", "approve", "1", "--yes"]).env("NIB_CRASH_AT", at).output().unwrap();
    assert!(!out.status.success() && text(&out).contains(at), "it must really die: {}", text(&out));
}

#[test]
fn killed_before_acceptance_it_can_still_be_sent_once() {
    let home = home();
    let home = home.path();
    waiting(home);
    crash(home, "before-accept");
    assert_eq!(inbox(home), 0);
    assert!(run(home, &["actions"]).contains("1: approved"));
    run(home, &["actions", "approve", "1", "--yes"]);
    assert_eq!(inbox(home), 1);
    assert!(run(home, &["actions", "approve", "1", "--yes"]).to_lowercase().contains("not sent"));
    assert_eq!(inbox(home), 1);
}

/// The two cases below look identical from inside. That is why neither may be
/// sent again without the owner.
#[test]
fn killed_after_acceptance_it_is_uncertain_and_never_sent_again() {
    for (at, really_arrived) in [("after-accept", 0), ("after-delivery", 1)] {
        let home = home();
        let home = home.path();
        waiting(home);
        crash(home, at);
        assert_eq!(inbox(home), really_arrived);
        for _ in 0..3 {
            run(home, &["ask", "hello"]);
            assert!(run(home, &["actions"]).contains("1: unresolved"));
            run(home, &["actions", "approve", "1", "--yes"]);
        }
        assert_eq!(inbox(home), really_arrived, "{at}");
        run(home, &["actions", "lost", "1"]);
        assert_eq!(inbox(home), really_arrived);
        // Sending again is a new message that needs its own yes.
        run(home, &["actions", "again", "1"]);
        assert_eq!(inbox(home), really_arrived);
        run(home, &["actions", "approve", "2", "--yes"]);
        assert_eq!(inbox(home), really_arrived + 1);
    }
}

/// Every size limit fails somewhere else: opening, approving, accepting or
/// recording. Whatever arrived must have been recorded before it went.
#[test]
fn running_out_of_disk_never_sends_what_was_not_recorded() {
    let start = home();
    waiting(start.path());
    let (mut sent, mut refused) = (0, 0);
    for blocks in (0..400).step_by(9) {
        let copy = tempfile::tempdir().unwrap();
        for file in ["local.toml", "nib.db", "epoch"] {
            std::fs::copy(start.path().join(file), copy.path().join(file)).unwrap();
        }
        // Past the limit a write fails instead of ending the process.
        let out = Command::new("sh")
            .args(["-c", "trap '' XFSZ; ulimit -f \"$1\"; shift; exec \"$@\"", "sh", &blocks.to_string()])
            .args([env!("CARGO_BIN_EXE_nib"), "actions", "approve", "1", "--yes"])
            .env("NIB_HOME", copy.path())
            .output()
            .unwrap();
        let arrived = inbox(copy.path());
        let state = run(copy.path(), &["actions", "all"]);
        if arrived > 0 {
            sent += 1;
            assert!(state.contains("1: delivered") || state.contains("1: unresolved"), "{blocks}: {state}");
        } else {
            refused += 1;
            assert!(!out.status.success() || !text(&out).contains("elivered"), "{blocks}: {}", text(&out));
        }
    }
    assert!(sent > 0 && refused > 0, "sent {sent}, refused {refused}");
}

#[test]
fn killed_during_an_answer_it_says_so_and_keeps_the_question() {
    let home = home();
    let home = home.path();
    let mut child =
        nib(home).args(["ask", "count to 500"]).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().unwrap();
    let mut first = [0; 3];
    std::io::Read::read_exact(child.stdout.as_mut().unwrap(), &mut first).unwrap();
    child.kill().unwrap();
    child.wait().unwrap();
    let said = run(home, &["conversations", "show", "1"]);
    assert!(said.contains("count to 500"));
    let mut child = nib(home).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    child.stdin.take().unwrap().write_all(b"/quit\n").unwrap();
    let out = String::from_utf8(child.wait_with_output().unwrap().stdout).unwrap();
    assert!(out.contains("stopped during an answer"), "{out}");
}

#[test]
fn an_app_can_talk_stop_and_approve_over_pipes() {
    let home = home();
    let mut child = nib(home.path()).arg("pipe").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    let mut to = child.stdin.take().unwrap();
    let mut from = BufReader::new(child.stdout.take().unwrap()).lines();
    let mut until = |kind: &str| loop {
        let line: serde_json::Value = serde_json::from_str(&from.next().unwrap().unwrap()).unwrap();
        if line["type"] == kind {
            return line;
        }
    };
    until("ready");
    writeln!(to, r#"{{"say": "count to 500"}}"#).unwrap();
    until("text");
    writeln!(to, r#"{{"stop": true}}"#).unwrap();
    assert_eq!(until("result")["report"]["ended"], "stopped");
    writeln!(to, r#"{{"say": "Tell Ana I am running late"}}"#).unwrap();
    let question = until("question");
    assert_eq!(question["detail"], "I am running late");
    assert_eq!(inbox(home.path()), 0);
    writeln!(to, r#"{{"answer": {}, "yes": true}}"#, question["id"]).unwrap();
    assert_eq!(until("result")["report"]["ended"], "done");
    assert_eq!(inbox(home.path()), 1);
    drop(to);
    assert!(child.wait().unwrap().success());
}

#[test]
fn a_newer_format_is_left_alone() {
    let home = home();
    run(home.path(), &["notes"]);
    let path = home.path().join("nib.db");
    rusqlite::Connection::open(&path).unwrap().pragma_update(None, "user_version", 99).unwrap();
    let before = std::fs::read(&path).unwrap();
    let out = nib(home.path()).arg("notes").output().unwrap();
    assert!(!out.status.success() && text(&out).contains("newer version"));
    assert_eq!(std::fs::read(&path).unwrap(), before);
}

#[test]
fn backup_and_restore() {
    let home = home();
    let home = home.path();
    run(home, &["notes", "add", "I like tea"]);
    run(home, &["remind", "tomorrow at 9, stretch"]);
    let copy = home.join("copy.db");
    run(home, &["backup", copy.to_str().unwrap()]);
    run(home, &["notes", "forget", "n1"]);
    run(home, &["restore", copy.to_str().unwrap()]);
    assert!(run(home, &["notes"]).contains("I like tea"));
    assert!(run(home, &["reminders"]).contains("paused"));
    // Whatever is wrong with the file, the data here stays as it was.
    std::fs::write(home.join("junk"), "not a database").unwrap();
    rusqlite::Connection::open(home.join("other")).unwrap().execute("CREATE TABLE songs (x)", []).unwrap();
    std::fs::copy(&copy, home.join("newer")).unwrap();
    rusqlite::Connection::open(home.join("newer")).unwrap().pragma_update(None, "user_version", 99).unwrap();
    for bad in ["junk", "other", "newer", "missing"] {
        let out = nib(home).args(["restore", home.join(bad).to_str().unwrap()]).output().unwrap();
        assert!(!out.status.success() && text(&out).contains("Nothing was changed"), "{bad}: {}", text(&out));
        assert!(run(home, &["notes"]).contains("I like tea"));
    }
    let left =
        std::fs::read_dir(home).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().contains("restoring"));
    assert_eq!(left.count(), 0);
}

/// The files are the owner's alone.
#[test]
fn other_accounts_cannot_read_the_data() {
    use std::os::unix::fs::PermissionsExt;
    let base = tempfile::tempdir().unwrap();
    let home = base.path().join("new");
    run(&home, &["setup", "offline"]);
    let mode = |p: &Path| p.metadata().unwrap().permissions().mode() & 0o777;
    assert_eq!(mode(&home), 0o700);
    assert_eq!(mode(&home.join("nib.db")), 0o600);
}

/// A bare computer may have no named time zone, and `head` may stop listening.
#[test]
fn a_bare_computer_and_a_short_pipe() {
    let home = tempfile::tempdir().unwrap();
    let home = home.path();
    run(home, &["setup", "offline"]);
    let bare = |args: &[&str]| {
        let out = nib(home).env("TZ", ":/nowhere").args(args).output().unwrap();
        assert!(out.status.success());
        text(&out)
    };
    assert!(bare(&["ask", "Remember that choir is on Thursdays"]).contains("Saved as n1"));
    assert!(bare(&["ask", "Remind me tomorrow at 9 to stretch"]).contains("stretch"));
    assert!(bare(&["reminders"]).contains("09:00"));

    let mut shown = nib(home).arg("help").stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
    drop(shown.stdout.take());
    let out = shown.wait_with_output().unwrap();
    assert!(out.stderr.is_empty(), "{}", text(&out));
}
