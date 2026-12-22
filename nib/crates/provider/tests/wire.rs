//! The real `Remote` provider against a local server that replays streams.
//!
//! The fixtures follow the public wire formats of two different protocols. All
//! content is invented. Nothing here contacts a real provider.

use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use nib_model::{Event, FailureKind, Message, Provider, Request, Response, Stop, ToolCall, ToolSpec, Usage, collect};
use nib_provider::{Protocol, Remote, Route};
use serde_json::{Value, json};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::mpsc,
};

const KEY: &str = "invented-test-key";
const BOTH: [Protocol; 2] = [Protocol::OpenaiChat, Protocol::Anthropic];

// ---- A small HTTP/1.1 server ----

#[derive(Clone)]
enum After {
    /// End the response properly.
    Finish,
    /// Drop the connection without ending the response.
    Cut,
    /// Say nothing more, and report when the client goes away.
    Hang,
}

#[derive(Clone)]
struct Reply {
    status: u16,
    headers: String,
    /// Each piece is one HTTP chunk, so the client sees the same boundaries.
    pieces: Vec<Vec<u8>>,
    pause: Duration,
    after: After,
}

impl Reply {
    fn pieces(pieces: Vec<Vec<u8>>) -> Self {
        let headers = "content-type: text/event-stream\r\n".into();
        Self { status: 200, headers, pieces, pause: Duration::ZERO, after: After::Finish }
    }
    /// One chunk per server-sent event.
    fn sse(body: &str) -> Self {
        Self::pieces(body.split_inclusive("\n\n").map(|e| e.as_bytes().to_vec()).collect())
    }
    fn error(status: u16, headers: &str) -> Self {
        let body = json!({ "error": { "type": "some_error", "message": "invented reason" } });
        let headers = format!("content-type: application/json\r\n{headers}");
        Self { status, headers, ..Self::pieces(vec![body.to_string().into_bytes()]) }
    }
    fn after(self, after: After) -> Self {
        Self { after, ..self }
    }
}

struct Seen {
    path: String,
    headers: Vec<(String, String)>,
    body: Value,
}

impl Seen {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
    }
}

struct Server {
    url: String,
    seen: Arc<Mutex<Vec<Seen>>>,
    written: Arc<Mutex<Vec<Instant>>>,
    gone: mpsc::UnboundedReceiver<Instant>,
}

impl Server {
    /// Answer each request with the next reply. The last one repeats, so a retry would be seen.
    async fn start(replies: Vec<Reply>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/v1/", listener.local_addr().unwrap());
        let (seen, written) = (Arc::new(Mutex::new(vec![])), Arc::new(Mutex::new(vec![])));
        let (tell, gone) = mpsc::unbounded_channel();
        let server = Self { url, seen: seen.clone(), written: written.clone(), gone };
        tokio::spawn(async move {
            loop {
                let (socket, _) = listener.accept().await.unwrap();
                tokio::spawn(answer(socket, replies.clone(), seen.clone(), written.clone(), tell.clone()));
            }
        });
        server
    }

    fn remote(&self, protocol: Protocol) -> Remote {
        self.remote_for(protocol, "test-model")
    }

    fn remote_for(&self, protocol: Protocol, model: &str) -> Remote {
        let (endpoint, model) = (self.url.clone(), model.into());
        Remote::new(Route { protocol, endpoint, model, key: Some(KEY.into()) }).unwrap()
    }

    fn body(&self, index: usize) -> Value {
        self.seen.lock().unwrap()[index].body.clone()
    }

    fn requests(&self) -> usize {
        self.seen.lock().unwrap().len()
    }

    async fn client_left(&mut self) -> Instant {
        let left = tokio::time::timeout(Duration::from_secs(5), self.gone.recv()).await;
        left.expect("the connection stayed open").unwrap()
    }
}

async fn answer(
    mut socket: TcpStream,
    replies: Vec<Reply>,
    seen: Arc<Mutex<Vec<Seen>>>,
    written: Arc<Mutex<Vec<Instant>>>,
    gone: mpsc::UnboundedSender<Instant>,
) {
    socket.set_nodelay(true).unwrap();
    let Some(request) = read_request(&mut socket).await else { return };
    let index = {
        let mut seen = seen.lock().unwrap();
        seen.push(request);
        seen.len() - 1
    };
    let reply = &replies[index.min(replies.len() - 1)];
    let (status, headers) = (reply.status, &reply.headers);
    let head = format!("HTTP/1.1 {status} X\r\n{headers}transfer-encoding: chunked\r\nconnection: close\r\n\r\n");
    socket.write_all(head.as_bytes()).await.unwrap();
    for piece in &reply.pieces {
        let mut chunk = format!("{:x}\r\n", piece.len()).into_bytes();
        chunk.extend_from_slice(piece);
        chunk.extend_from_slice(b"\r\n");
        written.lock().unwrap().push(Instant::now());
        if socket.write_all(&chunk).await.is_err() {
            break;
        }
        if !reply.pause.is_zero() {
            tokio::time::sleep(reply.pause).await;
        }
    }
    match reply.after {
        After::Finish => drop(socket.write_all(b"0\r\n\r\n").await),
        After::Cut => {}
        After::Hang => {
            // A closed or reset connection both end this read.
            let _ = socket.read(&mut [0; 16]).await;
            let _ = gone.send(Instant::now());
        }
    }
}

