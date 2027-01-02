//! Prints the policy's verdict on one effect per line of JSON, for
//! `blood/compare.py`, which runs it beside the Blood port.

use harness_tools::{Decision, Effect, Policy};
use std::io::{BufRead, Write};
fn main() {
    let root = std::env::args().nth(1).unwrap();
    let policy = Policy::conservative(root);
    let out = std::io::stdout();
    let mut out = out.lock();
    for line in std::io::stdin().lock().lines() {
        let v: serde_json::Value = serde_json::from_str(&line.unwrap()).unwrap();
        let s = |k: &str| v[k].as_str().unwrap_or("").to_string();
        let effect = match s("kind").as_str() {
            "read" => Effect::ReadPath(s("path").into()),
            "write" => Effect::WritePath(s("path").into()),
            "run" => Effect::RunCommand {
                program: s("program"),
                args: v["args"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|a| a.as_str().unwrap().to_string())
                    .collect(),
            },
            "action" => Effect::Action { name: s("name") },
            _ => Effect::SendMessage {
                conversation: s("to"),
            },
        };
        let line = match policy.check(&effect) {
            Decision::Allow => "allow".to_string(),
            Decision::Deny { reason } => format!("deny: {reason}"),
            Decision::NeedsApproval { reason } => format!("approval: {reason}"),
            Decision::Tripped { breaker } => format!("tripped: {breaker}"),
        };
        writeln!(out, "{}", serde_json::to_string(&line).unwrap()).unwrap();
    }
}
