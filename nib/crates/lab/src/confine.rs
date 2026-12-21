//! Run a program that can write one folder, read only what it needs to start,
//! and reach one local port. Enforced by the kernel, or not claimed.

use std::{path::Path, process::ExitCode};

/// What the kernel here can enforce.
pub fn available() -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        use landlock::{ABI, Access, AccessFs, AccessNet, CompatLevel, Compatible, Ruleset, RulesetAttr};
        Ruleset::default()
            .set_compatibility(CompatLevel::HardRequirement)
            .handle_access(AccessFs::from_all(ABI::V5))
            .and_then(|r| r.handle_access(AccessNet::from_all(ABI::V5)))
            .and_then(|r| r.create())
            .map(drop)
            .map_err(|e| format!("this kernel cannot confine a candidate ({e})"))
    }
    #[cfg(not(target_os = "linux"))]
    Err("confining a candidate is only implemented for Linux".into())
}

/// `confined HOME PORT PROGRAM ARGS...`: give up everything else, then become
/// the program. Runs in its own process, so nothing else is affected.
#[cfg(target_os = "linux")]
pub fn become_confined(args: &[String]) -> ExitCode {
    use landlock::{
        ABI, Access, AccessFs, AccessNet, CompatLevel, Compatible, NetPort, PathBeneath, PathFd, Ruleset, RulesetAttr,
        RulesetCreatedAttr,
    };
    use std::os::unix::process::CommandExt;

    let [home, port, program, rest @ ..] = args else {
        eprintln!("confined: HOME PORT PROGRAM ARGS");
        return ExitCode::FAILURE;
    };
    let confine = || -> Result<(), Box<dyn std::error::Error>> {
        let (all, read) = (AccessFs::from_all(ABI::V5), AccessFs::from_read(ABI::V5));
        let mut rules = Ruleset::default()
            .set_compatibility(CompatLevel::HardRequirement)
            .handle_access(all)?
            .handle_access(AccessNet::from_all(ABI::V5))?
            .create()?
            .add_rule(NetPort::new(port.parse()?, AccessNet::ConnectTcp))?
            .add_rule(PathBeneath::new(PathFd::new(home)?, all))?;
        // The loader, the C library, time zones and public certificates.
        for path in [
            "/lib",
            "/lib64",
            "/usr/lib",
            "/usr/share/zoneinfo",
            "/etc/ld.so.cache",
            "/etc/localtime",
            "/etc/ssl",
            "/usr/share/ca-certificates",
            "/dev/null",
            program,
        ] {
            if Path::new(path).exists() {
                let file = !Path::new(path).is_dir();
                let access = if file { read & AccessFs::from_file(ABI::V5) } else { read };
                rules = rules.add_rule(PathBeneath::new(PathFd::new(path)?, access))?;
            }
        }
        rules.restrict_self()?;
        Ok(())
    };
    if let Err(e) = confine() {
        eprintln!("confined: could not confine {program}, so it was not run: {e}");
        return ExitCode::FAILURE;
    }
    let e = std::process::Command::new(program).args(rest).current_dir(home).exec();
    eprintln!("confined: {program} did not start: {e}");
    ExitCode::FAILURE
}

#[cfg(not(target_os = "linux"))]
pub fn become_confined(_: &[String]) -> ExitCode {
    let _ = Path::new("");
    eprintln!("confined: only implemented for Linux, so nothing was run");
    ExitCode::FAILURE
}
