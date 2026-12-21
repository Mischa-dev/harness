//! The command line: terminal chat, a headless entry, and the host.

use crate as tern;
use crate::config::{self, Config};
use crate::{Assistant, Builder, OWNER, Session, Ui};
use serde_json::{Value, json};
use std::io::Write;
use std::sync::Arc;
use tern_model::{BoxFuture, Cancel};
use tokio::sync::{Mutex as AMutex, mpsc};

const HELP: &str = "\
tern - a personal assistant

  tern                      chat in the terminal (resumes your last conversation)
  tern chat [--temp|--new|--resume N]
  tern ask [--temp] [--json] TEXT    one turn, headless
  tern rpc                  JSON lines on stdin/stdout (headless client)
  tern serve [--once]       host: reminders and Telegram while running
  tern setup [--describe TEXT] [--apply]   choose a model and features
  tern notes [add TEXT | edit ID TEXT | forget ID | history ID]
  tern reminders [cancel ID | pause ID | resume ID | resolve ID sent|resend]
  tern trace [N]            what the model actually received last turn
  tern context [NAME] [--preview TEXT]   show or switch the context strategy
  tern where                where your data lives and where requests go
  tern skills               catalog / installed / selected / in-request
  tern pack inspect DIR | apply DIR
  tern telegram pair|unpair|status
  tern status               features, costs, and what is running
  tern remind WHEN TEXT [--to CHANNEL:TARGET]   schedule a reminder directly
  tern import FILE          load a JSON-lines history into a new conversation
";

const CHAT_HELP: &str = "\
  /note TEXT        save a note          /notes        list notes
  /edit ID TEXT     correct a note       /forget ID    forget a note
  /temp             temporary chat (nothing kept)    /new   new conversation
  /history          conversations        /resume ID    switch conversation
  /trace            last request         /where        data and destination
  /context [NAME]   strategy             /code on|off  Code Mode
  /reminders        reminders            /quit
  Ctrl-C            stop the current response (again at the prompt to quit)";

/// Run the command line with a customization hook. Editions pass their own
/// hook to install strategies, loops or tools; the standard binary passes `|b| b`.
pub fn main_with(customize: fn(Builder) -> Builder) -> i32 {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("runtime");
    rt.block_on(run(customize))
}

async fn run(customize: fn(Builder) -> Builder) -> i32 {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let home = config::home();
    let cmd = args.first().map(String::as_str).unwrap_or("chat");
    let rest: Vec<String> = args.iter().skip(1).cloned().collect();
    if cmd == "help" || cmd == "--help" || cmd == "-h" {
        print!("{HELP}");
        return 0;
    }
    if cmd == "--version" {
        println!("tern {}", env!("CARGO_PKG_VERSION"));
        return 0;
    }
    if cmd == "setup" {
        return tern::setup::run(&home, &rest).await;
    }
    #[allow(unused_mut)]
    let mut a = match Builder::new(&home).and_then(|b| customize(b).build()) {
        Ok(a) => a,
        Err(e) => {
            eprintln!("tern: {e}");
            return 1;
        }
    };
    #[cfg(feature = "mcp")]
    if !a.cfg.mcp.is_empty() && ["chat", "ask", "rpc", "serve", "status"].contains(&cmd) {
        for line in a.connect_mcp().await {
            eprintln!("mcp {line}");
        }
    }
    let r = match cmd {
        "chat" => chat(a, &rest).await,
        "ask" => ask(a, &rest).await,
        "rpc" => rpc(a).await,
        "serve" => serve(a, rest.iter().any(|x| x == "--once")).await,
        "notes" => notes(&a, &rest),
        "reminders" => reminders(&a, &rest),
        "trace" => trace(&a, &rest),
        "where" => {
            print_where(&a);
            Ok(())
        }
        "context" => context_cmd(a, &rest),
        "skills" => skills_cmd(&mut a, &rest),
        "pack" => tern::packs::cli(&a, &rest),
        "status" => status(&a),
        "import" => import(&a, &rest),
        "remind" => remind(&a, &rest),
        #[cfg(feature = "telegram")]
        "telegram" => tern::telegram::cli(&a, &rest).await,
        other => Err(format!("unknown command {other:?}. Try `tern help`.")),
    };
    match r {
        Ok(()) => 0,
        Err(e) => {
            eprintln!("tern: {e}");
            1
        }
    }
}

// ---------------------------------------------------------------- terminal UI

struct Term {
    lines: Arc<AMutex<mpsc::Receiver<String>>>,
    started: bool,
}

