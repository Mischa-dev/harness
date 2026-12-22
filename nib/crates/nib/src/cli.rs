//! The command line. In a conversation, `/notes` is the same as `nib notes`.

use std::{
    io::{IsTerminal, Read, Write},
    path::{Path, PathBuf},
    process::ExitCode,
    sync::{Arc, Mutex},
};

use async_trait::async_trait;
use nib_turn::Effect;
use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;

use crate::{
    assistant::{Assistant, Chat, History, Report},
    config::{Config, Setting, ToolAccess},
    outbox::{Attempt, Destinations},
    pack,
    part::{Answer, Client, Edition, Question, Show},
    parts::{self, find_skills, read_skill},
    reminders::{Change, NewReminder},
    setup,
    store::Conversation,
    term::{self, Here, Screen, Style, confirm},
    when::{self, Clock, Shifted, System},
};

type Done<T = ()> = Result<T, String>;

const HELP: &str = "\
nib                          talk. Picks up where you left off
nib new | nib temp           start a new conversation, or one that is not saved
nib ask TEXT                 one answer, then exit (--new, --temp, --json, or - for stdin)
nib up                       keep running for reminders and connected apps

nib setup [SENTENCE]         choose a model, or say what you want in a sentence
nib notes                    what it remembers (add TEXT, edit nID TEXT, forget nID, all)
nib remind WHEN, TEXT        such as: nib remind tomorrow at 9, call the dentist
nib reminders                (cancel, pause or resume ID, move ID WHEN, send ID terminal)
nib conversations            (show ID, branch mID, delete ID)
nib actions                  messages it wants to send (approve, decline, arrived or lost ID)
nib forget REF               erase a note (n3) or a message (m12)

nib trace [TURN]             what the last answer used, called and cost
nib explain WORDS            why something you told it did or did not shape the last answer
nib features                 what is on, and why (nib on NAME, nib off NAME)
nib tools                    what each tool may do (nib allow TOOL on|ask|off [scripts])
nib set context|loop|zone|instructions VALUE
nib changes                  how this differs from the original (nib reset KEY undoes one)
nib skills                   (catalog FOLDER, add NAME, on, off or never NAME)
nib pack show|use|export FOLDER, nib pack undo
nib data                     where your data is, and what leaves this computer
nib backup FILE | nib restore FILE
nib guarantees               what has been established for your configuration, and how";

pub fn home() -> PathBuf {
    if let Some(home) = std::env::var_os("NIB_HOME") {
        return home.into();
    }
    let base =
        std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from).unwrap_or_default();
    base.join(".nib")
}

/// The clock, unless `NIB_NOW` names a pretend local time for a demo.
fn clock(home: &Path) -> Done<Arc<dyn Clock>> {
    match std::env::var("NIB_NOW") {
        Ok(text) if !text.is_empty() => {
            let config = Config::load(home)?;
            let zone = when::zone(config.local.zone.as_deref().unwrap_or(""))?;
            Ok(Arc::new(Shifted::new(when::at_local(&text, &zone)?)))
        }
        _ => Ok(Arc::new(System)),
    }
}

/// The whole program, for any edition.
pub fn main(edition: Edition) -> ExitCode {
    // `nib notes | head` closes its end early. That is not a crash.
    let report = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |panic| {
        let said = panic.payload_as_str().unwrap_or("");
        if said.starts_with("failed printing to stdout") && said.contains("Broken pipe") {
            std::process::exit(0);
        }
        report(panic);
    }));
    let args: Vec<String> = std::env::args().skip(1).collect();
    let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build();
    let done = match runtime {
        Ok(runtime) => {
            let done = runtime.block_on(run(edition, args));
            // A blocked terminal read must not keep the program alive.
            runtime.shutdown_background();
            done
        }
        Err(e) => Err(format!("could not start: {e}")),
    };
    match done {
        Ok(code) => code,
        Err(e) => {
            eprintln!("nib: {e}");
            ExitCode::FAILURE
        }
    }
}

async fn run(edition: Edition, args: Vec<String>) -> Done<ExitCode> {
    let home = home();
    let verb = args.first().map_or("", String::as_str);
    match verb {
        "help" | "--help" | "-h" => {
            println!("{HELP}");
            for part in &edition.parts {
                println!("  part {}: {}", part.name(), part.about());
            }
            return Ok(ExitCode::SUCCESS);
        }
        "version" | "--version" | "-V" => {
            println!("{} {}", edition.name, edition.version);
            return Ok(ExitCode::SUCCESS);
        }
        "restore" => return restore(&home, &args[1..]).map(|()| ExitCode::SUCCESS),
        _ => {}
    }
    let mut config = Config::load(&home)?;
    let assistant = Assistant::open(&home, edition, clock(&home)?)?;
    let space = assistant.store.space("me")?;

    let talking = matches!(verb, "" | "new" | "temp");
    if (talking || verb == "ask") && !config.is_set_up() && assistant.edition.provider.is_none() {
        if !std::io::stdin().is_terminal() && verb == "ask" {
            return Err("no model is chosen yet. Run `nib setup`, or `nib setup offline` to try it without one".into());
        }
        if !setup::first_run(&mut config).await? {
            return Ok(ExitCode::SUCCESS);
        }
    }
    match verb {
        "" | "new" | "temp" => {
            settle_after_restart(&assistant, space).await?;
            let recent = assistant.store.conversations(space, 1)?;
            let (chat, resumed) = match (verb, recent.first()) {
                ("temp", _) => (Chat::temporary(space), None),
                ("", Some(c)) => (Chat::private(space, c.id), Some(resumed(&assistant, c)?)),
                _ => (Chat::private(space, assistant.store.new_conversation(space)?), None),
            };
            term::talk(assistant, chat, resumed).await?;
            Ok(ExitCode::SUCCESS)
        }
        "ask" => ask(&assistant, space, &args[1..]).await,
        "pipe" => pipe(&assistant, space).await,
        "up" => up(assistant, space, &args[1..]).await.map(|()| ExitCode::SUCCESS),
        _ => command(&assistant, &args, std::io::stdin().is_terminal()).await.map(|()| ExitCode::SUCCESS),
    }
}

fn resumed(assistant: &Assistant, c: &Conversation) -> Done<String> {
    let store = &assistant.store;
    let last = store.transcript(c.id, 2)?;
    let when = when::friendly(c.last_at, store.now(), &store.zone);
    let mut out = format!("Conversation {}, last used {when}. /new starts another.", c.id);
    for said in last {
        let who = if said.kind == "said" { "you" } else { "nib" };
        let text: String = said.text.replace('\n', " ").chars().take(100).collect();
        let state = if said.state == "interrupted" { " [interrupted]" } else { "" };
        out += &format!("\n  {who}: {text}{state}");
    }
    Ok(out)
}

