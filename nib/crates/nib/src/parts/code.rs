use std::{
    path::{Path, PathBuf},
    process::Stdio,
    sync::Arc,
    time::{Duration, Instant},
};

use nib_turn::{Effect, Output, Tool, ToolError, ToolResult};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    task::JoinSet,
};
use tokio_util::sync::CancellationToken;

use super::{spec, text};
use crate::part::{Desk, Part};

/// Code Mode. The model writes a short program that calls permitted tools and
/// returns only what matters. The program runs in a separate helper with no
/// files, network or credentials. Every call it makes comes back here.
pub struct Code;

/// Where the helper is, if it is installed.
fn helper(home: &Path) -> Option<PathBuf> {
    let name = if cfg!(windows) { "nib-code.exe" } else { "nib-code" };
    let beside = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join(name)));
    let set = std::env::var_os("NIB_CODE").map(PathBuf::from);
    set.into_iter().chain(beside).chain([home.join("bin").join(name)]).find(|p| p.is_file())
}

/// Where the helper keeps its compiled engine. It is native code, so only the
/// owner may write there. Without it each program starts about a second later.
fn code_cache(home: &Path) -> PathBuf {
    let dir = home.join("cache").join("code");
    let _ = crate::store::private_dir(&home.join("cache")).and_then(|()| crate::store::private_dir(&dir));
    dir
}

const START_SECONDS: u64 = 60;

/// Limits on one program, all enforced outside the program.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct ScriptLimits {
    pub wall_ms: u64,
    pub cpu_ms: u64,
    pub memory_bytes: u64,
    pub calls: u64,
    pub concurrency: u64,
    pub value_bytes: usize,
    pub log_bytes: usize,
    pub result_bytes: usize,
    pub script_bytes: usize,
}

impl Default for ScriptLimits {
    fn default() -> Self {
        Self {
            wall_ms: 30_000,
            cpu_ms: 2_000,
            memory_bytes: 64 << 20,
            calls: 100,
            concurrency: 8,
            value_bytes: 1 << 20,
            log_bytes: 4 << 10,
            result_bytes: 16 << 10,
            script_bytes: 16 << 10,
        }
    }
}

/// What the helper reported, and how long it took.
#[derive(Clone, Debug, Default)]
pub struct CodeResult {
    pub result: Value,
    /// `(kind, message)` when the program did not finish.
    pub error: Option<(String, String)>,
    pub logs: Vec<String>,
    pub truncated: bool,
    /// Calls that had no answer when the program ended.
    pub unfinished: u64,
    pub stats: Value,
    pub start_ms: u64,
    pub total_ms: u64,
}

/// The program that runs scripts, and where it keeps its compiled engine.
#[derive(Clone, Debug)]
pub struct Helper {
    pub program: PathBuf,
    pub cache: PathBuf,
}

impl Helper {
    /// The one installed for this data, if there is one.
    pub fn find(home: &Path) -> Option<Self> {
        Some(Self { program: helper(home)?, cache: code_cache(home) })
    }
}

