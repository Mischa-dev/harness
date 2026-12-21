//! Drives the real binary over its protocol.

use std::io::{BufRead, BufReader, Lines, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::Once;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

struct Worker {
    process: Child,
    input: Option<ChildStdin>,
    output: Lines<BufReader<ChildStdout>>,
}

impl Worker {
    /// A ready worker that has no run yet.
    fn launch() -> Worker {
        // Without a warm cache every test would compile the engine, all at once.
        static WARM: Once = Once::new();
        WARM.call_once(|| drop(Worker::spawn()));
        Worker::spawn()
    }

    fn spawn() -> Worker {
        let cache = Path::new(env!("CARGO_TARGET_TMPDIR")).join("engine");
        let mut process = Command::new(env!("CARGO_BIN_EXE_nib-code"))
            .arg("--cache")
            .arg(cache)
            .env_clear()
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let input = process.stdin.take();
        let output = BufReader::new(process.stdout.take().unwrap()).lines();
        let mut worker = Worker { process, input, output };
        assert!(worker.next()["ready"]["startup_us"].is_u64());
        worker
    }

    fn start(script: &str, tools: &[&str], limits: Value) -> Worker {
        let mut worker = Worker::launch();
        worker
            .send(json!({"run": {"script": script, "tools": tools, "now_ms": 1_700_000_000_000u64, "limits": limits}}));
        worker
    }

    fn send(&mut self, line: Value) {
        writeln!(self.input.as_mut().unwrap(), "{line}").unwrap();
    }

    fn next(&mut self) -> Value {
        serde_json::from_str(&self.output.next().expect("the worker ended early").unwrap()).unwrap()
    }

    fn next_call(&mut self) -> Value {
        let mut line = self.next();
        assert!(line["call"].is_object(), "{line}");
        line["call"].take()
    }

    fn ok(&mut self, id: &Value, value: Value) {
        self.send(json!({"reply": {"id": id, "ok": value}}));
    }

    /// The last line. Nothing may follow it and the exit must be clean.
    fn done(mut self) -> Value {
        let mut line = self.next();
        assert!(line["done"].is_object(), "{line}");
        assert!(self.output.next().is_none());
        assert!(self.process.wait().unwrap().success());
        line["done"].take()
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        self.input = None;
        let _ = self.process.wait();
    }
}

fn run(script: &str) -> Value {
    Worker::start(script, &[], json!({})).done()
}

fn result(script: &str) -> Value {
    let done = run(script);
    assert!(done["error"].is_null(), "{done}");
    done["result"].clone()
}

fn assert_failed(done: &Value, kind: &str, message: &str) {
    assert_eq!(done["error"]["kind"], kind, "{done}");
    assert!(done["error"]["message"].as_str().unwrap().contains(message), "{done}");
    assert!(done["result"].is_null(), "{done}");
}

#[test]
fn returns_a_value_and_logs() {
    let done = run("console.log('hi', {a: 1}); return {n: 1, half: 0.5, none: undefined, at: new Date(0)}");
    assert_eq!(done["result"], json!({"n": 1, "half": 0.5, "at": "1970-01-01T00:00:00.000Z"}));
    assert_eq!(done["logs"], json!(["hi { a: 1 }"]));
    assert_eq!((&done["error"], &done["truncated"], &done["calls"]), (&json!(null), &json!(false), &json!(0)));
    assert!(done["stats"]["wall_us"].as_u64().unwrap() > 0);
    assert_eq!(result("1 // no return"), json!(null));
}

#[test]
fn input_is_a_global() {
    for (input, script, expected) in [
        (
            json!({"a": ["\u{2028}'\"\\"], "__proto__": 1}),
            "return input",
            json!({"a": ["\u{2028}'\"\\"], "__proto__": 1}),
        ),
        (json!(null), "return typeof input", json!("object")),
        (json!(1), "const input = 2; return input", json!(2)),
    ] {
        let mut worker = Worker::launch();
        worker.send(json!({"run": {"script": script, "input": input, "now_ms": 0}}));
        assert_eq!(worker.done()["result"], expected);
    }
    assert_eq!(result("return typeof input"), "undefined");
}

#[test]
fn the_clock_starts_at_now_and_only_timers_move_it() {
    let script = "const a = Date.now(); await new Promise(r => setTimeout(r, 60000)); return [a, Date.now()]";
    let started = Instant::now();
    assert_eq!(result(script), json!([1_700_000_000_000u64, 1_700_000_060_000u64]));
    assert!(started.elapsed() < Duration::from_secs(30));
}

#[test]
fn calls_a_tool() {
    let script = "const p = await calendar_page({page: 1}); return [p.events.length, await calendar_page()]";
    let mut worker = Worker::start(script, &["calendar_page"], json!({}));
    assert_eq!(worker.next_call(), json!({"id": 1, "tool": "calendar_page", "arguments": {"page": 1}}));
    worker.ok(&json!(1), json!({"events": [1, 2]}));
    assert_eq!(worker.next_call(), json!({"id": 2, "tool": "calendar_page", "arguments": {}}));
    worker.ok(&json!(2), json!(null));
    let done = worker.done();
    assert_eq!((&done["result"], &done["calls"]), (&json!([2, null]), &json!(2)));
}

#[test]
fn concurrent_calls_can_be_answered_in_any_order() {
    let script = "return await Promise.all([1, 2, 3, 4].map(n => t({n})))";
    let mut worker = Worker::start(script, &["t"], json!({"concurrency": 3}));
    let calls = [worker.next_call(), worker.next_call(), worker.next_call()];
    // The fourth waits for a free place.
    worker.ok(&calls[2]["id"], calls[2]["arguments"]["n"].clone());
    let fourth = worker.next_call();
    for call in [&fourth, &calls[1], &calls[0]] {
        worker.ok(&call["id"], call["arguments"]["n"].clone());
    }
    assert_eq!(worker.done()["result"], json!([1, 2, 3, 4]));
}

#[test]
fn a_denied_call_rejects() {
    let denied = json!({"reply": {"id": 1, "error": {"code": "denied", "message": "not today"}}});
    let script = "try { await t() } catch (e) { return [e instanceof Error, e.message, e.code] }";
    let mut worker = Worker::start(script, &["t"], json!({}));
    worker.next_call();
    worker.send(denied.clone());
    assert_eq!(worker.done()["result"], json!([true, "not today", "denied"]));

    let mut worker = Worker::start("return await t()", &["t"], json!({}));
    worker.next_call();
    worker.send(denied);
    assert_failed(&worker.done(), "threw", "not today (denied)");
}

#[test]
fn a_call_takes_one_object() {
    for script in ["await t(5)", "await t({}, {})", "await t([1])"] {
        let done = Worker::start(script, &["t"], json!({})).done();
        assert_failed(&done, "threw", "t takes one object");
        assert_eq!(done["calls"], 0);
    }
}

#[test]
fn a_reply_over_the_limit_fails_only_its_call() {
    let script = "try { await t() } catch (e) { return e.code }";
    let mut worker = Worker::start(script, &["t"], json!({"value_bytes": 1000}));
    worker.next_call();
    worker.ok(&json!(1), json!("x".repeat(1000)));
    assert_eq!(worker.done()["result"], "too_large");

    // Unless it is too long to read at all.
    let mut worker = Worker::start(script, &["t"], json!({"value_bytes": 1000}));
    worker.next_call();
    worker.ok(&json!(1), json!("x".repeat(100_000)));
    assert_failed(&worker.done(), "too_large", "the host sent a line over");
}

#[test]
fn a_reply_is_data() {
    let script = "const r = await t(); return [Object.keys(r), r.polluted === undefined, r.d.$t]";
    let mut worker = Worker::start(script, &["t"], json!({}));
    worker.next_call();
    worker.ok(&json!(1), json!({"__proto__": {"polluted": 1}, "d": {"$t": "d", "v": 0}}));
    assert_eq!(worker.done()["result"], json!([["__proto__", "d"], true, "d"]));
}

#[test]
fn calls_left_unawaited_are_reported() {
    let done = Worker::start("t(); return 'sent'", &["t"], json!({})).done();
    assert_eq!((&done["result"], &done["calls"]), (&json!("sent"), &json!(0)));
    assert!(done["logs"][0].as_str().unwrap().contains("1 tool calls were not awaited"), "{done}");
}

#[test]
fn endless_scripts_are_cut_off() {
    let done = Worker::start("while (true);", &[], json!({"cpu_ms": 200})).done();
    assert_failed(&done, "cpu", "200ms");
    let done = Worker::start("while (true);", &[], json!({"wall_ms": 200})).done();
    assert_failed(&done, "timeout", "200ms");
    let mut worker = Worker::start("await t()", &["t"], json!({"wall_ms": 200}));
    worker.next_call();
    assert_failed(&worker.done(), "timeout", "200ms");
    let script = "try { while (true); } catch {} finally { while (true); }";
    assert_failed(&Worker::start(script, &[], json!({"cpu_ms": 200})).done(), "cpu", "");
    // Timers take no real time, so only their number stops this one.
    let done = Worker::start(
        "while (true) await new Promise(r => setTimeout(r, 0))",
        &[],
        json!({"cpu_ms": 60000, "wall_ms": 60000}),
    )
    .done();
    assert_failed(&done, "calls", "");
}

#[test]
fn memory_is_limited() {
    let limits = json!({"memory_bytes": 16 << 20, "cpu_ms": 60_000, "wall_ms": 60_000});
    let done = Worker::start("const a = []; while (true) a.push(new Uint8Array(1 << 20))", &[], limits.clone()).done();
    assert_failed(&done, "memory", "out of memory");
    assert!(done["stats"]["memory_bytes"].as_u64().unwrap() < 64 << 20, "{done}");
    let done = Worker::start("const a = []; while (true) a.push({})", &[], limits).done();
    assert_failed(&done, "memory", "out of memory");
}

#[test]
fn results_are_limited() {
    assert_failed(&run("return 'x'.repeat(65535)"), "output", "over 65536 bytes");
    assert_failed(&run("return 'x'.repeat(5000000)"), "output", "");
    assert_failed(&run("return () => 1"), "output", "function");
    assert_failed(&run("let a = 0; for (let i = 0; i < 200; i++) a = [a]; return a"), "output", "nested too deep");
}

#[test]
fn logs_are_limited() {
    let done = run("for (let i = 0; i < 1000; i++) console.log('x'.repeat(100)); return 1");
    assert_eq!((&done["result"], &done["truncated"]), (&json!(1), &json!(true)));
    let logs = done["logs"].as_array().unwrap();
    assert!(logs.iter().map(|l| l.as_str().unwrap().len()).sum::<usize>() <= 16 << 10);
    assert!(logs.iter().all(|l| l == &json!("x".repeat(100))));
}

#[test]
fn a_run_over_its_limits_never_starts() {
    let done = run(&format!("syntax error {}", "/".repeat(65536)));
    assert_failed(&done, "too_large", "script is over 65536 bytes");
    let mut worker = Worker::launch();
    worker.send(json!({"run": {"script": "", "input": "xxxx", "now_ms": 0, "limits": {"value_bytes": 5}}}));
    assert_failed(&worker.done(), "too_large", "input is over 5 bytes");
}

#[test]
fn tool_names_must_be_identifiers() {
    for name in ["a-b", "a.b", "1a", "", "é", "delete", "input", "x(){}; evil"] {
        assert_failed(&Worker::start("return 1", &["fine", name], json!({})).done(), "syntax", "tool name");
    }
}

#[test]
fn calls_are_counted() {
    let script = "for (let i = 0; i < 10; i++) try { await t() } catch {}";
    let mut worker = Worker::start(script, &["t"], json!({"calls": 3}));
    for _ in 0..3 {
        let id = worker.next_call()["id"].clone();
        worker.ok(&id, json!(1));
    }
    let done = worker.done();
    assert_failed(&done, "calls", "limit of 3");
    assert_eq!(done["calls"], 3);
}

#[test]
fn errors_say_where() {
    assert_failed(&run("let a = 1;\nlet b = ;"), "syntax", "script.js:2:");
    assert_failed(&run("import fs from 'fs'"), "syntax", "");
    assert_failed(&run("let a = 1;\nmissing();"), "threw", "missing is not defined\n    at <anonymous> (script.js:2:");
    assert_failed(&run("return JSON.parse('{')"), "threw", "SyntaxError");
    assert_failed(&run("throw 'text'"), "threw", "text");
    assert_failed(&run("await new Promise(() => {})"), "threw", "never settle");
    assert_failed(&run("const f = () => f(); f()"), "threw", "call stack");
}

#[test]
fn the_host_can_stop_a_run() {
    let mut worker = Worker::start("await t()", &["t"], json!({}));
    worker.next_call();
    worker.send(json!({"stop": {}}));
    assert_failed(&worker.done(), "stopped", "the run was stopped");

    let mut worker = Worker::start("await t(); while (true);", &["t"], json!({"cpu_ms": 60_000, "wall_ms": 60_000}));
    worker.next_call();
    worker.ok(&json!(1), json!(null));
    std::thread::sleep(Duration::from_millis(100));
    let stopping = Instant::now();
    worker.send(json!({"stop": {}}));
    assert_failed(&worker.done(), "stopped", "");
    assert!(stopping.elapsed() < Duration::from_secs(5));

    let mut worker = Worker::start("await t()", &["t"], json!({}));
    worker.next_call();
    worker.send(json!("nonsense"));
    assert_failed(&worker.done(), "stopped", "bad line");
}

#[test]
fn end_of_input_ends_the_worker() {
    let mut worker = Worker::start("await t()", &["t"], json!({}));
    worker.next_call();
    worker.input = None;
    assert_failed(&worker.done(), "stopped", "host went away");
    // One that was started early and never used.
    let mut worker = Worker::launch();
    worker.input = None;
    assert_failed(&worker.done(), "stopped", "host went away");
}

#[test]
fn runs_share_nothing() {
    let script =
        "const seen = globalThis.mark ?? Array.prototype.mark; globalThis.mark = Array.prototype.mark = 1; return seen";
    assert_eq!(result(script), json!(null));
    assert_eq!(result(script), json!(null));
    assert_ne!(result("return Math.random()"), result("return Math.random()"));
}

/// Everything the script can reach. A new name here needs a look at what it can do.
const GLOBALS: &str = "\
    AggregateError Array ArrayBuffer AsyncDisposableStack BigInt BigInt64Array BigUint64Array Boolean DOMException \
    DataView Date DisposableStack Error EvalError FinalizationRegistry Float16Array Float32Array Float64Array \
    Function Headers Infinity Int16Array Int32Array Int8Array InternalError Iterator JSON Map Math NaN Number Object \
    Promise Proxy RangeError ReferenceError Reflect RegExp Request Response Set SharedArrayBuffer String \
    SuppressedError Symbol SyntaxError TextDecoder TextEncoder TypeError URIError URL URLSearchParams Uint16Array \
    Uint32Array Uint8Array Uint8ClampedArray WeakMap WeakRef WeakSet atob btoa calendar_page clearInterval \
    clearTimeout console crypto decodeURI decodeURIComponent encodeURI encodeURIComponent escape eval globalThis \
    isFinite isNaN parseFloat parseInt performance queueMicrotask setInterval setTimeout structuredClone undefined \
    unescape";

#[test]
fn only_known_globals_exist() {
    for global in
        ["globalThis", "Function('return this')()", "(() => {}).constructor('return this')()", "(0, eval)('this')"]
    {
        let script = format!("return Object.getOwnPropertyNames({global}).sort().join(' ')");
        let done = Worker::start(&script, &["calendar_page"], json!({})).done();
        assert_eq!(done["result"], GLOBALS, "{global}: {done}");
    }
    assert_eq!(
        result("return Object.getOwnPropertySymbols(globalThis).map(String)"),
        json!(["Symbol(Symbol.toStringTag)"])
    );
}

#[test]
fn there_is_no_way_out() {
    for name in ["process", "require", "fetch", "fs", "sh", "std", "os", "Deno", "Bun", "WebAssembly", "Worker"] {
        assert_eq!(result(&format!("return typeof {name}")), "undefined", "{name}");
    }
    for script in [
        "return await import('fs')",
        "return await import('data:text/javascript,export default 1')",
        "return await import('/etc/passwd')",
        "return await Function('return import(\"os\")')()",
        // A tool is a plain function in the sandbox: its constructor makes more of the same.
        "return t.constructor('return process')()",
        "return await t.constructor('return calendar_page()')()",
    ] {
        let done = Worker::start(script, &["t"], json!({})).done();
        assert_eq!(done["error"]["kind"], "threw", "{script}: {done}");
        assert_eq!(done["calls"], 0);
    }
}

#[cfg(target_os = "linux")]
#[test]
fn the_process_is_hardened() {
    let worker = Worker::launch();
    let read = |file: &str| std::fs::read_to_string(format!("/proc/{}/{file}", worker.process.id())).unwrap();
    assert!(read("status").contains("NoNewPrivs:\t1"));
    let limits = read("limits");
    let core = limits.lines().find(|l| l.starts_with("Max core file size")).unwrap();
    assert_eq!(core.split_whitespace().nth(4), Some("0"), "{core}");
}
