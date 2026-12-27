//! `tern-model`: the whole shared vocabulary for asking a model one thing.
//!
//! A caller builds a [`Request`], hands it to a [`Provider`] with a [`Cancel`]
//! token and an event sink, and gets back exactly one [`Outcome`]. There is no
//! assistant, session, history, tool execution, policy or loader here. Tool
//! *proposals* are plain data; running them is someone else's business.
//!
//! Dependencies: `serde` and `serde_json`. No async runtime: providers return
//! ordinary futures and the caller chooses how to drive them.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll, Waker};

pub mod offline;

/// A boxed future, so providers stay object-safe without a macro crate.
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    User,
    Assistant,
}

/// One piece of a message.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Part {
    Text {
        text: String,
    },
    /// A complete, parsed proposal from the model. Never a fragment.
    ToolCall(ToolCall),
    ToolResult {
        call_id: String,
        content: String,
        is_error: bool,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Message {
    pub role: Role,
    pub parts: Vec<Part>,
}

impl Message {
    pub fn user(text: impl Into<String>) -> Self {
        Message {
            role: Role::User,
            parts: vec![Part::Text { text: text.into() }],
        }
    }
    pub fn assistant(text: impl Into<String>) -> Self {
        Message {
            role: Role::Assistant,
            parts: vec![Part::Text { text: text.into() }],
        }
    }
    /// Concatenated text parts.
    pub fn text(&self) -> String {
        let mut s = String::new();
        for p in &self.parts {
            if let Part::Text { text } = p {
                s.push_str(text);
            }
        }
        s
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ToolCall {
    /// Provider-issued identifier; must be echoed on the matching result.
    pub id: String,
    pub name: String,
    /// Always a complete JSON value (object for well-behaved providers).
    pub arguments: Value,
}

/// What a model is told about one operation it may propose.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    /// JSON Schema for the arguments object.
    pub parameters: Value,
}

/// The entire request. The caller supplies every byte the model will see.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Request {
    pub system: Option<String>,
    pub messages: Vec<Message>,
    pub tools: Vec<ToolSpec>,
    pub max_tokens: Option<u32>,
    pub temperature: Option<f32>,
    /// Opaque provider-specific state returned by a previous [`Outcome`].
    pub continuation: Option<Value>,
}

impl Request {
    pub fn ask(question: impl Into<String>) -> Self {
        Request {
            messages: vec![Message::user(question)],
            ..Default::default()
        }
    }
    /// Rough size estimate: ~4 bytes per token. Labelled an estimate everywhere it is shown.
    pub fn estimated_tokens(&self) -> usize {
        let mut bytes = self.system.as_ref().map_or(0, |s| s.len());
        for m in &self.messages {
            for p in &m.parts {
                bytes += match p {
                    Part::Text { text } => text.len(),
                    Part::ToolCall(c) => c.name.len() + c.arguments.to_string().len(),
                    Part::ToolResult { content, .. } => content.len(),
                };
            }
        }
        for t in &self.tools {
            bytes += t.name.len() + t.description.len() + t.parameters.to_string().len();
        }
        bytes.div_ceil(4)
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Usage {
    pub input_tokens: Option<u32>,
    pub output_tokens: Option<u32>,
}

/// Streamed while a request is in flight.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    TextDelta {
        text: String,
    },
    /// The model began proposing a call. Arguments are not usable yet.
    ToolCallStarted {
        id: String,
        name: String,
    },
    /// Something the caller should be able to see: a retry, truncation, an
    /// unsupported feature that was dropped, missing usage.
    Notice {
        text: String,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Finish {
    /// The model finished normally.
    Stop,
    /// The model proposed these complete calls and is waiting for results.
    ToolCalls { calls: Vec<ToolCall> },
    /// Output hit the token limit; text is truncated.
    Length,
    /// The caller cancelled. Partial text is in the outcome.
    Cancelled,
    /// The transport ended before the provider said it was done.
    Incomplete { detail: String },
    /// The provider refused or failed.
    Failed { error: ProviderError },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ProviderError {
    pub kind: ErrorKind,
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorKind {
    /// No credential configured, or the credential was rejected.
    Auth,
    /// The model name is unknown or unavailable at this destination.
    UnknownModel,
    RateLimited,
    /// Could not reach the destination.
    Unreachable,
    /// The request was malformed or used an unsupported feature.
    BadRequest,
    Other,
}

/// The single terminal result of a request.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Outcome {
    pub finish: Finish,
    /// All text produced, including partial text on cancellation.
    pub text: String,
    pub usage: Option<Usage>,
    /// Provider-specific state to hand back on the next request, if any.
    pub continuation: Option<Value>,
}

impl Outcome {
    pub fn failed(kind: ErrorKind, message: impl Into<String>) -> Self {
        Outcome {
            finish: Finish::Failed {
                error: ProviderError {
                    kind,
                    message: message.into(),
                },
            },
            text: String::new(),
            usage: None,
            continuation: None,
        }
    }
}

/// Where a request goes. Pinned at construction: aliases and retries never move it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Destination {
    /// e.g. "anthropic", "openai-compatible", "offline".
    pub provider: String,
    /// Endpoint host or "local".
    pub endpoint: String,
    pub model: String,
    /// True when no data leaves this machine.
    pub local: bool,
    /// Provider-hosted capabilities the adapter enables (normally none).
    pub hosted_tools: Vec<String>,
    /// Plain-language note on retention by the destination.
    pub retention: String,
}

/// Anything that can answer a [`Request`].
pub trait Provider: Send + Sync {
    fn destination(&self) -> Destination;
    /// Stream one response. Must return promptly once `cancel` fires, with
    /// [`Finish::Cancelled`]. Must never emit [`Finish::ToolCalls`] for
    /// incomplete or unparseable arguments.
    fn stream<'a>(
        &'a self,
        req: &'a Request,
        cancel: &'a Cancel,
        sink: &'a mut (dyn FnMut(Event) + Send),
    ) -> BoxFuture<'a, Outcome>;
}

impl<P: Provider + ?Sized> Provider for Arc<P> {
    fn destination(&self) -> Destination {
        (**self).destination()
    }
    fn stream<'a>(
        &'a self,
        req: &'a Request,
        cancel: &'a Cancel,
        sink: &'a mut (dyn FnMut(Event) + Send),
    ) -> BoxFuture<'a, Outcome> {
        (**self).stream(req, cancel, sink)
    }
}

