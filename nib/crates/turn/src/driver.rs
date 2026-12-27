//! What happens next. The default loop, and the seam for a different one.

use async_trait::async_trait;
use nib_model::{Message, Provider, Request, Response, Stop, ToolCall};

use crate::tool::{Output, ToolError, ToolResult, Tools};

/// What a driver may do. The host keeps streaming, cancellation, permission
/// and spending limits on its side of every method.
#[async_trait]
pub trait Host: Send + Sync {
    /// What the person asked.
    fn question(&self) -> &str;
    /// Build model input with the selected context strategy. A driver that
    /// never calls this costs nothing for context.
    async fn context(&self) -> Result<Request, Halt>;
    /// Ask the model. Text streams to the person as it arrives.
    async fn infer(&self, request: Request) -> Result<Response, Halt>;
    /// Propose a call. The host validates, authorizes and records it.
    async fn call(&self, call: &ToolCall) -> ToolResult;
    /// Say something without a model.
    async fn say(&self, text: &str);
}

/// Why the host ended a run early.
#[derive(Clone, Debug, PartialEq)]
pub enum Halt {
    Stopped,
    /// A limit the owner set was reached.
    Limit(String),
    /// The model input could not be prepared, so nothing was sent.
    Context(String),
}

/// Decides how to answer. New transcript messages go in `out` as they happen,
/// so an interrupted run still leaves an accurate record.
#[async_trait]
pub trait Driver: Send + Sync {
    async fn run(&self, host: &dyn Host, out: &mut Vec<Message>) -> Result<Stop, Halt>;
}

/// Ask, run the tools it proposes, show it the results, repeat.
#[derive(Clone, Debug)]
pub struct Loop {
    pub max_requests: usize,
}

impl Default for Loop {
    fn default() -> Self {
        Self { max_requests: 12 }
    }
}

#[async_trait]
impl Driver for Loop {
    async fn run(&self, host: &dyn Host, out: &mut Vec<Message>) -> Result<Stop, Halt> {
        let mut request = host.context().await?;
        for _ in 0..self.max_requests {
            let response = host.infer(request.clone()).await?;
            let end = response.end.clone();
            let mut new = vec![];
            if !response.text.is_empty() || !end.calls.is_empty() {
                new.push(response.into_message());
            }
            if end.stop != Stop::Tools {
                out.append(&mut new);
                return Ok(end.stop);
            }
            // Keep the proposal before acting on it. Every proposal gets an answer.
            out.append(&mut new.clone());
            for call in &end.calls {
                let content = view(&host.call(call).await);
                let result = Message::Tool { call_id: call.id.clone(), content };
                out.push(result.clone());
                new.push(result);
            }
            if !end.malformed.is_empty() {
                let names: Vec<&str> = end.malformed.iter().map(|m| m.name.as_str()).collect();
                new.push(Message::user(format!(
                    "(Your call to {} did not run because its arguments were not valid JSON. Try again.)",
                    names.join(", ")
                )));
            }
            request.messages.append(&mut new);
        }
        Err(Halt::Limit(format!("it needed more than {} model requests", self.max_requests)))
    }
}

/// How a tool result reads to the model.
pub fn view(result: &ToolResult) -> String {
    match result {
        Ok(output) => output.for_model(),
        Err(error) => format!("ERROR: {error}"),
    }
}

/// A host for an application with its own request and tools and no assistant.
pub struct Plain<'a> {
    pub provider: &'a dyn Provider,
    pub tools: &'a Tools,
    pub request: Request,
    /// Receives text as it streams.
    pub on_text: Box<dyn Fn(&str) + Send + Sync + 'a>,
}

#[async_trait]
impl Host for Plain<'_> {
    fn question(&self) -> &str {
        self.request
            .messages
            .iter()
            .rev()
            .find_map(|m| matches!(m, Message::User { .. }).then(|| m.text()))
            .unwrap_or("")
    }
    async fn context(&self) -> Result<Request, Halt> {
        Ok(Request { tools: self.tools.specs(), ..self.request.clone() })
    }
    async fn infer(&self, request: Request) -> Result<Response, Halt> {
        Ok(nib_model::collect(self.provider.stream(request), |event| {
            if let nib_model::Event::Text(text) = event {
                (self.on_text)(text);
            }
        })
        .await)
    }
    async fn call(&self, call: &ToolCall) -> Result<Output, ToolError> {
        self.tools.call(&call.name, call.arguments.clone()).await
    }
    async fn say(&self, text: &str) {
        (self.on_text)(text);
    }
}