impl Ui for Term {
    fn text(&mut self, t: &str) {
        if !self.started {
            self.started = true;
            print!("\r\x1b[K");
        }
        print!("{t}");
        let _ = std::io::stdout().flush();
    }
    fn notice(&mut self, t: &str) {
        println!("\n\x1b[2m  ({t})\x1b[0m");
    }
    fn tool_started(&mut self, name: &str, args: &Value) {
        let a: String = args.to_string().chars().take(80).collect();
        print!("\r\x1b[K\x1b[2m  -> {name} {a}\x1b[0m");
        let _ = std::io::stdout().flush();
    }
    fn tool_finished(&mut self, _name: &str, ok: bool, summary: &str) {
        let s: String = summary
            .chars()
            .take(70)
            .collect::<String>()
            .replace('\n', " ");
        println!("\x1b[2m  {} {s}\x1b[0m", if ok { "ok" } else { "failed:" });
        self.started = false;
    }
    fn approve(&mut self, what: &str) -> BoxFuture<'_, bool> {
        let lines = self.lines.clone();
        let what = what.to_string();
        Box::pin(async move {
            println!(
                "\n\x1b[1mApproval needed\x1b[0m\n  {what}\n  Type 'approve' to allow once, anything else to refuse:"
            );
            print!("  > ");
            let _ = std::io::stdout().flush();
            let l = lines.lock().await.recv().await.unwrap_or_default();
            l.trim() == "approve"
        })
    }
}

fn stdin_lines() -> Arc<AMutex<mpsc::Receiver<String>>> {
    let (tx, rx) = mpsc::channel(16);
    std::thread::spawn(move || {
        let stdin = std::io::stdin();
        let mut line = String::new();
        loop {
            line.clear();
            match stdin.read_line(&mut line) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    if tx
                        .blocking_send(line.trim_end_matches(['\n', '\r']).to_string())
                        .is_err()
                    {
                        break;
                    }
                }
            }
        }
    });
    Arc::new(AMutex::new(rx))
}

fn describe_dest(a: &Assistant) -> String {
    let d = a.destination();
    if d.local {
        format!("{} ({}, on this machine)", d.model, d.provider)
    } else {
        format!("{} via {} at {}", d.model, d.provider, d.endpoint)
    }
}

async fn chat(mut a: Assistant, args: &[String]) -> Result<(), String> {
    let temp = args.iter().any(|x| x == "--temp");
    let mut session = if args.iter().any(|x| x == "--new") {
        a.new_conversation(OWNER)?
    } else if let Some(i) = args.iter().position(|x| x == "--resume") {
        a.resume(
            OWNER,
            args.get(i + 1)
                .and_then(|x| x.parse().ok())
                .ok_or("--resume needs an id")?,
        )?
    } else {
        a.session(OWNER, temp)?
    };
    let lines = stdin_lines();
    let a_name = a.cfg.assistant.name.clone();
    println!(
        "\x1b[1m{a_name}\x1b[0m  model: {}  context: {}  {}",
        describe_dest(&a),
        a.cfg.assistant.context,
        if session.temporary() {
            "\x1b[33mtemporary chat: nothing is kept\x1b[0m"
        } else {
            ""
        }
    );
    if !a.destination().local {
        println!("\x1b[2m{}\x1b[0m", a.destination().retention);
    }
    for r in a.recover() {
        println!("\x1b[33m  delivery recovery: {r:?}\x1b[0m");
    }
    show_inbox(&a);
    if let Some(c) = session.conversation {
        let n = a.store.lock().unwrap().message_count(c);
        if n > 0 {
            println!(
                "\x1b[2mResuming conversation {c} ({n} messages). /new to start fresh. /help for commands.\x1b[0m"
            );
        }
    }
    let mut last_ctrl_c = None::<std::time::Instant>;
    loop {
        // Deliver anything due while the chat is open.
        for r in a.tick().await {
            if let tern::outbox::Report::Delivered { .. } = r {
                show_inbox(&a);
            }
        }
        print!("\x1b[1m> \x1b[0m");
        let _ = std::io::stdout().flush();
        let line = tokio::select! {
            l = async { lines.lock().await.recv().await } => match l { Some(l) => l, None => break },
            _ = tokio::signal::ctrl_c() => {
                if last_ctrl_c.is_some_and(|t: std::time::Instant| t.elapsed().as_secs() < 2) { println!(); break; }
                last_ctrl_c = Some(std::time::Instant::now());
                println!("\n(Ctrl-C again to quit)");
                continue;
            }
        };
        let line = line.trim().to_string();
        if line.is_empty() {
            continue;
        }
        if let Some(cmd) = line.strip_prefix('/') {
            match slash(&mut a, &mut session, cmd) {
                Ok(true) => break,
                Ok(false) => {}
                Err(e) => println!("\x1b[31m{e}\x1b[0m"),
            }
            continue;
        }
        let cancel = Cancel::new();
        let mut ui = Term {
            lines: lines.clone(),
            started: false,
        };
        print!("\x1b[2m...\x1b[0m");
        let _ = std::io::stdout().flush();
        let report = {
            let turn = a.turn(&mut session, &line, &mut ui, cancel.clone());
            tokio::pin!(turn);
            loop {
                tokio::select! {
                    r = &mut turn => break r,
                    _ = tokio::signal::ctrl_c() => { cancel.cancel(); }
                }
            }
        };
        println!();
        match &report.status {
            tern_turn::driver::Status::Finished => {}
            tern_turn::driver::Status::Stopped => println!("\x1b[33m[stopped]\x1b[0m"),
            tern_turn::driver::Status::Truncated => {
                println!("\x1b[33m[cut off at the length limit]\x1b[0m")
            }
            tern_turn::driver::Status::LimitReached => println!(
                "\x1b[33m[stopped after {} rounds]\x1b[0m",
                a.cfg.assistant.max_rounds
            ),
            tern_turn::driver::Status::Failed { reason } => println!("\x1b[31m[{reason}]\x1b[0m"),
        }
        if std::env::var("TERN_SHOW_COST").is_ok() {
            println!(
                "\x1b[2m  {} model call(s), {} tool call(s), harness {} us, total {} ms\x1b[0m",
                report.model_calls, report.tool_calls, report.harness_us, report.total_ms
            );
        }
    }
    Ok(())
}