async fn read_request(socket: &mut TcpStream) -> Option<Seen> {
    let mut raw = vec![];
    let split = loop {
        if let Some(at) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
            break at;
        }
        if socket.read_buf(&mut raw).await.ok()? == 0 {
            return None;
        }
    };
    let head = String::from_utf8(raw[..split].to_vec()).unwrap();
    let mut lines = head.lines();
    let path = lines.next()?.split(' ').nth(1)?.to_string();
    let headers: Vec<(String, String)> = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(name, value)| (name.to_ascii_lowercase(), value.trim().to_string()))
        .collect();
    let mut seen = Seen { path, headers, body: Value::Null };
    let length: usize = seen.header("content-length").map_or(0, |v| v.parse().unwrap());
    let mut body = raw.split_off(split + 4);
    while body.len() < length {
        if socket.read_buf(&mut body).await.ok()? == 0 {
            return None;
        }
    }
    seen.body = serde_json::from_slice(&body).unwrap_or_default();
    Some(seen)
}

// ---- Fixtures in the two wire formats ----

fn openai(delta: Value, finish: Option<&str>) -> String {
    let choice = json!({ "index": 0, "delta": delta, "logprobs": null, "finish_reason": finish });
    let chunk = json!({
        "id": "chatcmpl-1", "object": "chat.completion.chunk", "created": 1, "model": "test-model-0101",
        "choices": [choice], "usage": null
    });
    format!("data: {chunk}\n\n")
}

fn openai_end(finish: &str) -> String {
    let usage = json!({
        "id": "chatcmpl-1", "object": "chat.completion.chunk", "created": 1, "model": "test-model-0101", "choices": [],
        "usage": {
            "prompt_tokens": 20, "completion_tokens": 7, "total_tokens": 27,
            "prompt_tokens_details": { "cached_tokens": 5 }
        }
    });
    format!("{}data: {usage}\n\ndata: [DONE]\n\n", openai(json!({}), Some(finish)))
}

fn anthropic(event: Value) -> String {
    format!("event: {}\ndata: {event}\n\n", event["type"].as_str().unwrap())
}

fn anthropic_start() -> String {
    let message = json!({
        "id": "msg_1", "type": "message", "role": "assistant", "model": "test-model-0101", "content": [],
        "stop_reason": null, "stop_sequence": null,
        "usage": {
            "input_tokens": 15, "cache_read_input_tokens": 5, "cache_creation_input_tokens": 0, "output_tokens": 1
        }
    });
    anthropic(json!({ "type": "message_start", "message": message })) + &anthropic(json!({ "type": "ping" }))
}

fn anthropic_block(index: usize, block: Value, deltas: Vec<Value>) -> String {
    let mut out = anthropic(json!({ "type": "content_block_start", "index": index, "content_block": block }));
    for delta in deltas {
        out += &anthropic(json!({ "type": "content_block_delta", "index": index, "delta": delta }));
    }
    out + &anthropic(json!({ "type": "content_block_stop", "index": index }))
}

fn anthropic_end(stop: &str) -> String {
    let delta = json!({ "stop_reason": stop, "stop_sequence": null });
    anthropic(json!({ "type": "message_delta", "delta": delta, "usage": { "output_tokens": 7 } }))
        + &anthropic(json!({ "type": "message_stop" }))
}

/// A streamed text answer. `stop` is the protocol's own word.
fn text(protocol: Protocol, parts: &[&str], stop: &str) -> String {
    if protocol == Protocol::OpenaiChat {
        let start = openai(json!({ "role": "assistant", "content": "" }), None);
        let deltas: String = parts.iter().map(|p| openai(json!({ "content": p }), None)).collect();
        return start + &deltas + &openai_end(stop);
    }
    let deltas = parts.iter().map(|p| json!({ "type": "text_delta", "text": p })).collect();
    let block = anthropic_block(0, json!({ "type": "text", "text": "" }), deltas);
    anthropic_start() + &block + &anthropic_end(stop)
}