/// After a restart, say plainly what was cut off and what is uncertain.
async fn settle_after_restart(assistant: &Arc<Assistant>, space: i64) -> Done {
    let (store, style) = (&assistant.store, Style::detect());
    for (turn, conversation) in store.lost_turns()? {
        println!("{}", style.warn(&format!("nib stopped during an answer in conversation {conversation} (turn {turn}). Ask again if you still want it.")));
    }
    let destinations = assistant.destinations(&assistant.config()?);
    let open = destinations.reconcile(store, space).await?;
    store.settle_left_over()?;
    for action in open {
        println!(
            "{}",
            style.warn(&format!(
                "Action {}: \"{}\" to {} may or may not have arrived. nib will not send it again on its own.\n  \
                 Check there, then run `nib actions arrived {}` or `nib actions lost {}`.",
                action.id,
                short(&action.content, 60),
                action.recipient,
                action.id,
                action.id
            ))
        );
    }
    let waiting: Vec<_> = store
        .actions(space, true, 50)?
        .into_iter()
        .filter(|a| matches!(a.state.as_str(), "waiting" | "approved"))
        .collect();
    if !waiting.is_empty() {
        println!("{}", style.dim(&format!("{} message(s) wait for you. `nib actions` lists them.", waiting.len())));
    }
    Ok(())
}

fn short(text: &str, limit: usize) -> String {
    let text = text.replace('\n', " ");
    if text.chars().count() > limit { text.chars().take(limit).chain("…".chars()).collect() } else { text }
}

/// Split a line into words, keeping quoted text together.
pub fn split(line: &str) -> Vec<String> {
    let (mut out, mut word, mut quote, mut any) = (vec![], String::new(), None, false);
    for c in line.chars() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (None, '"') => (quote, any) = (Some('"'), true),
            (None, c) if c.is_whitespace() => {
                if any || !word.is_empty() {
                    out.push(std::mem::take(&mut word));
                    any = false;
                }
            }
            (_, c) => word.push(c),
        }
    }
    if any || !word.is_empty() {
        out.push(word);
    }
    out
}

/// Writes a turn as JSON lines, for programs.
struct Lines {
    out: Mutex<std::io::Stdout>,
    /// Questions put to the program, waiting for its answer.
    asked: Mutex<std::collections::HashMap<u64, tokio::sync::oneshot::Sender<bool>>>,
    /// Whether anything reads and answers questions.
    answers: bool,
}

impl Lines {
    fn new(answers: bool) -> Arc<Self> {
        Arc::new(Self { out: Mutex::new(std::io::stdout()), asked: Mutex::default(), answers })
    }
    fn write(&self, value: &Value) {
        let mut out = self.out.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let _ = writeln!(out, "{value}");
        let _ = out.flush();
    }
}

#[async_trait]
impl Client for Lines {
    fn show(&self, what: Show<'_>) {
        self.write(&match what {
            Show::Waiting => json!({ "type": "waiting" }),
            Show::Text(text) => json!({ "type": "text", "text": text }),
            Show::Thinking(text) => json!({ "type": "thinking", "text": text }),
            Show::Call { tool, arguments, script } => {
                json!({ "type": "call", "tool": tool, "arguments": arguments, "script": script })
            }
            Show::CallDone { tool, ok, note, ms, script } => {
                json!({ "type": "call_done", "tool": tool, "ok": ok, "note": note, "ms": ms, "script": script })
            }
            Show::Notice(text) => json!({ "type": "notice", "text": text }),
        });
    }
    async fn decide(&self, question: &Question) -> Answer {
        if !self.answers {
            return Answer::Later;
        }
        let (send, receive) = tokio::sync::oneshot::channel();
        let id = {
            static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
            let id = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let mut asked = self.asked.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            asked.insert(id, send);
            id
        };
        self.write(&json!({ "type": "question", "id": id, "title": question.title, "detail": question.detail, "action": question.action }));
        match receive.await {
            Ok(true) => Answer::Yes,
            Ok(false) => Answer::No,
            Err(_) => Answer::Later,
        }
    }
}

fn result_line(outcome: &crate::assistant::Outcome) -> Value {
    json!({ "type": "result", "turn": outcome.turn, "text": outcome.text, "report": outcome.report })
}

async fn ask(assistant: &Arc<Assistant>, space: i64, args: &[String]) -> Done<ExitCode> {
    let (mut as_json, mut temporary, mut new, mut conversation, mut words) = (false, false, false, None, vec![]);
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--json" => as_json = true,
            "--temp" => temporary = true,
            "--new" => new = true,
            "--in" => conversation = args.next().and_then(|n| n.parse::<i64>().ok()),
            other => words.push(other.to_string()),
        }
    }
    let mut text = words.join(" ");
    if text == "-" || text.is_empty() {
        text = String::new();
        std::io::stdin().read_to_string(&mut text).map_err(|e| e.to_string())?;
    }
    if text.trim().is_empty() {
        return Err("ask what? Try `nib ask \"What do you remember?\"`".into());
    }
    let chat = if temporary {
        Chat::temporary(space)
    } else {
        let id = match conversation {
            Some(id) if assistant.store.conversation_space(id)? == space => id,
            Some(id) => return Err(format!("there is no conversation {id}")),
            None if new => assistant.store.new_conversation(space)?,
            None => match assistant.store.conversations(space, 1)?.first() {
                Some(c) => c.id,
                None => assistant.store.new_conversation(space)?,
            },
        };
        Chat::private(space, id)
    };
    let destinations = assistant.destinations(&assistant.config()?);
    let outcome = if as_json {
        let lines = Lines::new(false);
        let stop = stop_on_signal();
        let outcome = assistant.turn(&chat, text.trim(), lines.clone(), stop, destinations).await?;
        lines.write(&result_line(&outcome));
        outcome
    } else {
        let screen = Screen::new(std::io::stdin().is_terminal() && std::io::stdout().is_terminal());
        let outcome = term::turn(assistant, &chat, text.trim(), &screen, destinations).await?;
        if let Some(footer) = term::footer(&outcome, Style::detect()) {
            eprintln!("{footer}");
        }
        outcome
    };
    Ok(if outcome.report.ended == "done" { ExitCode::SUCCESS } else { ExitCode::from(2) })
}

fn stop_on_signal() -> CancellationToken {
    let stop = CancellationToken::new();
    let on_signal = stop.clone();
    tokio::spawn(async move {
        #[cfg(unix)]
        {
            let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).ok();
            tokio::select! {
                _ = tokio::signal::ctrl_c() => {}
                () = async { match &mut term { Some(t) => { t.recv().await; } None => std::future::pending().await } } => {}
            }
        }
        #[cfg(not(unix))]
        let _ = tokio::signal::ctrl_c().await;
        on_signal.cancel();
    });
    stop
}

