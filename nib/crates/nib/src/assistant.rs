//! One turn of the assistant, from a message to a saved answer.
//!
//! The context strategy and the loop are replaceable. This file is the part
//! that is not: permissions, limits, stopping, metering and the record.

use std::{
    collections::HashSet,
    path::Path,
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicI64, AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};

use async_trait::async_trait;
use nib_gate::{Permit, Via};
use nib_model::{Destination, End, Event, Message, Provider, Request, Response, Stop, ToolCall, ToolSpec};
use nib_turn::{
    Brief, Context, Derived, Driver, Effect, Halt, Host, Kind, Material, Passage, ToolError, ToolResult, Tools, tool,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio_util::sync::CancellationToken;

use crate::{
    config::{Config, Model},
    offline::Offline,
    outbox::Destinations,
    part::{Answer, Client, Desk, Edition, Question, Show},
    store::{NewMessage, Result, Store, say},
    when::Clock,
};

pub struct Assistant {
    pub edition: Edition,
    pub store: Arc<Store>,
    provider: Mutex<Option<(Model, Arc<dyn Provider>)>>,
}

/// Where a message belongs.
pub struct Chat {
    pub space: i64,
    pub shared: bool,
    pub via: String,
    pub recipient: String,
    pub history: History,
}

pub enum History {
    Saved(i64),
    /// Kept only in this process. Nothing about it is written down.
    Temporary(Mutex<Vec<Message>>),
}

impl Chat {
    /// A private conversation at this computer.
    pub fn private(space: i64, conversation: i64) -> Self {
        Self {
            space,
            shared: false,
            via: "terminal".into(),
            recipient: "you".into(),
            history: History::Saved(conversation),
        }
    }
    pub fn temporary(space: i64) -> Self {
        Self {
            space,
            shared: false,
            via: "terminal".into(),
            recipient: "you".into(),
            history: History::Temporary(Mutex::default()),
        }
    }
}

/// What a turn did. It holds references, sizes and counts, never private text.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Report {
    /// done, stopped, limited, incomplete, failed
    pub ended: String,
    /// Why, when it did not simply finish.
    pub why: Option<String>,
    pub context: String,
    #[serde(rename = "loop")]
    pub driver: String,
    pub destination: Option<Destination>,
    /// Saved passages whose text was sent.
    pub used: Vec<String>,
    /// Passages the strategy considered and left out.
    pub omitted: Vec<String>,
    pub input: InputSize,
    pub requests: Vec<Asked>,
    pub calls: Vec<Called>,
    /// Local work before the first request began, in microseconds.
    pub prepare_us: u64,
    /// Until the first text arrived, in milliseconds.
    pub first_text_ms: Option<u64>,
    pub total_ms: u64,
}