/// Text and then tool calls, each given as an id, a name and pieces of argument JSON.
fn calls(protocol: Protocol, calls: &[(&str, &str, &[&str])], stop: &str) -> String {
    let mut out = String::new();
    if protocol == Protocol::OpenaiChat {
        out += &openai(json!({ "role": "assistant", "content": "Looking." }), None);
        for (index, (id, name, pieces)) in calls.iter().enumerate() {
            let function = json!({ "name": name, "arguments": "" });
            let start = json!([{ "index": index, "id": id, "type": "function", "function": function }]);
            out += &openai(json!({ "tool_calls": start }), None);
            for piece in *pieces {
                let more = json!([{ "index": index, "function": { "arguments": piece } }]);
                out += &openai(json!({ "tool_calls": more }), None);
            }
        }
        return out + &openai_end(stop);
    }
    out += &anthropic_start();
    let said = vec![json!({ "type": "text_delta", "text": "Looking." })];
    out += &anthropic_block(0, json!({ "type": "text", "text": "" }), said);
    for (index, (id, name, pieces)) in calls.iter().enumerate() {
        let block = json!({ "type": "tool_use", "id": id, "name": name, "input": {} });
        let deltas = pieces.iter().map(|p| json!({ "type": "input_json_delta", "partial_json": p })).collect();
        out += &anthropic_block(index + 1, block, deltas);
    }
    out + &anthropic_end(stop)
}

/// The protocol's word for a normal end, a tool call, the output limit and a refusal.
fn stops(protocol: Protocol) -> [&'static str; 4] {
    match protocol {
        Protocol::OpenaiChat => ["stop", "tool_calls", "length", "content_filter"],
        _ => ["end_turn", "tool_use", "max_tokens", "refusal"],
    }
}

/// The stream up to and including the event that contains `marker`.
fn through<'a>(body: &'a str, marker: &str) -> &'a str {
    let at = body.find(marker).unwrap();
    &body[..at + body[at..].find("\n\n").unwrap() + 2]
}

fn weather() -> ToolSpec {
    let parameters = json!({ "type": "object", "properties": { "city": { "type": "string" } }, "required": ["city"] });
    ToolSpec { name: "weather".into(), description: "Look up the weather.".into(), parameters }
}

async fn ask(remote: &Remote, request: Request) -> (Response, Vec<Event>) {
    let mut events = vec![];
    let response = collect(remote.stream(request), |e| events.push(e.clone()));
    let response = tokio::time::timeout(Duration::from_secs(10), response).await.expect("no end within 10 seconds");
    (response, events)
}

async fn replay(protocol: Protocol, reply: Reply) -> (Response, Vec<Event>, Server) {
    let server = Server::start(vec![reply]).await;
    let (response, events) = ask(&server.remote(protocol), Request::ask("Hello?")).await;
    assert_eq!(server.requests(), 1);
    (response, events, server)
}

fn failure(response: &Response) -> FailureKind {
    let Stop::Failed(failure) = &response.end.stop else { panic!("not a failure: {:?}", response.end) };
    failure.kind
}

// ---- What is sent and what comes back ----

#[tokio::test]
async fn a_clean_answer_streams_and_the_request_holds_only_what_the_caller_gave() {
    for protocol in BOTH {
        let body = text(protocol, &["Hel", "lo ", "there"], stops(protocol)[0]);
        let server = Server::start(vec![Reply::sse(&body)]).await;
        let request = Request {
            system: "Be brief.".into(),
            tools: vec![weather()],
            max_output_tokens: Some(64),
            temperature: Some(0.5),
            ..Request::ask("Hello?")
        };
        let (response, events) = ask(&server.remote(protocol), request).await;

        let end = response.end.clone();
        let expected = ["Hel", "lo ", "there"].map(|t| Event::Text(t.into()));
        assert_eq!(events, [&expected[..], &[Event::End(end.clone())]].concat());
        assert_eq!(end.stop, Stop::Finished);
        assert_eq!(end.usage, Some(Usage { input: 20, output: 7, cached: 5 }));
        assert_eq!((end.calls, end.malformed, end.state), (vec![], vec![], None));

        let seen = server.seen.lock().unwrap();
        assert_eq!(seen.len(), 1);
        let ours = ["host", "accept", "accept-encoding", "content-type", "content-length"];
        let mut extra: Vec<_> = seen[0].headers.iter().filter(|(n, _)| !ours.contains(&n.as_str())).cloned().collect();
        extra.sort();
        let header = |n: &str, v: &str| (n.to_string(), v.to_string());
        let (user, tool) = (json!({ "role": "user", "content": "Hello?" }), weather());
        if protocol == Protocol::OpenaiChat {
            assert_eq!(seen[0].path, "/v1/chat/completions");
            assert_eq!(extra, [header("authorization", &format!("Bearer {KEY}"))]);
            let function = json!({
                "name": tool.name, "description": tool.description, "parameters": tool.parameters, "strict": false
            });
            let expected = json!({
                "model": "test-model", "stream": true, "stream_options": { "include_usage": true },
                "messages": [{ "role": "system", "content": "Be brief." }, user],
                "tools": [{ "type": "function", "function": function }],
                "max_tokens": 64, "temperature": 0.5
            });
            assert_eq!(seen[0].body, expected);
        } else {
            assert_eq!(seen[0].path, "/v1/messages");
            assert_eq!(extra, [header("anthropic-version", "2023-06-01"), header("x-api-key", KEY)]);
            let expected = json!({
                "model": "test-model", "stream": true, "system": "Be brief.", "messages": [user],
                "tools": [{ "name": tool.name, "description": tool.description, "input_schema": tool.parameters }],
                "max_tokens": 64, "temperature": 0.5
            });
            assert_eq!(seen[0].body, expected);
        }
    }
}