/// A whole session over stdin and stdout, for an app that wants the assistant
/// without its terminal. Lines in: `{"say": "..."}`, `{"stop": true}`,
/// `{"answer": 1, "yes": true}`, `{"new": true}`, `{"temporary": true}`.
async fn pipe(assistant: &Arc<Assistant>, space: i64) -> Done<ExitCode> {
    use tokio::io::{AsyncBufReadExt, BufReader};
    let lines = Lines::new(true);
    let mut input = BufReader::new(tokio::io::stdin()).lines();
    let mut chat = Arc::new(match assistant.store.conversations(space, 1)?.first() {
        Some(c) => Chat::private(space, c.id),
        None => Chat::private(space, assistant.store.new_conversation(space)?),
    });
    let mut running: Option<(tokio::task::JoinHandle<()>, CancellationToken)> = None;
    lines.write(&json!({ "type": "ready" }));
    while let Some(line) = input.next_line().await.map_err(|e| e.to_string())? {
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            lines.write(&json!({ "type": "error", "text": "that line is not JSON" }));
            continue;
        };
        if message["stop"] == true {
            if let Some((_, stop)) = &running {
                stop.cancel();
            }
        } else if let Some(id) = message["answer"].as_u64() {
            let asked = lines.asked.lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(&id);
            if let Some(asked) = asked {
                let _ = asked.send(message["yes"] == true);
            }
        } else if running.as_ref().is_some_and(|(task, _)| !task.is_finished()) {
            lines.write(&json!({ "type": "error", "text": "still answering, send {\"stop\": true} first" }));
        } else if message["new"] == true {
            chat = Arc::new(Chat::private(space, assistant.store.new_conversation(space)?));
        } else if message["temporary"] == true {
            chat = Arc::new(Chat::temporary(space));
        } else if let Some(text) = message["say"].as_str() {
            let stop = CancellationToken::new();
            let (assistant, chat, lines, token, text) =
                (assistant.clone(), chat.clone(), lines.clone(), stop.clone(), text.to_string());
            let task = tokio::spawn(async move {
                let destinations = match assistant.config() {
                    Ok(config) => assistant.destinations(&config),
                    Err(e) => return lines.write(&json!({ "type": "error", "text": e.to_string() })),
                };
                match assistant.turn(&chat, &text, lines.clone(), token, destinations).await {
                    Ok(outcome) => lines.write(&result_line(&outcome)),
                    Err(e) => lines.write(&json!({ "type": "error", "text": e.to_string() })),
                }
            });
            running = Some((task, stop));
        } else {
            lines.write(&json!({ "type": "error", "text": "unknown message" }));
        }
    }
    if let Some((task, stop)) = running {
        stop.cancel();
        let _ = task.await;
    }
    Ok(ExitCode::SUCCESS)
}

/// Stay running for reminders and connected apps.
async fn up(assistant: Arc<Assistant>, space: i64, args: &[String]) -> Done {
    if args.first().is_some_and(|a| a == "--service") {
        return service();
    }
    let config = assistant.config()?;
    let lock = std::fs::File::create(assistant.store.home.join("up.lock")).map_err(|e| e.to_string())?;
    if lock.try_lock().is_err() {
        return Err("`nib up` is already running for this data".into());
    }
    settle_after_restart(&assistant, space).await?;
    let stop = stop_on_signal();
    let mut tasks = tokio::task::JoinSet::new();
    let mut names = vec![];
    for part in assistant.edition.parts.iter().filter(|p| config.feature(p.name())) {
        names.push(part.name().to_string());
        let (part, assistant, stop) = (part.clone(), assistant.clone(), stop.child_token());
        tasks.spawn(async move {
            let name = part.name().to_string();
            let watch = switched_off(&assistant, &name, &stop);
            let (done, ()) = tokio::join!(
                async {
                    let done = part.run(assistant.clone(), stop.clone()).await;
                    stop.cancel();
                    done
                },
                watch
            );
            (name, done)
        });
    }
    // A log file is not a person, so without a terminal these wait for one.
    let terminal = std::io::stdout().is_terminal();
    let _ = std::fs::write(assistant.store.home.join("up.lock"), if terminal { "terminal" } else { "" });
    if terminal && config.feature("reminders") {
        let (assistant, stop) = (assistant.clone(), stop.clone());
        tasks.spawn(async move {
            let mut to = Destinations::default();
            to.add(Arc::new(Here::new(|text| println!("{text}"))));
            while !stop.is_cancelled() && assistant.config().is_ok_and(|c| c.feature("reminders")) {
                if let Err(e) = crate::reminders::deliver_due(&assistant.store, &to).await {
                    return ("terminal".to_string(), Err(e.to_string()));
                }
                tokio::select! { () = stop.cancelled() => {}, () = tokio::time::sleep(std::time::Duration::from_secs(1)) => {} }
            }
            ("terminal".to_string(), Ok(()))
        });
    }
    println!(
        "Running: {}. Reminders and messages work while this stays open and the computer is awake. Ctrl-C ends it.",
        names.join(", ")
    );
    while let Some(done) = tasks.join_next().await {
        if let Ok((name, Err(e))) = done {
            // One broken part leaves the others running.
            eprintln!("nib: {name} stopped: {e}");
        }
    }
    Ok(())
}

/// Stop a part's background work soon after its feature is switched off.
async fn switched_off(assistant: &Assistant, name: &str, stop: &CancellationToken) {
    while !stop.is_cancelled() {
        // Settings that cannot be read right now change nothing.
        if assistant.config().is_ok_and(|c| !c.feature(name)) {
            println!("{name} was switched off, so its work here ended.");
            return stop.cancel();
        }
        tokio::select! { () = stop.cancelled() => {}, () = tokio::time::sleep(std::time::Duration::from_secs(1)) => {} }
    }
}

/// Text that came from somewhere else, without control characters.
fn plain(text: &str) -> String {
    text.chars().filter(|c| !c.is_control() || *c == '\n').collect::<String>().replace('\n', "\n  ")
}

