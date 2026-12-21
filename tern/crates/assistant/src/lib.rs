//! `tern`: the personal assistant.
//!
//! The assistant owns identity, durable local state, clients, budgets and the
//! final authorization of every managed operation. It composes `tern-turn`'s
//! parts, and an outside crate can replace any of them through
//! [`Builder`]: the context strategy, the loop, the provider, or the tools.

pub use tern_approval as approval;
pub mod cli;
pub mod codemode;
pub mod config;
#[cfg(feature = "mcp")]
pub mod mcp;
pub mod outbox;
pub mod packs;
pub mod setup;
pub mod skills;
pub mod sources;
pub mod store;
#[cfg(feature = "telegram")]
pub mod telegram;
pub mod view;
pub mod when;

use config::{Clock, Config};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use store::{GrantContender, Store};
use tern_model::{BoxFuture, Cancel, Destination, Event, Finish, Outcome, Provider, Request, Role};
use tern_turn::context::{self, ContextInput, ContextStrategy, Passage};
use tern_turn::driver::{self, CallResult, Driver, Host, Start, Status};
use tern_turn::tools::{ToolCtx, Toolbox, tool};

pub use tern_model as model;
pub use tern_turn as turn;

pub const OWNER: &str = "owner";

/// What the user sees while a turn runs. Clients implement this.
pub trait Ui: Send {
    fn text(&mut self, t: &str);
    fn notice(&mut self, t: &str);
    fn tool_started(&mut self, name: &str, args: &Value);
    fn tool_finished(&mut self, name: &str, ok: bool, summary: &str);
    /// Ask the human to approve exactly this. Arbitrary chat text is never an answer.
    fn approve(&mut self, what: &str) -> BoxFuture<'_, bool>;
}

/// A UI that collects text and refuses approvals. For headless use and tests.
#[derive(Default)]
pub struct Collect {
    pub text: String,
    pub notices: Vec<String>,
    pub tools: Vec<String>,
    pub approve_with: Option<bool>,
}

impl Ui for Collect {
    fn text(&mut self, t: &str) {
        self.text.push_str(t);
    }
    fn notice(&mut self, t: &str) {
        self.notices.push(t.into());
    }
    fn tool_started(&mut self, name: &str, _args: &Value) {
        self.tools.push(name.into());
    }
    fn tool_finished(&mut self, _n: &str, _ok: bool, _s: &str) {}
    fn approve(&mut self, _what: &str) -> BoxFuture<'_, bool> {
        let a = self.approve_with.unwrap_or(false);
        Box::pin(async move { a })
    }
}

/// One conversation, as a client holds it.
#[derive(Clone, Debug)]
pub struct Session {
    pub identity: String,
    /// `None` for a temporary chat: nothing is written anywhere.
    pub conversation: Option<i64>,
    /// Where replies and reminders for this session go (`inbox`, `telegram:<chat>`).
    pub channel: String,
    temp: Vec<Passage>,
    temp_seq: usize,
}

