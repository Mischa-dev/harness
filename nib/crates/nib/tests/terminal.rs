//! The program in a real terminal, typed at.
#![cfg(target_os = "linux")]

use std::{
    fs::File,
    io::{Read, Write},
    process::{Command, Stdio},
    sync::mpsc::{Receiver, channel},
    time::{Duration, Instant},
};

struct Screen {
    keys: File,
    shown: Receiver<String>,
    text: String,
}

impl Screen {
    fn wait(&mut self, wanted: &str) {
        let end = Instant::now() + Duration::from_secs(20);
        while !self.text.contains(wanted) {
            let left = end.saturating_duration_since(Instant::now());
            match self.shown.recv_timeout(left) {
                Ok(more) => self.text += &more,
                Err(_) => panic!("{wanted:?} never appeared in {:?}", self.text),
            }
        }
        self.text.clear();
    }
    fn press(&mut self, keys: &str) {
        self.keys.write_all(keys.as_bytes()).unwrap();
    }
}

/// Every line arrives in one burst, as from a paste or a slow connection.
#[test]
fn first_run_then_stop_then_carry_on() {
    let home = tempfile::tempdir().unwrap();
    let pty = nix::pty::openpty(None, None).unwrap();
    let side = || Stdio::from(pty.slave.try_clone().unwrap());
    // `setsid --ctty` makes it the terminal of a new session, so that Ctrl-C
    // reaches the program the way it does for a person.
    let mut nib = Command::new("setsid")
        .args(["--ctty", "--wait", env!("CARGO_BIN_EXE_nib")])
        .env_clear()
        .env("NIB_HOME", home.path())
        .env("TERM", "xterm")
        .env("PATH", std::env::var_os("PATH").unwrap())
        .stdin(side())
        .stdout(side())
        .stderr(side())
        .spawn()
        .unwrap();
    drop(pty.slave);
    let keys = File::from(pty.master);
    let mut from = keys.try_clone().unwrap();
    let (send, shown) = channel();
    std::thread::spawn(move || {
        let mut buffer = [0; 4096];
        while let Ok(n @ 1..) = from.read(&mut buffer) {
            let _ = send.send(String::from_utf8_lossy(&buffer[..n]).into_owned());
        }
    });
    let mut screen = Screen { keys, shown, text: String::new() };

    screen.wait("Number [1]:");
    screen.press("offline\r");
    screen.wait("/help for commands");
    screen.press("Remember that choir is on Thursdays\r");
    screen.wait("Saved as n1");
    screen.press("count to 400\r");
    screen.wait("5 6 7");
    screen.press("\x03");
    screen.wait("Stopped.");
    screen.press("When is choir?\r");
    screen.wait("Thursdays (n1");
    screen.press("/quit\r");
    assert!(nib.wait().unwrap().success());
}