fn service() -> Done {
    let program = std::env::current_exe().map_err(|e| e.to_string())?;
    let (program, home) = (program.display(), home());
    if cfg!(target_os = "macos") {
        println!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<plist version=\"1.0\"><dict>\n  <key>Label</key><string>nib</string>\n  \
             <key>ProgramArguments</key><array><string>{program}</string><string>up</string></array>\n  \
             <key>EnvironmentVariables</key><dict><key>NIB_HOME</key><string>{}</string></dict>\n  \
             <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>\n</dict></plist>",
            home.display()
        );
        eprintln!(
            "Save this as ~/Library/LaunchAgents/nib.plist, then run: launchctl load ~/Library/LaunchAgents/nib.plist"
        );
    } else {
        println!(
            "[Unit]\nDescription=nib, for reminders and messages\n\n[Service]\nExecStart={program} up\nEnvironment=NIB_HOME={}\n\
             Restart=on-failure\nRestartSec=10\n\n[Install]\nWantedBy=default.target",
            home.display()
        );
        eprintln!("Save this as ~/.config/systemd/user/nib.service, then run: systemctl --user enable --now nib");
    }
    Ok(())
}

fn restore(home: &Path, args: &[String]) -> Done {
    let from = args.first().ok_or("restore from which file?")?;
    let to = home.join("nib.db");
    let old = home.join(format!("nib.before-restore-{}.db", crate::store::unique()));
    let text = |e: std::io::Error| e.to_string();
    crate::store::private_dir(home).map_err(text)?;
    for entry in std::fs::read_dir(home.join("run")).into_iter().flatten().flatten() {
        if std::fs::File::open(entry.path()).is_ok_and(|f| f.try_lock().is_err()) {
            return Err("nib is running with this data. Close it first".into());
        }
    }
    // Everything that can fail happens on a copy, before the data here moves.
    struct Copy(std::path::PathBuf);
    impl Drop for Copy {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }
    let copy = Copy(home.join(format!("nib.restoring-{}.db", crate::store::unique())));
    let unchanged = |why: String| format!("{why}. Nothing was changed");
    std::fs::copy(from, &copy.0)
        .and_then(|_| std::fs::File::open(&copy.0)?.sync_all())
        .map_err(|e| unchanged(format!("could not copy {from}: {e}")))?;
    crate::store::owner_only(&copy.0);
    crate::store::check_copy(&copy.0).map_err(|why| unchanged(format!("{from} {why}")))?;
    if to.exists() {
        // Fold the journal in, so the file kept aside is complete.
        let db = rusqlite::Connection::open(&to).map_err(|e| e.to_string())?;
        db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(())).map_err(|e| e.to_string())?;
        drop(db);
        std::fs::rename(&to, &old).map_err(|e| e.to_string())?;
    }
    for suffix in ["-wal", "-shm"] {
        let _ = std::fs::remove_file(home.join(format!("nib.db{suffix}")));
    }
    if let Err(e) = std::fs::rename(&copy.0, &to) {
        let _ = std::fs::rename(&old, &to);
        return Err(unchanged(format!("could not put the copy in place: {e}")));
    }
    let zone = when::zone(Config::load(home)?.local.zone.as_deref().unwrap_or(""))?;
    let store = crate::Store::open(home, clock(home)?, zone)?;
    store.pause_everything("restored from a backup, check it before resuming")?;
    println!(
        "Restored. Reminders are paused and unused approvals are withdrawn until you look at them (`nib reminders`). \
         Paired chats were unpaired, in case you unpaired one after this copy was made."
    );
    if old.exists() {
        println!("The data that was here is in {}.", old.display());
    }
    Ok(())
}

