//! `tern-genai`: a [`tern_model::Provider`] backed by the `genai` crate.
//!
//! The destination (adapter, endpoint, model, credential) is pinned when the
//! provider is built and passed to genai as an explicit `ServiceTarget`, so no
//! model alias, mapper or environment lookup can move a request elsewhere.
//! No provider-hosted tools are enabled. genai types never leave this crate.

use futures_util::StreamExt;
use genai::adapter::AdapterKind;
use genai::chat::{
    ChatMessage, ChatOptions, ChatRequest, ChatStreamEvent, ContentPart, MessageContent,
    StopReason, Tool, ToolCall as GToolCall, ToolResponse,
};
use genai::resolver::{AuthData, Endpoint};
use genai::{ModelIden, ServiceTarget};
use serde_json::Value;
use std::time::Duration;
use tern_model::*;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Api {
    Anthropic,
    /// Any OpenAI-compatible chat completions endpoint (OpenAI, llama.cpp, vLLM, LM Studio...).
    OpenAi,
    Ollama,
}

impl Api {
    pub fn parse(s: &str) -> Option<Api> {
        match s {
            "anthropic" => Some(Api::Anthropic),
            "openai" | "openai-compatible" => Some(Api::OpenAi),
            "ollama" => Some(Api::Ollama),
            _ => None,
        }
    }
    pub fn default_endpoint(self) -> &'static str {
        match self {
            Api::Anthropic => "https://api.anthropic.com/v1/",
            Api::OpenAi => "https://api.openai.com/v1/",
            Api::Ollama => "http://localhost:11434/",
        }
    }
    fn kind(self) -> AdapterKind {
        match self {
            Api::Anthropic => AdapterKind::Anthropic,
            Api::OpenAi => AdapterKind::OpenAI,
            Api::Ollama => AdapterKind::Ollama,
        }
    }
    fn name(self) -> &'static str {
        match self {
            Api::Anthropic => "anthropic",
            Api::OpenAi => "openai-compatible",
            Api::Ollama => "ollama",
        }
    }
}

pub struct GenaiProvider {
    client: genai::Client,
    target: ServiceTarget,
    dest: Destination,
    has_key: bool,
    max_tokens: u32,
}

impl GenaiProvider {
    /// `endpoint` must end with `/`. `api_key` is held in memory only.
    pub fn new(
        api: Api,
        endpoint: &str,
        model: &str,
        api_key: Option<String>,
    ) -> Result<Self, String> {
        let mut ep = endpoint.to_string();
        if !ep.ends_with('/') {
            ep.push('/');
        }
        let host = ep
            .split("://")
            .nth(1)
            .unwrap_or(&ep)
            .split('/')
            .next()
            .unwrap_or("")
            .to_string();
        let local =
            host.starts_with("localhost") || host.starts_with("127.") || host.starts_with("[::1]");
        let has_key = api_key.is_some();
        let target = ServiceTarget {
            endpoint: Endpoint::from_owned(ep.clone()),
            auth: AuthData::from_single(api_key.unwrap_or_default()),
            model: ModelIden::new(api.kind(), model.to_string()),
        };
        let client = genai::Client::builder()
            .with_chat_options(
                ChatOptions::default()
                    .with_stream_header_timeout(Duration::from_secs(60))
                    .with_stream_read_timeout(Duration::from_secs(120)),
            )
            .build()
            .map_err(|e| e.to_string())?;
        let retention = if local {
            "Requests go to a server on this machine.".to_string()
        } else {
            format!(
                "Requests, including the context shown in /trace, are sent to {host}. That provider's own retention policy applies; this app cannot delete copies held there."
            )
        };
        Ok(GenaiProvider {
            client,
            target,
            dest: Destination {
                provider: api.name().into(),
                endpoint: host,
                model: model.into(),
                local,
                hosted_tools: vec![],
                retention,
            },
            has_key,
            max_tokens: 4096,
        })
    }