fn show_inbox(a: &Assistant) {
    let p = a.home.join("inbox.jsonl");
    let seen_p = a.home.join("inbox.seen");
    let seen: usize = std::fs::read_to_string(&seen_p)
        .ok()
        .and_then(|s| s.trim().parse().ok())
        .unwrap_or(0);
    let lines: Vec<String> = std::fs::read_to_string(&p)
        .unwrap_or_default()
        .lines()
        .map(String::from)
        .collect();
    for l in lines.iter().skip(seen) {
        if let Ok(v) = serde_json::from_str::<Value>(l) {
            println!("\x1b[36m  * {}\x1b[0m", v["text"].as_str().unwrap_or(""));
        }
    }
    let _ = std::fs::write(seen_p, lines.len().to_string());
}

/// Returns Ok(true) to quit.
fn slash(a: &mut Assistant, s: &mut Session, cmd: &str) -> Result<bool, String> {
    let (c, rest) = cmd.split_once(' ').unwrap_or((cmd, ""));
    let rest = rest.trim();
    match c {
        "quit" | "exit" | "q" => return Ok(true),
        "help" => println!("{CHAT_HELP}"),
        "note" => {
            if s.temporary() {
                return Err("This is a temporary chat: notes are off. Leave with /new.".into());
            }
            let now = a.now_secs();
            let id = a.store.lock().unwrap().add_note(
                &s.identity,
                rest,
                "terminal /note",
                &a.today(),
                now,
            )?;
            println!("saved note:{id}");
        }
        "notes" => print_notes(a, &s.identity, rest == "all")?,
        "edit" => {
            let (id, text) = rest.split_once(' ').ok_or("usage: /edit ID TEXT")?;
            let id: i64 = id
                .trim_start_matches("note:")
                .parse()
                .map_err(|_| "bad id")?;
            a.store
                .lock()
                .unwrap()
                .edit_note(&s.identity, id, text.trim(), a.now_secs())?;
            println!("note:{id} updated");
        }
        "forget" => {
            let id: i64 = rest
                .trim_start_matches("note:")
                .parse()
                .map_err(|_| "usage: /forget ID")?;
            a.store
                .lock()
                .unwrap()
                .forget_note(&s.identity, id, a.now_secs())?;
            println!(
                "note:{id} forgotten. It will not be recalled again. Messages where you said it still exist in their conversations; copies already sent to a remote model provider cannot be retracted from here."
            );
        }
        "temp" => {
            *s = a.session(&s.identity, true)?;
            println!(
                "\x1b[33mTemporary chat. No transcript, notes or recall are kept or used. Requests still go to {}.\x1b[0m",
                describe_dest(a)
            );
        }
        "new" => {
            *s = a.new_conversation(&s.identity)?;
            println!("new conversation {}", s.conversation.unwrap_or(0));
        }
        "history" => {
            for (id, first, updated, n) in a.store.lock().unwrap().conversations(&s.identity)? {
                let first: String = first.chars().take(50).collect();
                println!(
                    "  {id:>4}  {n:>4} msgs  {}  {first}",
                    tern::when::show(updated, &a.cfg.tz())
                );
            }
        }
        "resume" => {
            *s = a.resume(&s.identity, rest.parse().map_err(|_| "usage: /resume ID")?)?;
            println!("resumed {rest}");
        }
        "trace" => print_trace(a, &s.identity, 1)?,
        "where" => print_where(a),
        "reminders" => print_reminders(a)?,
        "context" => {
            if rest.is_empty() {
                println!(
                    "context: {} (installed: {})",
                    a.cfg.assistant.context,
                    a.contexts.keys().cloned().collect::<Vec<_>>().join(", ")
                );
            } else if a.contexts.contains_key(rest) {
                a.cfg.assistant.context = rest.into();
                a.cfg.save(&a.home)?;
                println!("context strategy is now {rest}; takes effect on your next message");
            } else {
                return Err(format!("{rest} is not installed in this edition"));
            }
        }
        "code" => {
            a.cfg.features.code_mode = rest == "on";
            a.cfg.save(&a.home)?;
            a.rebuild_tools();
            println!(
                "Code Mode {}",
                if a.cfg.features.code_mode {
                    "on"
                } else {
                    "off: no code tool, no guidance text, no worker"
                }
            );
        }
        other => return Err(format!("unknown command /{other}; /help")),
    }
    Ok(false)
}

