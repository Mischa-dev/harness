//! The JSON lines exchanged with the host.

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Value as Json, value::RawValue};

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FromHost {
    Run(Run),
    Reply(Reply),
    Stop {},
}

#[derive(Deserialize)]
pub struct Run {
    pub script: String,
    #[serde(default)]
    pub tools: Vec<String>,
    #[serde(default, deserialize_with = "present")]
    pub input: Option<Box<RawValue>>,
    pub now_ms: f64,
    #[serde(default)]
    pub limits: Limits,
}

#[derive(Deserialize)]
#[serde(default)]
pub struct Limits {
    pub wall_ms: u64,
    pub cpu_ms: u64,
    pub memory_bytes: usize,
    pub calls: u32,
    pub concurrency: usize,
    pub value_bytes: usize,
    pub log_bytes: usize,
    pub result_bytes: usize,
    pub script_bytes: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            wall_ms: 10_000,
            cpu_ms: 2_000,
            memory_bytes: 64 << 20,
            calls: 100,
            concurrency: 8,
            value_bytes: 1 << 20,
            log_bytes: 16 << 10,
            result_bytes: 64 << 10,
            script_bytes: 64 << 10,
        }
    }
}

#[derive(Deserialize)]
pub struct Reply {
    pub id: u64,
    #[serde(default, deserialize_with = "present")]
    pub ok: Option<Box<RawValue>>,
    pub error: Option<ReplyError>,
}

#[derive(Deserialize)]
pub struct ReplyError {
    pub code: String,
    pub message: String,
}

/// Keeps an explicit `null` apart from a missing field.
fn present<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Box<RawValue>>, D::Error> {
    Box::deserialize(d).map(Some)
}

#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ToHost {
    Ready { startup_us: u64 },
    Call { id: u64, tool: String, arguments: Json },
    Done(Done),
}

#[derive(Serialize, Default)]
pub struct Done {
    pub result: Option<Json>,
    pub error: Option<Failure>,
    pub logs: Vec<String>,
    /// Some logs were dropped.
    pub truncated: bool,
    pub calls: u64,
    /// Calls the program did not wait for. They may not have run.
    pub unfinished: u64,
    pub stats: Stats,
}

#[derive(Serialize, Default)]
pub struct Stats {
    pub wall_us: u64,
    /// Time spent inside the sandbox, not waiting for replies.
    pub cpu_us: u64,
    /// The sandbox's memory, not this process's.
    pub memory_bytes: usize,
}

#[derive(Serialize, Clone, Debug)]
pub struct Failure {
    pub kind: Kind,
    pub message: String,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Threw,
    Syntax,
    Timeout,
    Cpu,
    Memory,
    Calls,
    Stopped,
    Output,
    TooLarge,
}

impl Failure {
    pub fn new(kind: Kind, message: impl Into<String>) -> Failure {
        Failure { kind, message: message.into() }
    }
}
