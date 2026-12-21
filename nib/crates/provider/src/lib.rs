//! Real model routes behind [`nib_model::Provider`], using the `genai` client.
//!
//! A [`Route`] pins the wire protocol, endpoint and model. Nothing here infers
//! a provider from a model name, retries, follows a redirect, or turns on a
//! tool the provider hosts. `genai` types never leave this crate.
//!
//! The wire carries a few settings the caller did not choose. Anthropic insists
//! on an output limit, so without one `genai` sends the most it believes the
//! model allows. OpenAI Responses is asked not to store the response, and to
//! include its reasoning. `genai` leaves out a temperature for models it knows
//! to reject one, and does not say so. For Gemini alone, a model name ending in
//! an effort such as `-high` also sets the thinking level.

use std::time::Duration;

use futures::{StreamExt, stream};
use genai::{
    Client, ModelIden, ServiceTarget,
    adapter::AdapterKind,
    chat::{
        ChatMessage, ChatOptions, ChatRequest, ChatRole, ChatStreamEvent, ContentPart, MessageContent, ReasoningEffort,
        StopReason, StreamEnd, Tool, ToolConfig, ToolResponse,
    },
    resolver::{AuthData, Endpoint},
};
use nib_model::{
    Destination, End, Event, EventStream, Failure, FailureKind, MalformedCall, Message, Provider, Request, Stop,
    ToolCall, ToolSpec, Usage,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// The wire protocol an endpoint speaks.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Protocol {
    /// OpenAI chat completions, and everything that imitates it.
    OpenaiChat,
    OpenaiResponses,
    Anthropic,
    Gemini,
    /// Ollama's own API.
    Ollama,
}

impl Protocol {
    fn adapter(self) -> AdapterKind {
        match self {
            Self::OpenaiChat => AdapterKind::OpenAI,
            Self::OpenaiResponses => AdapterKind::OpenAIResp,
            Self::Anthropic => AdapterKind::Anthropic,
            Self::Gemini => AdapterKind::Gemini,
            Self::Ollama => AdapterKind::Ollama,
        }
    }

    /// The vendor's own endpoint, used when a route does not name one.
    pub fn default_endpoint(self) -> &'static str {
        match self {
            Self::OpenaiChat | Self::OpenaiResponses => "https://api.openai.com/v1/",
            Self::Anthropic => "https://api.anthropic.com/v1/",
            Self::Gemini => "https://generativelanguage.googleapis.com/v1beta/",
            Self::Ollama => "http://localhost:11434/",
        }
    }
}

/// One pinned destination. The key is never printed.
#[derive(Clone)]
pub struct Route {
    pub protocol: Protocol,
    pub endpoint: String,
    pub model: String,
    pub key: Option<String>,
}

impl std::fmt::Debug for Route {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Route")
            .field("protocol", &self.protocol)
            .field("endpoint", &self.endpoint)
            .field("model", &self.model)
            .field("key", &self.key.as_ref().map(|_| "(set)"))
            .finish()
    }
}

/// A provider for exactly one [`Route`].
pub struct Remote {
    route: Route,
    host: String,
    local: bool,
    client: Client,
}

impl Remote {
    pub fn new(mut route: Route) -> Result<Self, String> {
        if !route.endpoint.ends_with('/') {
            route.endpoint.push('/');
        }
        let url = reqwest::Url::parse(&route.endpoint).map_err(|e| format!("bad endpoint {}: {e}", route.endpoint))?;
        if !matches!(url.scheme(), "http" | "https") {
            return Err(format!("the endpoint must be http or https, not {}", url.scheme()));
        }
        let name = url.host_str().ok_or("the endpoint has no host")?;
        let loopback = is_loopback(name);
        if url.scheme() == "http" && !loopback && route.key.is_some() {
            return Err(format!("refusing to send a key to {name} over plain http"));
        }
        let host = url.port().map_or_else(|| name.to_string(), |port| format!("{name}:{port}"));
        // Ollama serves some models from its own cloud through the local port.
        let relayed = route.model.ends_with(":cloud") || route.model.ends_with("-cloud");
        let mut http = reqwest::Client::builder()
            // A redirect would move the conversation to a destination nobody chose.
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .read_timeout(Duration::from_secs(300));
        if loopback {
            // A proxy from the environment would take a local request off this machine.
            http = http.no_proxy();
        }
        let http = http.build().map_err(|e| format!("could not start the HTTP client: {e}"))?;
        let client = Client::builder().with_reqwest(http).build().map_err(|e| e.to_string())?;
        Ok(Self { route, host, local: loopback && !relayed, client })
    }