/// A cancellation token usable from any thread and awaitable from any runtime.
#[derive(Clone, Default)]
pub struct Cancel(Arc<CancelInner>);

#[derive(Default)]
struct CancelInner {
    flag: AtomicBool,
    wakers: Mutex<Vec<Waker>>,
}

impl std::fmt::Debug for Cancel {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Cancel({})", self.is_cancelled())
    }
}

impl Cancel {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn cancel(&self) {
        self.0.flag.store(true, Ordering::SeqCst);
        let wakers = std::mem::take(&mut *self.0.wakers.lock().unwrap());
        for w in wakers {
            w.wake();
        }
    }
    pub fn is_cancelled(&self) -> bool {
        self.0.flag.load(Ordering::SeqCst)
    }
    /// Resolves once [`Cancel::cancel`] has been called.
    pub fn cancelled(&self) -> Cancelled<'_> {
        Cancelled(self)
    }
}

pub struct Cancelled<'a>(&'a Cancel);

impl Future for Cancelled<'_> {
    type Output = ();
    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<()> {
        if self.0.is_cancelled() {
            return Poll::Ready(());
        }
        let mut w = self.0.0.wakers.lock().unwrap();
        if self.0.is_cancelled() {
            return Poll::Ready(());
        }
        if !w.iter().any(|x| x.will_wake(cx.waker())) {
            w.push(cx.waker().clone());
        }
        Poll::Pending
    }
}

/// Convenience: collect a whole response, ignoring streamed events.
pub async fn complete(provider: &dyn Provider, req: &Request) -> Outcome {
    let cancel = Cancel::new();
    let mut sink = |_e: Event| {};
    provider.stream(req, &cancel, &mut sink).await
}