/// Every command that is not a conversation.
pub async fn command(assistant: &Arc<Assistant>, args: &[String], interactive: bool) -> Done {
    let store = &assistant.store;
    let edition = &assistant.edition;
    let space = store.space("me")?;
    let mut config = assistant.config()?;
    let word = |i: usize| args.get(i).map_or("", String::as_str);
    let rest = |i: usize| args.get(i..).unwrap_or_default().join(" ");
    let number = |i: usize| {
        word(i).trim_start_matches(['n', 'm']).parse::<i64>().map_err(|_| format!("{:?} is not a number", word(i)))
    };
    match word(0) {
        "help" => println!("{HELP}"),
        "setup" => {
            let text = rest(1);
            match text.as_str() {
                "" => {
                    if setup::choose_model(&mut config).await? {
                        println!("Done. Run `nib` to talk.");
                    }
                }
                "offline" => {
                    config.local.model = Some(crate::config::Model::offline());
                    config.save_local()?;
                    println!("Set to offline rules. They are not a language model. `nib setup` chooses one.");
                }
                _ => {
                    let yes = text.ends_with("--yes");
                    let changed =
                        setup::describe(edition, &mut config, text.trim_end_matches("--yes").trim(), yes).await?;
                    if changed && !config.is_set_up() {
                        setup::choose_model(&mut config).await?;
                    }
                }
            }
        }
        "key" => {
            let name = word(1);
            if name.is_empty() {
                return Err("which key? For example `nib key TELEGRAM_BOT_TOKEN`, then paste it".into());
            }
            let mut value = String::new();
            std::io::stdin().read_line(&mut value).map_err(|e| e.to_string())?;
            crate::config::set_secret(&config.home, name, value.trim())?;
            println!("{} {name}.", if value.trim().is_empty() { "Removed" } else { "Saved" });
        }
        "notes" | "note" => notes(assistant, space, args)?,
        "forget" => {
            let gone = store.forget(space, word(1))?;
            println!("Forgot {}: \"{}\".", word(1), short(&gone.what, 80));
            if let Some(message) = gone.transcript {
                println!(
                    "The message it came from (m{message}) is still in the transcript, but will not be used again. `nib forget m{message}` erases it too."
                );
            }
            for n in &gone.notes {
                println!("Note n{n} was made from it and is still kept. `nib forget n{n}` erases that.");
            }
            if gone.summaries_dropped > 0 {
                println!("{} summary made from it was dropped.", gone.summaries_dropped);
            }
            println!(
                "Out of reach: other messages that repeat it, backups you made, and anything already sent to a model provider."
            );
        }
        "remind" => {
            let text = rest(1);
            let now = when::local(store.now(), &store.zone);
            let (at, what) = text.split_once(',').ok_or("write it as: nib remind tomorrow at 9, call the dentist")?;
            let due = when::moment_in(at, &now).ok_or_else(|| format!("I do not know when {at:?} is"))?;
            let made = store.add_reminder(&NewReminder {
                space,
                text: what,
                due: due.timestamp().as_second(),
                repeat: None,
                via: "terminal",
                recipient: "you",
                late: "deliver",
            })?;
            println!("Scheduled {}\n{}", store.describe_reminder(&made), store.delivery_promise(&made));
        }
        "reminders" => {
            let changed = match word(1) {
                "" | "all" => {
                    let list = store.reminders(space, word(1) == "all")?;
                    if list.is_empty() {
                        println!("No reminders.");
                    }
                    list.iter().for_each(|r| println!("{}", store.describe_reminder(r)));
                    return Ok(());
                }
                "cancel" => store.change_reminder(space, number(2)?, Change::Cancel)?,
                "pause" => store.change_reminder(space, number(2)?, Change::Pause)?,
                "resume" => store.change_reminder(space, number(2)?, Change::Resume)?,
                "move" => {
                    let now = when::local(store.now(), &store.zone);
                    let due = when::moment_in(&rest(3), &now).ok_or("move it to when?")?;
                    store.move_reminder(space, number(2)?, Some(due.timestamp().as_second()), None)?
                }
                "send" => {
                    let to = assistant.place(&config, space, word(3))?;
                    store.move_reminder(space, number(2)?, None, Some((&to.0, &to.1)))?
                }
                other => return Err(format!("reminders cannot {other}")),
            };
            println!("Now {}", store.describe_reminder(&changed));
        }
        "conversations" | "conversation" => conversations(assistant, space, args)?,
        "actions" => actions(assistant, &config, space, args).await?,
        "trace" => {
            let turn = if word(1).is_empty() || word(1) == "--json" { None } else { Some(number(1)?) };
            let (turn, _, report) = store.report(turn)?.ok_or("no turn has been recorded yet")?;
            if args.iter().any(|a| a == "--json") {
                println!("{report}");
            } else if report == "{}" {
                println!("Turn {turn} never finished, because nib stopped. Before that it made these calls:");
                let calls = store.calls(turn)?;
                calls.iter().for_each(|(tool, via, state)| println!("  {tool} ({via}): {state}"));
            } else {
                let report: Report = serde_json::from_str(&report).map_err(|e| e.to_string())?;
                println!("Turn {turn}. {}", describe_report(assistant, space, &report)?);
            }
        }
        "explain" => explain(assistant, space, &rest(1))?,
        "features" => {
            for part in &edition.parts {
                let mark = if config.feature(part.name()) { "on " } else { "off" };
                println!("{mark}  {}: {}", part.name(), part.about());
            }
        }
        "why" => println!("{}", config.why(word(1))),
        "on" | "off" => switch(assistant, &mut config, space, word(1), word(0) == "on").await?,
        "tools" => tools(assistant, &config, space)?,
        "allow" => {
            let direct = match word(2) {
                "on" => Setting::On,
                "ask" => Setting::Ask,
                "off" => Setting::Off,
                _ => return Err("write it as: nib allow TOOL on|ask|off [scripts]".into()),
            };
            let access = ToolAccess { direct: Some(direct), script: Some(word(3) == "scripts") };
            config.local.tools.insert(word(1).into(), access);
            config.save_local()?;
            let script =
                if word(3) == "scripts" { " Programs in Code Mode may call it too, if it only reads." } else { "" };
            println!("{} is {}.{script} It takes effect on the next message.", word(1), word(2));
        }
        "set" => set(edition, &mut config, word(1), &rest(2))?,
        "changes" => {
            let list = pack::changes(&config);
            if list.is_empty() {
                println!("Nothing. This is the agent as it came.");
            }
            list.iter().for_each(|(key, value)| println!("{key}: {value}"));
        }
        "reset" => {
            pack::reset(&mut config, word(1))?;
            println!("{} is back to what the agent uses. Your other choices are unchanged.", word(1));
        }
        "skills" => skills(&mut config, args)?,
        "pack" => match word(1) {
            "show" => pack::show(edition, &config, &pack::open(Path::new(word(2)))?),
            "use" => {
                let opened = pack::open(Path::new(word(2)))?;
                pack::show(edition, &config, &opened);
                let all = word(3) == "--all";
                if !all && !(interactive && confirm("\nUse this agent?")) {
                    println!("Nothing changed.");
                    return Ok(());
                }
                for s in pack::activate(edition, &mut config, &opened, all)? {
                    let now = when::local(store.now(), &store.zone);
                    let due = when::moment_in(&format!("at {}", s.at), &now)
                        .ok_or_else(|| format!("{:?} is not a time", s.at))?;
                    let made = store.add_reminder(&NewReminder {
                        space,
                        text: &s.text,
                        due: due.timestamp().as_second(),
                        repeat: Some(&s.repeat),
                        via: "terminal",
                        recipient: "you",
                        late: "skip",
                    })?;
                    println!("Scheduled {}", store.describe_reminder(&made));
                }
                println!("Now using {}. `nib pack undo` goes back.", opened.agent.name);
            }
            "undo" => {
                pack::undo(&mut config)?;
                println!("Back to {}. Conversations, notes and your own settings are unchanged.", config.agent.name);
            }
            "export" => {
                pack::export(&config, edition, Path::new(word(2)))?;
                println!(
                    "Wrote {}. It has no accounts, notes, messages, contacts or approvals in it. Read it before sharing.",
                    word(2)
                );
            }
            _ => return Err("nib pack show, use or export FOLDER, or nib pack undo".into()),
        },
        "data" => data(assistant, &config, space)?,
        "backup" => {
            store.backup(Path::new(word(1)))?;
            println!("Saved a copy of your data to {}. It is not encrypted.", word(1));
        }
        "guarantees" => println!("{}", crate::evidence::describe(assistant, &config)),
        name if edition.has_part(name) => {
            let part = edition.parts.iter().find(|p| p.name() == name).expect("just checked").clone();
            part.command(assistant, &args[1..]).await?;
        }
        other => return Err(format!("there is no command called {other:?}. `nib help` lists them")),
    }
    Ok(())
}