#[tokio::test]
async fn a_bare_question_gets_no_system_prompt_and_no_tools() {
    let server = Server::start(vec![Reply::sse(&text(Protocol::OpenaiChat, &["Hi"], "stop"))]).await;
    ask(&server.remote(Protocol::OpenaiChat), Request::ask("Hello?")).await;
    let expected = json!({
        "model": "test-model", "stream": true, "stream_options": { "include_usage": true },
        "messages": [{ "role": "user", "content": "Hello?" }]
    });
    assert_eq!(server.body(0), expected);

    // This protocol insists on an output limit, so one is sent even when the caller named none.
    let server = Server::start(vec![Reply::sse(&text(Protocol::Anthropic, &["Hi"], "end_turn"))]).await;
    ask(&server.remote(Protocol::Anthropic), Request::ask("Hello?")).await;
    let mut body = server.body(0);
    assert!(body.as_object_mut().unwrap().remove("max_tokens").is_some_and(|n| n.is_u64()));
    let expected = json!({
        "model": "test-model", "stream": true, "messages": [{ "role": "user", "content": "Hello?" }]
    });
    assert_eq!(body, expected);
}

#[tokio::test]
async fn the_model_name_is_sent_exactly_as_the_route_gives_it() {
    for protocol in [Protocol::OpenaiChat, Protocol::OpenaiResponses, Protocol::Anthropic] {
        for model in ["test-max", "test-mini-high", "vendor/test-none", "test-low"] {
            let server = Server::start(vec![Reply::error(500, "")]).await;
            ask(&server.remote_for(protocol, model), Request::ask("Hello?")).await;
            let body = server.body(0);
            assert_eq!(body["model"], model, "{protocol:?}");
            for effort in ["/reasoning_effort", "/reasoning/effort", "/output_config", "/thinking"] {
                assert_eq!(body.pointer(effort), None, "{protocol:?} {model} {effort}");
            }
        }
    }
}

#[tokio::test]
async fn a_tool_is_never_swapped_for_one_the_provider_hosts() {
    for protocol in [Protocol::OpenaiChat, Protocol::OpenaiResponses, Protocol::Anthropic, Protocol::Ollama] {
        let server = Server::start(vec![Reply::error(500, "")]).await;
        let tool = ToolSpec { name: "web_search".into(), ..weather() };
        let request = Request { tools: vec![tool.clone()], ..Request::ask("Hello?") };
        ask(&server.remote(protocol), request).await;
        let sent = &server.body(0)["tools"][0];
        let kind = if protocol == Protocol::Anthropic { "custom" } else { "function" };
        assert_eq!(sent["type"], kind, "{protocol:?}");
        let inner = sent.get("function").unwrap_or(sent);
        assert_eq!((&inner["name"], &inner["description"]), (&json!("web_search"), &json!(tool.description)));
        assert_eq!(inner.get("parameters").or(inner.get("input_schema")), Some(&tool.parameters), "{protocol:?}");
    }
    let server = Server::start(vec![Reply::error(500, "")]).await;
    let request =
        Request { tools: vec![ToolSpec { name: "codeExecution".into(), ..weather() }], ..Request::ask("Hello?") };
    let (response, _) = ask(&server.remote(Protocol::Gemini), request).await;
    assert_eq!((failure(&response), server.requests()), (FailureKind::Rejected, 0));
}

// ---- Tool calls ----

#[tokio::test]
async fn a_tool_call_in_pieces_arrives_whole_and_only_at_the_end() {
    for protocol in BOTH {
        let body = calls(protocol, &[("id_7", "weather", &["{\"ci", "ty\":\"Os", "lo\"}"])], stops(protocol)[1]);
        let (response, events, _) = replay(protocol, Reply::sse(&body)).await;
        let call = ToolCall { id: "id_7".into(), name: "weather".into(), arguments: json!({ "city": "Oslo" }) };
        assert_eq!(response.end.calls, [call]);
        assert_eq!((response.end.stop, response.end.malformed), (Stop::Tools, vec![]));
        assert!(matches!(&events[..], [Event::Text(t), Event::End(_)] if t == "Looking."), "{events:?}");
    }
}

