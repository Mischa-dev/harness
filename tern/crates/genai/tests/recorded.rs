//! The adapter against recorded wire formats served by a local fake server.
//! Fixtures are hand-written in each provider's documented SSE format; no
//! credentials, no network beyond 127.0.0.1.

use serde_json::json;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::mpsc;
use tern_genai::{Api, GenaiProvider};
use tern_model::*;

/// Serve one HTTP response; return the endpoint and a receiver for the request body.
fn serve(
    status: &str,
    content_type: &str,
    body: String,
    close_early: bool,
) -> (String, mpsc::Receiver<String>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let (tx, rx) = mpsc::channel();
    let status = status.to_string();
    let ct = content_type.to_string();
    std::thread::spawn(move || {
        let (mut s, _) = l.accept().unwrap();
        let mut buf = vec![0u8; 65536];
        let mut req = Vec::new();
        loop {
            let n = s.read(&mut buf).unwrap();
            req.extend_from_slice(&buf[..n]);
            let text = String::from_utf8_lossy(&req).to_string();
            if let Some(i) = text.find("\r\n\r\n") {
                let len = text
                    .lines()
                    .find_map(|l| {
                        l.to_lowercase()
                            .strip_prefix("content-length:")
                            .map(|v| v.trim().parse::<usize>().unwrap())
                    })
                    .unwrap_or(0);
                if req.len() >= i + 4 + len {
                    tx.send(text[i + 4..].to_string()).unwrap();
                    break;
                }
            }
        }
        let head = if close_early {
            format!("HTTP/1.1 {status}\r\ncontent-type: {ct}\r\nconnection: close\r\n\r\n")
        } else {
            format!(
                "HTTP/1.1 {status}\r\ncontent-type: {ct}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                body.len()
            )
        };
        s.write_all(head.as_bytes()).unwrap();
        s.write_all(body.as_bytes()).unwrap();
        s.flush().unwrap();
    });
    (format!("http://127.0.0.1:{port}/v1/"), rx)
}

fn sse(events: &[(&str, serde_json::Value)]) -> String {
    events
        .iter()
        .map(|(e, d)| format!("event: {e}\ndata: {d}\n\n"))
        .collect()
}

fn openai_sse(chunks: &[serde_json::Value]) -> String {
    let mut s: String = chunks.iter().map(|d| format!("data: {d}\n\n")).collect();
    s.push_str("data: [DONE]\n\n");
    s
}

async fn run(p: &GenaiProvider, req: &Request) -> (Outcome, Vec<Event>) {
    let mut events = vec![];
    let cancel = Cancel::new();
    let mut sink = |e: Event| events.push(e);
    let out = p.stream(req, &cancel, &mut sink).await;
    (out, events)
}