fn notes(assistant: &Assistant, space: i64, args: &[String]) -> Done {
    let store = &assistant.store;
    let text = args.get(2..).unwrap_or_default().join(" ");
    let id = |s: &String| s.trim_start_matches('n').parse::<i64>().map_err(|_| format!("{s:?} is not a note like n3"));
    match args.get(1).map_or("", String::as_str) {
        verb @ ("" | "all") => {
            let list = store.notes(space, verb == "all")?;
            if list.is_empty() {
                println!("Nothing yet. Say \"Remember that ...\", or `nib notes add TEXT`.");
            }
            for note in list {
                let days = match &note.days {
                    Some((a, b)) if a == b => format!(" (only {a})"),
                    Some((a, b)) => format!(" ({a} to {b})"),
                    None => String::new(),
                };
                let source = note.source.map_or("added by you directly".into(), |m| format!("from m{m}"));
                let state = match (note.state.as_str(), note.replaced_by) {
                    ("current", _) => String::new(),
                    ("replaced", Some(by)) => format!(", replaced by n{by}"),
                    (state, _) => format!(", {state}"),
                };
                println!("n{}: {}{days}  [{}, {source}{state}]", note.id, note.text, note.day);
            }
        }
        "add" => {
            // "April 3 only: ..." makes a note about that day.
            let today = when::local(store.now(), &store.zone).date();
            let lower = text.to_lowercase();
            let only = [" only", "just "].iter().any(|w| lower.contains(w));
            let day = when::day_in(&text, today).filter(|_| only).map(|d| d.to_string());
            let id = store.add_note(space, &text, day.as_deref().map(|d| (d, d)), None, None)?;
            println!("Saved as n{id}{}.", day.map(|d| format!(", for {d} only")).unwrap_or_default());
        }
        "edit" => {
            let old = store.note(space, id(args.get(2).ok_or("edit which note?")?)?)?;
            let text = args.get(3..).unwrap_or_default().join(" ");
            let days = old.days.as_ref().map(|(a, b)| (a.as_str(), b.as_str()));
            let new = store.add_note(space, &text, days, None, Some(old.id))?;
            println!("n{new} now replaces n{}.", old.id);
        }
        "forget" => {
            let gone = store.forget(space, args.get(2).map_or("", String::as_str))?;
            println!("Forgot \"{}\".", short(&gone.what, 80));
            if let Some(m) = gone.transcript {
                println!(
                    "The message it came from (m{m}) is still in the transcript, but will not be used again. `nib forget m{m}` erases it too."
                );
            }
        }
        other => return Err(format!("notes cannot {other}. Try add, edit, forget or all")),
    }
    Ok(())
}

fn conversations(assistant: &Assistant, space: i64, args: &[String]) -> Done {
    let store = &assistant.store;
    let id = |i: usize| {
        let word = args.get(i).map_or("", String::as_str);
        word.trim_start_matches('m').parse::<i64>().map_err(|_| format!("{word:?} is not a number"))
    };
    let own = |id: i64| match store.conversation_space(id) {
        Ok(s) if s == space => Ok(id),
        _ => Err(format!("there is no conversation {id}")),
    };
    match args.get(1).map_or("", String::as_str) {
        "" => {
            for c in store.conversations(space, 30)? {
                let branch = c.parent.map(|p| format!(", branched from {p}")).unwrap_or_default();
                let when = when::friendly(c.last_at, store.now(), &store.zone);
                println!(
                    "{}: {} ({} messages, {when}{branch})",
                    c.id,
                    if c.title.is_empty() { "untitled" } else { &c.title },
                    c.messages
                );
            }
        }
        "show" => {
            for m in store.transcript(own(id(2)?)?, 200)? {
                let who = if m.kind == "said" { "you" } else { "nib" };
                let state = if m.state == "whole" { String::new() } else { format!(" [{}]", m.state) };
                println!("m{} {} {who}{state}: {}", m.id, when::friendly(m.at, store.now(), &store.zone), m.text);
            }
        }
        "branch" => {
            let new = store.branch(space, id(2)?)?;
            println!("Conversation {new} continues from there. Nothing was run again. `/resume {new}` opens it.");
        }
        "delete" => {
            store.delete_conversation(own(id(2)?)?)?;
            println!("Deleted, with its transcript, summaries and reports. Notes made from it are still kept.");
        }
        other => return Err(format!("conversations cannot {other}. Try show, branch or delete")),
    }
    Ok(())
}

async fn actions(assistant: &Arc<Assistant>, config: &Config, space: i64, args: &[String]) -> Done {
    let store = &assistant.store;
    let verb = args.get(1).map_or("", String::as_str);
    if matches!(verb, "" | "all") {
        let list = store.actions(space, verb.is_empty(), 50)?;
        if list.is_empty() {
            println!("Nothing is waiting.");
        }
        for a in list {
            let note = a.note.map(|n| format!(" ({n})")).unwrap_or_default();
            println!("{}: {} to {} via {}: \"{}\"{note}", a.id, a.state, a.recipient, a.via, short(&a.content, 80));
        }
        return Ok(());
    }
    let id: i64 = args.get(2).and_then(|n| n.parse().ok()).ok_or("which action? `nib actions` lists them")?;
    let action = store.action(id)?;
    if action.space != space {
        return Err(format!("there is no action {id}"));
    }
    match verb {
        "approve" => {
            // Nothing in the text may move the cursor or hide a part of it.
            println!("To {} via {}:\n  {}", plain(&action.recipient), action.via, plain(&action.content));
            if action.state == "waiting" {
                if !args.iter().any(|a| a == "--yes") && !confirm("Send exactly this?") {
                    println!("Not sent. It still waits.");
                    return Ok(());
                }
                // It was proposed in a turn that has ended, so it goes out on
                // this approval and not on that turn's behalf.
                store.detach(id)?;
                store.approve(&action, config.local.limits.approval_seconds, "owner")?;
            }
            let attempt = assistant.destinations(config).attempt(store, id).await?;
            println!("{}{}.", attempt.to_string()[..1].to_uppercase(), &attempt.to_string()[1..]);
            if matches!(attempt, Attempt::Unresolved(_)) {
                println!("Check there, then run `nib actions arrived {id}` or `nib actions lost {id}`.");
            }
        }
        "decline" => {
            store.decline(id)?;
            println!("Declined. It will not be sent.");
        }
        "arrived" => {
            store.resolve(id, true)?;
            println!("Marked as delivered.");
        }
        "lost" => {
            store.resolve(id, false)?;
            println!(
                "Marked as not delivered. Nothing was sent. `nib actions again {id}` prepares a new copy for approval."
            );
        }
        "again" => {
            if !matches!(action.state.as_str(), "failed" | "declined") {
                return Err(format!("action {id} is {}. Only one that did not arrive can be sent again", action.state));
            }
            let new = store.propose(&crate::outbox::NewAction {
                space,
                retry_of: Some(id),
                via: action.via,
                account: action.account,
                recipient: action.recipient,
                kind: action.kind,
                content: action.content,
                ..Default::default()
            })?;
            println!("Action {new} is a new copy and needs its own approval: `nib actions approve {new}`.");
        }
        other => return Err(format!("actions cannot {other}. Try approve, decline, arrived, lost or again")),
    }
    Ok(())
}

/// The first program would wait while the sandbox compiles. Do that now.
async fn prepare_code(config: &Config) {
    let Some(helper) = crate::parts::Helper::find(&config.home) else {
        println!("The helper program nib-code is not installed next to nib, so programs cannot run yet.");
        return;
    };
    let limits = crate::parts::ScriptLimits::default();
    let nothing = |_, _| std::future::ready(Err(nib_turn::ToolError::Stopped));
    let tried =
        crate::parts::run_script(&helper, "return 1;", &[], 0, &limits, CancellationToken::new(), nothing).await;
    match tried {
        Ok(done) if done.error.is_none() => {
            println!("The sandbox works. It can call only tools you grant with `nib allow TOOL on scripts`.");
        }
        Ok(done) => println!("The sandbox did not start: {}", done.error.map(|e| e.1).unwrap_or_default()),
        Err(why) => println!("The sandbox did not start: {why}"),
    }
}