// ---------------------------------------------------------------- headless

async fn ask(a: Assistant, args: &[String]) -> Result<(), String> {
    let temp = args.iter().any(|x| x == "--temp");
    let as_json = args.iter().any(|x| x == "--json");
    let text: Vec<&str> = args
        .iter()
        .filter(|x| !x.starts_with("--"))
        .map(String::as_str)
        .collect();
    let text = text.join(" ");
    if text.is_empty() {
        return Err("usage: tern ask TEXT".into());
    }
    let mut s = a.session(OWNER, temp)?;
    a.recover();
    let mut ui = tern::Collect::default();
    struct Live<'a>(&'a mut tern::Collect, bool);
    impl Ui for Live<'_> {
        fn text(&mut self, t: &str) {
            if self.1 {
                print!("{t}");
                let _ = std::io::stdout().flush();
            }
            self.0.text(t)
        }
        fn notice(&mut self, t: &str) {
            self.0.notice(t)
        }
        fn tool_started(&mut self, n: &str, v: &Value) {
            self.0.tool_started(n, v)
        }
        fn tool_finished(&mut self, n: &str, ok: bool, s: &str) {
            self.0.tool_finished(n, ok, s)
        }
        fn approve(&mut self, _w: &str) -> BoxFuture<'_, bool> {
            Box::pin(async { false })
        }
    }
    let cancel = Cancel::new();
    let r = a
        .turn(&mut s, &text, &mut Live(&mut ui, !as_json), cancel)
        .await;
    if as_json {
        println!("{}", serde_json::to_string_pretty(&r).unwrap());
    } else {
        println!();
        if let tern_turn::driver::Status::Failed { reason } = &r.status {
            return Err(reason.clone());
        }
    }
    Ok(())
}

/// JSON lines: {"op":"turn","text":..,"temp":bool} | {"op":"stop"} | {"op":"notes"} | {"op":"approve","yes":bool}
async fn rpc(a: Assistant) -> Result<(), String> {
    let a = Arc::new(a);
    let lines = stdin_lines();
    let mut s = a.session(OWNER, false)?;
    let out = |v: Value| {
        println!("{v}");
        let _ = std::io::stdout().flush();
    };
    loop {
        let Some(l) = lines.lock().await.recv().await else {
            break;
        };
        let v: Value = match serde_json::from_str(&l) {
            Ok(v) => v,
            Err(e) => {
                out(json!({"error": e.to_string()}));
                continue;
            }
        };
        match v["op"].as_str().unwrap_or("") {
            "turn" => {
                if v["temp"].as_bool().unwrap_or(false) != s.temporary() {
                    s = a.session(OWNER, v["temp"].as_bool().unwrap_or(false))?;
                }
                struct J(Arc<AMutex<mpsc::Receiver<String>>>);
                impl Ui for J {
                    fn text(&mut self, t: &str) {
                        println!("{}", json!({"event":"text","text":t}));
                    }
                    fn notice(&mut self, t: &str) {
                        println!("{}", json!({"event":"notice","text":t}));
                    }
                    fn tool_started(&mut self, n: &str, a: &Value) {
                        println!("{}", json!({"event":"tool","name":n,"args":a}));
                    }
                    fn tool_finished(&mut self, n: &str, ok: bool, s: &str) {
                        println!(
                            "{}",
                            json!({"event":"tool_done","name":n,"ok":ok,"summary":s})
                        );
                    }
                    fn approve(&mut self, w: &str) -> BoxFuture<'_, bool> {
                        println!("{}", json!({"event":"approval","what":w}));
                        let l = self.0.clone();
                        Box::pin(async move {
                            let line = l.lock().await.recv().await.unwrap_or_default();
                            serde_json::from_str::<Value>(&line)
                                .ok()
                                .is_some_and(|v| v["op"] == "approve" && v["yes"] == true)
                        })
                    }
                }
                let cancel = Cancel::new();
                let text = v["text"].as_str().unwrap_or("").to_string();
                let mut ui = J(lines.clone());
                let r = a.turn(&mut s, &text, &mut ui, cancel).await;
                out(json!({"event":"done","report": r}));
            }
            "notes" => out(json!({"notes": a.store.lock().unwrap().notes(OWNER, false)?})),
            "trace" => out(json!({"trace": a.store.lock().unwrap().last_turns(OWNER, 1)?})),
            other => out(json!({"error": format!("unknown op {other}")})),
        }
    }
    Ok(())
}