/// Run one program in a fresh helper process. `call` handles each operation.
/// The helper is ended before this returns, whatever happened.
pub async fn run_script<F, Fut>(
    helper: &Helper,
    script: &str,
    names: &[String],
    now: i64,
    limits: &ScriptLimits,
    stop: CancellationToken,
    call: F,
) -> Result<CodeResult, String>
where
    F: Fn(String, Value) -> Fut,
    Fut: Future<Output = ToolResult> + Send + 'static,
{
    let began = Instant::now();
    if script.len() > limits.script_bytes {
        return Err(format!("the program is longer than {} bytes", limits.script_bytes));
    }
    let mut child = tokio::process::Command::new(&helper.program)
        .arg("--cache")
        .arg(&helper.cache)
        .env_clear()
        .current_dir("/")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("the Code Mode helper did not start: {e}"))?;
    let mut stdin = child.stdin.take().ok_or("no stdin")?;
    // A line can hold one value plus its envelope and escapes.
    let line_limit = limits.value_bytes.max(limits.result_bytes) * 2 + 65_536;
    let mut lines = BufReader::new(child.stdout.take().ok_or("no stdout")?);
    let run = json!({ "script": script, "tools": names, "now_ms": now * 1000, "limits": limits });
    let first = format!("{}\n", json!({ "run": run }));
    let send = |e: std::io::Error| format!("the Code Mode helper stopped listening: {e}");
    stdin.write_all(first.as_bytes()).await.map_err(send)?;

    let mut out = CodeResult::default();
    let mut pending: JoinSet<(u64, ToolResult)> = JoinSet::new();
    // The helper enforces the same limit. This one does not depend on it. It
    // starts when the program does, because a first start compiles the engine.
    let deadline = tokio::time::sleep(Duration::from_secs(START_SECONDS));
    tokio::pin!(deadline);
    let (mut made, mut answered, mut line) = (0u64, 0u64, Vec::new());
    let ended = loop {
        tokio::select! {
            biased;
            () = stop.cancelled() => break Some(("stopped", "you stopped it".to_string())),
            () = &mut deadline => break Some(("timeout", "the helper did not finish in time".to_string())),
            Some(done) = pending.join_next(), if !pending.is_empty() => {
                let Ok((id, result)) = done else { continue };
                answered += 1;
                let reply = match result {
                    Ok(output) => {
                        // An incomplete read is an error to the program, so
                        // that ignoring it takes a deliberate catch.
                        if output.complete { json!({ "id": id, "ok": output.data }) } else {
                            json!({ "id": id, "error": { "code": "incomplete", "message": "this read was incomplete" } })
                        }
                    }
                    Err(e) => json!({ "id": id, "error": { "code": code(&e), "message": e.to_string() } }),
                };
                let mut reply = format!("{}\n", json!({ "reply": reply }));
                if reply.len() > limits.value_bytes {
                    let error = json!({ "code": "too_large", "message": "the result was too large for a program" });
                    reply = format!("{}\n", json!({ "reply": { "id": id, "error": error } }));
                }
                if let Err(e) = stdin.write_all(reply.as_bytes()).await {
                    break Some(("helper", send(e)));
                }
            }
            read = read_line(&mut lines, &mut line, line_limit) => {
                let message: Value = match read {
                    Ok(true) => serde_json::from_slice(&line).unwrap_or(Value::Null),
                    Ok(false) => break Some(("helper", "the helper ended without a result".to_string())),
                    Err(e) => break Some(("helper", e)),
                };
                line.clear();
                if message.get("ready").is_some() {
                    out.start_ms = began.elapsed().as_millis() as u64;
                    let limit = Duration::from_millis(limits.wall_ms + 3_000);
                    deadline.as_mut().reset(tokio::time::Instant::now() + limit);
                } else if let Some(c) = message.get("call") {
                    made += 1;
                    let (Some(id), Some(tool)) = (c["id"].as_u64(), c["tool"].as_str()) else {
                        break Some(("helper", "the helper sent a malformed call".to_string()));
                    };
                    if made > limits.calls {
                        break Some(("calls", format!("it made more than {} calls", limits.calls)));
                    }
                    let work = call(tool.to_string(), c["arguments"].clone());
                    pending.spawn(async move { (id, work.await) });
                } else if let Some(done) = message.get("done") {
                    out.result = done["result"].clone();
                    out.logs = done["logs"].as_array().into_iter().flatten().filter_map(|l| l.as_str().map(str::to_string)).collect();
                    out.truncated = done["truncated"].as_bool().unwrap_or(false);
                    // The host's own count, or the helper's if that is higher.
                    out.unfinished = done["unfinished"].as_u64().unwrap_or(0).max(made - answered);
                    out.stats = done["stats"].clone();
                    let error = &done["error"];
                    break error.is_object().then(|| ("", String::new())).map(|_| {
                        (kind_of(error["kind"].as_str().unwrap_or("failed")), error["message"].as_str().unwrap_or("").to_string())
                    });
                } else {
                    break Some(("helper", "the helper sent something unexpected".to_string()));
                }
            }
        }
    };
    // Late answers have nowhere to go. Their own records stay.
    pending.abort_all();
    drop(stdin);
    if tokio::time::timeout(Duration::from_millis(100), child.wait()).await.is_err() {
        let _ = child.kill().await;
    }
    if let Some((kind, message)) = ended {
        out.result = Value::Null;
        out.error = Some((kind.to_string(), message));
    } else if out.result.to_string().len() > limits.result_bytes {
        out.result = Value::Null;
        out.error = Some(("output".into(), format!("the result is larger than {} bytes", limits.result_bytes)));
    }
    out.total_ms = began.elapsed().as_millis() as u64;
    Ok(out)
}

