//! Synthetic, single-writer experiment. No provider, executor or daemon.
mod lifecycle;
mod replay;
#[cfg(test)]
mod tests;

use std::process::ExitCode;

fn main() -> ExitCode {
    if std::env::args_os().len() != 1 {
        eprintln!("usage: cargo run --offline -p sim --example opportunities");
        return ExitCode::from(2);
    }
    match replay::run() {
        Ok(report) => {
            print!("{}", report.text);
            if report.passed() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            }
        }
        Err(error) => {
            eprintln!("replay failed: {error}");
            ExitCode::from(2)
        }
    }
}
