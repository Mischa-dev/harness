//! Demonstration 4: the real executable is killed mid-delivery and restarted.

use std::path::Path;
use std::process::Command;

fn tern(home: &Path, args: &[&str], crash: Option<&str>) -> (bool, String) {
    let mut c = Command::new(env!("CARGO_BIN_EXE_tern"));
    c.args(args)
        .env("TERN_HOME", home)
        .env_remove("TERN_CRASH")
        .env_remove("TERN_NOW");
    if let Some(at) = crash {
        c.env("TERN_CRASH", at);
    }
    let o = c.output().unwrap();
    (
        o.status.success(),
        format!(
            "{}{}",
            String::from_utf8_lossy(&o.stdout),
            String::from_utf8_lossy(&o.stderr)
        ),
    )
}

fn lines(p: &Path) -> usize {
    std::fs::read_to_string(p)
        .map(|s| s.lines().count())
        .unwrap_or(0)
}

fn due_reminder(home: &Path, to: &str, text: &str) {
    let (ok, out) = tern(home, &["remind", "+1s", text, "--to", to], None);
    assert!(ok, "{out}");
    std::thread::sleep(std::time::Duration::from_millis(1100));
}

#[test]
fn crash_before_the_destination_is_contacted_then_restart() {
    let d = tempfile::tempdir().unwrap();
    due_reminder(d.path(), "inbox:owner", "Take the bread out");
    let (ok, out) = tern(d.path(), &["serve", "--once"], Some("before_accept"));
    assert!(!ok, "the process should have died: {out}");
    assert_eq!(lines(&d.path().join("inbox.jsonl")), 0);
    let (_, list) = tern(d.path(), &["reminders"], None);
    assert!(list.contains("sending"), "{list}");
    let (ok, out) = tern(d.path(), &["serve", "--once"], None);
    assert!(ok, "{out}");
    assert!(out.contains("interrupted before sending"), "{out}");
    assert_eq!(
        lines(&d.path().join("inbox.jsonl")),
        1,
        "delivered exactly once"
    );
    let (_, list) = tern(d.path(), &["reminders"], None);
    assert!(list.contains("delivered"), "{list}");
}

#[test]
fn crash_after_the_destination_acted_without_lookup_is_unresolved_not_resent() {
    let d = tempfile::tempdir().unwrap();
    due_reminder(d.path(), "sim:dana", "Choir moved to the Library");
    let (ok, _) = tern(d.path(), &["serve", "--once"], Some("after_effect"));
    assert!(!ok);
    let sim = d.path().join("sim/outbox.jsonl");
    assert_eq!(lines(&sim), 1, "the destination acted");
    let (ok, out) = tern(d.path(), &["serve", "--once"], None);
    assert!(ok, "{out}");
    assert!(out.contains("Unresolved"), "{out}");
    assert_eq!(lines(&sim), 1, "no blind resend");
    // Restarting again changes nothing.
    tern(d.path(), &["serve", "--once"], None);
    assert_eq!(lines(&sim), 1);
    let (_, list) = tern(d.path(), &["reminders"], None);
    assert!(
        list.contains("unresolved") && list.contains("may or may not have arrived"),
        "{list}"
    );
    // The owner decides.
    let id = list
        .split('#')
        .nth(1)
        .unwrap()
        .split_whitespace()
        .next()
        .unwrap()
        .to_string();
    let (ok, out) = tern(d.path(), &["reminders", "resolve", &id, "sent"], None);
    assert!(ok, "{out}");
    let (_, list) = tern(d.path(), &["reminders"], None);
    assert!(list.contains("delivered"), "{list}");
    assert_eq!(lines(&sim), 1);
}

#[test]
fn crash_after_the_destination_acted_with_lookup_is_reconciled() {
    let d = tempfile::tempdir().unwrap();
    due_reminder(d.path(), "inbox:owner", "Call the tuner");
    let (ok, _) = tern(d.path(), &["serve", "--once"], Some("after_effect"));
    assert!(!ok);
    let (ok, out) = tern(d.path(), &["serve", "--once"], None);
    assert!(ok);
    assert!(out.contains("the destination has it"), "{out}");
    assert_eq!(lines(&d.path().join("inbox.jsonl")), 1);
}
