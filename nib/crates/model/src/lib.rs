//! One model request, its streamed events, and how it ended.
//!
//! An application that wants a single streamed answer needs this crate and
//! something that implements [`Provider`]. There is no assistant, session,
//! store, policy or runtime here. Dropping the stream cancels the request.

use std::{collections::VecDeque, pin::Pin, sync::Mutex, task};

pub use futures_core::Stream;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Everything the model will see. The caller supplies all of it.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Request {
    pub system: String,
    pub messages: Vec<Message>,
    pub tools: Vec<ToolSpec>,
    pub max_output_tokens: Option<u32>,
    pub temperature: Option<f64>,
}

impl Request {
    pub fn ask(question: impl Into<String>) -> Self {
        Self { messages: vec![Message::user(question)], ..Self::default() }
    }

    /// Bytes of text the model will read. A size, not a token count.
    pub fn bytes(&self) -> usize {
        self.system.len()
            + self.messages.iter().map(Message::bytes).sum::<usize>()
            + self.tools.iter().map(ToolSpec::bytes).sum::<usize>()
    }

    /// A rough token estimate for budgets. Always label it as an estimate.
    pub fn estimated_tokens(&self) -> u64 {
        self.bytes().div_ceil(4) as u64
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "role", rename_all = "snake_case")]
pub enum Message {
    User {
        text: String,
    },
    Assistant {
        text: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        calls: Vec<ToolCall>,
        /// Opaque provider state that must return with this message, such as a
        /// signed reasoning block. Only the provider that made it reads it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        state: Option<Value>,
    },
    Tool {
        call_id: String,
        content: String,
    },
}

impl Message {
    pub fn user(text: impl Into<String>) -> Self {
        Self::User { text: text.into() }
    }
    pub fn assistant(text: impl Into<String>) -> Self {
        Self::Assistant { text: text.into(), calls: vec![], state: None }
    }
    pub fn text(&self) -> &str {
        match self {
            Self::User { text } | Self::Assistant { text, .. } => text,
            Self::Tool { content, .. } => content,
        }
    }
    pub fn bytes(&self) -> usize {
        self.text().len()
            + match self {
                Self::Assistant { calls, .. } => {
                    calls.iter().map(|c| c.name.len() + c.arguments.to_string().len()).sum()
                }
                _ => 0,
            }
    }
}

/// A tool as described to the model.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    /// JSON Schema for the arguments object.
    pub parameters: Value,
}

impl ToolSpec {
    pub fn bytes(&self) -> usize {
        self.name.len() + self.description.len() + self.parameters.to_string().len()
    }
}

/// A complete proposal to call a tool. It is data. Nothing has run.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub arguments: Value,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Event {
    Text(String),
    Thinking(String),
    /// Something the caller should surface, such as an ignored setting.
    Notice(String),
    /// Always the last event of a well-behaved stream.
    End(End),
}

/// How the response ended. Tool proposals arrive only here, only when the
/// provider finished the whole response.
#[derive(Clone, Debug, PartialEq)]
pub struct End {
    pub stop: Stop,
    pub calls: Vec<ToolCall>,
    /// Calls whose arguments were not a JSON object. Never dispatch these.
    pub malformed: Vec<MalformedCall>,
    /// `None` means the provider did not say.
    pub usage: Option<Usage>,
    pub state: Option<Value>,
}