async fn serve(a: Assistant, once: bool) -> Result<(), String> {
    let a = Arc::new(a);
    println!(
        "tern host running. Reminders {}. Ctrl-C to stop.",
        if a.cfg.features.reminders {
            "on"
        } else {
            "off"
        }
    );
    for r in a.recover() {
        println!("recovery: {r:?}");
    }
    #[cfg(feature = "telegram")]
    let tg = if a.cfg.telegram.enabled {
        tern::telegram::start(a.clone()).await?
    } else {
        None
    };
    loop {
        for r in a.tick().await {
            println!("delivery: {r:?}");
        }
        if once {
            break;
        }
        tokio::select! {
            _ = tokio::time::sleep(std::time::Duration::from_millis(500)) => {}
            _ = tokio::signal::ctrl_c() => break,
        }
    }
    #[cfg(feature = "telegram")]
    if let Some(h) = tg {
        h.abort();
    }
    println!("host stopped. Scheduled reminders wait until it runs again.");
    Ok(())
}

// ---------------------------------------------------------------- inspection

fn print_notes(a: &Assistant, identity: &str, all: bool) -> Result<(), String> {
    let notes = a.store.lock().unwrap().notes(identity, all)?;
    if notes.is_empty() {
        println!("No notes.");
    }
    for n in notes {
        let st = if n.status == "current" {
            String::new()
        } else {
            format!(" [{}]", n.status)
        };
        println!(
            "  note:{:<4} {}{}\n             saved {} from {}{}",
            n.id,
            n.text,
            st,
            n.local_date,
            n.source,
            if n.updated != n.created {
                ", edited"
            } else {
                ""
            }
        );
    }
    Ok(())
}

fn notes(a: &Assistant, args: &[String]) -> Result<(), String> {
    let now = a.now_secs();
    let s = a.store.lock().unwrap();
    match args.first().map(String::as_str) {
        None | Some("list") => {
            drop(s);
            print_notes(a, OWNER, args.get(1).is_some_and(|x| x == "--all"))
        }
        Some("add") => {
            let id = s.add_note(OWNER, &args[1..].join(" "), "cli", &a.today(), now)?;
            println!("saved note:{id}");
            Ok(())
        }
        Some("edit") => {
            let id: i64 = args
                .get(1)
                .and_then(|x| x.trim_start_matches("note:").parse().ok())
                .ok_or("usage: tern notes edit ID TEXT")?;
            s.edit_note(OWNER, id, &args[2..].join(" "), now)?;
            println!("note:{id} updated");
            Ok(())
        }
        Some("forget") => {
            let id: i64 = args
                .get(1)
                .and_then(|x| x.trim_start_matches("note:").parse().ok())
                .ok_or("usage: tern notes forget ID")?;
            s.forget_note(OWNER, id, now)?;
            println!("note:{id} forgotten");
            Ok(())
        }
        Some("history") => {
            let id: i64 = args
                .get(1)
                .and_then(|x| x.trim_start_matches("note:").parse().ok())
                .ok_or("usage: tern notes history ID")?;
            for (old, new, at, change) in s.note_history(id)? {
                println!(
                    "  {}  {change}: {} -> {}",
                    tern::when::show(at, &a.cfg.tz()),
                    old.unwrap_or_default(),
                    new.unwrap_or_default()
                );
            }
            Ok(())
        }
        Some(o) => Err(format!("unknown notes command {o}")),
    }
}

