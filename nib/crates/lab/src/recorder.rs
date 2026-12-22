//! A model endpoint on this computer that keeps every request it is sent.
//!
//! A candidate reports what it used. This shows what it really sent. It
//! answers with the offline rules, or passes the request to a real model.

use std::sync::{Arc, Mutex};

use nib_model::{Event, Message, Provider, Request, ToolCall, ToolSpec};
use serde_json::{Value, json};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
};

pub struct Recorder {
    pub port: u16,
    seen: Arc<Mutex<Vec<Value>>>,
    first: Arc<Mutex<Option<std::time::Instant>>>,
    serving: tokio::task::JoinHandle<()>,
}

impl Drop for Recorder {
    fn drop(&mut self) {
        self.serving.abort();
    }
}

impl Recorder {
    /// `upstream` is a base address such as `http://127.0.0.1:18080/v1/`.
    pub async fn start(upstream: Option<String>) -> std::io::Result<Self> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let port = listener.local_addr()?.port();
        let seen: Arc<Mutex<Vec<Value>>> = Arc::default();
        let first: Arc<Mutex<Option<std::time::Instant>>> = Arc::default();
        let (keep, at) = (seen.clone(), first.clone());
        let client = reqwest::Client::builder().no_proxy().build().map_err(std::io::Error::other)?;
        let serving = tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                at.lock().expect("recorder lock").get_or_insert_with(std::time::Instant::now);
                let (keep, upstream, client) = (keep.clone(), upstream.clone(), client.clone());
                tokio::spawn(async move {
                    let _ = answer(stream, &keep, upstream.as_deref(), &client).await;
                });
            }
        });
        Ok(Self { port, seen, first, serving })
    }

    /// When the first connection arrived.
    pub fn first_at(&self) -> Option<std::time::Instant> {
        *self.first.lock().expect("recorder lock")
    }

    pub fn is_empty(&self) -> bool {
        self.seen.lock().expect("recorder lock").is_empty()
    }

    pub fn take(&self) -> Vec<Value> {
        std::mem::take(&mut *self.seen.lock().expect("recorder lock"))
    }
}

async fn answer(
    stream: TcpStream,
    keep: &Mutex<Vec<Value>>,
    upstream: Option<&str>,
    client: &reqwest::Client,
) -> std::io::Result<()> {
    let mut stream = BufReader::new(stream);
    let (mut length, mut line) = (0, String::new());
    loop {
        line.clear();
        if stream.read_line(&mut line).await? == 0 {
            return Ok(());
        }
        if let Some((name, value)) = line.split_once(':')
            && name.eq_ignore_ascii_case("content-length")
        {
            length = value.trim().parse().unwrap_or(0);
        }
        if line == "\r\n" {
            break;
        }
    }
    let mut body = vec![0; length.min(4 << 20)];
    stream.read_exact(&mut body).await?;
    let request: Value = serde_json::from_slice(&body).unwrap_or_default();
    keep.lock().expect("recorder lock").push(request.clone());
    let mut out = stream.into_inner();
    let head = "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n";
    let Some(upstream) = upstream else {
        out.write_all(head.as_bytes()).await?;
        return offline(&mut out, &request).await;
    };
    let sent = client
        .post(format!("{}chat/completions", upstream))
        .header("content-type", "application/json")
        .body(body)
        .send()
        .await;
    match sent {
        Ok(mut from) if from.status().is_success() => {
            out.write_all(head.as_bytes()).await?;
            while let Ok(Some(chunk)) = from.chunk().await {
                out.write_all(&chunk).await?;
                out.flush().await?;
            }
        }
        Ok(from) => {
            let (status, text) = (from.status().as_u16(), from.text().await.unwrap_or_default());
            out.write_all(
                format!("HTTP/1.1 {status} X\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{text}", text.len())
                    .as_bytes(),
            )
            .await?;
        }
        Err(e) => {
            let text = e.to_string();
            out.write_all(
                format!("HTTP/1.1 502 X\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{text}", text.len())
                    .as_bytes(),
            )
            .await?;
        }
    }
    out.shutdown().await
}

/// Everything a request says, as plain text.
pub fn words(request: &Value) -> String {
    let content = |m: &Value| match &m["content"] {
        Value::String(s) => s.clone(),
        other => {
            other.as_array().into_iter().flatten().filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join("\n")
        }
    };
    request["messages"].as_array().into_iter().flatten().map(content).collect::<Vec<_>>().join("\n")
}

async fn offline(out: &mut TcpStream, request: &Value) -> std::io::Result<()> {
    let mut read = Request::default();
    for m in request["messages"].as_array().into_iter().flatten() {
        let text = words(&json!({ "messages": [m] }));
        match m["role"].as_str() {
            Some("system") => read.system = text,
            Some("assistant") => {
                let calls = m["tool_calls"].as_array().into_iter().flatten().map(|c| ToolCall {
                    id: c["id"].as_str().unwrap_or("").into(),
                    name: c["function"]["name"].as_str().unwrap_or("").into(),
                    arguments: c["function"]["arguments"]
                        .as_str()
                        .and_then(|a| serde_json::from_str(a).ok())
                        .unwrap_or_default(),
                });
                read.messages.push(Message::Assistant { text, calls: calls.collect(), state: None });
            }
            Some("tool") => read
                .messages
                .push(Message::Tool { call_id: m["tool_call_id"].as_str().unwrap_or("").into(), content: text }),
            _ => read.messages.push(Message::user(text)),
        }
    }
    for t in request["tools"].as_array().into_iter().flatten() {
        let f = &t["function"];
        let text = |v: &Value| v.as_str().unwrap_or("").to_string();
        read.tools.push(ToolSpec {
            name: text(&f["name"]),
            description: text(&f["description"]),
            parameters: f["parameters"].clone(),
        });
    }
    let mut stream = nib::offline::Offline.stream(read);
    let mut chunk = async |delta: Value, finish: Value| {
        let line = json!({ "id": "x", "object": "chat.completion.chunk", "created": 0, "model": "offline", "choices": [{ "index": 0, "delta": delta, "finish_reason": finish }] });
        out.write_all(format!("data: {line}\n\n").as_bytes()).await
    };
    while let Some(event) = nib_model::next(&mut stream).await {
        match event {
            Event::Text(text) => chunk(json!({ "content": text }), Value::Null).await?,
            Event::End(end) if end.calls.is_empty() => chunk(json!({}), json!("stop")).await?,
            Event::End(end) => {
                for (i, c) in end.calls.iter().enumerate() {
                    let call = json!({ "index": i, "id": c.id, "type": "function", "function": { "name": c.name, "arguments": c.arguments.to_string() } });
                    chunk(json!({ "tool_calls": [call] }), Value::Null).await?;
                }
                chunk(json!({}), json!("tool_calls")).await?;
            }
            _ => {}
        }
    }
    out.write_all(b"data: [DONE]\n\n").await?;
    out.shutdown().await
}
