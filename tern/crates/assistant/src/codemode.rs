//! Code Mode, host side. Opt-in: with it off there is no tool, no guidance
//! text, and no worker process.
//!
//! `code_run` sends one bounded JavaScript body to a fresh `tern-codemode`
//! worker process. Every operation the script calls comes back here and is
//! checked against the *script* grant (separate from direct tool grants), then
//! run through the same toolbox as a direct call. The host keeps its own record
//! of every child call; a script cannot hide a failed read. Stop closes
//! admission, tells the worker to cancel, and kills it if it does not exit.

use crate::Assistant;
use serde_json::{Value, json};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tern_model::{BoxFuture, ToolCall, ToolSpec};
use tern_turn::tools::{Tool, ToolCtx, ToolResult, Toolbox};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

pub const GUIDANCE: &str = "\nCode Mode is on. When a task needs filtering, joining, pagination, deduplication or counting across several reads, call code_run with a short JavaScript async function body that calls the listed operations (`await calendar.list({...})`) and returns only the small result needed. Do not name variables after an operation namespace. For a single lookup, call the tool directly.";

#[derive(Clone)]
pub struct Limits {
    pub timeout_ms: u64,
    pub cpu_ms: u64,
    pub memory_bytes: u64,
    pub max_calls: u64,
    pub max_value_bytes: u64,
    pub max_script_bytes: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            timeout_ms: 10_000,
            cpu_ms: 2_000,
            memory_bytes: 32 << 20,
            max_calls: 40,
            max_value_bytes: 64 << 10,
            max_script_bytes: 8_000,
        }
    }
}

pub struct CodeRun {
    tools: Toolbox,
    ops: Vec<String>,
    worker: Option<PathBuf>,
    cache: PathBuf,
    limits: Limits,
}

/// Script name for a tool: the first `_` becomes `.` (`calendar_list` -> `calendar.list`).
pub fn dotted(tool: &str) -> String {
    tool.replacen('_', ".", 1)
}

fn signature(s: &ToolSpec) -> String {
    let props = s.parameters["properties"]
        .as_object()
        .cloned()
        .unwrap_or_default();
    let req: Vec<&str> = s.parameters["required"]
        .as_array()
        .map(|r| r.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let args: Vec<String> = props
        .iter()
        .map(|(k, v)| {
            format!(
                "{k}{}: {}",
                if req.contains(&k.as_str()) { "" } else { "?" },
                v["type"].as_str().unwrap_or("any")
            )
        })
        .collect();
    format!(
        "{}({{{}}}) - {}",
        dotted(&s.name),
        args.join(", "),
        s.description
    )
}

pub fn find_worker() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("TERN_CODEMODE_WORKER") {
        return Some(PathBuf::from(p));
    }
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    [
        dir.join("tern-codemode"),
        dir.parent()?.join("tern-codemode"),
    ]
    .into_iter()
    .find(|c| c.exists())
}

pub fn install(a: &Assistant, tb: &mut Toolbox) {
    // The script grant: configured operations that exist, never protected ones,
    // never code_run itself.
    let ops: Vec<String> = a
        .cfg
        .features
        .code_ops
        .iter()
        .filter(|o| {
            tb.get(o).is_some() && !crate::PROTECTED.contains(&o.as_str()) && *o != "code_run"
        })
        .cloned()
        .collect();
    let cache = a.home.join("codemode-cache");
    tb.add(CodeRun {
        tools: tb.clone(),
        ops,
        worker: find_worker(),
        cache,
        limits: Limits::default(),
    });
}

impl CodeRun {
    pub fn standalone(
        tools: Toolbox,
        ops: Vec<String>,
        worker: Option<PathBuf>,
        cache: PathBuf,
        limits: Limits,
    ) -> Self {
        CodeRun {
            tools,
            ops,
            worker,
            cache,
            limits,
        }
    }
}

impl Tool for CodeRun {
    fn spec(&self) -> ToolSpec {
        let sigs: Vec<String> = self
            .ops
            .iter()
            .filter_map(|o| self.tools.get(o))
            .map(|t| format!("  {}", signature(&t.spec())))
            .collect();
        ToolSpec {
            name: "code_run".into(),
            description: format!(
                "Run a short JavaScript async function body in an isolated sandbox. Available operations:\n{}\nReturn a small JSON value. The host reports separately whether every read completed.",
                sigs.join("\n")
            ),
            parameters: json!({"type":"object","properties":{"script":{"type":"string","maxLength": self.limits.max_script_bytes}},"required":["script"],"additionalProperties":false}),
        }
    }

    fn call<'a>(&'a self, ctx: &'a ToolCtx, args: Value) -> BoxFuture<'a, ToolResult> {
        Box::pin(async move {
            let script = args["script"].as_str().unwrap_or_default();
            let r = self.run(ctx, script).await;
            if r["ok"] == true {
                Ok(r)
            } else {
                Err(r.to_string())
            }
        })
    }
}

