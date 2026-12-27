//! How anything is added to the assistant.
//!
//! A [`Part`] is one optional feature. The official ones use this trait and
//! nothing else, so an outside author can do whatever they do. A part that is
//! switched off is never asked for anything.

use std::{
    collections::BTreeMap,
    sync::{Arc, Weak},
};

use async_trait::async_trait;
use nib_turn::{Context, Driver, Tool};
use serde_json::Value;
use tokio_util::sync::CancellationToken;

use crate::{
    assistant::{Assistant, Run},
    config::Config,
    outbox::Destination,
    store::Store,
};

#[async_trait]
pub trait Part: Send + Sync {
    /// The feature name people switch on and off.
    fn name(&self) -> &str;
    /// One line for people: what it adds and what it can reach.
    fn about(&self) -> &str;
    /// Whether it may be used in a shared room. Say yes only when everything
    /// it reads belongs to the room.
    fn for_shared_rooms(&self) -> bool {
        false
    }
    /// Tools for one turn.
    fn tools(&self, _desk: &Arc<Desk>) -> Vec<Arc<dyn Tool>> {
        vec![]
    }
    /// Text to offer the context strategy for this question.
    fn offer(&self, _desk: &Desk, _question: &str) -> Option<String> {
        None
    }
    /// Somewhere reminders and approved messages can go.
    fn destination(&self, _config: &Config) -> Option<Arc<dyn Destination>> {
        None
    }
    /// Handle `nib NAME ...` for this part, such as pairing an account.
    async fn command(&self, _assistant: &Arc<Assistant>, _arguments: &[String]) -> Result<(), String> {
        Err(format!("{} has no commands of its own", self.name()))
    }
    /// Work to do while `nib up` runs. Returns when `stop` fires.
    async fn run(&self, _assistant: Arc<Assistant>, _stop: CancellationToken) -> Result<(), String> {
        Ok(())
    }
}

/// What a tool made for one turn can use.
pub struct Desk {
    pub store: Arc<Store>,
    pub config: Arc<Config>,
    pub space: i64,
    pub conversation: Option<i64>,
    pub turn: Option<i64>,
    /// The message being answered.
    pub message: Option<i64>,
    /// Where the person is, for reminders they ask for here.
    pub via: String,
    pub recipient: String,
    pub stop: CancellationToken,
    pub client: Arc<dyn Client>,
    pub destinations: crate::outbox::Destinations,
    pub(crate) run: std::sync::OnceLock<Weak<Run>>,
    /// Questions the person is looking at.
    pub(crate) asking: std::sync::atomic::AtomicUsize,
    /// Notes and messages this turn itself forgot or replaced.
    pub(crate) let_go: std::sync::Mutex<std::collections::HashSet<String>>,
}

impl Desk {
    /// Go on after this turn changed something it had read. A change made
    /// anywhere else still stops the turn before its next request.
    pub fn let_go(&self, references: impl IntoIterator<Item = String>) {
        self.let_go.lock().unwrap_or_else(std::sync::PoisonError::into_inner).extend(references);
    }
    /// Put a decision to the person. Time they take does not count against the
    /// limits on tools and turns. `None` means the turn was stopped first.
    pub async fn decide(&self, question: &Question) -> Option<Answer> {
        struct Asking<'a>(&'a std::sync::atomic::AtomicUsize);
        impl Drop for Asking<'_> {
            fn drop(&mut self) {
                self.0.fetch_sub(1, std::sync::atomic::Ordering::Relaxed);
            }
        }
        self.asking.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let _asking = Asking(&self.asking);
        tokio::select! {
            biased;
            () = self.stop.cancelled() => None,
            answer = self.client.decide(question) => Some(answer),
        }
    }
    /// Ends after this many seconds of work, not counting time spent waiting
    /// for the person.
    pub(crate) async fn seconds_of_work(&self, limit: u64) {
        let mut left = limit;
        while left > 0 {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            if self.asking.load(std::sync::atomic::Ordering::Relaxed) == 0 {
                left -= 1;
            }
        }
    }
    /// Call another tool on behalf of a script. The same checks apply, under
    /// the separate grant for scripts.
    pub async fn call_from_script(&self, parent: i64, tool: &str, arguments: Value) -> nib_turn::ToolResult {
        match self.run.get().and_then(Weak::upgrade) {
            Some(run) => run.call_as(nib_gate::Via::Script, Some(parent), tool, arguments).await,
            None => Err(nib_turn::ToolError::Stopped),
        }
    }
    /// The tools a script may call right now, with the type each returns.
    pub fn script_tools(&self) -> Vec<(nib_model::ToolSpec, Option<String>)> {
        self.run.get().and_then(Weak::upgrade).map(|run| run.script_tools()).unwrap_or_default()
    }
    /// Ask the model on behalf of a part. It counts against the same limits
    /// and appears in the trace under `purpose`. The text is not shown.
    pub async fn infer(
        &self,
        request: nib_model::Request,
        purpose: &str,
    ) -> Result<nib_model::Response, nib_turn::Halt> {
        match self.run.get().and_then(Weak::upgrade) {
            Some(run) => run.ask(request, purpose).await,
            None => Err(nib_turn::Halt::Stopped),
        }
    }
    /// The id of the call record a tool is running under.
    pub fn current_call(&self) -> i64 {
        self.run.get().and_then(Weak::upgrade).map_or(0, |run| run.current_call())
    }
}