/// Where the bytes of the first request came from.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct InputSize {
    pub instructions: usize,
    pub offers: Vec<(String, usize)>,
    pub tools: Vec<(String, usize)>,
    pub system: usize,
    pub messages: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Asked {
    /// `answer`, or `context` for a request the strategy made.
    pub purpose: String,
    pub bytes: usize,
    pub input_tokens: u64,
    pub output_tokens: u64,
    /// True when the provider did not report usage.
    pub estimated: bool,
    pub cached_tokens: u64,
    pub ms: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Called {
    pub tool: String,
    pub script: bool,
    /// ok, partial, denied, failed, stopped, uncertain, rejected
    pub state: String,
    pub bytes: usize,
    pub ms: u64,
}

impl Report {
    pub fn tokens(&self) -> (u64, u64, bool) {
        self.requests
            .iter()
            .fold((0, 0, false), |t, r| (t.0 + r.input_tokens, t.1 + r.output_tokens, t.2 || r.estimated))
    }
    /// An estimate from the prices in local.toml, if there are any.
    pub fn dollars(&self, model: &Model) -> Option<f64> {
        let (input, output, _) = self.tokens();
        Some((input as f64 * model.input_price? + output as f64 * model.output_price?) / 1e6)
    }
}

pub struct Outcome {
    pub turn: Option<i64>,
    pub text: String,
    pub report: Report,
    /// The first request exactly as sent. Kept in memory only.
    pub request: Option<Request>,
}

impl Assistant {
    pub fn open(home: &Path, edition: Edition, clock: Arc<dyn Clock>) -> Result<Arc<Self>> {
        let config = Config::load(home)?;
        let zone = crate::when::zone(config.local.zone.as_deref().unwrap_or(""))?;
        let store = Arc::new(Store::open(home, clock, zone)?);
        Ok(Arc::new(Self { edition, store, provider: Mutex::default() }))
    }

    pub fn config(&self) -> Result<Config> {
        Config::load(&self.store.home)
    }

    /// The provider for the configured model. Reused until the choice changes.
    pub fn provider(&self, config: &Config) -> Result<Arc<dyn Provider>> {
        if let Some(provider) = &self.edition.provider {
            return Ok(provider.clone());
        }
        let Some(model) = &config.local.model else {
            return say("no model is chosen yet. Run `nib setup`");
        };
        let mut held = self.provider.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some((held, provider)) = held.as_ref()
            && held == model
        {
            return Ok(provider.clone());
        }
        let provider: Arc<dyn Provider> = if model.protocol == "offline" {
            Arc::new(Offline)
        } else {
            Arc::new(nib_provider::Remote::new(model.route(&config.home)?)?)
        };
        *held = Some((model.clone(), provider.clone()));
        Ok(provider)
    }

    /// Every destination that is switched on, plus the terminal if given.
    pub fn destinations(&self, config: &Config) -> Destinations {
        let mut all = Destinations::default();
        for part in self.edition.parts.iter().filter(|p| config.feature(p.name())) {
            if let Some(destination) = part.destination(config) {
                all.add(destination);
            }
        }
        all
    }

    /// Where something scheduled can go: the terminal, or a paired app that is
    /// on. Returns the destination and its recipient.
    pub fn place(&self, config: &Config, space: i64, name: &str) -> Result<(String, String), String> {
        if name == "terminal" {
            return Ok(("terminal".into(), "you".into()));
        }
        match self.store.linked_chat(name, space)? {
            Some(chat) if config.feature(name) => Ok((name.into(), chat)),
            Some(_) => Err(format!("{name} is off. `nib on {name}` first")),
            None => Err(format!("{name} is not paired. Choose terminal, or pair it with `nib {name} pair`")),
        }
    }

    /// Every tool the switched-on parts offer in a private chat here.
    pub fn tool_list(self: &Arc<Self>, config: &Config, space: i64) -> Result<Vec<(String, ToolSpec, Effect)>> {
        let desk = Arc::new(Desk {
            store: self.store.clone(),
            config: Arc::new(config.clone()),
            space,
            conversation: None,
            turn: None,
            message: None,
            via: "terminal".into(),
            recipient: "you".into(),
            stop: CancellationToken::new(),
            client: Arc::new(crate::part::Quiet),
            destinations: Destinations::default(),
            run: OnceLock::new(),
            asking: AtomicUsize::new(0),
            let_go: Mutex::default(),
        });
        let mut all = vec![];
        for part in self.edition.parts.iter().filter(|p| config.feature(p.name())) {
            all.extend(part.tools(&desk).iter().map(|t| (part.name().to_string(), t.spec(), t.effect())));
        }
        Ok(all)
    }

    /// Answer one message.
    pub async fn turn(
        &self,
        chat: &Chat,
        text: &str,
        client: Arc<dyn Client>,
        stop: CancellationToken,
        destinations: Destinations,
    ) -> Result<Outcome> {
        let began = Instant::now();
        let config = Arc::new(self.config()?);
        let missing = |what: &str, name: &str| {
            format!(
                "this edition has no {what} called {name:?}. Nothing was sent. Choose another with `nib set {what} NAME`"
            )
        };
        let context =
            self.edition.contexts.get(config.context()).ok_or_else(|| missing("context", config.context()))?;
        let driver = self.edition.drivers.get(config.driver()).ok_or_else(|| missing("loop", config.driver()))?;
        let provider = self.provider(&config)?;

        // The question is durable before anything acts on it.
        let (conversation, turn, message) = match &chat.history {
            History::Saved(conversation) => {
                let turn = self.store.begin_turn(*conversation)?;
                let message = self.store.add_message(NewMessage {
                    conversation: *conversation,
                    turn: Some(turn),
                    kind: Kind::Said,
                    text,
                    state: "whole",
                })?;
                (Some(*conversation), Some(turn), Some(message))
            }
            History::Temporary(_) => (None, None, None),
        };
        let desk = Arc::new(Desk {
            store: self.store.clone(),
            config: config.clone(),
            space: chat.space,
            conversation,
            turn,
            message,
            via: chat.via.clone(),
            recipient: chat.recipient.clone(),
            stop: stop.clone(),
            client: client.clone(),
            destinations,
            run: OnceLock::new(),
            asking: AtomicUsize::new(0),
            let_go: Mutex::default(),
        });

        let (mut tools, mut offers) = (Tools::default(), vec![]);
        for part in self.edition.parts.iter().filter(|p| config.feature(p.name())) {
            if chat.shared && !part.for_shared_rooms() {
                continue;
            }
            for tool in part.tools(&desk) {
                // A temporary chat reads and keeps nothing.
                if conversation.is_none() && tool.effect() != Effect::Pure {
                    continue;
                }
                if config.access(&tool.spec().name, tool.effect()).direct != Permit::Off {
                    tools.add(tool)?;
                }
            }
            if conversation.is_some()
                && let Some(offer) = part.offer(&desk, text)
            {
                offers.push((part.name().to_string(), offer));
            }
        }

        let run = Arc::new(Run {
            question: text.to_string(),
            history: match &chat.history {
                History::Temporary(messages) => Some(lock(messages).clone()),
                History::Saved(_) => None,
            },
            desk: desk.clone(),
            tools,
            offers,
            context: context.clone(),
            provider,
            began,
            seen: Mutex::default(),
            report: Mutex::new(Report {
                context: config.context().into(),
                driver: config.driver().into(),
                ..Report::default()
            }),
            request: Mutex::default(),
            partial: Mutex::default(),
            calls: AtomicUsize::new(0),
            current: AtomicI64::new(0),
        });
        let _ = desk.run.set(Arc::downgrade(&run));

        let mut new = vec![];
        let ended = run.clone().drive(driver.clone(), &mut new).await;
        self.finish(chat, &run, ended, new)
    }

    fn finish(&self, chat: &Chat, run: &Run, ended: Result<Stop, Halt>, new: Vec<Message>) -> Result<Outcome> {
        let (state, why) = match ended {
            Ok(Stop::Finished | Stop::Tools) => ("done", None),
            Ok(Stop::Cancelled) | Err(Halt::Stopped) => ("stopped", None),
            Ok(Stop::Truncated) => ("incomplete", Some("the answer hit the output limit".into())),
            Ok(Stop::Refused(why)) => ("failed", Some(format!("the provider withheld the answer ({why})"))),
            Ok(Stop::Incomplete(why)) => ("incomplete", Some(why)),
            Ok(Stop::Failed(failure)) => ("failed", Some(explain(&failure, run.provider.destination()))),
            Err(Halt::Limit(why)) => ("limited", Some(why)),
            Err(Halt::Context(why)) => ("failed", Some(why)),
        };
        let mut report = lock(&run.report).clone();
        report.ended = state.into();
        report.why = why;
        report.total_ms = run.began.elapsed().as_millis() as u64;

        let said = |m: &Message| match m {
            Message::Assistant { text, .. } if !text.is_empty() => Some(text.clone()),
            _ => None,
        };
        let mut text = new.iter().filter_map(said).collect::<Vec<_>>().join("\n\n");
        let partial = std::mem::take(&mut *lock(&run.partial));
        if text.is_empty() {
            text = partial;
        }
        match &chat.history {
            History::Saved(conversation) => {
                let turn = run.desk.turn.expect("a saved chat has a turn");
                let whole = if state == "done" { "whole" } else { "interrupted" };
                if !text.is_empty() || !new.is_empty() {
                    self.store.add_message(NewMessage {
                        conversation: *conversation,
                        turn: Some(turn),
                        kind: Kind::Replied,
                        text: &text,
                        state: whole,
                    })?;
                }
                self.store.end_turn(turn, state, &report)?;
            }
            History::Temporary(messages) => {
                let mut messages = lock(messages);
                messages.push(Message::user(&run.question));
                messages.extend(new);
            }
        }
        Ok(Outcome { turn: run.desk.turn, text, report, request: lock(&run.request).take() })
    }
}

/// A provider failure as something the owner can do something about.
fn explain(failure: &nib_model::Failure, to: Destination) -> String {
    use nib_model::FailureKind as F;
    let (model, host, message) = (&to.model, &to.host, &failure.message);
    match failure.kind {
        F::Credential => format!("{host} rejected the key ({message}). Set it again with `nib setup`"),
        F::Model => format!("{host} has no model called {model} for this account ({message})"),
        F::Busy => format!("{host} is busy or over its limit ({message}). Nothing was retried"),
        F::Unreachable => format!("nothing answered at {host} ({message})"),
        F::Rejected => format!("{host} did not accept the request ({message})"),
        F::Other => message.clone(),
    }
}

/// How long one tool may work.
const TOOL_SECONDS: u64 = 120;

/// The managed side of one turn. Implements what a strategy and a loop see.
pub struct Run {
    question: String,
    /// The earlier messages of a temporary chat.
    history: Option<Vec<Message>>,
    desk: Arc<Desk>,
    tools: Tools,
    offers: Vec<(String, String)>,
    context: Arc<dyn Context>,
    provider: Arc<dyn Provider>,
    began: Instant,
    /// Every passage handed to the strategy.
    seen: Mutex<HashSet<String>>,
    report: Mutex<Report>,
    request: Mutex<Option<Request>>,
    /// Text that streamed before a loop could record it.
    partial: Mutex<String>,
    calls: AtomicUsize,
    current: AtomicI64,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl Run {
    async fn drive(self: Arc<Self>, driver: Arc<dyn Driver>, out: &mut Vec<Message>) -> Result<Stop, Halt> {
        let limit = self.desk.config.local.limits.seconds_per_turn;
        let running = driver.run(self.as_ref(), out);
        tokio::pin!(running);
        tokio::select! {
            ended = &mut running => return ended,
            () = self.desk.stop.cancelled() => {}
            () = self.desk.seconds_of_work(limit) => {
                self.record_stop();
                self.desk.stop.cancel();
                // Give accepted work a moment to report what happened.
                let _ = tokio::time::timeout(Duration::from_secs(2), &mut running).await;
                return Err(Halt::Limit(format!("it ran for {} seconds", limit)));
            }
        }
        // From here on this turn can authorize nothing new.
        self.record_stop();
        match tokio::time::timeout(Duration::from_secs(2), running).await {
            Ok(_) | Err(_) => Err(Halt::Stopped),
        }
    }

    fn record_stop(&self) {
        if let Some(turn) = self.desk.turn
            && let Err(e) = self.desk.store.stop_turn(turn)
        {
            self.desk.client.show(Show::Notice(&format!("the stop could not be recorded: {e}")));
        }
    }

    fn permit(&self, via: Via, name: &str, tool: &dyn nib_turn::Tool) -> Permit {
        let effect = tool.effect();
        let mut access = self.desk.config.access(name, effect);
        // A script cannot start another one, whatever the settings say.
        access.script &= !tool.starts_calls();
        // For a script, keeping records counts as acting.
        let acts = if via == Via::Script { effect > Effect::Read } else { effect == Effect::Act };
        nib_gate::may_call(access, via, acts, self.desk.stop.is_cancelled())
    }

    pub(crate) fn script_tools(&self) -> Vec<(ToolSpec, Option<String>)> {
        let mut out = vec![];
        for (name, tool) in self.tools.iter() {
            if self.permit(Via::Script, name, tool.as_ref()) == Permit::On {
                out.push((tool.spec(), tool.returns()));
            }
        }
        out
    }

    pub(crate) fn current_call(&self) -> i64 {
        self.current.load(Ordering::Relaxed)
    }

    /// The only way any tool runs: by the loop, or by a script.
    pub(crate) async fn call_as(&self, via: Via, parent: Option<i64>, name: &str, arguments: Value) -> ToolResult {
        let (began, script) = (Instant::now(), via == Via::Script);
        let store = &self.desk.store;
        let mut kept = 0;
        if self.desk.turn.is_some() {
            // Scripts can pass private rows as arguments, so keep only the size.
            let shown = if script { format!("({} bytes)", arguments.to_string().len()) } else { arguments.to_string() };
            let via = if script { "script" } else { "direct" };
            kept = store
                .begin_call(self.desk.turn, parent, via, name, &shown)
                .map_err(|e| ToolError::Failed(e.to_string()))?;
        }
        self.desk.client.show(Show::Call { tool: name, arguments: &arguments, script });
        let result = self.checked(via, name, arguments, kept).await;
        let ms = began.elapsed().as_millis() as u64;
        let (state, bytes, note) = match &result {
            Ok(out) if out.complete => ("ok", out.data.to_string().len(), String::new()),
            Ok(out) => ("partial", out.data.to_string().len(), "incomplete".into()),
            Err(e) => {
                let state = match e {
                    ToolError::Unknown(_) | ToolError::Arguments(_) => "rejected",
                    ToolError::Denied(_) => "denied",
                    ToolError::Stopped => "stopped",
                    ToolError::Failed(_) => "failed",
                    ToolError::Uncertain(_) => "uncertain",
                };
                (state, 0, e.to_string())
            }
        };
        if kept != 0
            && let Err(e) =
                store.end_call(kept, state, bytes, Some(&note).filter(|n| !n.is_empty()).map(String::as_str), ms)
        {
            self.desk.client.show(Show::Notice(&e.to_string()));
        }
        lock(&self.report).calls.push(Called { tool: name.into(), script, state: state.into(), bytes, ms });
        self.desk.client.show(Show::CallDone { tool: name, ok: result.is_ok(), note: &note, ms, script });
        result
    }

    async fn checked(&self, via: Via, name: &str, arguments: Value, record: i64) -> ToolResult {
        if self.desk.stop.is_cancelled() {
            return Err(ToolError::Stopped);
        }
        let limit = self.desk.config.local.limits.calls_per_turn;
        if self.calls.fetch_add(1, Ordering::Relaxed) >= limit {
            return Err(ToolError::Denied(format!("this turn already made {limit} tool calls")));
        }
        let tool = self.tools.get(name).ok_or_else(|| ToolError::Unknown(name.into()))?;
        tool::check(&tool.spec().parameters, &arguments).map_err(ToolError::Arguments)?;
        match self.permit(via, name, tool.as_ref()) {
            Permit::On => {}
            Permit::Off if self.desk.stop.is_cancelled() => return Err(ToolError::Stopped),
            Permit::Off if via == Via::Script => {
                return Err(ToolError::Denied(format!("scripts may not call {name}")));
            }
            Permit::Off => return Err(ToolError::Denied(format!("{name} is switched off"))),
            Permit::Ask => {
                let question = Question { title: format!("Allow {name}?"), detail: pretty(&arguments), action: None };
                match self.desk.decide(&question).await.ok_or(ToolError::Stopped)? {
                    Answer::Yes => {}
                    Answer::No => return Err(ToolError::Denied("the owner said no".into())),
                    Answer::Later => {
                        return Err(ToolError::Denied("it needs approval and nobody is here to give it".into()));
                    }
                }
                if self.desk.stop.is_cancelled() {
                    return Err(ToolError::Stopped);
                }
            }
        }
        if via == Via::Direct {
            self.current.store(record, Ordering::Relaxed);
        }
        let call = tool.call(arguments);
        let limit = self.desk.seconds_of_work(TOOL_SECONDS);
        if tool.effect() <= Effect::Read {
            // A read can simply be abandoned.
            tokio::select! {
                result = call => result,
                () = self.desk.stop.cancelled() => Err(ToolError::Stopped),
                () = limit => Err(ToolError::Failed(format!("it took longer than {TOOL_SECONDS} seconds"))),
            }
        } else {
            tokio::select! {
                result = call => result,
                () = limit => Err(ToolError::Uncertain(format!("it took longer than {TOOL_SECONDS} seconds"))),
            }
        }
    }

    /// Send one request. Both the loop and the strategy end up here.
    pub(crate) async fn ask(&self, mut request: Request, purpose: &str) -> Result<Response, Halt> {
        if self.desk.stop.is_cancelled() {
            return Err(Halt::Stopped);
        }
        let config = &self.desk.config;
        let limits = &config.local.limits;
        let size = request.bytes();
        if size > limits.input_bytes {
            return Err(Halt::Context(format!(
                "the input would be {size} bytes, above the limit of {}. Nothing was sent",
                limits.input_bytes
            )));
        }
        if lock(&self.report).requests.len() >= limits.requests_per_turn {
            return Err(Halt::Limit(format!("it already made {} model requests", limits.requests_per_turn)));
        }
        let model = config.local.model.as_ref();
        request.max_output_tokens = request.max_output_tokens.or(model.and_then(|m| m.max_output_tokens));
        request.temperature = request.temperature.or(model.and_then(|m| m.temperature));

        // Permission can change while a turn runs, so look again now.
        // What this turn itself forgot or replaced is no reason to stop.
        let own = lock(&self.desk.let_go).clone();
        let used: Vec<String> = lock(&self.report).used.iter().filter(|id| !own.contains(*id)).cloned().collect();
        let allowed = self.desk.store.all_allowed(self.desk.space, &used).map_err(|e| Halt::Context(e.to_string()))?;
        if !allowed {
            return Err(Halt::Context(
                "something in this turn was just forgotten, so nothing was sent. Ask again".into(),
            ));
        }

        let estimate = request.estimated_tokens();
        let reserve = estimate + u64::from(request.max_output_tokens.unwrap_or(1024));
        let reservation =
            self.desk.store.reserve(limits.tokens_per_day, reserve).map_err(|e| Halt::Limit(e.to_string()))?;

        let answering = purpose == "answer";
        {
            let mut report = lock(&self.report);
            if report.requests.is_empty() {
                report.prepare_us = self.began.elapsed().as_micros() as u64;
                report.destination = Some(self.provider.destination());
            }
        }
        if answering {
            let mut first = lock(&self.request);
            if first.is_none() {
                *first = Some(request.clone());
            }
            lock(&self.partial).clear();
        }
        self.desk.client.show(Show::Waiting);
        let sent = Instant::now();
        let mut streamed = String::new();
        let collecting = nib_model::collect(self.provider.stream(request), |event| match event {
            Event::Text(text) => {
                streamed.push_str(text);
                if answering {
                    lock(&self.report).first_text_ms.get_or_insert(self.began.elapsed().as_millis() as u64);
                    lock(&self.partial).push_str(text);
                    self.desk.client.show(Show::Text(text));
                }
            }
            Event::Thinking(text) => self.desk.client.show(Show::Thinking(text)),
            Event::Notice(text) => self.desk.client.show(Show::Notice(text)),
            Event::End(_) => {}
        });
        let done = tokio::select! {
            biased;
            () = self.desk.stop.cancelled() => None,
            response = collecting => Some(response),
        };
        let response = done.unwrap_or_else(|| Response { text: streamed, end: End::new(Stop::Cancelled) });

        let usage = response.end.usage;
        // Without a count from the provider, tool arguments and programs are
        // output too.
        let written = response.text.len()
            + response.end.calls.iter().map(|c| c.name.len() + c.arguments.to_string().len()).sum::<usize>();
        let output = usage.map_or(written.div_ceil(4) as u64, |u| u.output);
        let input = usage.map_or(estimate, |u| u.input);
        if let Err(e) = self.desk.store.settle(reservation, input + output) {
            self.desk.client.show(Show::Notice(&e.to_string()));
        }
        lock(&self.report).requests.push(Asked {
            purpose: purpose.into(),
            bytes: size,
            input_tokens: input,
            output_tokens: output,
            estimated: usage.is_none(),
            cached_tokens: usage.map_or(0, |u| u.cached),
            ms: sent.elapsed().as_millis() as u64,
        });
        Ok(response)
    }

    /// Each strategy keeps its own derived text.
    fn own(&self, key: &str) -> String {
        format!("{}/{key}", self.desk.config.context())
    }

    fn hand_out(&self, passages: Result<Vec<Passage>>) -> Result<Vec<Passage>, String> {
        let passages = passages?;
        lock(&self.seen).extend(passages.iter().map(|p| p.id.clone()));
        Ok(passages)
    }
}

fn pretty(arguments: &Value) -> String {
    match arguments.as_object() {
        Some(map) => map
            .iter()
            .map(|(k, v)| format!("{k}: {}", v.as_str().map_or_else(|| v.to_string(), str::to_string)))
            .collect::<Vec<_>>()
            .join("\n"),
        None => arguments.to_string(),
    }
}

#[async_trait]
impl Host for Run {
    fn question(&self) -> &str {
        &self.question
    }

    async fn context(&self) -> Result<Request, Halt> {
        let config = &self.desk.config;
        let tools = self.tools.specs();
        let brief = Brief {
            now: self.desk.store.moment(),
            instructions: config.instructions().to_string(),
            offers: self.offers.iter().map(|(_, text)| text.clone()).collect(),
            question: self.question.clone(),
            tools: tools.clone(),
            max_bytes: config.local.limits.input_bytes,
        };
        let mut chosen = self
            .context
            .select(&brief, self)
            .await
            .map_err(|why| if self.desk.stop.is_cancelled() { Halt::Stopped } else { Halt::Context(why) })?;
        if let Some(history) = &self.history {
            // The strategy saw no saved history. Put this chat's own back.
            let question = chosen.messages.pop();
            chosen.messages.extend(history.iter().cloned());
            chosen.messages.extend(question);
        }
        {
            let seen = lock(&self.seen);
            if let Some(invented) = chosen.used.iter().find(|id| !seen.contains(*id)) {
                return Err(Halt::Context(format!(
                    "the {} context strategy cited {invented}, which it was never given. Nothing was sent",
                    config.context()
                )));
            }
        }
        if chosen.messages.is_empty() {
            return Err(Halt::Context(format!("the {} context strategy produced no messages", config.context())));
        }
        let mut report = lock(&self.report);
        report.used = chosen.used;
        report.omitted = chosen.omitted;
        report.input = InputSize {
            instructions: config.instructions().len(),
            offers: self.offers.iter().map(|(name, text)| (name.clone(), text.len())).collect(),
            tools: tools.iter().map(|t| (t.name.clone(), t.bytes())).collect(),
            system: chosen.system.len(),
            messages: chosen.messages.iter().map(Message::bytes).sum(),
        };
        Ok(Request { system: chosen.system, messages: chosen.messages, tools, ..Request::default() })
    }

    async fn infer(&self, request: Request) -> Result<Response, Halt> {
        self.ask(request, "answer").await
    }

    async fn call(&self, call: &ToolCall) -> ToolResult {
        self.call_as(Via::Direct, None, &call.name, call.arguments.clone()).await
    }

    async fn say(&self, text: &str) {
        lock(&self.partial).push_str(text);
        self.desk.client.show(Show::Text(text));
    }
}

#[async_trait]
impl Material for Run {
    fn messages(&self, before: Option<&str>, limit: usize) -> Result<Vec<Passage>, String> {
        let Some(conversation) = self.desk.conversation else { return Ok(vec![]) };
        let before = match before {
            Some(reference) => match crate::store::split_ref(reference) {
                Some(('m', id)) => Some(id),
                _ => return Err(format!("{reference} is not a message")),
            },
            None => self.desk.message,
        };
        self.hand_out(self.desk.store.passages(conversation, before, limit.min(200)))
    }

    fn notes(&self, limit: usize) -> Result<Vec<Passage>, String> {
        if self.desk.conversation.is_none() || !self.desk.config.feature("notes") {
            return Ok(vec![]);
        }
        self.hand_out(self.desk.store.note_passages(self.desk.space, limit.min(1000)))
    }

    fn search(&self, words: &str, limit: usize) -> Result<Vec<Passage>, String> {
        let config = &self.desk.config;
        if self.desk.conversation.is_none() {
            return Ok(vec![]);
        }
        let mut found = self.desk.store.search(self.desk.space, words, self.desk.message, limit.min(200))?;
        found.retain(|p| config.feature(if p.kind == Kind::Note { "notes" } else { "history" }));
        self.hand_out(Ok(found))
    }

    fn derived(&self, key: &str) -> Result<Option<Derived>, String> {
        let Some(conversation) = self.desk.conversation else { return Ok(None) };
        let found = self.desk.store.derived(conversation, &self.own(key))?;
        if let Some(derived) = &found {
            lock(&self.seen).extend(derived.sources.iter().cloned());
        }
        Ok(found)
    }

    fn keep_derived(&self, key: &str, derived: &Derived) -> Result<(), String> {
        let seen = lock(&self.seen);
        if let Some(invented) = derived.sources.iter().find(|id| !seen.contains(*id)) {
            return Err(format!("{invented} was never handed out"));
        }
        drop(seen);
        match self.desk.conversation {
            Some(c) => Ok(self.desk.store.keep_derived(c, &self.own(key), derived)?),
            None => Ok(()),
        }
    }

    async fn infer(&self, request: Request) -> Result<Response, String> {
        self.ask(request, "context").await.map_err(|halt| match halt {
            Halt::Stopped => "stopped".to_string(),
            Halt::Limit(why) | Halt::Context(why) => why,
        })
    }
}
