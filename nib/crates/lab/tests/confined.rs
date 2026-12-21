//! The confinement the experiment report claims, checked against real files
//! and real sockets.

use std::{net::TcpListener, process::Command};

#[test]
fn a_candidate_sees_its_copy_and_one_port_and_nothing_else() {
    if let Err(why) = nib_lab::confine::available() {
        eprintln!("skipped: {why}");
        return;
    }
    let (home, outside) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let secret = outside.path().join("answers.toml");
    std::fs::write(&secret, "the answer key\n").unwrap();
    let (open, shut) = (TcpListener::bind("127.0.0.1:0").unwrap(), TcpListener::bind("127.0.0.1:0").unwrap());
    let port = |l: &TcpListener| l.local_addr().unwrap().port().to_string();
    let run = |script: String| {
        Command::new(env!("CARGO_BIN_EXE_nib-lab"))
            .args(["confined", home.path().to_str().unwrap(), &port(&open), "/bin/bash", "-c", &script])
            .output()
            .unwrap()
    };
    let ok = |script: String| run(script).status.success();
    assert!(ok("echo hello > note && read line < note && [ \"$line\" = hello ]".into()), "its own folder works");
    assert!(!ok(format!("read line < {}", secret.display())), "the answer key is readable");
    assert!(!ok(format!("echo x > {}/new", outside.path().display())), "it can write elsewhere");
    assert!(!ok("read line < /etc/passwd".into()), "it can read the system");
    assert!(ok(format!("exec 3<>/dev/tcp/127.0.0.1/{}", port(&open))), "its one port works");
    assert!(!ok(format!("exec 3<>/dev/tcp/127.0.0.1/{}", port(&shut))), "it can reach another port");
    // Whatever it starts is confined too.
    assert!(!ok(format!("/bin/bash -c 'read line < {}'", secret.display())), "a child escapes");
}