fn print_reminders(a: &Assistant) -> Result<(), String> {
    let rs = a.store.lock().unwrap().reminders(Some(OWNER))?;
    if rs.is_empty() {
        println!("No reminders.");
    }
    for r in rs {
        println!(
            "  #{:<3} {:<11} {}  -> {}:{}  {}{}",
            r.id,
            r.status,
            tern::when::show(r.due_at, &a.cfg.tz()),
            r.channel,
            r.target,
            r.text,
            if r.detail.is_empty() {
                String::new()
            } else {
                format!("\n        ({})", r.detail)
            }
        );
    }
    Ok(())
}

fn reminders(a: &Assistant, args: &[String]) -> Result<(), String> {
    let id = || {
        args.get(1)
            .and_then(|x| x.parse::<i64>().ok())
            .ok_or("needs a reminder id")
    };
    let s = a.store.lock().unwrap();
    match args.first().map(String::as_str) {
        None | Some("list") => {
            drop(s);
            print_reminders(a)
        }
        Some("cancel") => s
            .set_reminder_status(
                OWNER,
                id()?,
                &["scheduled", "paused"],
                "cancelled",
                "cancelled by owner",
            )
            .map(|ok| println!("{}", if ok { "cancelled" } else { "not pending" })),
        Some("pause") => s
            .set_reminder_status(OWNER, id()?, &["scheduled"], "paused", "paused by owner")
            .map(|ok| println!("{}", if ok { "paused" } else { "not scheduled" })),
        Some("resume") => s
            .set_reminder_status(OWNER, id()?, &["paused"], "scheduled", "")
            .map(|ok| println!("{}", if ok { "scheduled" } else { "not paused" })),
        Some("resolve") => {
            let resend = match args.get(2).map(String::as_str) {
                Some("sent") => false,
                Some("resend") => true,
                _ => return Err("usage: tern reminders resolve ID sent|resend".into()),
            };
            s.resolve_unresolved(OWNER, id()?, resend, a.now_secs())?;
            println!(
                "{}",
                if resend {
                    "will send once more"
                } else {
                    "marked delivered"
                }
            );
            Ok(())
        }
        Some(o) => Err(format!("unknown reminders command {o}")),
    }
}

fn print_trace(a: &Assistant, identity: &str, n: usize) -> Result<(), String> {
    let turns = a.store.lock().unwrap().last_turns(identity, n)?;
    if turns.is_empty() {
        println!("No recorded turns (temporary chats are never recorded).");
    }
    for t in turns.iter().rev() {
        println!(
            "turn {}  strategy={}  loop={}  status={}",
            t["id"],
            t["strategy"].as_str().unwrap_or(""),
            t["driver"].as_str().unwrap_or(""),
            t["status"].as_str().unwrap_or("")
        );
        println!("  destination: {}", t["destination"]);
        println!(
            "  calls: model={} tools={}  tokens in={} out={} (provider-reported or ~estimate)  harness={} us  total={} ms",
            t["model_calls"],
            t["tool_calls"],
            t["input_tokens"],
            t["output_tokens"],
            t["harness_us"],
            t["total_ms"]
        );
        let plan = &t["plan"];
        println!(
            "  context work: {} passages read, {} summaries made",
            plan["passages_read"], plan["summaries_made"]
        );
        println!("  evidence:");
        for e in plan["evidence"].as_array().cloned().unwrap_or_default() {
            println!(
                "    {:<10} {}",
                e["id"].as_str().unwrap_or(""),
                e["why"].as_str().unwrap_or("")
            );
        }
        for o in plan["omitted"].as_array().cloned().unwrap_or_default() {
            println!("  omitted: {}", o.as_str().unwrap_or(""));
        }
        if let Some(r) = t["request"].as_array().and_then(|r| r.first()) {
            println!(
                "  first request: system ({} bytes):",
                r["system"].as_str().map_or(0, str::len)
            );
            for l in r["system"].as_str().unwrap_or("").lines() {
                println!("    | {l}");
            }
            println!(
                "  messages: {}  tools offered: {}",
                r["messages"].as_array().map_or(0, Vec::len),
                r["tools"]
                    .as_array()
                    .map(|t| t
                        .iter()
                        .map(|x| x["name"].as_str().unwrap_or("").to_string())
                        .collect::<Vec<_>>()
                        .join(", "))
                    .unwrap_or_default()
            );
        }
        if let Some(rc) = t["receipts"].as_array().filter(|r| !r.is_empty()) {
            println!("  tool receipts: {}", Value::Array(rc.clone()));
        }
    }
    Ok(())
}