#[tokio::test]
async fn arguments_that_are_not_a_json_object_are_never_a_call() {
    for protocol in BOTH {
        for raw in ["{\"city\": Oslo}", "{\"city\":\"Os", "[1,2]", "\"Oslo\"", "7"] {
            let good: &[&str] = &["{}"];
            let body = calls(protocol, &[("a", "weather", &[raw]), ("b", "weather", good)], stops(protocol)[1]);
            let (response, _, _) = replay(protocol, Reply::sse(&body)).await;
            let end = response.end;
            assert_eq!(end.stop, Stop::Tools);
            assert_eq!(end.calls.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), ["b"], "{protocol:?} {raw}");
            assert_eq!(end.malformed.len(), 1);
            assert_eq!((end.malformed[0].id.as_str(), end.malformed[0].name.as_str()), ("a", "weather"));
            assert_eq!(end.malformed[0].raw.trim_matches('"'), raw.trim_matches('"'));
        }
    }
}

// ---- Endings that are not clean ----

#[tokio::test]
async fn a_cut_connection_is_incomplete_and_proposes_nothing() {
    for protocol in BOTH {
        let said = text(protocol, &["Hel", "lo there"], stops(protocol)[0]);
        let called = calls(protocol, &[("a", "weather", &["{\"city\":", "\"Oslo\"}"])], stops(protocol)[1]);
        // The last case has every argument byte and lacks only the provider's word that it finished.
        let word = format!("\"{}\"", stops(protocol)[1]);
        let last = called.rfind(&word).unwrap();
        let cases = [
            (&said, said.find("lo there").unwrap(), "Hel"),
            (&called, called.find("\\\"Oslo").unwrap(), "Looking."),
            (&called, last, "Looking."),
        ];
        for (body, at, text) in cases {
            // A dropped connection, and one that closes as if all were well.
            for after in [After::Cut, After::Finish] {
                let (response, _, _) = replay(protocol, Reply::sse(&body[..at]).after(after)).await;
                assert!(matches!(response.end.stop, Stop::Incomplete(_)), "{protocol:?} {:?}", response.end);
                assert_eq!((response.end.calls, response.end.malformed), (vec![], vec![]));
                assert_eq!(response.text, text);
            }
        }
    }
    let body = calls(Protocol::OpenaiChat, &[("a", "weather", &["{}"])], "tool_calls");
    let reply = Reply::sse(body.strip_suffix("data: [DONE]\n\n").unwrap());
    let (response, _, _) = replay(Protocol::OpenaiChat, reply).await;
    assert!(matches!(response.end.stop, Stop::Incomplete(_)));
    assert_eq!(response.end.calls, []);
}

#[tokio::test]
async fn the_output_limit_truncates_and_proposes_nothing() {
    for protocol in BOTH {
        let limit = stops(protocol)[2];
        let (response, _, _) = replay(protocol, Reply::sse(&text(protocol, &["Once upon"], limit))).await;
        assert_eq!((response.text.as_str(), response.end.stop), ("Once upon", Stop::Truncated));

        // Even a call that happens to parse may be missing a sibling or a field.
        let body = calls(protocol, &[("a", "weather", &["{}"]), ("b", "weather", &["{\"ci"])], limit);
        let (response, _, _) = replay(protocol, Reply::sse(&body)).await;
        assert_eq!((response.end.stop, response.end.calls), (Stop::Truncated, vec![]));
        assert_eq!(response.end.malformed.len(), 2);
    }
}

#[tokio::test]
async fn a_refusal_is_not_an_answer() {
    for protocol in BOTH {
        let word = stops(protocol)[3];
        let (response, _, _) = replay(protocol, Reply::sse(&text(protocol, &["I"], word))).await;
        assert_eq!(response.end.stop, Stop::Refused(word.into()));
    }
}

#[tokio::test]
async fn an_error_inside_the_stream_is_a_failure() {
    let error = json!({ "type": "error", "error": { "type": "overloaded_error", "message": "invented reason" } });
    for protocol in BOTH {
        let said = text(protocol, &["Hel"], stops(protocol)[0]);
        let body = through(&said, "Hel").to_string() + &anthropic(error.clone());
        let (response, _, _) = replay(protocol, Reply::sse(&body)).await;
        assert_eq!((failure(&response), response.text.as_str()), (FailureKind::Busy, "Hel"));
        assert!(format!("{:?}", response.end.stop).contains("invented reason"));
    }
}