impl CodeRun {
    /// Run a script; the returned JSON always carries the host's own account.
    pub async fn run(&self, ctx: &ToolCtx, script: &str) -> Value {
        let t0 = Instant::now();
        let fail = |kind: &str, msg: String| json!({"ok": false, "error": {"kind": kind, "message": msg}, "host": {"complete": false, "calls": [], "worker": "not started"}});
        if script.len() > self.limits.max_script_bytes {
            return fail(
                "TooLarge",
                format!(
                    "script is {} bytes; the limit is {}",
                    script.len(),
                    self.limits.max_script_bytes
                ),
            );
        }
        let Some(worker) = &self.worker else {
            return fail(
                "Unavailable",
                "the Code Mode worker (tern-codemode) is not installed; ordinary tools still work"
                    .into(),
            );
        };
        let _ = std::fs::create_dir_all(&self.cache);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&self.cache, std::fs::Permissions::from_mode(0o700));
        }
        let mut child = match tokio::process::Command::new(worker)
            .env_clear()
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
        {
            Ok(c) => c,
            Err(e) => return fail("Unavailable", format!("could not start the worker: {e}")),
        };
        let mut stdin = child.stdin.take().unwrap();
        let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
        let l = &self.limits;
        let ops: Vec<String> = self.ops.iter().map(|o| dotted(o)).collect();
        let start = json!({"type":"run","script":script,"ops":ops,"cache_dir":self.cache,
            "limits":{"timeout_ms":l.timeout_ms,"cpu_ms":l.cpu_ms,"memory_bytes":l.memory_bytes,"max_calls":l.max_calls,"max_value_bytes":l.max_value_bytes}});
        if stdin
            .write_all(format!("{start}\n").as_bytes())
            .await
            .is_err()
        {
            return fail(
                "Unavailable",
                "the worker exited before accepting the script".into(),
            );
        }
        let mut calls: Vec<Value> = vec![];
        let mut complete = true;
        let mut stopped = false;
        let mut deadline =
            tokio::time::Instant::now() + Duration::from_millis(l.timeout_ms + 3_000);
        let done: Option<Value> = loop {
            let line = tokio::select! {
                l = lines.next_line() => l,
                _ = ctx.cancel.cancelled(), if !stopped => {
                    stopped = true;
                    let _ = stdin.write_all(b"{\"type\":\"cancel\"}\n").await;
                    // Grace period, then the worker is killed (engine start is not interruptible).
                    deadline = deadline.min(tokio::time::Instant::now() + Duration::from_millis(250));
                    continue;
                }
                _ = tokio::time::sleep_until(deadline) => break None,
            };
            let Ok(Some(line)) = line else { break None };
            let Ok(msg) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            match msg["type"].as_str() {
                Some("call") => {
                    let id = msg["id"].clone();
                    let op = msg["op"].as_str().unwrap_or("").to_string();
                    let tool = self.ops.iter().find(|o| dotted(o) == op).cloned();
                    let ct = Instant::now();
                    let reply = if stopped || ctx.cancel.is_cancelled() {
                        // Admission is closed after Stop.
                        calls.push(json!({"op": op, "status": "refused_after_stop"}));
                        complete = false;
                        json!({"type":"result","id":id,"ok":false,"error":"stopped","name":"Stopped"})
                    } else if let Some(t) = tool {
                        let r = self
                            .tools
                            .dispatch_within(
                                ctx,
                                &ToolCall {
                                    id: format!("script-{id}"),
                                    name: t.clone(),
                                    arguments: msg["args"].clone(),
                                },
                                self.limits.max_value_bytes as usize,
                            )
                            .await;
                        let status = if r.is_error { "failed" } else { "ok" };
                        if r.is_error || r.truncated {
                            complete = false;
                        }
                        calls.push(json!({"op": op, "status": status, "ms": ct.elapsed().as_millis() as u64, "bytes": r.content.len(), "truncated": r.truncated}));
                        if r.is_error {
                            json!({"type":"result","id":id,"ok":false,"error":r.content,"name":"OperationFailed"})
                        } else {
                            let v = serde_json::from_str::<Value>(&r.content)
                                .unwrap_or(Value::String(r.content));
                            json!({"type":"result","id":id,"ok":true,"value":v})
                        }
                    } else {
                        calls.push(json!({"op": op, "status": "denied"}));
                        json!({"type":"result","id":id,"ok":false,"error":format!("{op} is not permitted in scripts"),"name":"PermissionDenied"})
                    };
                    if stdin
                        .write_all(format!("{reply}\n").as_bytes())
                        .await
                        .is_err()
                    {
                        break None;
                    }
                }
                Some("done") => break Some(msg),
                _ => {}
            }
        };
        drop(stdin);
        // Worker exit is tracked separately from returning a result.
        let exit = match tokio::time::timeout(Duration::from_millis(500), child.wait()).await {
            Ok(Ok(s)) => format!(
                "exited ({})",
                s.code().map_or("signal".into(), |c| c.to_string())
            ),
            _ => {
                let _ = child.kill().await;
                "killed by host".to_string()
            }
        };
        let denied = calls.iter().filter(|c| c["status"] == "denied").count();
        let host = json!({"complete": complete && done.as_ref().is_some_and(|d| d["ok"] == true), "stopped": stopped, "calls": calls, "denied": denied,
            "worker": exit, "wall_ms": t0.elapsed().as_millis() as u64, "stats": done.as_ref().map(|d| d["stats"].clone()).unwrap_or(Value::Null)});
        match done {
            Some(d) if d["ok"] == true => {
                let v = d["value"].clone();
                let s = v.to_string();
                if s.len() > l.max_value_bytes as usize {
                    return json!({"ok": false, "error": {"kind": "OutputTooLarge", "message": format!("result was {} bytes", s.len())}, "host": host});
                }
                json!({"ok": true, "result": v, "host": host})
            }
            Some(d) => json!({"ok": false, "error": d["error"], "host": host}),
            None if stopped => {
                json!({"ok": false, "error": {"kind": "Stopped", "message": "stopped by the user; not replayed"}, "host": host})
            }
            None => {
                json!({"ok": false, "error": {"kind": "WorkerLost", "message": "the worker exited or timed out without a result"}, "host": host})
            }
        }
    }
}

/// Used by tests and the lab: a toolbox with only the given ops wrapped in `Arc`.
pub fn shared(tb: Toolbox) -> Arc<Toolbox> {
    Arc::new(tb)
}