fn trace(a: &Assistant, args: &[String]) -> Result<(), String> {
    if args.first().is_some_and(|x| x == "--json") {
        println!(
            "{}",
            serde_json::to_string_pretty(&a.store.lock().unwrap().last_turns(OWNER, 1)?).unwrap()
        );
        return Ok(());
    }
    print_trace(
        a,
        OWNER,
        args.first().and_then(|x| x.parse().ok()).unwrap_or(1),
    )
}

fn print_where(a: &Assistant) {
    let d = a.destination();
    println!("Your data:");
    println!(
        "  database      {}  (conversations, notes, reminders, traces; mode 600)",
        a.home.join("tern.db").display()
    );
    println!("  settings      {}", a.home.join("config.toml").display());
    println!("  inbox         {}", a.home.join("inbox.jsonl").display());
    println!("  skills        {}", a.home.join("skills").display());
    println!("Model requests:");
    println!(
        "  {} / {} at {}{}",
        d.provider,
        d.model,
        d.endpoint,
        if d.local {
            " (stays on this machine)"
        } else {
            ""
        }
    );
    println!("  {}", d.retention);
    println!(
        "  provider-hosted tools: {}",
        if d.hosted_tools.is_empty() {
            "none".into()
        } else {
            d.hosted_tools.join(", ")
        }
    );
    println!("Temporary chats write nothing to the database or traces.");
}

fn context_cmd(mut a: Assistant, args: &[String]) -> Result<(), String> {
    if let Some(i) = args.iter().position(|x| x == "--preview") {
        let q = args[i + 1..].join(" ");
        let s = a.session(OWNER, false)?;
        let name = args
            .first()
            .filter(|x| !x.starts_with("--"))
            .cloned()
            .unwrap_or(a.cfg.assistant.context.clone());
        let strat = a
            .contexts
            .get(&name)
            .cloned()
            .ok_or(format!("{name} is not installed"))?;
        let plan = a.plan_with(&*strat, &s, &q)?;
        println!(
            "strategy {}  (no model contacted; nothing saved)",
            plan.strategy
        );
        println!("{}", serde_json::to_string_pretty(&json!({"evidence": plan.evidence, "omitted": plan.omitted, "passages_read": plan.passages_read, "summaries_made": plan.summaries_made, "estimated_tokens": plan.estimated_tokens(), "system": plan.system})).unwrap());
        return Ok(());
    }
    match args.first() {
        None => {
            println!(
                "context: {}  installed: {}",
                a.cfg.assistant.context,
                a.contexts.keys().cloned().collect::<Vec<_>>().join(", ")
            );
            Ok(())
        }
        Some(n) => {
            if !a.contexts.contains_key(n) {
                return Err(format!(
                    "{n} is not installed in this edition ({})",
                    a.edition
                ));
            }
            a.cfg.assistant.context = n.clone();
            a.cfg.save(&a.home)?;
            println!("context strategy: {n}");
            Ok(())
        }
    }
}

fn skills_cmd(a: &mut Assistant, args: &[String]) -> Result<(), String> {
    if args.first().map(String::as_str) == Some("remove") {
        let name = args.get(1).ok_or("usage: tern skills remove NAME")?;
        tern::packs::remove_skill(a, name)?;
        println!("removed {name}; a pack update will not turn it back on");
        return Ok(());
    }
    let installed = tern::skills::installed(&a.home);
    let selected = &a.cfg.features.skills;
    if installed.is_empty() {
        println!(
            "No skills installed. Put a folder with SKILL.md in {}",
            a.home.join("skills").display()
        );
    }
    for (dir, sk) in installed {
        let sel = selected.contains(&dir);
        match sk {
            Some(s) => println!(
                "  {dir:<20} installed  {}  {}{}\n      {}",
                if sel { "selected" } else { "not selected" },
                if sel {
                    "description in every request; body on demand"
                } else {
                    "costs nothing"
                },
                if s.has_executables {
                    "  [contains other files: never run automatically]"
                } else {
                    ""
                },
                s.description
            ),
            None => println!("  {dir:<20} installed  (no valid SKILL.md)"),
        }
    }
    Ok(())
}