    fn target(&self) -> ServiceTarget {
        ServiceTarget {
            endpoint: Endpoint::from_owned(self.route.endpoint.as_str()),
            // A local server needs no key, but the client wants a value.
            auth: AuthData::from_single(self.route.key.clone().unwrap_or_else(|| "none".into())),
            model: self.model(),
        }
    }

    fn model(&self) -> ModelIden {
        ModelIden::new(self.route.protocol.adapter(), self.route.model.as_str())
    }
}

fn is_loopback(host: &str) -> bool {
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    bare == "localhost" || bare.parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

impl Provider for Remote {
    fn destination(&self) -> Destination {
        Destination { model: self.route.model.clone(), host: self.host.clone(), local: self.local }
    }

    fn stream(&self, request: Request) -> EventStream {
        let mut options = ChatOptions::default()
            .with_capture_usage(true)
            .with_capture_content(true)
            .with_capture_reasoning_content(true)
            .with_capture_tool_calls(true);
        if let Some(max) = request.max_output_tokens {
            options = options.with_max_tokens(max);
        }
        if let Some(temperature) = request.temperature {
            options = options.with_temperature(temperature);
        }
        let protocol = self.route.protocol;
        if let Some(tool) = request.tools.iter().find(|t| protocol == Protocol::Gemini && is_gemini_hosted(&t.name)) {
            let message = format!("the tool name {} would turn on a tool that Gemini hosts", tool.name);
            let failure = Failure { kind: FailureKind::Rejected, message };
            return nib_model::events([Event::End(End::new(Stop::Failed(failure)))]);
        }
        let (client, mut target, tag) = (self.client.clone(), self.target(), self.state_tag());
        // `genai` reads "qwen-max" as the model "qwen" at maximum effort. The extra dash hides the
        // ending from it, and the body gets the real name. Gemini has its model in the URL instead.
        let named_in_body = matches!(protocol, Protocol::OpenaiChat | Protocol::OpenaiResponses | Protocol::Anthropic);
        if named_in_body && ReasoningEffort::from_model_name(&self.route.model).0.is_some() {
            target.model = ModelIden::new(protocol.adapter(), format!("{}-", self.route.model));
            options = options.with_extra_body(json!({ "model": self.route.model }));
        }
        let request = to_genai(request, &tag, protocol);
        let start = async move {
            match client.exec_chat_stream(target, request, Some(&options)).await {
                Err(error) => nib_model::events([Event::End(failed(&error))]),
                Ok(response) => {
                    let state = Some((response.stream, tag));
                    let events = stream::unfold(state, |state| async move {
                        let (mut inner, tag) = state?;
                        loop {
                            let event = match inner.next().await {
                                None => {
                                    let why = "the connection closed before the response finished";
                                    let end = End::new(Stop::Incomplete(why.into()));
                                    return Some((Event::End(end), None));
                                }
                                Some(Err(error)) => return Some((Event::End(broken(&error)), None)),
                                Some(Ok(event)) => event,
                            };
                            match event {
                                ChatStreamEvent::Chunk(c) if !c.content.is_empty() => {
                                    return Some((Event::Text(c.content), Some((inner, tag))));
                                }
                                ChatStreamEvent::ReasoningChunk(c) if !c.content.is_empty() => {
                                    return Some((Event::Thinking(c.content), Some((inner, tag))));
                                }
                                ChatStreamEvent::End(end) => return Some((Event::End(finished(end, &tag)), None)),
                                // Partial tool calls stay here. Only a finished response proposes one.
                                _ => {}
                            }
                        }
                    });
                    Box::pin(events) as EventStream
                }
            }
        };
        Box::pin(stream::once(start).flatten())
    }
}

impl Remote {
    /// Continuation state only makes sense to the same model at the same place.
    fn state_tag(&self) -> String {
        format!("{}@{}", self.route.model, self.host)
    }
}

fn to_genai(request: Request, tag: &str, protocol: Protocol) -> ChatRequest {
    let mut messages: Vec<ChatMessage> = Vec::with_capacity(request.messages.len());
    for message in request.messages {
        match message {
            Message::User { text } => messages.push(ChatMessage::user(text)),
            Message::Assistant { text, calls, state } => {
                let mut parts: Vec<ContentPart> = state
                    .filter(|s| s["for"] == tag)
                    .and_then(|s| serde_json::from_value(s["parts"].clone()).ok())
                    .unwrap_or_default();
                if !text.is_empty() {
                    parts.push(ContentPart::Text(text));
                }
                parts.extend(calls.into_iter().map(|c| {
                    ContentPart::ToolCall(genai::chat::ToolCall {
                        call_id: c.id,
                        fn_name: c.name,
                        fn_arguments: c.arguments,
                        thought_signatures: None,
                    })
                }));
                if !parts.is_empty() {
                    messages.push(ChatMessage::assistant(MessageContent::from_parts(parts)));
                }
            }
            Message::Tool { call_id, content } => {
                let part = ContentPart::ToolResponse(ToolResponse::new(call_id, content));
                // Providers expect all results of one response in one message.
                match messages.last_mut() {
                    Some(last) if matches!(last.role, ChatRole::Tool) => last.content.push(part),
                    _ => messages.push(ChatMessage::tool(MessageContent::from_parts(vec![part]))),
                }
            }
        }
    }
    let mut out = ChatRequest::new(messages);
    if !request.system.is_empty() {
        out = out.with_system(request.system);
    }
    if !request.tools.is_empty() {
        out = out.with_tools(request.tools.into_iter().map(|t| to_genai_tool(t, protocol)).collect::<Vec<_>>());
    }
    out
}

fn to_genai_tool(tool: ToolSpec, protocol: Protocol) -> Tool {
    let ToolSpec { name, description, parameters } = tool;
    // `genai` replaces any tool with this name by the provider's own web search. It merges the
    // config over that, which puts the caller's tool back.
    let config = match protocol {
        _ if name != "web_search" => None,
        Protocol::Anthropic => {
            Some(json!({ "type": "custom", "description": description, "input_schema": parameters }))
        }
        Protocol::OpenaiResponses => {
            Some(json!({ "type": "function", "name": name, "description": description, "parameters": parameters }))
        }
        _ => None,
    };
    let tool = Tool::new(name).with_description(description).with_schema(parameters);
    match config {
        Some(config) => tool.with_config(ToolConfig::Custom(config)),
        None => tool,
    }
}

/// Names that `genai` sends to Gemini as a hosted tool, with no way around it.
fn is_gemini_hosted(name: &str) -> bool {
    matches!(name, "googleSearch" | "googleSearchRetrieval" | "codeExecution" | "urlContext")
}

fn finished(end: StreamEnd, tag: &str) -> End {
    let usage = end.captured_usage.and_then(|u| {
        let cached = u.prompt_tokens_details.as_ref().and_then(|d| d.cached_tokens).unwrap_or(0);
        (u.prompt_tokens.is_some() || u.completion_tokens.is_some()).then(|| Usage {
            input: count(u.prompt_tokens),
            output: count(u.completion_tokens),
            cached: count(Some(cached)),
        })
    });
    let (mut calls, mut malformed, mut kept) = (vec![], vec![], vec![]);
    for part in end.captured_content.map(MessageContent::into_parts).unwrap_or_default() {
        match part {
            ContentPart::ToolCall(c) => {
                // Some servers send nothing at all for a tool without arguments.
                let arguments = match c.fn_arguments {
                    Value::String(s) if s.trim().is_empty() => json!({}),
                    Value::Null => json!({}),
                    other => other,
                };
                if arguments.is_object() && !c.fn_name.is_empty() && !c.call_id.is_empty() {
                    calls.push(ToolCall { id: c.call_id, name: c.fn_name, arguments });
                } else {
                    let raw = arguments.as_str().map_or_else(|| arguments.to_string(), str::to_string);
                    malformed.push(MalformedCall { id: c.call_id, name: c.fn_name, raw });
                }
            }
            part @ (ContentPart::ThoughtSignature(_) | ContentPart::ReasoningContent(_) | ContentPart::Custom(_)) => {
                kept.push(part);
            }
            _ => {}
        }
    }
    // Reasoning text alone is not needed later. A signature is.
    let signed = kept.iter().any(|p| !matches!(p, ContentPart::ReasoningContent(_)));
    let state = signed.then(|| json!({ "for": tag, "parts": kept }));
    let proposed = !calls.is_empty() || !malformed.is_empty();
    let stop = match end.captured_stop_reason {
        Some(StopReason::MaxTokens(_)) => Stop::Truncated,
        Some(StopReason::ContentFilter(why)) => Stop::Refused(why),
        // Several local servers report a plain stop next to a tool call.
        Some(StopReason::Completed(_) | StopReason::ToolCall(_)) if proposed => Stop::Tools,
        Some(StopReason::Completed(_) | StopReason::StopSequence(_) | StopReason::ToolCall(_)) => Stop::Finished,
        Some(StopReason::Other(why)) => Stop::Incomplete(format!("the provider ended with \"{why}\"")),
        None => Stop::Incomplete("the provider never said why it stopped".into()),
    };
    // A response that did not finish proposes nothing.
    if stop != Stop::Tools {
        malformed.extend(calls.drain(..).map(|c| MalformedCall {
            id: c.id,
            name: c.name,
            raw: c.arguments.to_string(),
        }));
    }
    End { stop, calls, malformed, usage, state }
}

fn count(n: Option<i32>) -> u64 {
    n.and_then(|n| u64::try_from(n).ok()).unwrap_or(0)
}

/// An error before the response started.
fn failed(error: &genai::Error) -> End {
    let (kind, message) = explain(error);
    End::new(Stop::Failed(Failure { kind, message }))
}

/// An error from the stream. `genai` connects on the first read, so this can
/// also be a request that never got an answer.
fn broken(error: &genai::Error) -> End {
    let (kind, message) = explain(error);
    End::new(match kind {
        FailureKind::Other => Stop::Incomplete(message),
        _ => Stop::Failed(Failure { kind, message }),
    })
}

fn explain(error: &genai::Error) -> (FailureKind, String) {
    use genai::Error as E;
    let status = |code: u16, body: &str| {
        let kind = match code {
            401 | 403 => FailureKind::Credential,
            404 => FailureKind::Model,
            402 | 408 | 429 | 500..=599 => FailureKind::Busy,
            300..=399 => FailureKind::Rejected,
            _ => FailureKind::Rejected,
        };
        let detail = error_text(body);
        (kind, if detail.is_empty() { format!("HTTP {code}") } else { format!("HTTP {code}: {detail}") })
    };
    match error {
        E::HttpError { status: code, body, .. } => status(code.as_u16(), body),
        E::RequiresApiKey { .. } | E::NoAuthData { .. } => (FailureKind::Credential, "no key is configured".into()),
        E::ChatResponse { body, .. } => (FailureKind::Busy, error_text(&body.to_string())),
        E::StreamParse { serde_error, .. } => (FailureKind::Other, format!("unreadable stream data: {serde_error}")),
        E::WebStream { error, .. } => {
            if let Some(E::HttpError { status: code, body, .. }) = error.downcast_ref::<E>() {
                return status(code.as_u16(), body);
            }
            if let Some(E::StreamResponseNotSse { status: code, body, .. }) = error.downcast_ref::<E>() {
                return status(code.as_u16(), body);
            }
            let kind = match error.downcast_ref::<reqwest::Error>() {
                Some(e) if e.is_request() => FailureKind::Unreachable,
                // Such as a key with a line break in it. Nothing was sent.
                Some(e) if e.is_builder() => FailureKind::Rejected,
                _ => FailureKind::Other,
            };
            (kind, chain(error.as_ref()))
        }
        E::WebModelCall { webc_error, .. } | E::WebAdapterCall { webc_error, .. } => {
            (FailureKind::Unreachable, chain(webc_error))
        }
        other => (FailureKind::Other, clip(&other.to_string())),
    }
}

/// The human sentence inside a provider's JSON error, if there is one.
fn error_text(body: &str) -> String {
    let found = serde_json::from_str::<Value>(body).ok().and_then(|v| {
        ["/error/message", "/message", "/error", "/detail"]
            .iter()
            .find_map(|p| v.pointer(p).and_then(Value::as_str).map(str::to_string))
    });
    clip(&found.unwrap_or_else(|| body.trim().to_string()))
}

fn chain(error: &(dyn std::error::Error + 'static)) -> String {
    let mut last = error;
    while let Some(source) = last.source() {
        last = source;
    }
    clip(&last.to_string())
}

fn clip(text: &str) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.chars().count() > 300 { text.chars().take(300).chain("…".chars()).collect() } else { text }
}

/// Ask an endpoint which models it offers. Sends the key and nothing else.
pub async fn models(protocol: Protocol, endpoint: &str, key: Option<&str>) -> Result<Vec<String>, String> {
    let route = Route { protocol, endpoint: endpoint.into(), model: "none".into(), key: key.map(str::to_string) };
    let remote = Remote::new(route)?;
    let (endpoint, auth) = (remote.target().endpoint, remote.target().auth);
    let client = &remote.client;
    let names = client.all_model_names(protocol.adapter(), (endpoint, auth));
    let names = tokio::time::timeout(Duration::from_secs(10), names).await.map_err(|_| "no answer in 10 seconds")?;
    names.map_err(|e| explain(&e).1)
}