fn kind_of(kind: &str) -> &'static str {
    const KINDS: &[&str] = &["threw", "syntax", "timeout", "cpu", "memory", "calls", "stopped", "output", "too_large"];
    KINDS.iter().find(|k| **k == kind).copied().unwrap_or("failed")
}

fn code(e: &ToolError) -> &'static str {
    match e {
        ToolError::Unknown(_) => "unknown",
        ToolError::Arguments(_) => "arguments",
        ToolError::Denied(_) => "denied",
        ToolError::Stopped => "stopped",
        ToolError::Failed(_) => "failed",
        ToolError::Uncertain(_) => "uncertain",
    }
}

/// Read one line of bounded length. False at the end of the stream. Safe to
/// cancel, because what was read stays in `line`.
async fn read_line(
    from: &mut (impl AsyncBufReadExt + Unpin),
    line: &mut Vec<u8>,
    limit: usize,
) -> Result<bool, String> {
    loop {
        let buffer = from.fill_buf().await.map_err(|e| e.to_string())?;
        if buffer.is_empty() {
            return Ok(false);
        }
        let end = buffer.iter().position(|b| *b == b'\n');
        let take = end.map_or(buffer.len(), |i| i + 1);
        if line.len() + take > limit {
            return Err("the helper sent more than it may".into());
        }
        line.extend_from_slice(&buffer[..take]);
        from.consume(take);
        if end.is_some() {
            return Ok(true);
        }
    }
}

