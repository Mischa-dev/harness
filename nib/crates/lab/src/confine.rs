//! Run a program that can write one folder, read only what it needs to start,
//! and open TCP connections to one port number. Enforced by the kernel, or not
//! claimed. The kernel cannot limit which computer that port is on, so a
//! program that knew of a listener elsewhere on the same number could reach it.

use std::{path::Path, process::ExitCode};

/// What the kernel here can enforce.
pub fn available() -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        use landlock::{ABI, Access, AccessFs, AccessNet, CompatLevel, Compatible, Ruleset, RulesetAttr, Scope};
        Ruleset::default()
            .set_compatibility(CompatLevel::HardRequirement)
            .handle_access(AccessFs::from_all(ABI::V6))
            .and_then(|r| r.handle_access(AccessNet::from_all(ABI::V6)))
            .and_then(|r| r.scope(Scope::from_all(ABI::V6)))
            .and_then(|r| r.create())
            .map(drop)
            .map_err(|e| format!("this kernel cannot confine a candidate ({e})"))
    }
    #[cfg(not(target_os = "linux"))]
    Err("confining a candidate is only implemented for Linux".into())
}

/// System calls the file and port rules do not cover: every socket but TCP,
/// changing permissions or times of files, and a way around both.
#[cfg(target_os = "linux")]
fn refused_calls() -> Result<seccompiler::BpfProgram, Box<dyn std::error::Error>> {
    use seccompiler::{
        SeccompAction, SeccompCmpArgLen::Dword, SeccompCmpOp, SeccompCondition, SeccompFilter, SeccompRule,
    };
    let is = |arg, op, value| SeccompCondition::new(arg, Dword, op, value);
    let (inet, inet6) = (libc::AF_INET as u64, libc::AF_INET6 as u64);
    // The low bits of the second argument are the kind of socket.
    let stream = SeccompCmpOp::MaskedEq(0xf);
    let sockets = vec![
        SeccompRule::new(vec![is(0, SeccompCmpOp::Ne, inet)?, is(0, SeccompCmpOp::Ne, inet6)?])?,
        SeccompRule::new(vec![is(1, stream.clone(), libc::SOCK_DGRAM as u64)?])?,
        SeccompRule::new(vec![is(1, stream.clone(), libc::SOCK_RAW as u64)?])?,
        SeccompRule::new(vec![is(1, stream, libc::SOCK_SEQPACKET as u64)?])?,
    ];
    let mut rules = std::collections::BTreeMap::from([(libc::SYS_socket, sockets)]);
    #[cfg(target_arch = "x86_64")]
    let old =
        [libc::SYS_chmod, libc::SYS_chown, libc::SYS_lchown, libc::SYS_utime, libc::SYS_utimes, libc::SYS_futimesat];
    #[cfg(not(target_arch = "x86_64"))]
    let old = [];
    let calls = [
        libc::SYS_fchmod,
        libc::SYS_fchmodat,
        452, // fchmodat2
        libc::SYS_fchown,
        libc::SYS_fchownat,
        libc::SYS_utimensat,
        libc::SYS_setxattr,
        libc::SYS_lsetxattr,
        libc::SYS_fsetxattr,
        463, // setxattrat
        libc::SYS_removexattr,
        libc::SYS_lremovexattr,
        libc::SYS_fremovexattr,
        466, // removexattrat
        libc::SYS_io_uring_setup,
    ];
    rules.extend(calls.into_iter().chain(old).map(|call| (call, vec![])));
    let refuse = SeccompAction::Errno(libc::EPERM as u32);
    let filter = SeccompFilter::new(rules, SeccompAction::Allow, refuse, std::env::consts::ARCH.try_into()?)?;
    Ok(filter.try_into()?)
}

/// `confined HOME PORT PROGRAM ARGS...`: give up everything else, then become
/// the program. Runs in its own process, so nothing else is affected.
#[cfg(target_os = "linux")]
pub fn become_confined(args: &[String]) -> ExitCode {
    use landlock::{
        ABI, Access, AccessFs, AccessNet, CompatLevel, Compatible, NetPort, PathBeneath, PathFd, Ruleset, RulesetAttr,
        RulesetCreatedAttr, Scope,
    };
    use std::os::unix::process::CommandExt;

    let [home, port, program, rest @ ..] = args else {
        eprintln!("confined: HOME PORT PROGRAM ARGS");
        return ExitCode::FAILURE;
    };
    let confine = || -> Result<(), Box<dyn std::error::Error>> {
        let (all, read) = (AccessFs::from_all(ABI::V6), AccessFs::from_read(ABI::V6));
        let mut rules = Ruleset::default()
            .set_compatibility(CompatLevel::HardRequirement)
            .handle_access(all)?
            .handle_access(AccessNet::from_all(ABI::V6))?
            // No signals and no abstract sockets to anything outside.
            .scope(Scope::from_all(ABI::V6))?
            .create()?
            .add_rule(NetPort::new(port.parse()?, AccessNet::ConnectTcp))?
            .add_rule(PathBeneath::new(PathFd::new(home)?, all))?;
        // The loader, the C library, time zones and public certificates.
        let sandbox = Path::new(program).with_file_name("nib-code");
        for path in [
            "/lib",
            "/lib64",
            "/usr/lib",
            "/usr/share/zoneinfo",
            "/etc/ld.so.cache",
            "/etc/localtime",
            "/etc/ssl",
            "/usr/share/ca-certificates",
            program,
            sandbox.to_str().unwrap_or(program),
        ] {
            if Path::new(path).exists() {
                let file = !Path::new(path).is_dir();
                let access = if file { read & AccessFs::from_file(ABI::V6) } else { read };
                rules = rules.add_rule(PathBeneath::new(PathFd::new(path)?, access))?;
            }
        }
        // Output that is thrown away.
        let null = PathBeneath::new(PathFd::new("/dev/null")?, AccessFs::ReadFile | AccessFs::WriteFile);
        rules.add_rule(null)?.restrict_self()?;
        seccompiler::apply_filter(&refused_calls()?)?;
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