async fn switch(assistant: &Assistant, config: &mut Config, space: i64, name: &str, on: bool) -> Done {
    let edition = &assistant.edition;
    let Some(part) = edition.parts.iter().find(|p| p.name() == name) else {
        let names: Vec<&str> = edition.parts.iter().map(|p| p.name()).collect();
        return Err(format!("there is no feature called {name:?}. This edition has {}", names.join(", ")));
    };
    let store = &assistant.store;
    if !on {
        let stranded: Vec<_> =
            store.reminders(space, false)?.into_iter().filter(|r| r.via == name && r.state == "waiting").collect();
        if !stranded.is_empty() {
            store.strand(name, None, &format!("{name} is switched off"))?;
            println!("These were going to arrive on {name} and are now paused:");
            for r in &stranded {
                println!("  {}", store.describe_reminder(&store.reminder(space, r.id)?));
            }
            println!("`nib reminders send ID terminal` moves one here. Nothing moves on its own.");
        }
    }
    config.local.features.insert(name.into(), on);
    config.save_local()?;
    if on {
        println!("{name} is on. It {}.", part.about());
        if name == "code" {
            prepare_code(config).await;
        }
    } else {
        println!("{name} is off. It adds nothing to requests and does no work. What it saved is still here.");
    }
    Ok(())
}

fn tools(assistant: &Arc<Assistant>, config: &Config, space: i64) -> Done {
    for (part, spec, effect) in assistant.tool_list(config, space)? {
        let access = config.access(&spec.name, effect);
        let direct = format!("{:?}", access.direct).to_lowercase();
        let kind = match effect {
            Effect::Pure => "only computes",
            Effect::Read => "reads",
            Effect::Keep => "changes nib's own records",
            Effect::Act => "acts outside nib",
        };
        let script = if access.script && effect <= Effect::Read { ", scripts may call it" } else { "" };
        println!(
            "{}: {direct}{script}. {kind}. From {part}, about {} tokens in each request",
            spec.name,
            spec.bytes().div_ceil(4)
        );
    }
    Ok(())
}

fn set(edition: &Edition, config: &mut Config, what: &str, value: &str) -> Done {
    let known = |names: Vec<&String>| {
        let names = names.into_iter().map(String::as_str).collect::<Vec<_>>().join(", ");
        format!("choose one of: {names}")
    };
    match what {
        "context" if edition.contexts.contains_key(value) => config.local.context = Some(value.into()),
        "context" => return Err(known(edition.contexts.keys().collect())),
        "loop" if edition.drivers.contains_key(value) => config.local.driver = Some(value.into()),
        "loop" => return Err(known(edition.drivers.keys().collect())),
        "zone" => {
            when::zone(value)?;
            config.local.zone = Some(value.into());
        }
        "instructions" if !value.is_empty() => config.local.instructions = Some(value.into()),
        "limit" if !value.is_empty() => {
            config.local.limits.tokens_per_day =
                Some(value.parse().map_err(|_| "the daily limit is a number of tokens")?);
        }
        _ => return Err("nib set context, loop, zone, instructions or limit, then a value".into()),
    }
    config.save_local()?;
    println!("Set. It takes effect on the next message. Conversations and notes are unchanged.");
    Ok(())
}

/// In a catalog, installed, on, and described in each request are different
/// facts, so each is shown.
fn skills(config: &mut Config, args: &[String]) -> Done {
    let name = args.get(2).map_or("", String::as_str);
    match args.get(1).map_or("", String::as_str) {
        "" => {
            let (offered, installed) = (parts::catalog(config), find_skills(&config.home));
            let mut names: Vec<&str> = offered.iter().chain(&installed).map(|s| s.name.as_str()).collect();
            names.sort_unstable();
            names.dedup();
            if names.is_empty() {
                println!("None. `nib skills add FOLDER` adds one that has a SKILL.md.");
                println!("`nib skills catalog FOLDER` lists a folder of them to choose from.");
            }
            for name in names {
                let find = |list: &[parts::Skill]| list.iter().find(|s| s.name == name).cloned();
                let (listed, here) = (find(&offered), find(&installed));
                let on = config.skill(name);
                let mut facts = vec![];
                facts.extend(listed.is_some().then_some("in a catalog"));
                facts.push(if here.is_some() { "installed" } else { "not installed" });
                facts.push(if on { "on" } else { "off" });
                let sent = here.as_ref().filter(|_| on && config.feature("skills"));
                let size = sent.map(|s| (s.name.len() + s.description.len() + 4).div_ceil(4));
                let included =
                    size.map_or("not in requests".into(), |n| format!("one line in each request, about {n} tokens"));
                if config.local.dismissed.iter().any(|d| d == name) {
                    facts.push("never suggested");
                }
                println!("{name}: {}, {included}", facts.join(", "));
                if let Some(s) = here.or(listed) {
                    println!("  {}", s.description);
                }
            }
        }
        "catalog" => {
            let folder = Path::new(name).canonicalize().map_err(|e| format!("{name}: {e}"))?;
            if !config.local.catalogs.contains(&folder) {
                config.local.catalogs.push(folder);
                config.save_local()?;
            }
            println!("{} skills to choose from. None was installed.", parts::catalog(config).len());
        }
        "add" => {
            let listed = parts::catalog(config).into_iter().find(|s| s.name == name);
            let folder = listed.and_then(|s| s.path.parent().map(Path::to_path_buf)).unwrap_or(name.into());
            let skill = pack::install_skill(&config.home, &folder)?;
            println!("Installed {}. It is off and costs nothing until `nib skills on {}`.", skill.name, skill.name);
        }
        "never" => {
            if !config.local.dismissed.iter().any(|d| d == name) {
                config.local.dismissed.push(name.into());
                config.save_local()?;
            }
            println!("{name} will not be suggested again.");
        }
        verb @ ("on" | "off") => {
            read_skill(&config.home.join("skills").join(name)).map_err(|_| format!("{name:?} is not installed"))?;
            config.local.skills.insert(name.into(), verb == "on");
            config.save_local()?;
            println!("{name} is {verb}.");
        }
        other => return Err(format!("skills cannot {other}. Try catalog, add, on, off or never")),
    }
    Ok(())
}