#[tokio::test]
async fn http_errors_have_a_kind_and_are_not_retried() {
    let cases = [
        (400, FailureKind::Rejected),
        (401, FailureKind::Credential),
        (402, FailureKind::Busy),
        (403, FailureKind::Credential),
        (404, FailureKind::Model),
        (429, FailureKind::Busy),
        (500, FailureKind::Busy),
        (529, FailureKind::Busy),
    ];
    for protocol in BOTH {
        for (status, kind) in cases {
            // `replay` checks that one request was made, but a retry could come later.
            let (response, events, server) = replay(protocol, Reply::error(status, "retry-after: 0\r\n")).await;
            tokio::time::sleep(Duration::from_millis(20)).await;
            assert_eq!((failure(&response), server.requests(), events.len()), (kind, 1, 1), "{protocol:?} {status}");
            let shown = format!("{:?}", response.end.stop);
            assert!(shown.contains(&format!("HTTP {status}: invented reason")), "{shown}");
            assert!(!shown.contains(KEY));
        }
    }
}

#[tokio::test]
async fn nobody_answering_is_unreachable() {
    // Bind and release a port, so that nothing listens there.
    let port = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap().port();
    for protocol in BOTH {
        let endpoint = format!("http://127.0.0.1:{port}/v1/");
        let route = Route { protocol, endpoint, model: "test-model".into(), key: None };
        let (response, _) = ask(&Remote::new(route).unwrap(), Request::ask("Hello?")).await;
        assert_eq!(failure(&response), FailureKind::Unreachable);
    }
}

#[tokio::test]
async fn a_key_that_cannot_be_a_header_is_rejected_without_a_request() {
    for protocol in BOTH {
        let server = Server::start(vec![Reply::error(500, "")]).await;
        let key = Some("invented\nkey".into());
        let route = Route { protocol, endpoint: server.url.clone(), model: "test-model".into(), key };
        let (response, _) = ask(&Remote::new(route).unwrap(), Request::ask("Hello?")).await;
        assert_eq!((failure(&response), server.requests()), (FailureKind::Rejected, 0));
        assert!(!format!("{:?}", response.end).contains("invented"));
    }
}

// ---- Where the request may go ----

#[tokio::test]
async fn a_redirect_is_not_followed() {
    for protocol in BOTH {
        let elsewhere = Server::start(vec![Reply::sse(&text(protocol, &["Hi"], stops(protocol)[0]))]).await;
        for status in [302, 307, 308] {
            let location = format!("location: {}\r\n", elsewhere.url);
            let (response, _, _) = replay(protocol, Reply::error(status, &location)).await;
            assert_eq!(failure(&response), FailureKind::Rejected);
        }
        assert_eq!(elsewhere.requests(), 0);
    }
}

#[test]
fn a_key_is_not_sent_in_the_clear() {
    let remote = |endpoint: &str, key: Option<&str>| {
        let (endpoint, key) = (endpoint.into(), key.map(str::to_string));
        Remote::new(Route { protocol: Protocol::OpenaiChat, endpoint, model: "test-model".into(), key })
    };
    // Refused when the provider is made, before there is anything to connect with.
    let plain = ["http://models.test/v1", "http://127.0.0.1.models.test/v1", "http://localhost@models.test/v1"];
    for endpoint in plain.into_iter().chain(["http://192.168.1.9:8000/v1", "http://0.0.0.0/v1"]) {
        let error = remote(endpoint, Some(KEY)).err().expect(endpoint);
        assert!(error.contains("plain http") && !error.contains(KEY), "{error}");
        assert!(remote(endpoint, None).is_ok());
    }
    for endpoint in ["https://models.test/v1", "http://127.0.0.1:1/v1", "http://localhost:1/v1", "http://[::1]:1/v1"] {
        assert!(remote(endpoint, Some(KEY)).is_ok(), "{endpoint}");
    }
}

/// `Destination::local` promises that the request stays on this machine, so a
/// proxy from the environment must not see it. The environment belongs to the
/// whole process, so the client half runs in a child process.
#[tokio::test]
async fn a_loopback_request_never_goes_through_a_proxy() {
    const NAME: &str = "a_loopback_request_never_goes_through_a_proxy";
    if let Ok(endpoint) = std::env::var("NIB_WIRE_TEST_ENDPOINT") {
        let route = Route { protocol: Protocol::OpenaiChat, endpoint, model: "test-model".into(), key: None };
        let remote = Remote::new(route).unwrap();
        assert!(remote.destination().local);
        assert_eq!(ask(&remote, Request::ask("Hello?")).await.0.end.stop, Stop::Finished);
        return;
    }
    let reply = Reply::sse(&text(Protocol::OpenaiChat, &["Hi"], "stop"));
    let (server, proxy) = (Server::start(vec![reply.clone()]).await, Server::start(vec![reply]).await);
    let mut child = std::process::Command::new(std::env::current_exe().unwrap());
    child.args(["--exact", NAME]).env("NIB_WIRE_TEST_ENDPOINT", &server.url);
    child.env("http_proxy", &proxy.url).env("HTTP_PROXY", &proxy.url).env_remove("NO_PROXY").env_remove("no_proxy");
    let output = tokio::task::spawn_blocking(move || child.output().unwrap()).await.unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stdout));
    assert_eq!((server.requests(), proxy.requests()), (1, 0));
}