impl End {
    pub fn new(stop: Stop) -> Self {
        Self { stop, calls: vec![], malformed: vec![], usage: None, state: None }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MalformedCall {
    pub id: String,
    pub name: String,
    pub raw: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Stop {
    /// The model finished what it was saying.
    Finished,
    /// The model finished by proposing tool calls.
    Tools,
    /// The output limit cut the answer short.
    Truncated,
    /// The provider withheld the answer.
    Refused(String),
    /// The transport ended before the provider said it was done.
    Incomplete(String),
    /// The caller stopped it.
    Cancelled,
    Failed(Failure),
}

impl Stop {
    /// Whether the provider said the response was complete.
    pub fn is_clean(&self) -> bool {
        matches!(self, Self::Finished | Self::Tools)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Failure {
    pub kind: FailureKind,
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FailureKind {
    /// No usable credential, or the provider rejected it.
    Credential,
    /// The model name is unknown or unavailable to this account.
    Model,
    /// Rate limited, overloaded or out of quota.
    Busy,
    /// Nothing answered at the destination.
    Unreachable,
    /// The request itself was rejected.
    Rejected,
    Other,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Usage {
    pub input: u64,
    pub output: u64,
    /// Part of `input` the provider served from its cache, if it said.
    pub cached: u64,
}

/// Where a request goes. A provider is pinned to one destination and model.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Destination {
    pub model: String,
    /// Host and port, or a description when nothing leaves the process.
    pub host: String,
    /// True only when the request cannot leave this machine.
    pub local: bool,
}

pub type EventStream = Pin<Box<dyn Stream<Item = Event> + Send>>;

pub trait Provider: Send + Sync {
    fn destination(&self) -> Destination;
    /// Start one request. Failures arrive as an [`Event::End`].
    fn stream(&self, request: Request) -> EventStream;
}

/// A whole response, for callers that do not want to handle events.
#[derive(Clone, Debug, PartialEq)]
pub struct Response {
    pub text: String,
    pub end: End,
}

impl Response {
    pub fn into_message(self) -> Message {
        Message::Assistant { text: self.text, calls: self.end.calls, state: self.end.state }
    }
}

/// Drive a stream to its end, passing each event to `on_event`. A stream that
/// stops without an `End` is reported as incomplete, never as finished.
pub async fn collect(mut stream: EventStream, mut on_event: impl FnMut(&Event)) -> Response {
    let mut text = String::new();
    while let Some(event) = next(&mut stream).await {
        on_event(&event);
        match event {
            Event::Text(t) => text.push_str(&t),
            Event::End(end) => return Response { text, end },
            Event::Thinking(_) | Event::Notice(_) => {}
        }
    }
    let end = End::new(Stop::Incomplete("the stream ended early".into()));
    on_event(&Event::End(end.clone()));
    Response { text, end }
}

/// The next event of a stream, without needing a futures library.
pub async fn next(stream: &mut EventStream) -> Option<Event> {
    std::future::poll_fn(|cx| stream.as_mut().poll_next(cx)).await
}

/// A stream over events that are already known.
pub fn events(events: impl IntoIterator<Item = Event>) -> EventStream {
    struct Ready(VecDeque<Event>);
    impl Stream for Ready {
        type Item = Event;
        fn poll_next(mut self: Pin<&mut Self>, _: &mut task::Context<'_>) -> task::Poll<Option<Event>> {
            task::Poll::Ready(self.0.pop_front())
        }
    }
    Box::pin(Ready(events.into_iter().collect()))
}

/// A test double that plays back prepared responses and records each request.
/// It exercises callers. It says nothing about any model.
#[derive(Default)]
pub struct Script {
    responses: Mutex<VecDeque<Vec<Event>>>,
    requests: Mutex<Vec<Request>>,
}

impl Script {
    pub fn new(responses: impl IntoIterator<Item = Vec<Event>>) -> Self {
        Self { responses: Mutex::new(responses.into_iter().collect()), requests: Mutex::default() }
    }
    pub fn text(text: &str) -> Vec<Event> {
        vec![Event::Text(text.into()), Event::End(End::new(Stop::Finished))]
    }
    pub fn call(id: &str, name: &str, arguments: Value) -> Vec<Event> {
        let call = ToolCall { id: id.into(), name: name.into(), arguments };
        vec![Event::End(End { calls: vec![call], ..End::new(Stop::Tools) })]
    }
    pub fn requests(&self) -> Vec<Request> {
        self.requests.lock().expect("script lock").clone()
    }
}

impl Provider for Script {
    fn destination(&self) -> Destination {
        Destination { model: "script".into(), host: "in-process test script".into(), local: true }
    }
    fn stream(&self, request: Request) -> EventStream {
        self.requests.lock().expect("script lock").push(request);
        let next = self.responses.lock().expect("script lock").pop_front();
        events(next.unwrap_or_else(|| {
            let message = "the test script has no more responses".into();
            vec![Event::End(End::new(Stop::Failed(Failure { kind: FailureKind::Other, message })))]
        }))
    }
}