fn status(a: &Assistant) -> Result<(), String> {
    let f = &a.cfg.features;
    println!("edition: {}   model: {}", a.edition, describe_dest(a));
    println!(
        "context: {}   loop: {}",
        a.cfg.assistant.context, a.cfg.assistant.driver
    );
    println!(
        "reminders: {}  (delivered while `tern serve` or a chat is running)",
        if f.reminders { "on" } else { "off" }
    );
    println!(
        "code mode: {}",
        if f.code_mode {
            "on"
        } else {
            "off (no tool, no prompt text, no worker)"
        }
    );
    println!(
        "messaging others: {}",
        if f.messaging {
            "on (each message needs a one-use approval)"
        } else {
            "off"
        }
    );
    println!(
        "telegram: {}",
        if a.cfg.telegram.enabled {
            "on"
        } else {
            "off (no connection, no credential read)"
        }
    );
    println!(
        "skills selected: {}",
        if f.skills.is_empty() {
            "none".into()
        } else {
            f.skills.join(", ")
        }
    );
    let s = a.session(OWNER, true)?;
    let specs = a.offered_specs(&s);
    let tool_bytes: usize = specs
        .iter()
        .map(|t| t.name.len() + t.description.len() + t.parameters.to_string().len())
        .sum();
    println!(
        "prompt overhead: instructions {} bytes, {} tools {} bytes (~{} tokens est.)",
        a.instructions().len(),
        specs.len(),
        tool_bytes,
        (a.instructions().len() + tool_bytes) / 4
    );
    let _ = Config::default();
    Ok(())
}

/// Load `{"date":"YYYY-MM-DD","role":"user|assistant","text":..}` and
/// `{"date":..,"note":..}` lines into a new conversation. For fixtures and migration.
fn import(a: &Assistant, args: &[String]) -> Result<(), String> {
    let path = args.first().ok_or("usage: tern import FILE")?;
    let (m, n, conv) = import_file(a, std::path::Path::new(path))?;
    println!("imported {m} messages and {n} notes into conversation {conv}");
    Ok(())
}

/// Load a JSON-lines history (`{"date","role","text"}` or `{"date","note"}`) into a new conversation.
pub fn import_file(a: &Assistant, file: &std::path::Path) -> Result<(usize, usize, i64), String> {
    let path = &file.display().to_string();
    let text = std::fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))?;
    let s = a.store.lock().unwrap();
    let conv = s.new_conversation(OWNER, a.now_secs())?;
    let tz = a.cfg.tz();
    let (mut m, mut n) = (0, 0);
    for (i, l) in text
        .lines()
        .enumerate()
        .filter(|(_, l)| !l.trim().is_empty() && !l.starts_with("//"))
    {
        let v: Value = serde_json::from_str(l).map_err(|e| format!("line {}: {e}", i + 1))?;
        let date = v["date"]
            .as_str()
            .ok_or(format!("line {}: date missing", i + 1))?;
        let at = date
            .parse::<jiff::civil::Date>()
            .map_err(|e| e.to_string())?
            .to_datetime(jiff::civil::Time::constant(12, 0, 0, 0))
            .to_zoned(tz.clone())
            .map_err(|e| e.to_string())?
            .timestamp()
            .as_second()
            + i as i64;
        if let Some(note) = v["note"].as_str() {
            s.add_note(OWNER, note, &format!("import:{path}"), date, at)?;
            n += 1;
            continue;
        }
        let t = v["text"].as_str().unwrap_or("");
        let msg = if v["role"] == "assistant" {
            tern_model::Message::assistant(t)
        } else {
            tern_model::Message::user(t)
        };
        s.append(conv, &msg, date, at)?;
        m += 1;
    }
    Ok((m, n, conv))
}

fn remind(a: &Assistant, args: &[String]) -> Result<(), String> {
    if !a.cfg.features.reminders {
        return Err("reminders are off (`tern setup`)".into());
    }
    let mut args = args.to_vec();
    let mut to = ("inbox".to_string(), OWNER.to_string());
    if let Some(i) = args.iter().position(|x| x == "--to") {
        let t = args
            .get(i + 1)
            .cloned()
            .ok_or("--to needs CHANNEL:TARGET")?;
        let (c, tg) = t.split_once(':').ok_or("--to needs CHANNEL:TARGET")?;
        to = (c.into(), tg.into());
        args.drain(i..i + 2);
    }
    let when = args.first().ok_or("usage: tern remind WHEN TEXT")?;
    let text = args[1..].join(" ");
    let tz = a.cfg.tz();
    let due = tern::when::parse(when, a.now(), &tz)?;
    let id = a.store.lock().unwrap().add_reminder(
        OWNER,
        &text,
        due.as_second(),
        tz.iana_name().unwrap_or("UTC"),
        &to.0,
        &to.1,
        a.now_secs(),
    )?;
    println!(
        "reminder #{id} at {} via {}:{}",
        tern::when::show(due.as_second(), &tz),
        to.0,
        to.1
    );
    if a.channels.get(&to.0).is_none() && to.0 != "telegram" {
        println!(
            "warning: channel {} is not available; it will pause when due",
            to.0
        );
    }
    Ok(())
}