    fn to_chat(&self, req: &Request) -> ChatRequest {
        let mut msgs = vec![];
        for m in &req.messages {
            let mut texts = vec![];
            let mut calls = vec![];
            let mut results = vec![];
            for p in &m.parts {
                match p {
                    Part::Text { text } => texts.push(text.clone()),
                    Part::ToolCall(c) => calls.push(GToolCall {
                        call_id: c.id.clone(),
                        fn_name: c.name.clone(),
                        fn_arguments: c.arguments.clone(),
                        thought_signatures: None,
                    }),
                    Part::ToolResult {
                        call_id,
                        content,
                        is_error,
                    } => {
                        let c = if *is_error {
                            format!("ERROR: {content}")
                        } else {
                            content.clone()
                        };
                        results.push(ToolResponse::new(call_id.clone(), c));
                    }
                }
            }
            match m.role {
                Role::User => {
                    if !results.is_empty() {
                        msgs.push(ChatMessage::from(results));
                    }
                    if !texts.is_empty() {
                        msgs.push(ChatMessage::user(texts.join("\n")));
                    }
                }
                Role::Assistant => {
                    let mut parts: Vec<ContentPart> = texts
                        .into_iter()
                        .filter(|t| !t.is_empty())
                        .map(ContentPart::Text)
                        .collect();
                    parts.extend(calls.into_iter().map(ContentPart::ToolCall));
                    if !parts.is_empty() {
                        msgs.push(ChatMessage::assistant(MessageContent::from_parts(parts)));
                    }
                }
            }
        }
        let mut cr = ChatRequest::new(msgs);
        if let Some(s) = &req.system {
            cr = cr.with_system(s.clone());
        }
        if !req.tools.is_empty() {
            cr = cr.with_tools(
                req.tools
                    .iter()
                    .map(|t| {
                        Tool::new(t.name.clone())
                            .with_description(t.description.clone())
                            .with_schema(t.parameters.clone())
                    })
                    .collect::<Vec<_>>(),
            );
        }
        cr
    }
}

/// Map an error's text onto the shared error kinds.
pub fn classify(msg: &str) -> ErrorKind {
    let m = msg.to_lowercase();
    let has = |s: &str| m.contains(s);
    if has("'401")
        || has("'403")
        || has("401 unauthorized")
        || has("requires api key")
        || has("noauth")
        || has("authentication")
    {
        ErrorKind::Auth
    } else if has("'404") || has("model not found") || has("not_found") {
        ErrorKind::UnknownModel
    } else if has("'429") || has("rate limit") || has("rate_limit") {
        ErrorKind::RateLimited
    } else if has("'400") || has("'422") || has("invalid_request") {
        ErrorKind::BadRequest
    } else if has("connect")
        || has("error sending request")
        || has("dns")
        || has("timed out")
        || has("timeout")
        || has("unreachable")
    {
        ErrorKind::Unreachable
    } else {
        ErrorKind::Other
    }
}

/// Only a JSON object (possibly sent as a JSON string) is a valid argument set.
fn complete_args(v: &Value) -> Option<Value> {
    match v {
        Value::Object(_) => Some(v.clone()),
        Value::String(s) => match serde_json::from_str::<Value>(s) {
            Ok(o @ Value::Object(_)) => Some(o),
            _ => None,
        },
        Value::Null => Some(Value::Object(Default::default())),
        _ => None,
    }
}

impl Provider for GenaiProvider {
    fn destination(&self) -> Destination {
        self.dest.clone()
    }