impl Session {
    pub fn temporary(&self) -> bool {
        self.conversation.is_none()
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct TurnReport {
    pub status: Status,
    pub text: String,
    pub strategy: String,
    pub driver: String,
    pub model_calls: usize,
    pub tool_calls: usize,
    pub input_tokens: Option<u32>,
    pub output_tokens: Option<u32>,
    /// Local work before the first model request, microseconds.
    pub harness_us: u128,
    pub total_ms: u128,
    pub evidence: Vec<context::Evidence>,
    pub turn_id: Option<i64>,
}

/// Composes an assistant. Editions use this to replace parts without a fork.
pub struct Builder {
    home: PathBuf,
    cfg: Config,
    provider: Option<Arc<dyn Provider>>,
    contexts: BTreeMap<String, Arc<dyn ContextStrategy>>,
    drivers: BTreeMap<String, Arc<dyn Driver>>,
    tools: Toolbox,
    clock: Option<Arc<dyn Clock>>,
    edition: String,
}

impl Builder {
    pub fn new(home: impl Into<PathBuf>) -> Result<Builder, String> {
        let home = home.into();
        let cfg = Config::load(&home)?;
        Ok(Self::with_config(home, cfg))
    }
    pub fn with_config(home: impl Into<PathBuf>, cfg: Config) -> Builder {
        let mut contexts: BTreeMap<String, Arc<dyn ContextStrategy>> = BTreeMap::new();
        contexts.insert("standard".into(), Arc::new(context::Standard::default()));
        let mut drivers: BTreeMap<String, Arc<dyn Driver>> = BTreeMap::new();
        drivers.insert("standard".into(), Arc::new(driver::Standard));
        Builder {
            home: home.into(),
            cfg,
            provider: None,
            contexts,
            drivers,
            tools: Toolbox::new(),
            clock: None,
            edition: "standard".into(),
        }
    }
    pub fn config_mut(&mut self) -> &mut Config {
        &mut self.cfg
    }
    pub fn provider(mut self, p: Arc<dyn Provider>) -> Self {
        self.provider = Some(p);
        self
    }
    /// Install a context strategy under its name. Select it in config or with `select_context`.
    pub fn context(mut self, c: Arc<dyn ContextStrategy>) -> Self {
        self.contexts.insert(c.name().to_string(), c);
        self
    }
    pub fn select_context(mut self, name: &str) -> Self {
        self.cfg.assistant.context = name.into();
        self
    }
    pub fn driver(mut self, d: Arc<dyn Driver>) -> Self {
        self.drivers.insert(d.name().to_string(), d);
        self
    }
    pub fn select_driver(mut self, name: &str) -> Self {
        self.cfg.assistant.driver = name.into();
        self
    }
    pub fn tool(mut self, t: impl tern_turn::tools::Tool + 'static) -> Self {
        self.tools.add(t);
        self
    }
    pub fn clock(mut self, c: Arc<dyn Clock>) -> Self {
        self.clock = Some(c);
        self
    }
    pub fn edition(mut self, name: &str) -> Self {
        self.edition = name.into();
        self
    }

    pub fn build(self) -> Result<Assistant, String> {
        std::fs::create_dir_all(&self.home).map_err(|e| format!("{}: {e}", self.home.display()))?;
        let store = Arc::new(Mutex::new(Store::open(&self.home.join("tern.db"))?));
        let clock: Arc<dyn Clock> = self
            .clock
            .unwrap_or_else(|| Arc::from(config::clock_from_env()));
        let provider = match self.provider {
            Some(p) => p,
            None => provider_from_config(&self.cfg)?,
        };
        let channels = outbox::Channels::default();
        channels.add(Arc::new(outbox::FileChannel {
            name: "inbox".into(),
            path: self.home.join("inbox.jsonl"),
            supports_lookup: true,
        }));
        // Simulated remote destinations for demos and tests (local files).
        channels.add(Arc::new(outbox::FileChannel {
            name: "sim".into(),
            path: self.home.join("sim/outbox.jsonl"),
            supports_lookup: false,
        }));
        let mut a = Assistant {
            home: self.home,
            cfg: self.cfg,
            store,
            provider,
            contexts: self.contexts,
            drivers: self.drivers,
            extra_tools: self.tools,
            tools: Toolbox::new(),
            clock,
            channels,
            edition: self.edition,
            runs: Arc::new(Mutex::new(BTreeMap::new())),
        };
        a.rebuild_tools();
        Ok(a)
    }
}

pub fn provider_from_config(cfg: &Config) -> Result<Arc<dyn Provider>, String> {
    let m = &cfg.model;
    if m.provider == "offline" {
        let pacer: tern_model::offline::Pacer = Arc::new(|d| Box::pin(tokio::time::sleep(d)));
        let step = std::env::var("TERN_OFFLINE_PACE_MS")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(30);
        return Ok(Arc::new(tern_model::offline::Reader::paced(
            pacer,
            std::time::Duration::from_millis(step),
        )));
    }
    let api = tern_genai::Api::parse(&m.provider).ok_or_else(|| {
        format!(
            "unknown provider {:?} (offline, anthropic, openai, ollama)",
            m.provider
        )
    })?;
    let endpoint = if m.endpoint.is_empty() {
        api.default_endpoint().to_string()
    } else {
        m.endpoint.clone()
    };
    let key = if m.api_key_env.is_empty() {
        None
    } else {
        std::env::var(&m.api_key_env).ok()
    };
    Ok(Arc::new(tern_genai::GenaiProvider::new(
        api, &endpoint, &m.model, key,
    )?))
}

pub struct Assistant {
    pub home: PathBuf,
    pub cfg: Config,
    pub store: Arc<Mutex<Store>>,
    pub provider: Arc<dyn Provider>,
    pub contexts: BTreeMap<String, Arc<dyn ContextStrategy>>,
    pub drivers: BTreeMap<String, Arc<dyn Driver>>,
    extra_tools: Toolbox,
    pub tools: Toolbox,
    pub clock: Arc<dyn Clock>,
    pub channels: outbox::Channels,
    pub edition: String,
    /// Live runs and their Stop tokens, by run id.
    runs: Arc<Mutex<BTreeMap<String, Cancel>>>,
}

/// Tools that act on someone other than the owner and so need a one-use approval.
pub const PROTECTED: &[&str] = &["send_message"];

impl Assistant {
    pub fn open(home: &Path) -> Result<Assistant, String> {
        Builder::new(home)?.build()
    }

    pub fn now(&self) -> jiff::Timestamp {
        self.clock.now()
    }
    pub fn now_secs(&self) -> i64 {
        self.now().as_second()
    }
    pub fn today(&self) -> String {
        config::local_date(self.now(), &self.cfg.tz())
    }

    /// Rebuild the toolbox from current settings. Disabled features contribute nothing.
    pub fn rebuild_tools(&mut self) {
        let mut tb = self.extra_tools.clone();
        builtin_tools(self, &mut tb);
        if !self.cfg.sources.calendar.is_empty() {
            let p = std::path::PathBuf::from(&self.cfg.sources.calendar);
            sources::install(
                if p.is_absolute() {
                    p
                } else {
                    self.home.join(p)
                },
                &mut tb,
            );
        }
        if self.cfg.features.code_mode {
            codemode::install(self, &mut tb);
        }
        self.tools = tb;
    }

    /// Start trusted MCP servers and add the owner's selected tools.
    #[cfg(feature = "mcp")]
    pub async fn connect_mcp(&mut self) -> Vec<String> {
        let (tools, report) = mcp::connect(&self.cfg.mcp).await;
        for t in tools {
            self.extra_tools.add_arc(t);
        }
        self.rebuild_tools();
        report
    }

    pub fn session(&self, identity: &str, temporary: bool) -> Result<Session, String> {
        let conversation = if temporary {
            None
        } else {
            let s = self.store.lock().unwrap();
            Some(match s.latest_conversation(identity) {
                Some(c) => c,
                None => s.new_conversation(identity, self.now_secs())?,
            })
        };
        Ok(Session {
            identity: identity.into(),
            conversation,
            channel: "inbox".into(),
            temp: vec![],
            temp_seq: 0,
        })
    }
    pub fn new_conversation(&self, identity: &str) -> Result<Session, String> {
        let c = self
            .store
            .lock()
            .unwrap()
            .new_conversation(identity, self.now_secs())?;
        Ok(Session {
            identity: identity.into(),
            conversation: Some(c),
            channel: "inbox".into(),
            temp: vec![],
            temp_seq: 0,
        })
    }
    pub fn resume(&self, identity: &str, conversation: i64) -> Result<Session, String> {
        match self.store.lock().unwrap().conversation_owner(conversation) {
            Some(o) if o == identity => Ok(Session {
                identity: identity.into(),
                conversation: Some(conversation),
                channel: "inbox".into(),
                temp: vec![],
                temp_seq: 0,
            }),
            _ => Err(format!("no conversation {conversation} for this identity")),
        }
    }

    pub fn destination(&self) -> Destination {
        self.provider.destination()
    }

    /// The short, editable instructions. Everything added is visible in /trace.
    pub fn instructions(&self) -> String {
        let mut s = format!(
            "You are {}, a personal assistant. Answer directly and briefly. Use a tool only when it helps. Never say an action happened unless a tool result shows it.",
            self.cfg.assistant.name
        );
        if !self.cfg.assistant.purpose.is_empty() {
            s.push_str(&format!("\nPurpose: {}", self.cfg.assistant.purpose));
        }
        let sk = skills::selected(&self.home, &self.cfg.features.skills);
        if !sk.is_empty() {
            s.push_str("\nSkills you can load with skill_read when relevant:");
            for k in sk {
                s.push_str(&format!("\n* {}: {}", k.name, k.description));
            }
        }
        if self.cfg.features.code_mode {
            s.push_str(codemode::GUIDANCE);
        }
        s
    }

    fn context_strategy(&self) -> Result<Arc<dyn ContextStrategy>, String> {
        let n = &self.cfg.assistant.context;
        self.contexts.get(n).cloned().ok_or_else(|| {
            format!("context strategy {n:?} is not part of this edition (available: {}). Nothing was sent.", self.contexts.keys().cloned().collect::<Vec<_>>().join(", "))
        })
    }
    fn loop_driver(&self) -> Result<Arc<dyn Driver>, String> {
        let n = &self.cfg.assistant.driver;
        self.drivers.get(n).cloned().ok_or_else(|| {
            format!(
                "loop {n:?} is not part of this edition (available: {}). Nothing was sent.",
                self.drivers.keys().cloned().collect::<Vec<_>>().join(", ")
            )
        })
    }

    /// Plan the context for `text` without contacting a model.
    pub fn preview(&self, session: &Session, text: &str) -> Result<context::ContextPlan, String> {
        let strategy = self.context_strategy()?;
        self.plan_with(&*strategy, session, text)
    }

    pub fn plan_with(
        &self,
        strategy: &dyn ContextStrategy,
        session: &Session,
        text: &str,
    ) -> Result<context::ContextPlan, String> {
        let tz = self.cfg.tz();
        let now = self.now();
        let input = ContextInput {
            request: text.to_string(),
            today: config::local_date(now, &tz),
            weekday: config::weekday_name(now, &tz),
            instructions: self.instructions(),
            tools: self.offered_specs(session),
            max_tokens: self.cfg.assistant.max_context_tokens,
        };
        if session.temporary() {
            let v = view::temporary(&session.temp);
            context::plan_turn(strategy, &v, &input)
        } else {
            let v = view::DbView {
                store: &self.store,
                identity: session.identity.clone(),
                conversation: session.conversation,
                notes_allowed: true,
            };
            context::plan_turn(strategy, &v, &input)
        }
    }

    /// Tools offered to the model for this session.
    pub fn offered_specs(&self, session: &Session) -> Vec<tern_model::ToolSpec> {
        let temp = session.temporary();
        self.tools.specs(|n| {
            // A temporary chat creates no recall entries.
            !(temp && (n.starts_with("note_") || n.starts_with("reminder_")))
        })
    }

    /// Stop a run. Stop competes with acceptance for every grant the run holds.
    pub fn stop(&self, run: &str) {
        if let Some(c) = self.runs.lock().unwrap().get(run) {
            c.cancel();
        }
        let now = self.now_secs();
        let mut s = self.store.lock().unwrap();
        for g in s.grants_for_run(run).unwrap_or_default() {
            let _ = s.contend_grant(g, GrantContender::Stop, now);
        }
    }

    /// One user turn. `cancel` is the Stop button.
    pub async fn turn(
        &self,
        session: &mut Session,
        text: &str,
        ui: &mut dyn Ui,
        cancel: Cancel,
    ) -> TurnReport {
        let t0 = Instant::now();
        let run = format!(
            "run-{}-{}",
            self.now_secs(),
            std::process::id() as u64 * 1000 + (t0.elapsed().subsec_nanos() % 1000) as u64
        );
        self.runs
            .lock()
            .unwrap()
            .insert(run.clone(), cancel.clone());
        let r = self.turn_inner(session, text, ui, cancel, &run, t0).await;
        self.runs.lock().unwrap().remove(&run);
        r
    }

    async fn turn_inner(
        &self,
        session: &mut Session,
        text: &str,
        ui: &mut dyn Ui,
        cancel: Cancel,
        run: &str,
        t0: Instant,
    ) -> TurnReport {
        let fail = |status: Status, strategy: &str, driver: &str| TurnReport {
            status,
            text: String::new(),
            strategy: strategy.into(),
            driver: driver.into(),
            model_calls: 0,
            tool_calls: 0,
            input_tokens: None,
            output_tokens: None,
            harness_us: t0.elapsed().as_micros(),
            total_ms: t0.elapsed().as_millis(),
            evidence: vec![],
            turn_id: None,
        };
        let (strategy, drv) = match (self.context_strategy(), self.loop_driver()) {
            (Ok(s), Ok(d)) => (s, d),
            (Err(e), _) | (_, Err(e)) => {
                return fail(
                    Status::Failed { reason: e },
                    &self.cfg.assistant.context,
                    &self.cfg.assistant.driver,
                );
            }
        };
        let plan = match self.plan_with(&*strategy, session, text) {
            Ok(p) => p,
            Err(e) => return fail(Status::Failed { reason: e }, strategy.name(), drv.name()),
        };
        let tz = self.cfg.tz();
        let today = config::local_date(self.now(), &tz);
        // The user's message is durable before any model request.
        let origin = if let Some(c) = session.conversation {
            match self.store.lock().unwrap().append(
                c,
                &tern_model::Message::user(text),
                &today,
                self.now_secs(),
            ) {
                Ok(id) => format!("msg:{id}"),
                Err(e) => {
                    return fail(
                        Status::Failed {
                            reason: format!("could not save your message: {e}"),
                        },
                        strategy.name(),
                        drv.name(),
                    );
                }
            }
        } else {
            session.temp_seq += 1;
            session.temp.push(Passage {
                id: format!("tmp:{}", session.temp_seq),
                kind: context::Kind::Message,
                date: today.clone(),
                role: Some(Role::User),
                text: text.into(),
            });
            "temporary".into()
        };
        let tools = self.offered_specs(session);
        let offered: BTreeSet<String> = tools.iter().map(|t| t.name.clone()).collect();
        let mut host = TurnHost {
            a: self,
            ui,
            cancel: cancel.clone(),
            identity: session.identity.clone(),
            origin,
            offered,
            run: run.into(),
            requests: vec![],
            receipts: vec![],
            input_tokens: None,
            output_tokens: None,
            first_request_us: None,
            t0,
            channel: session.channel.clone(),
        };
        let start = Start {
            plan: plan.clone(),
            tools,
            max_rounds: self.cfg.assistant.max_rounds,
        };
        let end = drv.run(start, &mut host).await;
        let TurnHost {
            requests,
            receipts,
            input_tokens,
            output_tokens,
            first_request_us,
            ..
        } = host;
        let total_ms = t0.elapsed().as_millis();
        let status_s = serde_json::to_value(&end.status).unwrap_or(Value::Null);
        let mut turn_id = None;
        if let Some(c) = session.conversation {
            let s = self.store.lock().unwrap();
            for m in &end.messages {
                let _ = s.append(c, m, &today, self.now_secs());
            }
            let plan_v = serde_json::to_value(&plan).unwrap_or(Value::Null);
            let req_v = serde_json::to_value(&requests).unwrap_or(Value::Null);
            let dest = serde_json::to_value(self.destination()).unwrap_or(Value::Null);
            turn_id = s
                .record_turn(
                    Some(c),
                    &session.identity,
                    self.now_secs(),
                    strategy.name(),
                    drv.name(),
                    &dest,
                    &plan_v,
                    &req_v,
                    &status_s.to_string(),
                    [
                        end.model_calls as i64,
                        end.tool_calls as i64,
                        input_tokens.map(|x| x as i64).unwrap_or(-1),
                        output_tokens.map(|x| x as i64).unwrap_or(-1),
                        first_request_us.map(|x| x as i64).unwrap_or(-1),
                        first_request_us.map(|x| x as i64).unwrap_or(-1),
                        total_ms as i64,
                    ],
                    &Value::Array(receipts),
                )
                .ok();
        } else {
            for m in &end.messages {
                let t = m.text();
                if !t.is_empty() {
                    session.temp_seq += 1;
                    session.temp.push(Passage {
                        id: format!("tmp:{}", session.temp_seq),
                        kind: context::Kind::Message,
                        date: today.clone(),
                        role: Some(m.role),
                        text: t,
                    });
                }
            }
        }
        TurnReport {
            text: end.final_text(),
            status: end.status,
            strategy: strategy.name().into(),
            driver: drv.name().into(),
            model_calls: end.model_calls,
            tool_calls: end.tool_calls,
            input_tokens,
            output_tokens,
            harness_us: first_request_us.unwrap_or(0),
            total_ms,
            evidence: plan.evidence,
            turn_id,
        }
    }

    /// Run a tool directly, as the owner, without a model or a conversation.
    pub async fn call_tool(&self, identity: &str, name: &str, args: Value) -> CallResult {
        let ctx = ToolCtx {
            principal: identity.into(),
            origin: "direct".into(),
            channel: "inbox".into(),
            cancel: Cancel::new(),
        };
        if PROTECTED.contains(&name) {
            return CallResult {
                content: format!("{name} needs a one-use approval; use it in a conversation"),
                is_error: true,
            };
        }
        let r = self
            .tools
            .dispatch(
                &ctx,
                &tern_model::ToolCall {
                    id: "direct".into(),
                    name: name.into(),
                    arguments: args,
                },
            )
            .await;
        CallResult {
            content: r.content,
            is_error: r.is_error,
        }
    }

    /// Recover in-flight deliveries, then deliver anything due.
    pub fn recover(&self) -> Vec<outbox::Report> {
        outbox::recover(&self.store, &self.channels, self.now_secs())
    }
    pub async fn tick(&self) -> Vec<outbox::Report> {
        if !self.cfg.features.reminders {
            return vec![];
        }
        outbox::tick(
            &self.store,
            &self.channels,
            self.now_secs(),
            &self.cfg.assistant.missed_reminders,
        )
        .await
    }
}

struct TurnHost<'a> {
    a: &'a Assistant,
    ui: &'a mut dyn Ui,
    cancel: Cancel,
    identity: String,
    origin: String,
    offered: BTreeSet<String>,
    run: String,
    requests: Vec<Request>,
    receipts: Vec<Value>,
    input_tokens: Option<u32>,
    output_tokens: Option<u32>,
    first_request_us: Option<u128>,
    t0: Instant,
    channel: String,
}

impl Host for TurnHost<'_> {
    fn model(&mut self, req: Request) -> BoxFuture<'_, Outcome> {
        Box::pin(async move {
            if self.cancel.is_cancelled() {
                return Outcome {
                    finish: Finish::Cancelled,
                    text: String::new(),
                    usage: None,
                    continuation: None,
                };
            }
            if self.first_request_us.is_none() {
                self.first_request_us = Some(self.t0.elapsed().as_micros());
            }
            self.requests.push(req.clone());
            let ui = &mut *self.ui;
            let mut sink = |e: Event| match e {
                Event::TextDelta { text } => ui.text(&text),
                Event::Notice { text } => ui.notice(&text),
                Event::ToolCallStarted { .. } => {}
            };
            let out = self.a.provider.stream(&req, &self.cancel, &mut sink).await;
            if let Some(u) = out.usage {
                self.input_tokens =
                    Some(self.input_tokens.unwrap_or(0) + u.input_tokens.unwrap_or(0));
                self.output_tokens =
                    Some(self.output_tokens.unwrap_or(0) + u.output_tokens.unwrap_or(0));
            }
            out
        })
    }

    fn call(&mut self, call: tern_model::ToolCall) -> BoxFuture<'_, CallResult> {
        Box::pin(async move {
            let t = Instant::now();
            let deny = |why: String| CallResult {
                content: why,
                is_error: true,
            };
            // Discovery is not authorization: only offered tools may be called.
            let r = if !self.offered.contains(&call.name) {
                deny(format!(
                    "{} is not available in this conversation",
                    call.name
                ))
            } else if PROTECTED.contains(&call.name.as_str()) {
                self.protected(&call).await
            } else {
                self.ui.tool_started(&call.name, &call.arguments);
                let ctx = ToolCtx {
                    principal: self.identity.clone(),
                    origin: self.origin.clone(),
                    channel: self.channel.clone(),
                    cancel: self.cancel.clone(),
                };
                let r = self.a.tools.dispatch(&ctx, &call).await;
                CallResult {
                    content: r.content,
                    is_error: r.is_error,
                }
            };
            let summary: String = r.content.chars().take(160).collect();
            self.ui.tool_finished(&call.name, !r.is_error, &summary);
            self.receipts.push(json!({"call": call.name, "id": call.id, "ok": !r.is_error, "ms": t.elapsed().as_millis() as u64, "result_bytes": r.content.len()}));
            r
        })
    }

    fn stopped(&self) -> bool {
        self.cancel.is_cancelled()
    }

    fn status(&mut self, text: &str) {
        self.ui.notice(text);
    }
}

