//! Write a part of the harness in Rust. It needs nothing but the standard library.
//!
//! ```no_run
//! use harness_part::{object, Part};
//!
//! fn main() {
//!     let mut part = Part::new("Greets people.");
//!     part.tool("greet", "Says hello to someone", object! { "who": "string who to greet" }, |input, _host| {
//!         Ok(format!("Hello {}.", input["who"].text()).into())
//!     });
//!     part.serve()
//! }
//! ```
//!
//! docs/parts.md says what each of these does. What you write with `eprintln!` goes to `harness part log NAME`.

mod value;
pub use value::Value;
use std::cell::{Cell, RefCell};
use std::io::{BufRead, Write};
use std::panic::{catch_unwind, AssertUnwindSafe};

/// Why something didn't work. Any other error becomes one with `?`, and a text with `.into()`.
#[derive(Debug, Clone)]
pub struct Error {
    pub message: String,
    /// This play is over: it waits for something, or the owner said stop. Give it back with `?`. A job starts again from its
    /// beginning later, and gets what it had asked for before.
    pub stop: bool,
}

pub type Result<T = Value> = std::result::Result<T, Error>;

impl<E: std::error::Error> From<E> for Error {
    fn from(e: E) -> Error { Error { message: e.to_string(), stop: false } }
}

impl Error {
    pub fn new(message: impl Into<String>) -> Error { Error { message: message.into(), stop: false } }
}

/// Leaves the function with this message.
#[macro_export]
macro_rules! fail { ($($words:tt)*) => { return Err($crate::Error::new(format!($($words)*))) } }

type Run = Box<dyn Fn(&Value, &Host) -> Result>;

struct Tool { name: String, description: String, inputs: Value, run: Run, reads: bool, replaces: bool, ask: Option<Run> }

/// What a part adds. Every method has the name that it has in the other languages.
#[derive(Default)]
pub struct Part {
    about: Value,
    sections: Vec<Value>,
    tools: Vec<Tool>,
    commands: Vec<(String, String, Run)>,
    routines: Vec<(String, String, Run)>,
    on: Vec<(String, Run)>,
    recall: Option<Run>,
    turn: Option<Run>,
}

/// What else there is to say about a tool.
pub struct More<'a>(&'a mut Tool);

impl More<'_> {
    /// It changes nothing. So it may run again, and it can't change anything by mistake.
    pub fn reads(self) -> Self { self.0.reads = true; self }
    /// It takes the place of the agent's tool with this name.
    pub fn replaces(self) -> Self { self.0.replaces = true; self }
    /// Gives a text if the owner has to say yes first, and `Null` if not.
    pub fn ask(self, why: impl Fn(&Value, &Host) -> Result + 'static) -> Self { self.0.ask = Some(Box::new(why)); self }
}

impl Part {
    /// `about` is what it does, in one sentence for its owner.
    pub fn new(about: &str) -> Part { Part { about: object! { "about": about, "needs": object! {} }, ..Part::default() } }

    /// What it may reach for: `tools`, `reach`, `secrets`, `model` and `look`. The owner sees this and agrees to it.
    pub fn needs(&mut self, needs: Value) { self.about.set("needs", needs) }