    fn stream<'a>(
        &'a self,
        req: &'a Request,
        cancel: &'a Cancel,
        sink: &'a mut (dyn FnMut(Event) + Send),
    ) -> BoxFuture<'a, Outcome> {
        Box::pin(async move {
            if !self.has_key && self.dest.provider == "anthropic" {
                return Outcome::failed(ErrorKind::Auth, "no API key is configured for anthropic");
            }
            let chat = self.to_chat(req);
            let mut opts = ChatOptions::default()
                .with_capture_content(true)
                .with_capture_tool_calls(true)
                .with_capture_usage(true)
                .with_max_tokens(req.max_tokens.unwrap_or(self.max_tokens));
            if let Some(t) = req.temperature {
                opts = opts.with_temperature(t as f64);
            }
            if req.continuation.is_some() {
                sink(Event::Notice {
                    text: "continuation state is not supported by this adapter and was not sent"
                        .into(),
                });
            }
            let spec = genai::ModelSpec::from_target(self.target.clone());
            let start = self.client.exec_chat_stream(spec, chat, Some(&opts));
            let mut start = std::pin::pin!(start);
            let res = tokio::select! {
                r = &mut start => r,
                _ = cancel.cancelled() => return Outcome { finish: Finish::Cancelled, text: String::new(), usage: None, continuation: None },
            };
            let mut stream = match res {
                Ok(r) => r.stream,
                Err(e) => {
                    let s = e.to_string();
                    return Outcome::failed(classify(&s), s);
                }
            };
            let mut text = String::new();
            let mut started: Vec<String> = vec![];
            loop {
                let next = tokio::select! {
                    n = stream.next() => n,
                    _ = cancel.cancelled() => {
                        return Outcome { finish: Finish::Cancelled, text, usage: None, continuation: None };
                    }
                };
                let ev = match next {
                    None => {
                        return Outcome {
                            finish: Finish::Incomplete {
                                detail: "stream ended without a finish".into(),
                            },
                            text,
                            usage: None,
                            continuation: None,
                        };
                    }
                    Some(Err(e)) => {
                        let s = e.to_string();
                        if text.is_empty() && started.is_empty() {
                            return Outcome::failed(classify(&s), s);
                        }
                        return Outcome {
                            finish: Finish::Incomplete { detail: s },
                            text,
                            usage: None,
                            continuation: None,
                        };
                    }
                    Some(Ok(ev)) => ev,
                };
                match ev {
                    ChatStreamEvent::Chunk(c) => {
                        text.push_str(&c.content);
                        sink(Event::TextDelta { text: c.content });
                    }
                    ChatStreamEvent::ToolCallChunk(c) => {
                        if !started.contains(&c.tool_call.call_id) {
                            started.push(c.tool_call.call_id.clone());
                            sink(Event::ToolCallStarted {
                                id: c.tool_call.call_id,
                                name: c.tool_call.fn_name,
                            });
                        }
                    }
                    ChatStreamEvent::End(end) => {
                        let usage = end.captured_usage.as_ref().map(|u| Usage {
                            input_tokens: u.prompt_tokens.map(|x| x as u32),
                            output_tokens: u.completion_tokens.map(|x| x as u32),
                        });
                        if usage.is_none() {
                            sink(Event::Notice {
                                text: "the provider reported no token usage".into(),
                            });
                        }
                        let calls = end
                            .captured_content
                            .as_ref()
                            .map(|c| c.tool_calls())
                            .unwrap_or_default();
                        let mut out_calls = vec![];
                        for c in calls {
                            match complete_args(&c.fn_arguments) {
                                Some(a) => out_calls.push(ToolCall {
                                    id: c.call_id.clone(),
                                    name: c.fn_name.clone(),
                                    arguments: a,
                                }),
                                None => {
                                    return Outcome {
                                        finish: Finish::Incomplete {
                                            detail: format!(
                                                "arguments for {} were not a complete JSON object",
                                                c.fn_name
                                            ),
                                        },
                                        text,
                                        usage,
                                        continuation: None,
                                    };
                                }
                            }
                        }
                        let finish = match &end.captured_stop_reason {
                            _ if !out_calls.is_empty() => Finish::ToolCalls { calls: out_calls },
                            Some(StopReason::MaxTokens(_)) => Finish::Length,
                            Some(StopReason::ContentFilter(r)) => Finish::Failed {
                                error: ProviderError {
                                    kind: ErrorKind::Other,
                                    message: format!("the provider filtered the response ({r})"),
                                },
                            },
                            Some(StopReason::ToolCall(_)) => Finish::Incomplete {
                                detail: "the provider announced tool calls but sent none".into(),
                            },
                            _ => Finish::Stop,
                        };
                        return Outcome {
                            finish,
                            text,
                            usage,
                            continuation: None,
                        };
                    }
                    _ => {}
                }
            }
        })
    }
}