/// A person's side of the conversation: a terminal, a chat or a program.
#[async_trait]
pub trait Client: Send + Sync {
    fn show(&self, what: Show<'_>);
    /// Put a decision to the person. Only an authenticated control may answer.
    async fn decide(&self, question: &Question) -> Answer;
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Show<'a> {
    /// Waiting for the model.
    Waiting,
    Text(&'a str),
    /// The model is reasoning. The text is not shown by default.
    Thinking(&'a str),
    /// A tool call began. `script` is true for calls made by a script.
    Call {
        tool: &'a str,
        arguments: &'a Value,
        script: bool,
    },
    CallDone {
        tool: &'a str,
        ok: bool,
        note: &'a str,
        ms: u64,
        script: bool,
    },
    Notice(&'a str),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Question {
    pub title: String,
    pub detail: String,
    /// Set when the question is about a recorded action.
    pub action: Option<i64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Answer {
    Yes,
    No,
    /// Nobody is here to answer. The action waits.
    Later,
}

/// A client that shows nothing and never approves.
pub struct Quiet;

#[async_trait]
impl Client for Quiet {
    fn show(&self, _: Show<'_>) {}
    async fn decide(&self, _: &Question) -> Answer {
        Answer::Later
    }
}

/// A complete assistant as its author composed it. The official edition is one
/// of these and gets nothing the others cannot have.
#[derive(Clone)]
pub struct Edition {
    pub name: String,
    pub version: String,
    pub contexts: BTreeMap<String, Arc<dyn Context>>,
    pub drivers: BTreeMap<String, Arc<dyn Driver>>,
    pub parts: Vec<Arc<dyn Part>>,
    /// Use this provider in place of the configured one. For embedding.
    pub provider: Option<Arc<dyn nib_model::Provider>>,
}

impl Edition {
    /// No features at all: a conversation and a model.
    pub fn bare(name: &str, version: &str) -> Self {
        let mut edition = Self {
            name: name.into(),
            version: version.into(),
            contexts: BTreeMap::new(),
            drivers: BTreeMap::new(),
            parts: vec![],
            provider: None,
        };
        edition.contexts.insert("standard".into(), Arc::new(nib_turn::Standard::default()));
        // Four times the room for notes. See `experiments/exceptions`.
        let roomy = nib_turn::Standard { notes_bytes: 16_000, ..Default::default() };
        edition.contexts.insert("roomy".into(), Arc::new(roomy));
        edition.drivers.insert("standard".into(), Arc::new(nib_turn::Loop::default()));
        edition
    }

    /// The assistant most people download.
    pub fn standard() -> Self {
        let mut edition = Self::bare("nib", env!("CARGO_PKG_VERSION"));
        edition.parts = crate::parts::standard();
        edition
    }

    pub fn context(mut self, name: &str, context: impl Context + 'static) -> Self {
        self.contexts.insert(name.into(), Arc::new(context));
        self
    }
    pub fn driver(mut self, name: &str, driver: impl Driver + 'static) -> Self {
        self.drivers.insert(name.into(), Arc::new(driver));
        self
    }
    pub fn part(mut self, part: impl Part + 'static) -> Self {
        self.parts.push(Arc::new(part));
        self
    }
    pub fn without(mut self, part: &str) -> Self {
        self.parts.retain(|p| p.name() != part);
        self
    }
    pub fn provider(mut self, provider: Arc<dyn nib_model::Provider>) -> Self {
        self.provider = Some(provider);
        self
    }
    pub fn has_part(&self, name: &str) -> bool {
        self.parts.iter().any(|p| p.name() == name)
    }
}