// ---- Cancelling ----

#[tokio::test]
async fn dropping_the_stream_closes_the_connection() {
    for protocol in BOTH {
        let body = text(protocol, &["Hel"], stops(protocol)[0]);
        // Once in the middle of an answer, once while waiting for the first word.
        for (body, words) in [(through(&body, "Hel"), 1), ("", 0)] {
            let mut server = Server::start(vec![Reply::sse(body).after(After::Hang)]).await;
            let mut stream = server.remote(protocol).stream(Request::ask("Hello?"));
            let (wait, mut heard) = (Duration::from_millis(100), 0);
            while let Ok(event) = tokio::time::timeout(wait, nib_model::next(&mut stream)).await {
                assert_eq!(event, Some(Event::Text("Hel".into())));
                heard += 1;
            }
            assert_eq!((server.requests(), heard), (1, words));
            let dropped = Instant::now();
            drop(stream);
            let took = server.client_left().await.duration_since(dropped);
            assert!(took < Duration::from_millis(500), "{took:?}");
        }
    }
}

// ---- Conversations ----

#[tokio::test]
async fn parallel_calls_keep_their_results_on_the_wire() {
    for protocol in BOTH {
        let two: &[(&str, &str, &[&str])] =
            &[("a", "weather", &["{\"city\":", "\"Oslo\"}"]), ("b", "weather", &["{\"city\":\"Rome\"}"])];
        let first = Reply::sse(&calls(protocol, two, stops(protocol)[1]));
        let second = Reply::sse(&text(protocol, &["Rome is warmer."], stops(protocol)[0]));
        let server = Server::start(vec![first, second]).await;
        let remote = server.remote(protocol);
        let mut request = Request { tools: vec![weather()], ..Request::ask("Oslo or Rome?") };
        let (response, _) = ask(&remote, request.clone()).await;
        assert_eq!(response.end.calls.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), ["a", "b"]);
        request.messages.push(response.into_message());
        request.messages.push(Message::Tool { call_id: "a".into(), content: "3 degrees".into() });
        request.messages.push(Message::Tool { call_id: "b".into(), content: "19 degrees".into() });
        request.messages.push(Message::user("Quickly, please."));
        let (response, _) = ask(&remote, request).await;
        assert_eq!(response.text, "Rome is warmer.");

        let (asked, hurry) = (
            json!({ "role": "user", "content": "Oslo or Rome?" }),
            json!({ "role": "user", "content": "Quickly, please." }),
        );
        let (oslo, rome) = (json!({ "city": "Oslo" }), json!({ "city": "Rome" }));
        let expected = if protocol == Protocol::OpenaiChat {
            let call = |id: &str, arguments: &Value| {
                let function = json!({ "name": "weather", "arguments": arguments.to_string() });
                json!({ "id": id, "type": "function", "function": function })
            };
            json!([
                asked,
                { "role": "assistant", "content": "Looking.", "tool_calls": [call("a", &oslo), call("b", &rome)] },
                { "role": "tool", "tool_call_id": "a", "content": "3 degrees" },
                { "role": "tool", "tool_call_id": "b", "content": "19 degrees" },
                hurry
            ])
        } else {
            let result =
                |id: &str, content: &str| json!({ "type": "tool_result", "tool_use_id": id, "content": content });
            json!([
                asked,
                { "role": "assistant", "content": [
                    { "type": "text", "text": "Looking." },
                    { "type": "tool_use", "id": "a", "name": "weather", "input": oslo },
                    { "type": "tool_use", "id": "b", "name": "weather", "input": rome },
                ] },
                { "role": "user", "content": [result("a", "3 degrees"), result("b", "19 degrees")] },
                hurry
            ])
        };
        assert_eq!(server.body(1)["messages"], expected);
    }
}