impl TurnHost<'_> {
    /// A message to someone else: a one-use grant bound to the exact recipient and
    /// text, a human decision, then an acceptance that competes with Stop.
    async fn protected(&mut self, call: &tern_model::ToolCall) -> CallResult {
        let to = call.arguments["to"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        let text = call.arguments["text"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        if to.is_empty() || text.is_empty() {
            return CallResult {
                content: "send_message needs `to` and `text`".into(),
                is_error: true,
            };
        }
        let (channel, target) = match to.split_once(':') {
            Some((c, t)) => (c.to_string(), t.to_string()),
            None => ("sim".to_string(), to.clone()),
        };
        if self.a.channels.get(&channel).is_none() {
            return CallResult {
                content: format!("no channel {channel} is connected"),
                is_error: true,
            };
        }
        let now = self.a.now_secs();
        let grant = match self.a.store.lock().unwrap().create_grant(
            &self.identity,
            "send_message",
            &to,
            &text,
            now + 300,
            &self.run,
            now,
        ) {
            Ok(g) => g,
            Err(e) => {
                return CallResult {
                    content: e,
                    is_error: true,
                };
            }
        };
        let what = format!("Send to {to}:\n  \"{text}\"\n(one use, expires in 5 minutes)");
        let approved = {
            let ask = self.ui.approve(&what);
            tokio::select! {
                a = ask => a,
                _ = self.cancel.cancelled() => false,
            }
        };
        let (d, rem) = {
            let mut s = self.a.store.lock().unwrap();
            if self.cancel.is_cancelled() {
                let _ = s.contend_grant(grant, GrantContender::Stop, self.a.now_secs());
            }
            if !approved {
                let _ = s.contend_grant(grant, GrantContender::Revoke, self.a.now_secs());
                return CallResult {
                    content: "the owner did not approve this message; nothing was sent".into(),
                    is_error: true,
                };
            }
            let d = s.contend_grant(
                grant,
                GrantContender::Accept {
                    action: "send_message",
                    recipient: &to,
                    payload: &text,
                },
                self.a.now_secs(),
            );
            let rem = if matches!(d, Ok(approval::Decision::Allow)) {
                s.add_reminder(&self.identity, &text, now, "UTC", &channel, &target, now)
                    .and_then(|id| s.reminder(id))
                    .map(|r| r.ok_or_else(|| "lost the delivery record".to_string()))
            } else {
                Ok(Err(String::new()))
            };
            (d, rem)
        };
        match d {
            Ok(approval::Decision::Allow) => {
                let r = match rem {
                    Ok(Ok(r)) => r,
                    Ok(Err(e)) | Err(e) => {
                        return CallResult {
                            content: e,
                            is_error: true,
                        };
                    }
                };
                self.ui.tool_started("send_message", &call.arguments);
                match outbox::deliver(&self.a.store, &self.a.channels, &r, now, "deliver_late")
                    .await
                {
                    Some(outbox::Report::Delivered { .. }) => CallResult {
                        content: format!("sent to {to}"),
                        is_error: false,
                    },
                    Some(other) => CallResult {
                        content: format!("not confirmed: {other:?}"),
                        is_error: true,
                    },
                    None => CallResult {
                        content: "a delivery for this message already exists".into(),
                        is_error: true,
                    },
                }
            }
            Ok(approval::Decision::Refuse(why)) => CallResult {
                content: format!("refused: {why:?}; nothing was sent"),
                is_error: true,
            },
            Ok(_) => CallResult {
                content: "refused".into(),
                is_error: true,
            },
            Err(e) => CallResult {
                content: e,
                is_error: true,
            },
        }
    }
}

fn builtin_tools(a: &Assistant, tb: &mut Toolbox) {
    use serde::Deserialize;
    let store = a.store.clone();
    let clock = a.clock.clone();
    let tz = a.cfg.tz();

    #[derive(Deserialize)]
    struct Text {
        text: String,
    }
    #[derive(Deserialize)]
    struct Query {
        query: String,
    }
    #[derive(Deserialize)]
    struct Id {
        id: i64,
    }
    {
        let (store, clock, tz) = (store.clone(), clock.clone(), tz.clone());
        tb.add(tool::<Text, _>(
            "note_save",
            "Save a note the user explicitly asked you to remember.",
            json!({"type":"object","properties":{"text":{"type":"string","maxLength":2000}},"required":["text"],"additionalProperties":false}),
            move |ctx, a| {
                let now = clock.now();
                let id = store.lock().unwrap().add_note(&ctx.principal, &a.text, &ctx.origin, &config::local_date(now, &tz), now.as_second())?;
                Ok(json!({"saved": format!("note:{id}")}))
            },
        ));
    }
    {
        let store = store.clone();
        tb.add(tool::<Query, _>(
            "note_search",
            "Search the user's saved notes.",
            json!({"type":"object","properties":{"query":{"type":"string"}},"required":["query"],"additionalProperties":false}),
            move |ctx, q| {
                let terms = context::words(&q.query);
                let notes = store.lock().unwrap().notes(&ctx.principal, false)?;
                let hits: Vec<Value> = notes
                    .iter()
                    .filter(|n| {
                        let t = n.text.to_lowercase();
                        terms.iter().any(|w| t.contains(w.as_str()))
                    })
                    .take(10)
                    .map(|n| json!({"id": format!("note:{}", n.id), "text": n.text, "saved": n.local_date}))
                    .collect();
                Ok(json!(hits))
            },
        ));
    }
    if a.cfg.features.reminders {
        #[derive(Deserialize)]
        struct NewRem {
            text: String,
            when: String,
        }
        {
            let (store, clock, tz) = (store.clone(), clock.clone(), tz.clone());
            let tzname = tz.iana_name().unwrap_or("UTC").to_string();
            tb.add(tool::<NewRem, _>(
                "reminder_create",
                "Schedule a reminder for the user. `when`: local time like '2031-04-10 18:30', '18:30', 'tomorrow 9:00', or 'in 20 minutes'.",
                json!({"type":"object","properties":{"text":{"type":"string","maxLength":500},"when":{"type":"string"}},"required":["text","when"],"additionalProperties":false}),
                move |ctx, r| {
                    let now = clock.now();
                    let due = when::parse(&r.when, now, &tz)?;
                    let (ch, tg) = ctx.channel.split_once(':').unwrap_or((ctx.channel.as_str(), OWNER));
                    if due <= now {
                        return Err("that time has already passed".into());
                    }
                    let id = store.lock().unwrap().add_reminder(&ctx.principal, &r.text, due.as_second(), &tzname, ch, tg, now.as_second())?;
                    let local = due.to_zoned(tz.clone()).strftime("%a %b %-d %H:%M %Z").to_string();
                    Ok(json!({"scheduled": id, "at": local, "delivery": if ch == "inbox" { "your tern inbox: delivered while `tern serve` or a chat is open; otherwise it shows as overdue next time".to_string() } else { format!("{ch}, while `tern serve` is running") }}))
                },
            ));
        }
        {
            let (store, tz) = (store.clone(), tz.clone());
            tb.add(tool::<Value, _>(
                "reminder_list",
                "List the user's reminders and their status.",
                json!({"type":"object","properties":{}}),
                move |ctx, _| {
                    let rs = store.lock().unwrap().reminders(Some(&ctx.principal))?;
                    Ok(json!(rs.iter().map(|r| json!({"id": r.id, "text": r.text, "status": r.status, "at": when::show(r.due_at, &tz)})).collect::<Vec<_>>()))
                },
            ));
        }
        {
            let store = store.clone();
            tb.add(tool::<Id, _>(
                "reminder_cancel",
                "Cancel one reminder by id.",
                json!({"type":"object","properties":{"id":{"type":"integer"}},"required":["id"],"additionalProperties":false}),
                move |ctx, i| {
                    let ok = store.lock().unwrap().set_reminder_status(&ctx.principal, i.id, &["scheduled", "paused"], "cancelled", "cancelled by owner")?;
                    if ok { Ok(json!({"cancelled": i.id})) } else { Err(format!("reminder {} is no longer pending", i.id)) }
                },
            ));
        }
    }
    if a.cfg.features.messaging {
        tb.add(tool::<Value, _>(
            "send_message",
            "Send a message to someone other than the user. Always requires the user's one-time approval. `to` is 'channel:recipient'.",
            json!({"type":"object","properties":{"to":{"type":"string"},"text":{"type":"string","maxLength":2000}},"required":["to","text"],"additionalProperties":false}),
            |_, _| Err("send_message runs only through the approval path".into()),
        ));
    }
    if !a.cfg.features.skills.is_empty() {
        let home = a.home.clone();
        let selected = a.cfg.features.skills.clone();
        #[derive(Deserialize)]
        struct Name {
            name: String,
        }
        tb.add(tool::<Name, _>(
            "skill_read",
            "Load the full instructions of one selected skill.",
            json!({"type":"object","properties":{"name":{"type":"string"}},"required":["name"],"additionalProperties":false}),
            move |_, n| {
                if !selected.contains(&n.name) {
                    return Err(format!("skill {} is not selected", n.name));
                }
                skills::body(&home, &n.name)
            },
        ));
    }
}
