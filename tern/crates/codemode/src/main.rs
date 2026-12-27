//! `tern-codemode`: a one-shot worker process.
//!
//! Protocol (JSON lines). Host -> worker, first line:
//!   {"type":"run","script":"...","ops":["calendar.list",...],"limits":{...},"cache_dir":"..."}
//! Worker -> host, for every operation the script calls:
//!   {"type":"call","id":N,"op":"calendar.list","args":{...}}
//! Host -> worker: {"type":"result","id":N,"ok":true,"value":...}
//!              or {"type":"result","id":N,"ok":false,"error":"...","name":"PermissionDenied"}
//! Host -> worker at any time: {"type":"cancel"}
//! Worker -> host, last line: {"type":"done","ok":bool,"value":...,"error":{...},"stats":{...}}
//!
//! The guest has no files, environment, network, imports, shell or clock
//! beyond what modebox-core provides (UTC Date). Only the named operations
//! exist, and each one is decided by the host.

use modebox_core::{
    Call, Cancel, Engine, EngineConfig, Limits, Mode, Outcome, RunOptions, ToolError, Toolbox,
    Value,
};
use serde_json::{Value as Json, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot};

fn peak_rss_kb() -> u64 {
    std::fs::read_to_string("/proc/self/status")
        .unwrap_or_default()
        .lines()
        .find(|l| l.starts_with("VmHWM"))
        .and_then(|l| l.split_whitespace().nth(1).and_then(|v| v.parse().ok()))
        .unwrap_or(0)
}

type Pending = Arc<Mutex<HashMap<u64, oneshot::Sender<Json>>>>;

#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() {
    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Json>();
    let writer = tokio::spawn(async move {
        let mut stdout = tokio::io::stdout();
        while let Some(v) = out_rx.recv().await {
            let mut s = v.to_string();
            s.push('\n');
            if stdout.write_all(s.as_bytes()).await.is_err() {
                break;
            }
            let _ = stdout.flush().await;
        }
    });
    let first = match lines.next_line().await {
        Ok(Some(l)) => l,
        _ => return,
    };
    let req: Json = match serde_json::from_str(&first) {
        Ok(v) => v,
        Err(e) => {
            let _ = out_tx.send(json!({"type":"done","ok":false,"error":{"kind":"Protocol","message":e.to_string()}}));
            drop(out_tx);
            let _ = writer.await;
            return;
        }
    };
    let pending: Pending = Arc::default();
    let cancel = Cancel::new();
    // Reader: results and cancellation.
    {
        let pending = pending.clone();
        let cancel = cancel.clone();
        tokio::spawn(async move {
            while let Ok(Some(l)) = lines.next_line().await {
                let Ok(v) = serde_json::from_str::<Json>(&l) else {
                    continue;
                };
                match v["type"].as_str() {
                    Some("cancel") => cancel.cancel(),
                    Some("result") => {
                        if let Some(id) = v["id"].as_u64()
                            && let Some(tx) = pending.lock().unwrap().remove(&id)
                        {
                            let _ = tx.send(v);
                        }
                    }
                    _ => {}
                }
            }
            // Host went away: stop.
            cancel.cancel();
        });
    }
    let next = Arc::new(AtomicU64::new(1));
    let mut tools = Toolbox::new();
    for op in req["ops"].as_array().cloned().unwrap_or_default() {
        let Some(op) = op.as_str().map(String::from) else {
            continue;
        };
        let (pending, next, out) = (pending.clone(), next.clone(), out_tx.clone());
        let name = op.clone();
        tools.func(&op, move |call: Call| {
            let (pending, next, out, name) =
                (pending.clone(), next.clone(), out.clone(), name.clone());
            async move {
                let id = next.fetch_add(1, Ordering::SeqCst);
                let (tx, rx) = oneshot::channel();
                pending.lock().unwrap().insert(id, tx);
                let _ = out
                    .send(json!({"type":"call","id":id,"op":name,"args":call.input().to_json()}));
                match rx.await {
                    Ok(v) if v["ok"] == true => Ok(Value::from(v["value"].clone())),
                    Ok(v) => Err(ToolError::new(v["error"].as_str().unwrap_or("failed"))
                        .with_name(v["name"].as_str().unwrap_or("Error"))),
                    Err(_) => Err(ToolError::new("host did not answer").with_name("HostGone")),
                }
            }
        });
    }
    let l = &req["limits"];
    let ms = |k: &str, d: u64| Duration::from_millis(l[k].as_u64().unwrap_or(d));
    let limits = Limits {
        timeout: ms("timeout_ms", 5000),
        cpu_time: Some(ms("cpu_ms", 1000)),
        memory_bytes: l["memory_bytes"].as_u64().unwrap_or(32 << 20) as usize,
        max_host_calls: l["max_calls"].as_u64().unwrap_or(50) as u32,
        max_value_bytes: l["max_value_bytes"].as_u64().unwrap_or(64 << 10) as usize,
        max_log_bytes: 4096,
        ..Limits::default()
    };
    let cfg = EngineConfig {
        cache_dir: req["cache_dir"].as_str().map(Into::into),
        max_instances: 2,
        secret: Some(b"tern-codemode-continuations-disabled".to_vec()),
        ..EngineConfig::default()
    };
    let t = std::time::Instant::now();
    let engine = match Engine::with_config(cfg) {
        Ok(e) => e,
        Err(e) => {
            let _ = out_tx.send(json!({"type":"done","ok":false,"error":{"kind":"EngineStart","message":e.to_string()}}));
            drop(out_tx);
            let _ = writer.await;
            return;
        }
    };
    let engine_ms = t.elapsed().as_secs_f64() * 1000.0;
    let script = req["script"].as_str().unwrap_or("");
    let opts = RunOptions {
        limits,
        mode: Mode::Function,
        typescript: false,
        cancel: Some(cancel),
        ..RunOptions::default()
    };
    let r = engine.run(script, &tools, opts).await;
    let stats = json!({"engine_start_ms": engine_ms, "wall_ms": r.stats.wall.as_secs_f64()*1000.0, "guest_ms": r.stats.guest.as_secs_f64()*1000.0, "host_calls": r.stats.host_calls, "memory_bytes": r.stats.memory_bytes, "peak_rss_kb": peak_rss_kb()});
    let done = match r.outcome {
        Outcome::Completed(v) => json!({"type":"done","ok":true,"value":v.to_json(),"stats":stats}),
        Outcome::Failed(e) => {
            json!({"type":"done","ok":false,"error":{"kind":format!("{:?}", e.kind),"name":e.name,"message":e.message.chars().take(300).collect::<String>()},"stats":stats})
        }
        Outcome::Suspended(_) => {
            json!({"type":"done","ok":false,"error":{"kind":"Suspended","message":"suspension is not supported"},"stats":stats})
        }
    };
    let _ = out_tx.send(done);
    drop(out_tx);
    drop(tools);
    let _ = writer.await;
    // Exit now: the stdin reader would otherwise keep the runtime alive.
    std::process::exit(0);
}