    /// The inputs are `object! { "who": "string who it is", "loud?": "boolean", "size": list!["s", "m"] }`, or a JSON schema.
    pub fn tool(&mut self, name: &str, description: &str, inputs: Value, run: impl Fn(&Value, &Host) -> Result + 'static) -> More<'_> {
        let inputs = schema(name, inputs);
        self.tools.push(Tool { name: name.into(), description: description.into(), inputs, run: Box::new(run), reads: false, replaces: false, ask: None });
        More(self.tools.last_mut().unwrap())
    }

    /// The owner types `/name words`, and no model is asked.
    pub fn command(&mut self, name: &str, about: &str, run: impl Fn(&str, &Host) -> Result + 'static) {
        self.commands.push((name.into(), about.into(), Box::new(move |words, host| run(words.as_str().unwrap_or(""), host))));
    }

    /// `when` is "08:00", "weekdays 08:00", "monday 08:00" or a number of minutes.
    pub fn every(&mut self, when: &str, name: &str, run: impl Fn(&Host) -> Result + 'static) {
        self.routines.push((name.into(), when.into(), Box::new(move |_, host| run(host))));
    }

    /// Stands at a moment: `arrive`, `turn`, `ask`, `call`, `result`, `settle` or `forget`.
    pub fn on(&mut self, moment: &str, run: impl Fn(&Value, &Host) -> Result + 'static) {
        if !["arrive", "turn", "ask", "call", "result", "settle", "forget"].contains(&moment) {
            panic!("there is no moment called `{moment}`. There are arrive, turn, ask, call, result, settle and forget")
        }
        self.on.push((moment.into(), Box::new(run)));
    }

    /// Adds a text to what the agent always knows.
    pub fn section(&mut self, text: &str) { self.sections.push(text.into()) }
    pub fn recall(&mut self, run: impl Fn(&Value, &Host) -> Result + 'static) { self.recall = Some(Box::new(run)) }
    /// Runs every turn in place of the agent. It is `loop` in the other languages, which is taken in Rust.
    pub fn turn(&mut self, run: impl Fn(&Value, &Host) -> Result + 'static) { self.turn = Some(Box::new(run)) }

    /// Answers the harness until it has no more use of this program. Call it last.
    pub fn serve(self) -> ! {
        std::panic::set_hook(Box::new(|what| {
            let message = what.payload().downcast_ref::<String>().cloned().or_else(|| what.payload().downcast_ref::<&str>().map(|s| s.to_string()));
            let message = message.unwrap_or_else(|| "it panicked".into());
            eprintln!("{message}{}", what.location().map(|at| format!(" ({at})")).unwrap_or_default());
            PANIC.with(|p| *p.borrow_mut() = Some((message, what.location().map(|at| (at.file().to_string(), at.line())))));
        }));
        loop {
            let play = hear();
            let what = play["play"].text();
            let host = Host { config: play["config"].clone(), stopped: Cell::new(false), playing: what != "describe" };
            let end = match catch_unwind(AssertUnwindSafe(|| self.play(&what, &play["name"].text(), &play["input"], &host))) {
                Ok(Ok(done)) => object! { "done": done },
                Ok(Err(e)) if e.stop => object! { "done": Value::Null },
                Ok(Err(e)) => object! { "error": e.message },
                Err(_) => match PANIC.with(|p| p.borrow_mut().take()) {
                    Some((message, Some((file, line)))) => object! { "error": message, "file": file, "line": line },
                    Some((message, None)) => object! { "error": message },
                    None => object! { "error": "it panicked" },
                },
            };
            say(&end);
        }
    }

    fn describe(&self) -> Value {
        let mut at: Vec<Value> = Vec::new();
        for (moment, _) in &self.on { let m = Value::from(moment.as_str()); if !at.contains(&m) { at.push(m) } }
        object! {
            "about": self.about.clone(), "sections": self.sections.clone(), "on": at,
            "recall": self.recall.is_some(), "loop": self.turn.is_some(),
            "tools": self.tools.iter().map(|t| object! {
                "name": t.name.as_str(), "description": t.description.as_str(), "inputs": t.inputs.clone(), "reads": t.reads, "replaces": t.replaces, "asks": t.ask.is_some(),
            }).collect::<Vec<_>>(),
            "commands": self.commands.iter().map(|(name, about, _)| object! { "name": name.as_str(), "about": about.as_str() }).collect::<Vec<_>>(),
            "routines": self.routines.iter().map(|(name, when, _)| object! { "name": name.as_str(), "when": when.as_str() }).collect::<Vec<_>>(),
        }
    }

    fn play(&self, what: &str, name: &str, input: &Value, host: &Host) -> Result {
        let gone = || Error::new(format!("`{name}` isn't on any more"));
        let tool = || self.tools.iter().find(|t| t.name == name).ok_or_else(gone);
        match what {
            "describe" => Ok(self.describe()),
            "tool" => (tool()?.run)(input, host),
            "asks" => match &tool()?.ask { Some(ask) => Ok(told(ask(input, host)?)), None => Ok(Value::Null) },
            "command" => self.commands.iter().find(|c| c.0 == name).ok_or_else(gone)?.2(input, host),
            "every" => self.routines.iter().find(|r| r.0 == name).ok_or_else(gone)?.2(input, host),
            "recall" => self.recall.as_ref().ok_or_else(gone)?(input, host),
            "loop" => self.turn.as_ref().ok_or_else(gone)?(input, host),
            _ => self.moment(name, input.clone(), host),
        }
    }

    fn moment(&self, name: &str, mut input: Value, host: &Host) -> Result {
        let mut said: Vec<String> = Vec::new();
        let mut changed = Value::Null;
        for (_, run) in self.on.iter().filter(|(m, _)| m == name) {
            let r = run(&input, host)?;
            if r.is_null() || r == Value::Bool(false) { continue }
            match name {
                "call" => {
                    if r["refuse"].is_null() && r["ask"].is_null() { fail!("at `call` a part gives {{\"refuse\": \"why\"}} or {{\"ask\": \"why\"}}, or Null to let it pass") }
                    return Ok(r);
                }
                "arrive" | "ask" => {
                    if r["drop"] == Value::Bool(true) { return Ok(r) }
                    if let Value::Object(all) = r { for (k, v) in all { input.set(&k, v) } }
                    changed = input.clone();
                }
                "result" => { changed = r.text().into(); input.set("text", changed.clone()) }
                _ => said.push(r.text()),
            }
        }
        Ok(if said.is_empty() { changed } else { said.join("\n\n").into() })
    }
}

thread_local! { static PANIC: RefCell<Option<(String, Option<(String, u32)>)>> = const { RefCell::new(None) } }

fn told(v: Value) -> Value { if v == Value::Bool(false) { Value::Null } else { v } }

fn schema(tool: &str, inputs: Value) -> Value {
    if inputs["type"] == "object".into() && !inputs["properties"].is_null() { return inputs }
    let (mut properties, mut required) = (object! {}, Vec::new());
    let Value::Object(all) = inputs else { panic!("the inputs of `{tool}` are an object, such as object! {{ \"who\": \"string\" }}") };
    for (key, given) in all {
        let name = key.strip_suffix('?').unwrap_or(&key);
        let one = match given {
            Value::String(s) => {
                let (kind, what) = s.split_once(' ').unwrap_or((&s, ""));
                let base = kind.strip_suffix("[]").unwrap_or(kind);
                if !["string", "number", "integer", "boolean", "object"].contains(&base) {
                    panic!("the input `{name}` of `{tool}` has no type I know. Write \"string\", \"number\", \"integer\", \"boolean\", \"object\" or \"string[]\", and then what it is")
                }
                let mut one = if base == kind { object! { "type": kind } } else { object! { "type": "array", "items": object! { "type": base } } };
                if !what.is_empty() { one.set("description", what.into()) }
                one
            }
            Value::List(all) => object! { "type": "string", "enum": all },
            schema => schema,
        };
        properties.set(name, one);
        if name == key { required.push(Value::from(name)) }
    }
    object! { "type": "object", "properties": properties, "required": required }
}

fn say(line: &Value) {
    let mut out = std::io::stdout().lock();
    // If nobody listens any more, the next line that doesn't come ends this program.
    let _ = writeln!(out, "{line}").and_then(|_| out.flush());
}

fn hear() -> Value {
    let mut line = String::new();
    // The harness is gone, or has no more use of this program.
    if !matches!(std::io::stdin().lock().read_line(&mut line), Ok(n) if n > 0) { std::process::exit(0) }
    line.parse().unwrap_or(Value::Null)
}

/// What a part may ask for. docs/parts.md says when each of these works.
pub struct Host {
    /// What the owner set for this part, with `harness part set`.
    pub config: Value,
    stopped: Cell<bool>,
    playing: bool,
}

impl Host {
    fn op(&self, op: &str, more: Value) -> Result {
        if self.stopped.get() { return Err(Error { message: "this play is over".into(), stop: true }) }
        if !self.playing { return Err(Error::new("`host` works only inside the functions of a part, not while its file is read")) }
        let mut line = object! { "op": op };
        if let Value::Object(all) = more { for (k, v) in all { line.set(&k, v) } }
        say(&object! { "ask": line });
        let got = hear();
        if let Some(why) = got["stop"].as_str() {
            self.stopped.set(true);
            return Err(Error { message: why.into(), stop: true });
        }
        if let Some(why) = got["failed"].as_str() { return Err(Error::new(why)) }
        Ok(got["given"].clone())
    }

    /// Uses a tool of the agent.
    pub fn call(&self, name: &str, args: Value) -> Result { self.op("call", object! { "name": name, "args": or_empty(args) }) }
    /// Uses several at once, such as `&reply["calls"]`, and gives one message with all results.
    pub fn run(&self, calls: &Value) -> Result {
        let all: Vec<Value> = calls.items().iter().map(|c| object! { "id": c["id"].text(), "name": c["name"].clone(), "args": or_empty(c["args"].clone()) }).collect();
        self.op("run", object! { "calls": all })
    }
    /// Gives `status` and `text`. `more` may have `method`, `headers`, `body` and `secret`.
    pub fn fetch(&self, url: &str, more: Value) -> Result {
        let mut op = object! { "url": url };
        if let Value::Object(all) = more { for (k, v) in all { op.set(&k, v) } }
        self.op("fetch", op)
    }
    /// Fetches up to 16 at the same time, each an address or an object with `url` and what `fetch` takes. One that
    /// didn't come has `failed`.
    pub fn fetch_all(&self, asks: &[Value]) -> Result {
        let all: Vec<Value> = asks.iter().map(|a| if a.as_str().is_some() { object! { "url": a.clone() } } else { a.clone() }).collect();
        self.op("fetch", object! { "all": all })
    }
    /// Asks a model: a text, or an object with `messages`, `system`, `tools` and `max_output`.
    pub fn ask(&self, question: impl Into<Value>) -> Result {
        let mut q = question.into();
        if !q["tools"].items().is_empty() {
            let shown: Vec<Value> = q["tools"].items().iter().map(|t| {
                if t.as_str().is_some() { return t.clone() }
                let inputs = if t["parameters"].is_null() { schema(&t["name"].text(), or_empty(t["inputs"].clone())) } else { t["parameters"].clone() };
                object! { "name": t["name"].clone(), "description": t["description"].text(), "parameters": inputs }
            }).collect();
            q.set("tools", Value::List(shown));
        }
        self.op("ask", if q.as_str().is_some() { object! { "messages": vec![q] } } else { q })
    }
    /// What this part keeps in this agent.
    pub fn get(&self, key: &str) -> Result { self.op("get", object! { "key": key }) }
    pub fn set(&self, key: &str, value: impl Into<Value>) -> Result<()> { self.op("set", object! { "key": key, "value": value.into() }).map(|_| ()) }
    pub fn remove(&self, key: &str) -> Result<()> { self.set(key, Value::Null) }
    pub fn keys(&self) -> Result<Vec<String>> { Ok(self.op("keys", Value::Null)?.items().iter().map(Value::text).collect()) }
    /// Milliseconds since 1970.
    pub fn now(&self) -> Result<i64> { Ok(self.op("now", Value::Null)?.as_i64().unwrap_or(0)) }
    pub fn random(&self) -> Result<f64> { Ok(self.op("random", Value::Null)?.as_f64().unwrap_or(0.0)) }
    pub fn say(&self, text: &str) -> Result { self.say_to("owner", text) }
    pub fn say_to(&self, to: &str, text: &str) -> Result { self.call("say", object! { "to": to, "text": text }) }
    /// Wakes the agent with these words.
    pub fn wake(&self, text: &str) -> Result<()> { self.op("wake", object! { "text": text }).map(|_| ()) }
    pub fn recall(&self, words: &str) -> Result { self.call("recall", object! { "words": words }) }
    /// `me`, `tools`, `models`, `notes`, `due`, `workers`, `money`, `messages` or `earlier`.
    pub fn look(&self, what: &str, most: u32) -> Result { self.op("look", object! { "what": what, "most": most }) }
    /// A file that came with a message: its `type`, `size`, and `data` in base64.
    pub fn file(&self, id: &str) -> Result { self.op("file", object! { "id": id }) }
    /// Keeps these bytes, in base64, as a file of the agent, and gives its `attached:ID`.
    pub fn give(&self, data: &str) -> Result { self.op("give", object! { "data": data }) }
    /// At `result` of `say`: sends a file it has just given to where the words went.
    pub fn beside(&self, id: &str) -> Result<()> { self.op("beside", object! { "id": id }).map(|_| ()) }
    /// What the requests with `costs` since the last time did cost, in dollars. The rest of what was set aside goes back.
    pub fn paid(&self, cost: f64) -> Result<()> { self.op("paid", object! { "cost": cost }).map(|_| ()) }
    pub fn sleep(&self, minutes: i64) -> Result<()> { let now = self.now()?; self.until(now + minutes * 60_000) }
    pub fn until(&self, at: i64) -> Result<()> { self.op("until", object! { "at": at }).map(|_| ()) }
    /// Sends a worker to do something. `changes` are the folders it may change.
    pub fn start(&self, task: &str, changes: &[&str]) -> Result<i64> {
        let changes: Vec<Value> = changes.iter().map(|c| Value::from(*c)).collect();
        Ok(self.op("start", object! { "task": task, "changes": changes })?.as_i64().unwrap_or(0))
    }
    /// Gives what it brings back.
    pub fn wait(&self, worker: i64) -> Result<String> { Ok(self.op("wait", object! { "worker": worker })?.text()) }
    /// Waits for whichever is done first, and gives its `worker` and its `report`.
    pub fn wait_any(&self, workers: &[i64]) -> Result {
        let any: Vec<Value> = workers.iter().map(|w| Value::from(*w)).collect();
        self.op("wait", object! { "any": any })
    }
    /// What arrived for this turn since the last time, each with `from` and `text`. Only in a loop.
    pub fn news(&self) -> Result { self.op("news", Value::Null) }
    pub fn work(&self, task: &str, changes: &[&str]) -> Result<String> { let worker = self.start(task, changes)?; self.wait(worker) }
}

fn or_empty(v: Value) -> Value { if v.is_null() { object! {} } else { v } }
