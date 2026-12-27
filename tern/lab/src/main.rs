//! `tern-lab`: experiments that consume tern from outside.
//!
//!   tern-lab context [CASES.json...]   compare context strategies offline
//!   tern-lab codemode                  compare direct calls, Code Mode and an aggregate tool
//!
//! Every version of every case runs in its own temporary data folder, through
//! the same library code the `tern` binary uses. The live installation is never
//! read or written. Offline runs use the deterministic reader, so they measure
//! what evidence reached the model, not how a real model would answer.

use serde::Deserialize;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;
use tern::config::{Config, OffsetClock};
use tern::{Builder, Collect, OWNER};
use tern_model::offline::{Reader, Scripted};
use tern_model::{Cancel, Message, Provider};
use tern_turn::context::{self, ContextInput, ContextPlan, ContextStrategy, Evidence, SourceView};

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..")
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("context") => context_cmd(&args[1..]).await,
        Some("codemode") => codemode_cmd().await,
        Some("bench") => bench_cmd().await,
        _ => eprintln!("usage: tern-lab context [CASES.json...] | codemode | bench"),
    }
}

// ------------------------------------------------------------------ context

#[derive(Deserialize, Clone)]
struct Case {
    id: String,
    tests: String,
    now: String,
    history: Value,
    question: String,
    #[serde(default)]
    expect_any: Vec<String>,
    #[serde(default)]
    expect_none: Vec<String>,
    #[serde(default)]
    expect_gap: bool,
    #[serde(default)]
    identity: Option<String>,
}

