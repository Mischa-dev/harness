//! `nib-code [--cache DIR]`: see `lib.rs` for the protocol on stdin and stdout.
//!
//! The host starts this with an empty environment. DIR holds compiled native code that is loaded without
//! further checks, so only nib's own user may be able to write to it.

use std::io::{BufReader, stdin, stdout};
use std::path::PathBuf;

fn main() -> anyhow::Result<()> {
    harden()?;
    let mut args = std::env::args_os().skip(1);
    let cache = match (args.next(), args.next(), args.next()) {
        (None, ..) => None,
        (Some(flag), Some(dir), None) if flag == "--cache" => Some(PathBuf::from(dir)),
        _ => anyhow::bail!("usage: nib-code [--cache DIR]"),
    };
    nib_code::serve(BufReader::new(stdin()), stdout(), cache)
}

/// The sandbox is the wall. This only limits what a hole in it would be worth.
fn harden() -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use rustix::process::{Resource, Rlimit, setrlimit};
        setrlimit(Resource::Core, Rlimit { current: Some(0), maximum: Some(0) })?;
    }
    #[cfg(target_os = "linux")]
    rustix::thread::set_no_new_privs(true)?;
    Ok(())
}