fn data(assistant: &Assistant, config: &Config, space: i64) -> Done {
    let (store, home) = (&assistant.store, &config.home);
    let size = |name: &str| home.join(name).metadata().map(|m| m.len()).unwrap_or(0);
    println!("Everything is in {}", home.display());
    println!(
        "  nib.db        conversations, notes, reminders and records ({} KB)",
        (size("nib.db") + size("nib.db-wal")) / 1024
    );
    println!("  agent.toml    who the agent is. local.toml, your choices here");
    println!(
        "  secrets.toml  keys, readable only by you{}",
        if home.join("secrets.toml").exists() { "" } else { " (none saved)" }
    );
    println!("It is not encrypted. Anyone who can read your files can read it.");
    let (notes, conversations) = (store.notes(space, false)?.len(), store.conversations(space, 100_000)?.len());
    println!("\n{notes} notes, {conversations} conversations, {} tokens used today.", store.spent_today()?);
    match assistant.provider(config) {
        Ok(provider) => {
            let to = provider.destination();
            if to.local {
                println!("Answers come from {} ({}), on this computer.", to.model, to.host);
            } else {
                println!(
                    "Answers come from {} at {}. Each message, the notes and history sent with it, and tool results go there. They may keep it under their own policy, which nib cannot see or change.",
                    to.model, to.host
                );
            }
        }
        Err(e) => println!("{e}"),
    }
    for part in assistant.edition.parts.iter().filter(|p| config.feature(p.name()) && p.destination(config).is_some()) {
        println!("Connected: {}. It {}.", part.name(), part.about());
    }
    let connected: Vec<&str> =
        assistant.edition.parts.iter().filter(|p| config.feature(p.name())).map(|p| p.name()).collect();
    println!("Features on: {}. nib itself sends no usage data anywhere.", connected.join(", "));
    Ok(())
}

/// A turn in words: what was sent, from where, and what it cost.
pub fn describe_report(assistant: &Assistant, space: i64, r: &Report) -> Done<String> {
    let store = &assistant.store;
    let mut out = format!("Ended: {}{}\n", r.ended, r.why.as_ref().map(|w| format!(" ({w})")).unwrap_or_default());
    if let Some(to) = &r.destination {
        out += &format!("Model: {} at {}\n", to.model, to.host);
    }
    out += &format!("Context: {}. Loop: {}.\n", r.context, r.driver);
    let show = |refs: &[String]| -> Done<String> {
        let mut out = String::new();
        for reference in refs.iter().take(40) {
            out += &format!("  {reference}: {}\n", short(&store.describe(space, reference), 90));
        }
        if refs.len() > 40 {
            out += &format!("  and {} more\n", refs.len() - 40);
        }
        Ok(out)
    };
    out += &format!("Saved material sent to the model ({}):\n{}", r.used.len(), show(&r.used)?);
    if !r.omitted.is_empty() {
        out += &format!("Considered and left out ({}):\n{}", r.omitted.len(), show(&r.omitted)?);
    }
    let i = &r.input;
    let about = |bytes: usize| bytes.div_ceil(4);
    out += &format!(
        "First request, in estimated tokens: system {} (your instructions {}), messages {}, tools {}",
        about(i.system),
        about(i.instructions),
        about(i.messages),
        about(i.tools.iter().map(|t| t.1).sum::<usize>())
    );
    for (name, bytes) in &i.offers {
        out += &format!(", {name} {}", about(*bytes));
    }
    out.push('\n');
    let by = |purpose: &str| r.requests.iter().filter(|q| q.purpose == purpose).count();
    let (input, output, estimated) = r.tokens();
    out += &format!(
        "Model requests: {} to answer, {} to prepare context. Tokens: {input} in, {output} out{}\n",
        by("answer"),
        by("context"),
        if estimated { " (partly estimated, the provider did not say)" } else { "" }
    );
    if let Some(dollars) = assistant.config()?.local.model.as_ref().and_then(|m| r.dollars(m)) {
        out += &format!("Cost: about ${dollars:.4} at the prices in local.toml\n");
    }
    for c in &r.calls {
        out += &format!(
            "  {}{}: {}, {} bytes, {} ms\n",
            if c.script { "from a program, " } else { "" },
            c.tool,
            c.state,
            c.bytes,
            c.ms
        );
    }
    let model: u64 = r.requests.iter().map(|q| q.ms).sum();
    let tools: u64 = r.calls.iter().filter(|c| !c.script).map(|c| c.ms).sum();
    out += &format!(
        "Time: {} ms in all. {:.1} ms to prepare, {model} ms waiting for the model, {tools} ms in tools{}",
        r.total_ms,
        r.prepare_us as f64 / 1000.0,
        r.first_text_ms.map(|t| format!(". First text after {t} ms")).unwrap_or_default()
    );
    Ok(out)
}

/// Work out where a saved fact was lost on its way into the last answer.
fn explain(assistant: &Assistant, space: i64, words: &str) -> Done {
    let store = &assistant.store;
    if words.is_empty() {
        return Err("which words did you expect? For example `nib explain Library`".into());
    }
    let (turn, _, report) = store.report(None)?.ok_or("no turn has been recorded yet")?;
    let report: Report = serde_json::from_str(&report).map_err(|e| e.to_string())?;
    let found = store.search(space, words, None, 20)?;
    let evidence: Vec<_> = found.iter().filter(|p| store.known_before(space, &p.id, turn).unwrap_or(false)).collect();
    println!("About turn {turn}, which answered with the {} context:", report.context);
    if evidence.is_empty() {
        println!(
            "Nothing you had saved or said before that turn contains {words:?}. It was never saved, or in other words."
        );
        return Ok(());
    }
    let mut reached = false;
    for p in evidence.iter().take(8) {
        let fate = if report.used.contains(&p.id) {
            reached = true;
            "was sent to the model"
        } else if report.used.iter().any(|u| u.starts_with('d') && store.is_behind(u, &p.id).unwrap_or(false)) {
            reached = true;
            "was sent to the model as part of a summary"
        } else if report.omitted.contains(&p.id) {
            "was considered and left out by the context strategy"
        } else {
            "was never considered by the context strategy"
        };
        println!("  {} {fate}: {}", p.id, short(&p.text, 80));
    }
    if reached {
        println!(
            "The information reached the model. If the answer ignored it, the model or the wording is the place to look."
        );
        println!("nib cannot see why a model answered as it did.");
    } else {
        println!(
            "It was saved and did not reach the model. Rewording the note will not fix that. How context is chosen would."
        );
    }
    Ok(())
}

/// Whether a chat keeps a transcript. Used by clients that show it.
pub fn is_saved(chat: &Chat) -> bool {
    matches!(chat.history, History::Saved(_))
}