/// Reasoning that the provider signed, in each protocol's own shape, and the same as it must return.
fn signed_reasoning(protocol: Protocol) -> (String, Value) {
    if protocol == Protocol::OpenaiChat {
        // Routers that speak this protocol add `reasoning_details`.
        let detail = json!({ "type": "reasoning.text", "text": "Hmm.", "signature": "c2lnbmVk", "index": 0 });
        let delta = json!({ "role": "assistant", "content": "", "reasoning": "Hmm.", "reasoning_details": [detail] });
        return (openai(delta, None) + &calls(protocol, &[("a", "weather", &["{}"])], "tool_calls"), json!([detail]));
    }
    let deltas = vec![
        json!({ "type": "thinking_delta", "thinking": "Hm" }),
        json!({ "type": "thinking_delta", "thinking": "m." }),
        json!({ "type": "signature_delta", "signature": "c2lnbmVk" }),
    ];
    let thinking = anthropic_block(0, json!({ "type": "thinking", "thinking": "", "signature": "" }), deltas);
    let hidden = json!({ "type": "redacted_thinking", "data": "aGlkZGVu" });
    let call = anthropic_block(2, json!({ "type": "tool_use", "id": "a", "name": "weather", "input": {} }), vec![]);
    let body = anthropic_start() + &thinking + &anthropic_block(1, hidden.clone(), vec![]) + &call;
    let back = json!([{ "type": "thinking", "thinking": "Hmm.", "signature": "c2lnbmVk" }, hidden]);
    (body + &anthropic_end("tool_use"), back)
}

#[tokio::test]
async fn continuation_state_returns_only_to_the_model_that_made_it() {
    for protocol in BOTH {
        let (body, signed) = signed_reasoning(protocol);
        let server = Server::start(vec![Reply::sse(&body)]).await;
        let elsewhere = Server::start(vec![Reply::sse(&body)]).await;
        let (response, events) = ask(&server.remote(protocol), Request::ask("Hello?")).await;
        let thought: String =
            events.iter().filter_map(|e| if let Event::Thinking(t) = e { Some(t.as_str()) } else { None }).collect();
        assert_eq!(thought, "Hmm.");
        assert_eq!(response.end.stop, Stop::Tools);

        let mut request = Request::ask("Hello?");
        request.messages.push(response.into_message());
        request.messages.push(Message::Tool { call_id: "a".into(), content: "3 degrees".into() });
        // A caller stores messages as text between turns.
        let request: Request = serde_json::from_str(&serde_json::to_string(&request).unwrap()).unwrap();
        ask(&server.remote(protocol), request.clone()).await;
        ask(&server.remote_for(protocol, "other-model"), request.clone()).await;
        ask(&elsewhere.remote(protocol), request).await;

        let returned = &server.body(1)["messages"][1];
        if protocol == Protocol::OpenaiChat {
            assert_eq!(returned["reasoning_details"], signed);
        } else {
            assert_eq!(returned["content"].as_array().unwrap()[..2], signed.as_array().unwrap()[..]);
        }
        for body in [server.body(2), elsewhere.body(0)] {
            // The call and its result still go. Only the state stays behind.
            assert!(body.to_string().contains("3 degrees"));
            for private in ["Hmm.", "c2lnbmVk", "aGlkZGVu", "\"for\""] {
                assert!(!body.to_string().contains(private), "{protocol:?} {private}: {body}");
            }
        }
    }
}

// ---- Bytes and time ----

#[tokio::test]
async fn chunk_boundaries_can_fall_anywhere() {
    for protocol in BOTH {
        let body = text(protocol, &["Blåbær ", "日本 ", "🦀"], stops(protocol)[0]);
        for body in [body.clone(), body.replace('\n', "\r\n")] {
            // One byte at a time splits every character and every line somewhere.
            for size in [1, 2, 7] {
                let pieces = body.as_bytes().chunks(size).map(<[u8]>::to_vec).collect();
                let (response, _, _) = replay(protocol, Reply::pieces(pieces)).await;
                assert_eq!((response.text.as_str(), response.end.stop), ("Blåbær 日本 🦀", Stop::Finished));
            }
        }
    }
}

#[tokio::test]
async fn streaming_adds_little_delay() {
    for protocol in BOTH {
        let numbers: Vec<String> = (0..200).map(|n| format!("{n} ")).collect();
        let parts: Vec<&str> = numbers.iter().map(String::as_str).collect();
        let body = text(protocol, &parts, stops(protocol)[0]);
        let skipped = body.split_inclusive("\n\n").position(|e| e.contains("\"0 \"")).unwrap();
        let reply = Reply { pause: Duration::from_millis(2), ..Reply::sse(&body) };
        let server = Server::start(vec![reply]).await;
        let mut received = vec![];
        let on_event = |event: &Event| {
            if matches!(event, Event::Text(_)) {
                received.push(Instant::now());
            }
        };
        let response = collect(server.remote(protocol).stream(Request::ask("Count.")), on_event).await;
        assert_eq!(response.text, numbers.concat());
        assert_eq!(received.len(), 200);
        let written = server.written.lock().unwrap();
        let mut delays: Vec<Duration> =
            received.iter().zip(&written[skipped..]).map(|(got, sent)| got.duration_since(*sent)).collect();
        delays.sort();
        let (p50, p95) = (delays[100], delays[190]);
        println!("{protocol:?}: server write to event p50 {p50:?}, p95 {p95:?}, max {:?}", delays[199]);
        assert!(p95 < Duration::from_millis(50), "{p95:?}");
    }
}
