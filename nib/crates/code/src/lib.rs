//! Runs one JavaScript program in a WebAssembly sandbox. Its only power is to ask the host, over stdin and
//! stdout, to call the tools the host named. One process serves one run:
//!
//! ```text
//! worker  {"ready":{"startup_us":N}}
//! host    {"run":{"script":"...","tools":["name"],"input":...,"now_ms":N,"limits":{...}}}
//! worker  {"call":{"id":1,"tool":"name","arguments":{}}}
//! host    {"reply":{"id":1,"ok":...}} or {"reply":{"id":1,"error":{"code":"...","message":"..."}}}
//! worker  {"done":{"result":...,"error":null,"logs":[],"truncated":false,"calls":1,"stats":{...}}}
//! ```
//!
//! `ready` does not wait for `run`, so the host can start a worker early. `{"stop":{}}` or end of input stops the
//! run.

mod protocol;

use std::collections::HashMap;
use std::io::{BufRead, Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use modebox_core as modebox;
use modebox_core::{Cancel, ClockMode, Engine, EngineConfig, ErrorKind, Mode, Outcome, RunOptions, Toolbox};
use modebox_core::{ToolError, ToolResult, Value};
use serde_json::{Value as Json, json};
use tokio::sync::oneshot;

use protocol::{Done, Failure, FromHost, Kind, Limits, Reply, Run, Stats, ToHost};

/// The run line arrives before its own limits are known.
const RUN_LINE_BYTES: usize = 16 << 20;
const MESSAGE_BYTES: usize = 4 << 10;
const FILE: &str = "script.js";

/// Serves one run. The caller should exit the process afterwards: a thread may still be waiting on `input`.
pub fn serve(
    mut input: impl BufRead + Send + 'static,
    output: impl Write + Send + 'static,
    cache: Option<PathBuf>,
) -> anyhow::Result<()> {
    let engine = start_engine(cache)?;
    let host = Arc::new(Host {
        output: Mutex::new(Box::new(output)),
        waiting: Mutex::default(),
        calls: AtomicU64::new(0),
        finished: AtomicU64::new(0),
        cancel: Cancel::new(),
        stopped: OnceLock::new(),
    });
    host.send(&ToHost::Ready { startup_us: micros(engine.startup_time()) });

    let done = match read_message(&mut input, RUN_LINE_BYTES) {
        Ok(FromHost::Run(run)) => match check(&run) {
            Ok(()) => {
                // A compact reply that fits always fits this. Longer ones are still read if possible, so that only
                // their own call fails.
                let line_bytes = run.limits.value_bytes.saturating_mul(4).saturating_add(64 << 10);
                let listener = host.clone();
                std::thread::spawn(move || listener.listen(input, line_bytes));
                execute(&engine, &host, run)?
            }
            Err(failure) => failed(failure),
        },
        Ok(FromHost::Stop {}) => failed(Failure::new(Kind::Stopped, "stopped before the run started")),
        Ok(FromHost::Reply(_)) => failed(Failure::new(Kind::Stopped, "expected a run, got a reply")),
        Err(failure) => failed(failure),
    };
    host.send(&ToHost::Done(done));
    Ok(())
}

fn start_engine(cache: Option<PathBuf>) -> anyhow::Result<Engine> {
    // Every field is set here because the library's defaults read the environment and cache under $HOME.
    Engine::with_config(EngineConfig {
        metering: false,
        pooling: false,
        max_instances: 1,
        max_memory_bytes: 1 << 30,
        cache_dir: cache,
        secret: None,
        continuation_ttl: Duration::ZERO,
        single_use_continuations: true,
        continuations: Arc::new(modebox::MemoryContinuations::default()),
    })
}

fn failed(failure: Failure) -> Done {
    Done { error: Some(failure), ..Done::default() }
}

fn check(run: &Run) -> Result<(), Failure> {
    let Limits { script_bytes, value_bytes, .. } = run.limits;
    if run.script.len() > script_bytes {
        return Err(Failure::new(Kind::TooLarge, format!("the script is over {script_bytes} bytes")));
    }
    if run.input.as_ref().is_some_and(|i| i.get().len() > value_bytes) {
        return Err(Failure::new(Kind::TooLarge, format!("the input is over {value_bytes} bytes")));
    }
    match run.tools.iter().find(|t| !is_identifier(t)) {
        Some(bad) => Err(Failure::new(Kind::Syntax, format!("{bad:?} can't be a tool name in JavaScript"))),
        None => Ok(()),
    }
}

/// ASCII names only. `input` is taken, and the rest are words JavaScript would not parse as a function name.
fn is_identifier(name: &str) -> bool {
    const RESERVED: &str = "arguments await break case catch class const continue debugger default delete do else enum \
        eval export extends false finally for function if implements import in input instanceof interface let new null \
        package private protected public return static super switch this throw true try typeof undefined var void \
        while with yield";
    !name.is_empty()
        && !name.starts_with(|c: char| c.is_ascii_digit())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
        && !RESERVED.split(' ').any(|word| word == name)
}

fn execute(engine: &Engine, host: &Arc<Host>, run: Run) -> anyhow::Result<Done> {
    let limits = run.limits;
    let value_bytes = limits.value_bytes;
    let mut tools = Toolbox::new();
    for name in &run.tools {
        let host = host.clone();
        tools.func(name, move |call| host.clone().call(call, value_bytes));
    }
    let input = run.input.map(|i| format!("globalThis.input = JSON.parse({});", json!(i.get()))).unwrap_or_default();
    // The script starts on the first line, so line numbers in errors stay right. Its result comes back in an array
    // because the library turns one that is nested too deep to read into a plain null.
    let script = format!("{input} return [await (async () => {{ {}\n}})()]", run.script);
    let options = RunOptions {
        limits: modebox::Limits {
            timeout: Duration::from_millis(limits.wall_ms),
            fuel: None,
            cpu_time: Some(Duration::from_millis(limits.cpu_ms)),
            memory_bytes: limits.memory_bytes,
            max_host_calls: limits.calls,
            max_concurrency: limits.concurrency.max(1),
            max_value_bytes: limits.value_bytes,
            max_log_bytes: limits.log_bytes,
        },
        mode: Mode::Function,
        filename: FILE.into(),
        typescript: false,
        seed: None,
        clock: ClockMode::Virtual { start_ms: run.now_ms },
        on_event: None,
        cancel: Some(host.cancel.clone()),
    };
    let runtime = tokio::runtime::Builder::new_current_thread().enable_time().build()?;
    let ran = runtime.block_on(engine.run(&script, &tools, options));

    let truncated = ran.stats.dropped_logs > 0;
    let mut logs: Vec<String> = ran.logs.into_iter().map(|l| l.message).collect();
    if truncated {
        logs.pop(); // The library's own note about it.
    }
    let outcome = match ran.outcome {
        Outcome::Completed(value) => {
            let unfinished = u64::from(ran.stats.host_calls) - host.finished.load(Ordering::Relaxed);
            if unfinished > 0 {
                logs.push(format!("{unfinished} tool calls were not awaited, so they may not have run"));
            }
            unwrap_result(value, limits.result_bytes)
        }
        Outcome::Failed(error) => Err(host.explain(&error)),
        Outcome::Suspended(_) => anyhow::bail!("the run paused, but nothing here asks it to"),
    };
    let (result, error) = match outcome {
        Ok(result) => (Some(result), None),
        Err(failure) => (None, Some(failure)),
    };
    Ok(Done {
        result,
        error,
        logs,
        truncated,
        calls: host.calls.load(Ordering::Relaxed),
        stats: Stats {
            wall_us: micros(ran.stats.wall),
            cpu_us: micros(ran.stats.guest),
            memory_bytes: ran.stats.memory_bytes,
        },
    })
}

fn unwrap_result(wrapped: Value, result_bytes: usize) -> Result<Json, Failure> {
    let result = match wrapped {
        Value::Array(mut one) if one.len() == 1 => one.remove(0).to_json(),
        _ => return Err(Failure::new(Kind::Output, "the result is nested too deep: return something flatter")),
    };
    if result.to_string().len() > result_bytes {
        return Err(Failure::new(Kind::Output, format!("the result is over {result_bytes} bytes: return less")));
    }
    Ok(result)
}

struct Host {
    output: Mutex<Box<dyn Write + Send>>,
    waiting: Mutex<HashMap<u64, oneshot::Sender<Reply>>>,
    calls: AtomicU64,
    finished: AtomicU64,
    cancel: Cancel,
    /// Why `cancel` was used.
    stopped: OnceLock<Failure>,
}

impl Host {
    fn send(&self, message: &ToHost) {
        let mut line = serde_json::to_vec(message).expect("messages are plain data");
        line.push(b'\n');
        let mut output = self.output.lock().unwrap();
        if output.write_all(&line).and_then(|()| output.flush()).is_err() {
            self.stop(Failure::new(Kind::Stopped, "the host went away"));
        }
    }

    fn stop(&self, why: Failure) {
        let _ = self.stopped.set(why);
        self.cancel.cancel();
    }

    /// Takes replies on its own thread, so a stop gets through while the script is busy.
    fn listen(&self, mut input: impl BufRead, line_bytes: usize) {
        loop {
            match read_message(&mut input, line_bytes) {
                Ok(FromHost::Reply(reply)) => {
                    if let Some(call) = self.waiting.lock().unwrap().remove(&reply.id) {
                        let _ = call.send(reply);
                    }
                }
                Ok(FromHost::Stop {}) => return self.stop(Failure::new(Kind::Stopped, "the run was stopped")),
                Ok(FromHost::Run(_)) => return self.stop(Failure::new(Kind::Stopped, "a worker does one run only")),
                Err(failure) => return self.stop(failure),
            }
        }
    }

    async fn call(self: Arc<Self>, call: modebox::Call, value_bytes: usize) -> ToolResult {
        let result = self.ask(call, value_bytes).await;
        self.finished.fetch_add(1, Ordering::Relaxed);
        result
    }

    async fn ask(&self, mut call: modebox::Call, value_bytes: usize) -> ToolResult {
        let arguments = match call.args.len() {
            0 => json!({}),
            1 => match call.args.remove(0) {
                Value::Undefined => json!({}),
                object @ Value::Object(_) => object.to_json(),
                _ => return Err(refused("arguments", format!("{} takes one object", call.name))),
            },
            _ => return Err(refused("arguments", format!("{} takes one object", call.name))),
        };
        let id = self.calls.fetch_add(1, Ordering::Relaxed) + 1;
        let (sender, receiver) = oneshot::channel();
        self.waiting.lock().unwrap().insert(id, sender);
        self.send(&ToHost::Call { id, tool: call.name, arguments });
        let reply = receiver.await.map_err(|_| refused("stopped", "the host went away"))?;
        answer(reply, value_bytes)
    }

    fn explain(&self, error: &modebox::RunError) -> Failure {
        let stack = error.stack.as_deref().unwrap_or_default().trim();
        let kind = match error.kind {
            // One that does not parse has a place but no function around it, which the library takes for a throw.
            ErrorKind::Uncaught if error.name == "SyntaxError" && stack.starts_with(&format!("at {FILE}:")) => {
                Kind::Syntax
            }
            ErrorKind::Syntax => Kind::Syntax,
            ErrorKind::Timeout => Kind::Timeout,
            ErrorKind::CpuLimit | ErrorKind::CpuTimeout => Kind::Cpu,
            ErrorKind::MemoryLimit => Kind::Memory,
            ErrorKind::HostCallLimit => Kind::Calls,
            ErrorKind::Unserializable => Kind::Output,
            ErrorKind::Aborted => {
                return self.stopped.get().cloned().unwrap_or(Failure::new(Kind::Stopped, "the run was stopped"));
            }
            ErrorKind::Uncaught
            | ErrorKind::Deadlock
            | ErrorKind::StackOverflow
            | ErrorKind::InvalidContinuation
            | ErrorKind::Internal => Kind::Threw,
        };
        let mut message = cut(format!("{}: {}", error.name, error.message));
        if let Some(code) = &error.code {
            message += &format!(" ({})", cut(code.clone()));
        }
        for place in stack.lines().filter(|l| l.contains(FILE) && !l.contains("<eval>")).take(5) {
            message += &format!("\n    {}", place.trim());
        }
        Failure::new(kind, message)
    }
}

#[allow(clippy::result_large_err)] // The library picked the type.
fn answer(reply: Reply, value_bytes: usize) -> ToolResult {
    if let Some(error) = reply.error {
        return Err(refused(&cut(error.code), cut(error.message)));
    }
    let Some(ok) = reply.ok else { return Ok(Value::Null) };
    if ok.get().len() > value_bytes {
        return Err(refused("too_large", format!("the reply is over {value_bytes} bytes: ask for less")));
    }
    let value: Json = serde_json::from_str(ok.get()).map_err(|e| refused("unreadable", format!("bad reply: {e}")))?;
    Ok(value.into())
}

fn refused(code: &str, message: impl Into<String>) -> ToolError {
    ToolError::new(message).with_code(code)
}

fn read_message(input: &mut impl BufRead, line_bytes: usize) -> Result<FromHost, Failure> {
    let mut line = Vec::new();
    let read = input.by_ref().take(line_bytes as u64 + 1).read_until(b'\n', &mut line);
    if read.is_err() || line.is_empty() {
        return Err(Failure::new(Kind::Stopped, "the host went away"));
    }
    if line.len() > line_bytes {
        // Read to its end, or the host could be left writing to a closed pipe.
        let _ = input.skip_until(b'\n');
        return Err(Failure::new(Kind::TooLarge, format!("the host sent a line over {line_bytes} bytes")));
    }
    serde_json::from_slice(&line).map_err(|e| Failure::new(Kind::Stopped, format!("bad line from the host: {e}")))
}

fn cut(mut text: String) -> String {
    if text.len() > MESSAGE_BYTES {
        text.truncate(text.floor_char_boundary(MESSAGE_BYTES));
        text.push('…');
    }
    text
}

fn micros(time: Duration) -> u64 {
    time.as_micros() as u64
}