fn anthropic_tool_stream() -> String {
    sse(&[
        (
            "message_start",
            json!({"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"claude-x","content":[],"stop_reason":null,"usage":{"input_tokens":25,"output_tokens":1}}}),
        ),
        (
            "content_block_start",
            json!({"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}),
        ),
        (
            "content_block_delta",
            json!({"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Let me check."}}),
        ),
        (
            "content_block_stop",
            json!({"type":"content_block_stop","index":0}),
        ),
        (
            "content_block_start",
            json!({"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"notes_search","input":{}}}),
        ),
        (
            "content_block_delta",
            json!({"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"query\": "}}),
        ),
        (
            "content_block_delta",
            json!({"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"\"choir\"}"}}),
        ),
        (
            "content_block_stop",
            json!({"type":"content_block_stop","index":1}),
        ),
        (
            "message_delta",
            json!({"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":30}}),
        ),
        ("message_stop", json!({"type":"message_stop"})),
    ])
}

fn req_with_tool() -> Request {
    Request {
        system: Some("Be brief.".into()),
        messages: vec![Message::user("Where is choir?")],
        tools: vec![ToolSpec {
            name: "notes_search".into(),
            description: "Search notes".into(),
            parameters: json!({"type":"object","properties":{"query":{"type":"string"}}}),
        }],
        ..Default::default()
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn anthropic_text_then_complete_tool_call() {
    let (ep, body) = serve(
        "200 OK",
        "text/event-stream",
        anthropic_tool_stream(),
        false,
    );
    let p = GenaiProvider::new(Api::Anthropic, &ep, "claude-x", Some("test-key".into())).unwrap();
    let (out, events) = run(&p, &req_with_tool()).await;
    assert_eq!(out.text, "Let me check.");
    match out.finish {
        Finish::ToolCalls { calls } => {
            assert_eq!(calls.len(), 1);
            assert_eq!(calls[0].id, "toolu_1");
            assert_eq!(calls[0].arguments, json!({"query":"choir"}));
        }
        f => panic!("{f:?}"),
    }
    assert!(events.iter().any(|e| matches!(e, Event::TextDelta { .. })));
    let sent: serde_json::Value = serde_json::from_str(&body.recv().unwrap()).unwrap();
    assert_eq!(sent["model"], "claude-x");
    assert_eq!(sent["system"], "Be brief.");
    assert_eq!(sent["tools"][0]["name"], "notes_search");
    assert!(sent.get("stream").is_some());
}

#[tokio::test(flavor = "multi_thread")]
async fn anthropic_cut_mid_tool_call_never_proposes_it() {
    let full = anthropic_tool_stream();
    let cut = &full[..full.find("\"choir\\\"}").unwrap()];
    let (ep, _b) = serve("200 OK", "text/event-stream", cut.to_string(), true);
    let p = GenaiProvider::new(Api::Anthropic, &ep, "claude-x", Some("k".into())).unwrap();
    let (out, _) = run(&p, &req_with_tool()).await;
    assert!(
        matches!(out.finish, Finish::Incomplete { .. }),
        "{:?}",
        out.finish
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn openai_compatible_streams_text_and_usage() {
    let body = openai_sse(&[
        json!({"id":"c1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"role":"assistant","content":"Hel"},"finish_reason":null}]}),
        json!({"id":"c1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"content":"lo."},"finish_reason":null}]}),
        json!({"id":"c1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}),
        json!({"id":"c1","object":"chat.completion.chunk","created":1,"model":"m","choices":[],"usage":{"prompt_tokens":9,"completion_tokens":2,"total_tokens":11}}),
    ]);
    let (ep, req) = serve("200 OK", "text/event-stream", body, false);
    let p = GenaiProvider::new(Api::OpenAi, &ep, "local-model", Some("k".into())).unwrap();
    let (out, events) = run(&p, &Request::ask("hi")).await;
    assert_eq!(out.text, "Hello.");
    assert_eq!(out.finish, Finish::Stop);
    assert_eq!(out.usage.and_then(|u| u.input_tokens), Some(9));
    assert_eq!(
        events
            .iter()
            .filter(|e| matches!(e, Event::TextDelta { .. }))
            .count(),
        2
    );
    let sent: serde_json::Value = serde_json::from_str(&req.recv().unwrap()).unwrap();
    assert_eq!(sent["model"], "local-model");
    assert!(p.destination().local);
}

#[tokio::test(flavor = "multi_thread")]
async fn openai_compatible_tool_call_deltas() {
    let body = openai_sse(&[
        json!({"id":"c2","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_9","type":"function","function":{"name":"notes_search","arguments":""}}]},"finish_reason":null}]}),
        json!({"id":"c2","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\"query\":"}}]},"finish_reason":null}]}),
        json!({"id":"c2","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\"choir\"}"}}]},"finish_reason":null}]}),
        json!({"id":"c2","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}),
    ]);
    let (ep, _r) = serve("200 OK", "text/event-stream", body, false);
    let p = GenaiProvider::new(Api::OpenAi, &ep, "m", Some("k".into())).unwrap();
    let (out, _) = run(&p, &req_with_tool()).await;
    match out.finish {
        Finish::ToolCalls { calls } => {
            assert_eq!(calls[0].id, "call_9");
            assert_eq!(calls[0].arguments, json!({"query":"choir"}));
        }
        f => panic!("{f:?}"),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn bad_credentials_are_an_auth_failure() {
    let (ep, _r) = serve("401 Unauthorized", "application/json", json!({"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}).to_string(), false);
    let p = GenaiProvider::new(Api::Anthropic, &ep, "claude-x", Some("wrong".into())).unwrap();
    let (out, _) = run(&p, &Request::ask("hi")).await;
    match out.finish {
        Finish::Failed { error } => assert_eq!(error.kind, ErrorKind::Auth, "{}", error.message),
        f => panic!("{f:?}"),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn missing_key_and_unreachable_are_distinct() {
    let p = GenaiProvider::new(Api::Anthropic, "http://127.0.0.1:9/v1/", "claude-x", None).unwrap();
    let (out, _) = run(&p, &Request::ask("hi")).await;
    assert!(matches!(out.finish, Finish::Failed { error } if error.kind == ErrorKind::Auth));
    let p =
        GenaiProvider::new(Api::OpenAi, "http://127.0.0.1:9/v1/", "m", Some("k".into())).unwrap();
    let (out, _) = run(&p, &Request::ask("hi")).await;
    assert!(
        matches!(&out.finish, Finish::Failed { error } if error.kind == ErrorKind::Unreachable),
        "{:?}",
        out.finish
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn cancel_returns_promptly_with_partial_text() {
    // A server that sends one chunk and then stalls.
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    std::thread::spawn(move || {
        let (mut s, _) = l.accept().unwrap();
        let mut buf = [0u8; 65536];
        let _ = s.read(&mut buf);
        let chunk = format!(
            "data: {}\n\n",
            json!({"id":"c","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"content":"Partial"},"finish_reason":null}]})
        );
        s.write_all(
            format!("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\n\r\n{chunk}").as_bytes(),
        )
        .unwrap();
        std::thread::sleep(std::time::Duration::from_secs(10));
    });
    let p = GenaiProvider::new(
        Api::OpenAi,
        &format!("http://127.0.0.1:{port}/v1/"),
        "m",
        Some("k".into()),
    )
    .unwrap();
    let cancel = Cancel::new();
    let c2 = cancel.clone();
    let mut got_text = false;
    let mut sink = |e: Event| {
        if matches!(e, Event::TextDelta { .. }) {
            got_text = true;
            c2.cancel();
        }
    };
    let t = std::time::Instant::now();
    let out = p.stream(&Request::ask("hi"), &cancel, &mut sink).await;
    assert_eq!(out.finish, Finish::Cancelled);
    assert_eq!(out.text, "Partial");
    assert!(t.elapsed() < std::time::Duration::from_secs(2));
}