/// `calendar_page(a: { page: number }): Promise<{...}>  // what it does`
fn signature(spec: &nib_model::ToolSpec, returns: Option<&str>) -> String {
    let required: Vec<&str> =
        spec.parameters["required"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    let fields: Vec<String> = spec.parameters["properties"]
        .as_object()
        .into_iter()
        .flatten()
        .map(|(name, schema)| {
            let optional = if required.contains(&name.as_str()) { "" } else { "?" };
            format!("{name}{optional}: {}", ts_type(schema))
        })
        .collect();
    let arguments = if fields.is_empty() { String::new() } else { format!("a: {{ {} }}", fields.join(", ")) };
    format!("{}({arguments}): Promise<{}>  // {}", spec.name, returns.unwrap_or("any"), spec.description)
}

fn ts_type(schema: &Value) -> String {
    if let Some(options) = schema["enum"].as_array() {
        return options.iter().map(Value::to_string).collect::<Vec<_>>().join(" | ");
    }
    match schema["type"].as_str() {
        Some("integer" | "number") => "number".into(),
        Some("array") => format!("{}[]", ts_type(&schema["items"])),
        Some(t @ ("string" | "boolean")) => t.into(),
        _ => "any".into(),
    }
}

impl Part for Code {
    fn name(&self) -> &str {
        "code"
    }
    fn about(&self) -> &str {
        "lets the model write short programs over tools you grant to scripts, in a separate sandbox"
    }
    fn tools(&self, desk: &Arc<Desk>) -> Vec<Arc<dyn Tool>> {
        struct RunCode(Arc<Desk>);
        // Built when the model input is, because only then is it known which
        // tools this turn has and which of them scripts may call.
        #[async_trait::async_trait]
        impl Tool for RunCode {
            fn spec(&self) -> nib_model::ToolSpec {
                let signatures: Vec<String> =
                    self.0.script_tools().iter().map(|(s, returns)| signature(s, returns.as_deref())).collect();
                let description = format!(
                    "Run a short JavaScript program and get back only what it returns. Use it to filter, join, count \
                     or page through many results. For a single lookup call the tool directly. Write the body of an \
                     async function and end with `return`. Return only what the answer needs. Failed calls throw. \
                     There is no network, file, module or timer access. Available functions:\n{}",
                    if signatures.is_empty() { "(none)".into() } else { signatures.join("\n") }
                );
                spec("run_code", &description, &[("code", json!({ "type": "string" }))])
            }
            fn effect(&self) -> Effect {
                Effect::Read
            }
            fn starts_calls(&self) -> bool {
                true
            }
            async fn call(&self, arguments: Value) -> ToolResult {
                execute(&self.0, text(&arguments, "code")).await
            }
        }
        vec![Arc::new(RunCode(desk.clone()))]
    }
}

async fn execute(desk: &Arc<Desk>, script: &str) -> ToolResult {
    let helper = Helper::find(&desk.config.home).ok_or_else(|| {
        ToolError::Failed("the Code Mode helper (nib-code) is not installed, so use the tools directly".into())
    })?;
    let limits: ScriptLimits = match desk.config.local.extra.get("code") {
        Some(set) => {
            set.clone().try_into().map_err(|e| ToolError::Failed(format!("[extra.code] in local.toml: {e}")))?
        }
        None => ScriptLimits::default(),
    };
    let names: Vec<String> = desk.script_tools().into_iter().map(|(s, _)| s.name).collect();
    let parent = desk.current_call();
    // The host keeps its own account. The program cannot edit it.
    let account: Arc<std::sync::Mutex<Vec<(String, String)>>> = Arc::default();
    let made = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let call = |tool: String, arguments: Value| {
        let (desk, account, made) = (desk.clone(), account.clone(), made.clone());
        async move {
            made.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let result = desk.call_from_script(parent, &tool, arguments).await;
            let trouble = match &result {
                Ok(out) if out.complete => None,
                Ok(_) => Some("incomplete".to_string()),
                Err(e) => Some(e.to_string()),
            };
            if let Some(trouble) = trouble {
                account.lock().unwrap_or_else(std::sync::PoisonError::into_inner).push((tool, trouble));
            }
            result
        }
    };
    let done = run_script(&helper, script, &names, desk.store.now(), &limits, desk.stop.clone(), call)
        .await
        .map_err(ToolError::Failed)?;
    let trouble = account.lock().unwrap_or_else(std::sync::PoisonError::into_inner).clone();
    let calls = made.load(std::sync::atomic::Ordering::Relaxed);
    let mut listed: Vec<String> = trouble.iter().map(|(tool, why)| format!("{tool}: {why}")).collect();
    listed.dedup();
    listed.truncate(5);
    if let Some((kind, message)) = done.error {
        if kind == "stopped" {
            return Err(ToolError::Stopped);
        }
        let also = if listed.is_empty() { String::new() } else { format!(" Failed calls: {}", listed.join("; ")) };
        return Err(ToolError::Failed(format!("the program ended early ({kind}): {message}.{also}")));
    }
    let data = json!({
        "result": done.result, "calls": calls, "failed_calls": trouble.len(),
        "unanswered_calls": done.unfinished, "ms": done.total_ms,
    });
    let mut view = done.result.to_string();
    if done.unfinished > 0 {
        view = format!(
            "The program ended without waiting for {} of its calls, so this may be incomplete. Result: {view}",
            done.unfinished
        );
    }
    if !trouble.is_empty() {
        view = format!("{} of {calls} calls failed ({}). Result: {view}", trouble.len(), listed.join("; "));
    }
    let out = Output::data(data).view(view);
    Ok(if trouble.is_empty() && done.unfinished == 0 { out } else { out.partial() })
}