/// A strategy under a different name (for parameter variants).
struct Named(&'static str, Arc<dyn ContextStrategy>);
impl ContextStrategy for Named {
    fn name(&self) -> &str {
        self.0
    }
    fn build(&self, v: &dyn SourceView, i: &ContextInput) -> Result<ContextPlan, String> {
        self.1.build(v, i)
    }
}

/// Cheap alternative: search the topic and put the newest passage first.
struct NewestFirst;
impl ContextStrategy for NewestFirst {
    fn name(&self) -> &str {
        "newest-first"
    }
    fn build(&self, view: &dyn SourceView, input: &ContextInput) -> Result<ContextPlan, String> {
        let mut terms = context::words(&input.request);
        terms.push(input.weekday.to_lowercase());
        let mut found = view.search(&terms, 30);
        found.retain(|p| p.role != Some(tern_model::Role::Assistant));
        found.sort_by(|a, b| b.date.cmp(&a.date));
        let mut plan = ContextPlan::default();
        let mut system = format!(
            "{}\n\nToday is {}, {}.",
            input.instructions, input.weekday, input.today
        );
        if !found.is_empty() {
            system.push_str("\nRelevant passages, newest first:");
        }
        for p in &found {
            system.push_str(&format!("\n- [{}] {}", p.id, p.text));
            plan.evidence.push(Evidence {
                id: p.id.clone(),
                why: "newest match".into(),
            });
        }
        let recent = view.recent(4);
        plan.messages = context::to_messages(&recent);
        plan.messages.push(Message::user(&input.request));
        plan.system = system;
        Ok(plan)
    }
}

fn candidates() -> Vec<Arc<dyn ContextStrategy>> {
    vec![
        Arc::new(context::Standard::default()),
        Arc::new(Named(
            "standard-wide",
            Arc::new(context::Standard {
                window: 40,
                ..Default::default()
            }),
        )),
        Arc::new(NewestFirst),
        // The dated edition as first run on the held-out set, before any change.
        Arc::new(Named(
            "dated-r1",
            Arc::new(tern_dated::Dated {
                ordinals: false,
                standing_changes: false,
                ..Default::default()
            }),
        )),
        Arc::new(tern_dated::Dated::default()),
    ]
}

fn history_lines(h: &Value) -> Vec<Value> {
    let fixture = |name: &str| -> Vec<Value> {
        std::fs::read_to_string(root().join("fixtures").join(format!("{name}.jsonl")))
            .unwrap()
            .lines()
            .filter(|l| !l.starts_with("//") && !l.trim().is_empty())
            .map(|l| serde_json::from_str(l).unwrap())
            .collect()
    };
    match h {
        Value::String(s) if s == "rehearsal" => fixture("rehearsal"),
        Value::String(s) if s == "rehearsal+cancel" => {
            let mut v = fixture("rehearsal");
            v.push(json!({"date":"2031-04-02","role":"user","text":"Cancel the April 3 change, we're back at North Hall that day after all."}));
            v.push(json!({"date":"2031-04-02","role":"assistant","text":"Okay."}));
            v
        }
        Value::Array(a) => a.clone(),
        _ => panic!("bad history"),
    }
}

struct RunResult {
    pass: bool,
    answer: String,
    tokens: usize,
    passages_read: usize,
    summaries: usize,
    evidence: Vec<String>,
}

async fn run_case(strategy: &str, c: &Case) -> RunResult {
    let dir = tempfile::tempdir().unwrap();
    let mut cfg = Config::default();
    cfg.assistant.timezone = "America/New_York".into();
    let now: jiff::Zoned = c.now.parse().expect("now");
    let mut b = Builder::with_config(dir.path(), cfg)
        .provider(Arc::new(Reader::new()))
        .clock(Arc::new(OffsetClock::new(now.timestamp())));
    for s in candidates() {
        b = b.context(s);
    }
    let a = b.select_context(strategy).build().unwrap();
    let identity = c.identity.clone().unwrap_or(OWNER.into());
    {
        let s = a.store.lock().unwrap();
        let conv = s.new_conversation(OWNER, 0).unwrap();
        for (i, l) in history_lines(&c.history).iter().enumerate() {
            let date = l["date"].as_str().unwrap();
            let at = date
                .parse::<jiff::civil::Date>()
                .unwrap()
                .to_datetime(jiff::civil::Time::constant(12, 0, 0, 0))
                .to_zoned(a.cfg.tz())
                .unwrap()
                .timestamp()
                .as_second()
                + i as i64;
            if let Some(n) = l["note"].as_str() {
                s.add_note(OWNER, n, "fixture", date, at).unwrap();
            } else {
                let t = l["text"].as_str().unwrap_or("");
                let m = if l["role"] == "assistant" {
                    Message::assistant(t)
                } else {
                    Message::user(t)
                };
                s.append(conv, &m, date, at).unwrap();
            }
        }
    }
    let mut session = a.session(&identity, false).unwrap();
    let mut ui = Collect::default();
    let r = a
        .turn(&mut session, &c.question, &mut ui, Cancel::new())
        .await;
    let answer = ui.text.clone();
    let low = answer.to_lowercase();
    let gap = low.contains("don't have") || low.contains("nothing");
    let any =
        c.expect_any.is_empty() || c.expect_any.iter().any(|x| low.contains(&x.to_lowercase()));
    let none = !c
        .expect_none
        .iter()
        .any(|x| low.contains(&x.to_lowercase()));
    let pass = any && none && (!c.expect_gap || gap);
    let turns = a.store.lock().unwrap().last_turns(&identity, 1).unwrap();
    let t = &turns[0];
    let req: Vec<tern_model::Request> =
        serde_json::from_value(t["request"].clone()).unwrap_or_default();
    RunResult {
        pass,
        answer,
        tokens: req.iter().map(|r| r.estimated_tokens()).sum(),
        passages_read: t["plan"]["passages_read"].as_u64().unwrap_or(0) as usize,
        summaries: t["plan"]["summaries_made"].as_u64().unwrap_or(0) as usize,
        evidence: r.evidence.iter().map(|e| e.id.clone()).collect(),
    }
}

async fn context_cmd(files: &[String]) {
    let files: Vec<PathBuf> = if files.is_empty() {
        vec![
            root().join("lab/cases/training.json"),
            root().join("lab/cases/fresh.json"),
        ]
    } else {
        files.iter().map(PathBuf::from).collect()
    };
    let names: Vec<String> = candidates().iter().map(|c| c.name().to_string()).collect();
    let mut report = String::from("# Context strategy comparison (offline)\n\n");
    report.push_str("Same library, same deterministic offline reader, a fresh data folder per run. A pass means the evidence the strategy chose led the reader to the expected answer. It says nothing yet about a real model.\n\n");
    let mut totals: Vec<(usize, usize, usize)> = vec![(0, 0, 0); names.len()];
    let mut out_json = vec![];
    for f in &files {
        let Ok(text) = std::fs::read_to_string(f) else {
            report.push_str(&format!("(missing {})\n", f.display()));
            continue;
        };
        let cases: Vec<Case> =
            serde_json::from_str(&text).unwrap_or_else(|e| panic!("{}: {e}", f.display()));
        report.push_str(&format!(
            "## {} ({} cases)\n\n| case | tests | {} |\n|---|---|{}\n",
            f.file_name().unwrap().to_string_lossy(),
            cases.len(),
            names.join(" | "),
            "---|".repeat(names.len())
        ));
        let mut set_pass = vec![0; names.len()];
        for c in &cases {
            let mut cells = vec![];
            for (i, n) in names.iter().enumerate() {
                let r = run_case(n, c).await;
                if r.pass {
                    set_pass[i] += 1;
                    totals[i].0 += 1;
                }
                totals[i].1 += r.tokens;
                totals[i].2 += 1;
                cells.push(format!(
                    "{} ~{}t",
                    if r.pass { "pass" } else { "FAIL" },
                    r.tokens
                ));
                out_json.push(json!({"set": f.file_name().unwrap().to_string_lossy(), "case": c.id, "strategy": n, "pass": r.pass, "answer": r.answer, "est_tokens": r.tokens, "passages_read": r.passages_read, "summaries": r.summaries, "evidence": r.evidence}));
            }
            report.push_str(&format!(
                "| {} | {} | {} |\n",
                c.id,
                c.tests,
                cells.join(" | ")
            ));
        }
        report.push_str(&format!(
            "| **passed** | | {} |\n\n",
            set_pass
                .iter()
                .map(|p| format!("**{p}/{}**", cases.len()))
                .collect::<Vec<_>>()
                .join(" | ")
        ));
    }
    report.push_str(
        "## Totals\n\n| strategy | passed | mean est. tokens per request |\n|---|---|---|\n",
    );
    for (i, n) in names.iter().enumerate() {
        let (p, t, k) = totals[i];
        report.push_str(&format!(
            "| {n} | {p}/{k} | {} |\n",
            t.checked_div(k).unwrap_or(0)
        ));
    }
    print!("{report}");
    let _ = std::fs::write(root().join("lab/results/context.md"), &report);
    let _ = std::fs::write(
        root().join("lab/results/context.json"),
        serde_json::to_string_pretty(&out_json).unwrap(),
    );
    eprintln!("\nwrote lab/results/context.md and context.json");
}

// ------------------------------------------------------------------ code mode

const NAMES: &[&str] = &[
    "Priya",
    "Marco",
    "Sam",
    "Ola",
    "Jun",
    "example.org",
    "Dentist",
    "Gym",
    "flat",
    "drinks",
    "Video call",
];

fn disclosures(reqs: &[tern_model::Request]) -> usize {
    let s = serde_json::to_string(reqs).unwrap();
    NAMES.iter().filter(|n| s.contains(*n)).count()
}

struct Path_ {
    name: &'static str,
    outcomes: Vec<tern_model::Outcome>,
    code_mode: bool,
}

async fn run_path(cal: &Path, p: Path_, question: &str, cache: &Path) -> Value {
    let dir = tempfile::tempdir().unwrap();
    let mut cfg = Config::default();
    cfg.assistant.timezone = "America/New_York".into();
    cfg.sources.calendar = cal.display().to_string();
    cfg.features.code_mode = p.code_mode;
    let prov = Arc::new(Scripted::new(p.outcomes));
    let a = Builder::with_config(dir.path(), cfg)
        .provider(prov.clone() as Arc<dyn Provider>)
        .build()
        .unwrap();
    // Share one worker cache across runs so "warm" means warm.
    if p.code_mode {
        let _ = std::fs::create_dir_all(dir.path());
        let link = dir.path().join("codemode-cache");
        let _ = std::os::unix::fs::symlink(cache, &link);
    }
    let mut s = a.session(OWNER, false).unwrap();
    let mut ui = Collect::default();
    let t = Instant::now();
    let r = a.turn(&mut s, question, &mut ui, Cancel::new()).await;
    let ms = t.elapsed().as_secs_f64() * 1000.0;
    let reqs = prov.requests();
    let turns = a.store.lock().unwrap().last_turns(OWNER, 1).unwrap();
    let receipts = turns[0]["receipts"].clone();
    // Tool results as the model saw them.
    let last = reqs
        .last()
        .and_then(|r| r.messages.last())
        .map(|m| serde_json::to_value(m).unwrap())
        .unwrap_or(Value::Null);
    let tool_desc_tokens: usize = reqs
        .first()
        .map(|r| {
            r.tools
                .iter()
                .map(|t| (t.name.len() + t.description.len() + t.parameters.to_string().len()) / 4)
                .sum()
        })
        .unwrap_or(0);
    json!({
        "path": p.name,
        "model_rounds": r.model_calls,
        "direct_tool_calls": r.tool_calls,
        "est_tokens_total": reqs.iter().map(|r| r.estimated_tokens()).sum::<usize>(),
        "est_tool_description_tokens_per_request": tool_desc_tokens,
        "disclosed_names_or_titles": disclosures(&reqs),
        // Tool results the model saw cut at the 16 KiB model-facing ceiling.
        "truncated_results_seen": reqs.last().map(|r| serde_json::to_string(&r.messages).unwrap().matches("[truncated]").count()).unwrap_or(0),
        "wall_ms": (ms * 10.0).round() / 10.0,
        "receipts": receipts,
        "last_tool_result": last,
        "status": r.status,
    })
}

fn count_nested(v: &Value) -> usize {
    let s = v.to_string();
    s.matches("\\\"op\\\"").count()
}

async fn codemode_cmd() {
    let cal = root().join("fixtures/calendar-week.json");
    let script =
        std::fs::read_to_string(root().join("fixtures/scripts/rehearsal-conflicts.js")).unwrap();
    // Measure the release worker; a debug build of Wasmtime is ~100x slower and is not what ships.
    let worker = std::env::var_os("TERN_CODEMODE_WORKER")
        .map(std::path::PathBuf::from)
        .or_else(|| Some(root().join("target/release/tern-codemode")))
        .filter(|p| p.exists());
    let Some(worker) = worker else {
        eprintln!("build the worker: cargo build --release -p tern-codemode");
        return;
    };
    unsafe { std::env::set_var("TERN_CODEMODE_WORKER", &worker) };
    let cache = tempfile::tempdir().unwrap();
    let q = "Which of my rehearsal nights clash with another commitment this week? Tell me the nights and how many conflicts. Keep everyone else's details out of the answer.";
    let call = |id: &str, name: &str, a: Value| Scripted::call(id, name, a);
    let week = json!({"week_start":"2031-04-07"});
    let mut out = vec![];
    let mut report = String::from(
        "# Code Mode comparison\n\nModel turns are **scripted fixtures** (the same plausible action sequence a model might take). They test the host, the runner and the costs of each path. They do not show that a model would write these calls or this script. Token counts are estimates (bytes/4) of what each request carried, including tool descriptions and generated code.\n\n",
    );
    let paths = |script: &str| {
        vec![
            Path_ {
                name: "direct",
                code_mode: false,
                outcomes: vec![
                    call("1", "rehearsals_list", week.clone()),
                    call(
                        "2",
                        "calendar_list",
                        json!({"week_start":"2031-04-07","page":1}),
                    ),
                    call(
                        "3",
                        "calendar_list",
                        json!({"week_start":"2031-04-07","page":2}),
                    ),
                    Scripted::text("Tuesday: 1 conflict. Thursday: 1 conflict."),
                ],
            },
            Path_ {
                name: "code_mode",
                code_mode: true,
                outcomes: vec![
                    call("1", "code_run", json!({"script": script})),
                    Scripted::text("Tuesday: 1 conflict. Thursday: 1 conflict."),
                ],
            },
            Path_ {
                name: "aggregate_tool",
                code_mode: false,
                outcomes: vec![
                    call("1", "calendar_conflicts", week.clone()),
                    Scripted::text("Tuesday: 1 conflict. Thursday: 1 conflict."),
                ],
            },
        ]
    };
    // Cold then warm.
    for (label, calf) in [
        ("rehearsal week (cold worker cache)", cal.clone()),
        ("rehearsal week (warm)", cal.clone()),
    ] {
        report.push_str(&format!("## {label}\n\n| path | model rounds | downstream calls | est. tokens | tool-description tokens/request | names or titles disclosed to model | wall ms | result seen by model |\n|---|---|---|---|---|---|---|---|\n"));
        for p in paths(&script) {
            let name = p.name;
            let v = run_path(&calf, p, q, cache.path()).await;
            let nested = count_nested(&v["last_tool_result"]);
            let downstream = if name == "code_mode" {
                nested
            } else {
                v["direct_tool_calls"].as_u64().unwrap_or(0) as usize
            };
            let seen: String = v["last_tool_result"]["parts"][0]["content"]
                .as_str()
                .unwrap_or("")
                .chars()
                .take(90)
                .collect();
            report.push_str(&format!(
                "| {name} | {} | {downstream} | {} | {} | {} | {} | `{}` |\n",
                v["model_rounds"],
                v["est_tokens_total"],
                v["est_tool_description_tokens_per_request"],
                v["disclosed_names_or_titles"],
                v["wall_ms"],
                seen.replace('|', "/")
            ));
            out.push(json!({"scenario": label, "result": v}));
        }
        report.push('\n');
    }
    // Many irrelevant entries.
    let mut big: Value = serde_json::from_str(&std::fs::read_to_string(&cal).unwrap()).unwrap();
    for p in 0..4 {
        let mut page = vec![];
        for i in 0..100 {
            page.push(json!({"id": format!("X{p}-{i}"), "start": format!("2031-04-{:02}T09:{:02}:00-04:00[America/New_York]", 7 + (i % 5), i % 60), "end": format!("2031-04-{:02}T10:{:02}:00-04:00[America/New_York]", 7 + (i % 5), i % 60), "title": format!("Standup with Priya #{i}"), "attendees": ["priya@example.org"]}));
        }
        big["pages"].as_array_mut().unwrap().insert(0, json!(page));
    }
    let bigf = cache.path().join("big.json");
    std::fs::write(&bigf, big.to_string()).unwrap();
    report.push_str("## 400 extra irrelevant events (6 pages)\n\n| path | model rounds | downstream calls | est. tokens | names or titles disclosed | results cut at 16 KiB | wall ms | result seen by model |\n|---|---|---|---|---|---|---|---|\n");
    let mut direct_big = vec![call("1", "rehearsals_list", week.clone())];
    for pg in 1..=6 {
        direct_big.push(call(
            &format!("p{pg}"),
            "calendar_list",
            json!({"week_start":"2031-04-07","page":pg}),
        ));
    }
    direct_big.push(Scripted::text("Tuesday: 1 conflict. Thursday: 1 conflict."));
    for p in [
        Path_ {
            name: "direct",
            code_mode: false,
            outcomes: direct_big,
        },
        Path_ {
            name: "code_mode",
            code_mode: true,
            outcomes: vec![
                call("1", "code_run", json!({"script": script})),
                Scripted::text("Tuesday: 1. Thursday: 1."),
            ],
        },
        Path_ {
            name: "aggregate_tool",
            code_mode: false,
            outcomes: vec![
                call("1", "calendar_conflicts", week.clone()),
                Scripted::text("Tuesday: 1. Thursday: 1."),
            ],
        },
    ] {
        let name = p.name;
        let v = run_path(&bigf, p, q, cache.path()).await;
        let downstream = if name == "code_mode" {
            count_nested(&v["last_tool_result"])
        } else {
            v["direct_tool_calls"].as_u64().unwrap_or(0) as usize
        };
        let seen: String = v["last_tool_result"]["parts"][0]["content"]
            .as_str()
            .unwrap_or("")
            .chars()
            .take(90)
            .collect();
        report.push_str(&format!(
            "| {name} | {} | {downstream} | {} | {} | {} | {} | `{}` |\n",
            v["model_rounds"],
            v["est_tokens_total"],
            v["disclosed_names_or_titles"],
            v["truncated_results_seen"],
            v["wall_ms"],
            seen.replace('|', "/")
        ));
        out.push(json!({"scenario": "big", "result": v}));
    }
    // An easy task where Code Mode should lose.
    report.push_str("\n## Easy task: \"When are my rehearsals this week?\" (Code Mode should lose)\n\n| path | model rounds | downstream calls | est. tokens | wall ms |\n|---|---|---|---|---|\n");
    let easy_script = "return await rehearsals.list({week_start: '2031-04-07'});";
    for p in [
        Path_ {
            name: "direct",
            code_mode: false,
            outcomes: vec![
                call("1", "rehearsals_list", week.clone()),
                Scripted::text("Tuesday and Thursday, 7 to 8 pm."),
            ],
        },
        Path_ {
            name: "code_mode",
            code_mode: true,
            outcomes: vec![
                call("1", "code_run", json!({"script": easy_script})),
                Scripted::text("Tuesday and Thursday, 7 to 8 pm."),
            ],
        },
    ] {
        let name = p.name;
        let v = run_path(&cal, p, "When are my rehearsals this week?", cache.path()).await;
        let downstream = if name == "code_mode" {
            count_nested(&v["last_tool_result"])
        } else {
            v["direct_tool_calls"].as_u64().unwrap_or(0) as usize
        };
        report.push_str(&format!(
            "| {name} | {} | {downstream} | {} | {} |\n",
            v["model_rounds"], v["est_tokens_total"], v["wall_ms"]
        ));
    }
    // Worker latency and memory directly.
    report.push_str("\n## Worker runs (this script, real worker process)\n\n| run | wall ms (host) | engine start ms | guest ms | guest memory bytes | worker peak RSS KB |\n|---|---|---|---|---|---|\n");
    let mut tb = tern_turn::tools::Toolbox::new();
    tern::sources::install(cal.clone(), &mut tb);
    let fresh = tempfile::tempdir().unwrap();
    let mut warm_walls = vec![];
    for i in 0..12 {
        // Run 0 finds the cache empty (cold); later runs reuse what it compiled (warm).
        let cache_dir = fresh.path().to_path_buf();
        let runner = tern::codemode::CodeRun::standalone(
            tb.clone(),
            vec!["calendar_list".into(), "rehearsals_list".into()],
            Some(worker.clone()),
            cache_dir,
            Default::default(),
        );
        let ctx = tern_turn::tools::ToolCtx {
            principal: OWNER.into(),
            ..Default::default()
        };
        let t = Instant::now();
        let r = runner.run(&ctx, &script).await;
        let wall = t.elapsed().as_secs_f64() * 1000.0;
        let st = &r["host"]["stats"];
        if i > 0 {
            warm_walls.push(wall);
        }
        if i < 2 || i == 11 {
            report.push_str(&format!(
                "| {} | {:.1} | {:.1} | {:.2} | {} | {} |\n",
                if i == 0 {
                    "cold (empty cache)".to_string()
                } else {
                    format!("warm #{i}")
                },
                wall,
                st["engine_start_ms"].as_f64().unwrap_or(0.0),
                st["guest_ms"].as_f64().unwrap_or(0.0),
                st["memory_bytes"],
                st["peak_rss_kb"]
            ));
        }
    }
    warm_walls.sort_by(|a, b| a.partial_cmp(b).unwrap());
    report.push_str(&format!("\nWarm runs (n={}): median {:.1} ms, max {:.1} ms (process spawn + engine load from cache + script + 3 host calls).\n", warm_walls.len(), warm_walls[warm_walls.len() / 2], warm_walls.last().unwrap()));
    let wsize = std::fs::metadata(&worker).map(|m| m.len()).unwrap_or(0);
    report.push_str(&format!(
        "Worker binary: {:.1} MB (separate from `tern`).\n",
        wsize as f64 / 1e6
    ));
    print!("{report}");
    let _ = std::fs::write(root().join("lab/results/codemode.md"), &report);
    let _ = std::fs::write(
        root().join("lab/results/codemode.json"),
        serde_json::to_string_pretty(&out).unwrap(),
    );
    eprintln!("\nwrote lab/results/codemode.md");
}

// ------------------------------------------------------------------ bench

/// Bytes the model is sent before the conversation itself: system text plus tool descriptions.
fn fixed_request_bytes(a: &tern::Assistant) -> (usize, usize, usize) {
    let s = a.session(OWNER, false).unwrap();
    let plan = a.preview(&s, "hi").unwrap();
    let specs = a.offered_specs(&s);
    (
        plan.system.len(),
        serde_json::to_string(&specs).unwrap().len(),
        specs.len(),
    )
}

fn median(v: &mut [f64]) -> f64 {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    v[v.len() / 2]
}

async fn bench_cmd() {
    let mut report = String::from(
        "# Costs of optional parts, startup and harness overhead\n\nMeasured by `tern-lab bench` (debug or release, as noted at the bottom). Token figures are estimates (bytes/4).\n\n## What each optional part adds to every request\n\n| configuration | system bytes | tool-description bytes | tools offered | est. tokens per request before the conversation |\n|---|---|---|---|---|\n",
    );
    let mut out = vec![];
    let cal = root().join("fixtures/calendar-week.json");
    type Tweak = Box<dyn Fn(&mut Config, &Path)>;
    let configs: Vec<(&str, Tweak)> = vec![
        (
            "minimal: reminders off, nothing optional",
            Box::new(|c, _| c.features.reminders = false),
        ),
        ("default", Box::new(|_, _| {})),
        (
            "default + 100 installed, unselected skills",
            Box::new(|_, h| make_skills(h, 100)),
        ),
        (
            "default + 1 selected skill",
            Box::new(|c, h| {
                make_skills(h, 1);
                c.features.skills = vec!["skill-000".into()];
            }),
        ),
        (
            "default + messaging others",
            Box::new(|c, _| c.features.messaging = true),
        ),
        (
            "default + calendar source",
            Box::new(move |c, _| c.sources.calendar = cal_path()),
        ),
        (
            "default + calendar + Code Mode",
            Box::new(move |c, _| {
                c.sources.calendar = cal_path();
                c.features.code_mode = true;
            }),
        ),
    ];
    let _ = cal;
    for (label, f) in &configs {
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = Config::default();
        f(&mut cfg, dir.path());
        let a = Builder::with_config(dir.path(), cfg)
            .provider(Arc::new(Reader::default()) as Arc<dyn Provider>)
            .build()
            .unwrap();
        let (sys, tools, n) = fixed_request_bytes(&a);
        report.push_str(&format!(
            "| {label} | {sys} | {tools} | {n} | {} |\n",
            (sys + tools) / 4
        ));
        out.push(json!({"config": label, "system_bytes": sys, "tool_bytes": tools, "tools": n}));
    }

    // Startup: building the assistant (open database, read config, build tools).
    report.push_str("\n## Startup (library build of the assistant, n=21)\n\n| state | median ms | max ms |\n|---|---|---|\n");
    for (label, notes) in [
        ("fresh home", 0usize),
        ("home with 2,000 notes and 2,000 messages", 2000),
    ] {
        let dir = tempfile::tempdir().unwrap();
        {
            let a = Builder::with_config(dir.path(), Config::default())
                .provider(Arc::new(Reader::default()) as Arc<dyn Provider>)
                .build()
                .unwrap();
            let st = a.store.lock().unwrap();
            st.conn.execute_batch("BEGIN").unwrap();
            let conv = st.new_conversation(OWNER, 0).unwrap();
            for i in 0..notes {
                st.add_note(
                    OWNER,
                    &format!("note {i} about topic {}", i % 37),
                    "bench",
                    "2031-04-01",
                    0,
                )
                .unwrap();
                st.append(
                    conv,
                    &Message::user(format!("message {i}")),
                    "2031-04-01",
                    0,
                )
                .unwrap();
            }
            st.conn.execute_batch("COMMIT").unwrap();
        }
        let mut ms = vec![];
        for _ in 0..21 {
            let t = Instant::now();
            let a = Builder::with_config(dir.path(), Config::default())
                .provider(Arc::new(Reader::default()) as Arc<dyn Provider>)
                .build()
                .unwrap();
            let _ = a.session(OWNER, false).unwrap();
            ms.push(t.elapsed().as_secs_f64() * 1000.0);
        }
        let max = ms.iter().cloned().fold(0.0, f64::max);
        let med = median(&mut ms);
        report.push_str(&format!("| {label} | {med:.2} | {max:.2} |\n"));
        out.push(json!({"startup": label, "median_ms": med, "max_ms": max}));
    }

    // Harness overhead: everything the assistant does around an instant model.
    report.push_str("\n## Harness work per turn with an instant scripted model (n=300 turns, one conversation)\n\n| measure | median | p95 | max |\n|---|---|---|---|\n");
    let dir = tempfile::tempdir().unwrap();
    let n = 300;
    let prov = Arc::new(Scripted::new(
        (0..n)
            .map(|i| Scripted::text(&format!("reply {i}")))
            .collect::<Vec<_>>(),
    ));
    let a = Builder::with_config(dir.path(), Config::default())
        .provider(prov as Arc<dyn Provider>)
        .build()
        .unwrap();
    let mut s = a.session(OWNER, false).unwrap();
    let (mut pre, mut total) = (vec![], vec![]);
    for i in 0..n {
        let mut ui = Collect::default();
        let t = Instant::now();
        let r = a
            .turn(
                &mut s,
                &format!("question number {i} about rehearsals"),
                &mut ui,
                Cancel::new(),
            )
            .await;
        total.push(t.elapsed().as_secs_f64() * 1e6);
        pre.push(r.harness_us as f64);
    }
    for (label, v) in [
        (
            "before the model request (context + plan audit), µs",
            &mut pre,
        ),
        ("whole turn incl. durable writes (fsync), µs", &mut total),
    ] {
        let max = v.iter().cloned().fold(0.0, f64::max);
        v.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let p95 = v[v.len() * 95 / 100];
        report.push_str(&format!(
            "| {label} | {:.0} | {p95:.0} | {max:.0} |\n",
            v[v.len() / 2]
        ));
        out.push(json!({"turn_measure": label, "median": v[v.len() / 2], "p95": p95, "max": max}));
    }
    report.push_str(&format!(
        "\nBuild profile: {}.\n",
        if cfg!(debug_assertions) {
            "debug (expect release to be faster)"
        } else {
            "release"
        }
    ));
    print!("{report}");
    let _ = std::fs::write(root().join("lab/results/bench.md"), &report);
    let _ = std::fs::write(
        root().join("lab/results/bench.json"),
        serde_json::to_string_pretty(&out).unwrap(),
    );
    eprintln!("wrote lab/results/bench.md");
}

fn cal_path() -> String {
    root()
        .join("fixtures/calendar-week.json")
        .display()
        .to_string()
}

fn make_skills(home: &Path, n: usize) {
    for i in 0..n {
        let d = home.join("skills").join(format!("skill-{i:03}"));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("SKILL.md"), format!("---\nname: skill-{i:03}\ndescription: Skill number {i}, which does something specific and moderately long to describe.\n---\n{}", "Body text. ".repeat(200))).unwrap();
    }
}
