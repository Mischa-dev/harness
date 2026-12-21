//! The terminal client: quiet, streaming, and easy to stop.

use std::{
    io::{IsTerminal, Write},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

use async_trait::async_trait;
use rustyline::{DefaultEditor, ExternalPrinter, error::ReadlineError};
use serde_json::Value;
use tokio_util::sync::CancellationToken;

use crate::{
    assistant::{Assistant, Chat, History, Outcome},
    outbox::{Delivery, Destination, Destinations},
    part::{Answer, Client, Question, Show},
    reminders::deliver_due,
};

/// Terminal styling, or nothing when the output is not a terminal.
#[derive(Clone, Copy)]
pub struct Style(bool);

impl Style {
    pub fn detect() -> Self {
        Self(std::io::stdout().is_terminal() && std::env::var_os("NO_COLOR").is_none())
    }
    fn paint(self, code: &str, text: &str) -> String {
        if self.0 { format!("\x1b[{code}m{text}\x1b[0m") } else { text.to_string() }
    }
    pub fn dim(self, text: &str) -> String {
        self.paint("2", text)
    }
    pub fn bold(self, text: &str) -> String {
        self.paint("1", text)
    }
    pub fn warn(self, text: &str) -> String {
        self.paint("33", text)
    }
    pub fn accent(self, text: &str) -> String {
        self.paint("36", text)
    }
}

/// Shows a turn as it happens.
pub struct Screen {
    style: Style,
    state: Mutex<Drawn>,
    /// Whether anyone is here to answer a question.
    interactive: bool,
    stop: Mutex<CancellationToken>,
}

#[derive(Default)]
struct Drawn {
    /// Something temporary is on the current line.
    status: bool,
    /// Text was printed and the line is not finished.
    open_line: bool,
    waiting_since: Option<Instant>,
    label: String,
    bold: bool,
    code: bool,
    held: String,
    script_calls: usize,
}

impl Screen {
    pub fn new(interactive: bool) -> Arc<Self> {
        let screen = Arc::new(Self {
            style: Style::detect(),
            state: Mutex::default(),
            interactive,
            stop: Mutex::new(CancellationToken::new()),
        });
        if screen.style.0 {
            let weak = Arc::downgrade(&screen);
            tokio::spawn(async move {
                loop {
                    tokio::time::sleep(Duration::from_millis(250)).await;
                    let Some(screen) = weak.upgrade() else { return };
                    screen.tick();
                }
            });
        }
        screen
    }

    fn state(&self) -> std::sync::MutexGuard<'_, Drawn> {
        self.state.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Redraw the waiting line. Only appears once a wait is noticeable.
    fn tick(&self) {
        let mut s = self.state();
        let Some(since) = s.waiting_since else { return };
        let seconds = since.elapsed().as_secs_f32();
        if seconds < 0.4 || s.open_line {
            return;
        }
        let text = format!("{} {seconds:.0}s  (Ctrl-C stops)", s.label);
        print!("\r\x1b[2K{}", self.style.dim(&text));
        let _ = std::io::stdout().flush();
        s.status = true;
    }

    fn clear_status(&self, s: &mut Drawn) {
        if s.status {
            print!("\r\x1b[2K");
            s.status = false;
        }
    }

    fn line(&self, s: &mut Drawn, text: &str) {
        self.clear_status(s);
        if s.open_line {
            println!();
            s.open_line = false;
        }
        println!("{text}");
    }

    /// Light formatting for streamed Markdown. Unfinished marks wait.
    fn write(&self, s: &mut Drawn, text: &str) {
        self.clear_status(s);
        if !self.style.0 {
            print!("{text}");
        } else {
            let text = std::mem::take(&mut s.held) + text;
            let mut out = String::new();
            let mut chars = text.chars().peekable();
            while let Some(c) = chars.next() {
                match c {
                    '*' if !s.code && chars.peek() == Some(&'*') => {
                        chars.next();
                        s.bold = !s.bold;
                        out.push_str(if s.bold { "\x1b[1m" } else { "\x1b[22m" });
                    }
                    '*' if !s.code && chars.peek().is_none() => s.held.push('*'),
                    '`' => {
                        s.code = !s.code;
                        out.push_str(if s.code { "\x1b[36m" } else { "\x1b[39m" });
                    }
                    // Model text must not drive the terminal.
                    c if c.is_control() && c != '\n' && c != '\t' => {}
                    c => out.push(c),
                }
            }
            print!("{out}");
        }
        s.open_line = !text.ends_with('\n');
        let _ = std::io::stdout().flush();
    }

    pub fn finish(&self) {
        let mut s = self.state();
        self.clear_status(&mut s);
        if !s.held.is_empty() {
            print!("{}", std::mem::take(&mut s.held));
        }
        if s.bold || s.code {
            print!("\x1b[0m");
        }
        if s.open_line {
            println!();
        }
        *s = Drawn::default();
    }
}

/// Arguments on one short line, without control characters.
pub fn brief(arguments: &Value) -> String {
    let text = match arguments.as_object() {
        Some(map) => map
            .iter()
            .map(|(k, v)| format!("{k}={}", v.as_str().map_or_else(|| v.to_string(), str::to_string)))
            .collect::<Vec<_>>()
            .join("  "),
        None => arguments.to_string(),
    };
    let text: String = text.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    if text.chars().count() > 90 { text.chars().take(89).chain("…".chars()).collect() } else { text }
}

#[async_trait]
impl Client for Screen {
    fn show(&self, what: Show<'_>) {
        let mut s = self.state();
        match what {
            Show::Waiting => {
                s.waiting_since = Some(Instant::now());
                s.label = "waiting for the model".into();
            }
            Show::Thinking(_) => {
                if s.label != "thinking" {
                    s.label = "thinking".into();
                }
            }
            Show::Text(text) => {
                s.waiting_since = None;
                self.write(&mut s, text);
            }
            Show::Call { tool, arguments, script } => {
                s.waiting_since = Some(Instant::now());
                s.label = tool.to_string();
                if script {
                    s.script_calls += 1;
                    s.label = format!("{} calls from the program", s.script_calls);
                } else {
                    s.script_calls = 0;
                    let line = self.style.dim(&format!("· {tool}  {}", brief(arguments)));
                    self.line(&mut s, &line);
                }
            }
            Show::CallDone { tool, ok, note, ms, script } => {
                if !script && s.script_calls > 0 {
                    let line = self.style.dim(&format!("  {} calls from the program, {ms} ms", s.script_calls));
                    self.line(&mut s, &line);
                }
                if !ok || !note.is_empty() {
                    let line = self.style.warn(&format!("  {tool}: {note}"));
                    self.line(&mut s, &line);
                }
            }
            Show::Notice(text) => {
                let line = self.style.warn(text);
                self.line(&mut s, &line);
            }
        }
    }

    async fn decide(&self, question: &Question) -> Answer {
        if !self.interactive {
            return Answer::Later;
        }
        {
            let mut s = self.state();
            s.waiting_since = None;
            self.line(&mut s, "");
            self.line(&mut s, &self.style.bold(&question.title));
            for line in question.detail.lines() {
                self.line(&mut s, &format!("  {}", line.replace(|c: char| c.is_control(), " ")));
            }
        }
        let stop = self.stop.lock().unwrap_or_else(std::sync::PoisonError::into_inner).clone();
        let ask = tokio::task::spawn_blocking(|| {
            let mut editor = DefaultEditor::new().ok()?;
            editor.readline("Yes or no? [y/N] ").ok()
        });
        tokio::select! {
            () = stop.cancelled() => Answer::No,
            answer = ask => match answer.ok().flatten() {
                Some(text) if matches!(text.trim().to_lowercase().as_str(), "y" | "yes") => Answer::Yes,
                _ => Answer::No,
            },
        }
    }
}

/// Reminders that arrive where someone is looking.
pub struct Here {
    print: Box<dyn Fn(String) + Send + Sync>,
}

impl Here {
    pub fn new(print: impl Fn(String) + Send + Sync + 'static) -> Self {
        Self { print: Box::new(print) }
    }
}

#[async_trait]
impl Destination for Here {
    fn name(&self) -> &str {
        "terminal"
    }
    async fn deliver(&self, _key: &str, _recipient: &str, text: &str) -> Delivery {
        (self.print)(text.to_string());
        Delivery::Delivered("shown in the terminal".into())
    }
}

/// Run one turn with Ctrl-C as Stop.
pub async fn turn(
    assistant: &Assistant,
    chat: &Chat,
    text: &str,
    screen: &Arc<Screen>,
    destinations: Destinations,
) -> Result<Outcome, String> {
    let stop = CancellationToken::new();
    *screen.stop.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = stop.clone();
    let on_signal = stop.clone();
    let watcher = tokio::spawn(async move {
        if tokio::signal::ctrl_c().await.is_ok() {
            on_signal.cancel();
        }
    });
    let done = assistant.turn(chat, text, screen.clone(), stop, destinations).await;
    watcher.abort();
    screen.finish();
    Ok(done?)
}

/// One line after a turn, only when something needs saying.
pub fn footer(outcome: &Outcome, style: Style) -> Option<String> {
    let r = &outcome.report;
    let text = match (r.ended.as_str(), &r.why) {
        ("done", _) => return None,
        ("stopped", _) => "Stopped. What arrived is saved as interrupted.".to_string(),
        ("incomplete", Some(why)) => format!("The answer is incomplete: {why}."),
        ("limited", Some(why)) => format!("Stopped at your limit: {why}."),
        (_, Some(why)) => format!("No answer: {why}."),
        (state, None) => format!("The turn ended early ({state})."),
    };
    Some(style.warn(&text.replace("..", ".")))
}

/// Talk until the person leaves.
pub async fn talk(assistant: Arc<Assistant>, mut chat: Chat, resumed: Option<String>) -> Result<(), String> {
    let style = Style::detect();
    let screen = Screen::new(std::io::stdin().is_terminal());
    let config = assistant.config()?;
    let temporary = |chat: &Chat| matches!(chat.history, History::Temporary(_));

    if let Ok(provider) = assistant.provider(&config) {
        let to = provider.destination();
        let place = if to.local { "stays on this computer".into() } else { format!("sent to {}", to.host) };
        println!(
            "{}  {}",
            style.bold(&config.agent.name),
            style.dim(&format!("{}, {place}. /help for commands", to.model))
        );
        if temporary(&chat) {
            println!("{}", style.dim(&temporary_notice(&to)));
        }
    }
    if let Some(resumed) = resumed {
        println!("{}", style.dim(&resumed));
    }

    let mut editor = DefaultEditor::new().map_err(|e| e.to_string())?;
    let at_prompt = Arc::new(AtomicBool::new(false));
    // Reminders appear above the prompt, or between lines when there is none.
    let printer = editor.create_external_printer().ok().map(Mutex::new);
    let here = {
        let at_prompt = at_prompt.clone();
        Arc::new(Here::new(move |text| {
            let text = format!("\n{}\n", style.accent(&text));
            match &printer {
                Some(printer) if at_prompt.load(Ordering::Relaxed) => {
                    let _ = printer.lock().unwrap_or_else(std::sync::PoisonError::into_inner).print(text);
                }
                _ => println!("{text}"),
            }
        }))
    };
    let _open =
        std::fs::File::create(assistant.store.home.join("chat.lock")).ok().filter(|f| f.try_lock_shared().is_ok());
    let background = {
        let (assistant, here) = (assistant.clone(), here.clone());
        tokio::spawn(async move {
            let mut warned = String::new();
            loop {
                let done: crate::store::Result<()> = async {
                    let config = assistant.config()?;
                    if config.feature("reminders") {
                        let mut to = Destinations::default();
                        to.add(here.clone());
                        deliver_due(&assistant.store, &to).await?;
                    }
                    Ok(())
                }
                .await;
                if let Err(e) = done
                    && warned != e.to_string()
                {
                    warned = e.to_string();
                    here.deliver("", "", &format!("Reminders are not being delivered: {e}")).await;
                }
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        })
    };

    let prompt = if style.0 { "\x1b[36m›\x1b[0m " } else { "> " };
    let mut last: Option<Outcome> = None;
    let mut suggested = false;
    loop {
        // The editor blocks, so it moves to its own thread and back.
        at_prompt.store(true, Ordering::Relaxed);
        let (back, line) = tokio::task::spawn_blocking(move || {
            let line = editor.readline(prompt);
            (editor, line)
        })
        .await
        .map_err(|e| e.to_string())?;
        editor = back;
        at_prompt.store(false, Ordering::Relaxed);
        let line = match line {
            Ok(line) => line,
            Err(ReadlineError::Interrupted) => continue,
            Err(ReadlineError::Eof) => break,
            Err(e) => return Err(e.to_string()),
        };
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let _ = editor.add_history_entry(line);
        if let Some(command) = line.strip_prefix('/') {
            match command.split_whitespace().next().unwrap_or("") {
                "quit" | "exit" | "q" => break,
                "new" => {
                    chat = Chat::private(chat.space, assistant.store.new_conversation(chat.space)?);
                    println!("{}", style.dim("New conversation."));
                }
                "temp" => {
                    chat = Chat::temporary(chat.space);
                    if let Ok(provider) = assistant.provider(&assistant.config()?) {
                        println!("{}", style.dim(&temporary_notice(&provider.destination())));
                    }
                }
                "request" => match last.as_ref().and_then(|o| o.request.as_ref()) {
                    Some(request) => println!("{}", serde_json::to_string_pretty(request).unwrap_or_default()),
                    None => println!("Nothing has been sent since nib opened."),
                },
                "trace" if temporary(&chat) => match &last {
                    Some(o) => println!("{}", crate::cli::describe_report(&assistant, chat.space, &o.report)?),
                    None => println!("Nothing has been sent since nib opened."),
                },
                "resume" => {
                    let id = command.split_whitespace().nth(1).and_then(|n| n.parse().ok());
                    match id.map(|id| (id, assistant.store.conversation_space(id))) {
                        Some((id, Ok(space))) if space == chat.space => {
                            chat = Chat::private(space, id);
                            println!("{}", style.dim(&format!("Back in conversation {id}.")));
                        }
                        _ => println!("Which one? `/conversations` lists them."),
                    }
                }
                _ => {
                    let words = crate::cli::split(command);
                    if let Err(e) = crate::cli::command(&assistant, &words, true).await {
                        println!("{}", style.warn(&e));
                    }
                }
            }
            continue;
        }
        let mut destinations = assistant.destinations(&assistant.config()?);
        destinations.add(here.clone());
        match turn(&assistant, &chat, line, &screen, destinations).await {
            Ok(outcome) => {
                if let Some(footer) = footer(&outcome, style) {
                    println!("{footer}");
                }
                if !suggested
                    && !temporary(&chat)
                    && let Some(skill) = crate::parts::suggestion(&assistant.config()?, line)
                {
                    suggested = true;
                    println!(
                        "{}",
                        style.dim(&format!(
                            "The skill {} might help here: {}\n/skills add {} installs it. /skills never {} hides this for good.",
                            skill.name, skill.description, skill.name, skill.name
                        ))
                    );
                }
                last = Some(outcome);
            }
            Err(e) => println!("{}", style.warn(&e)),
        }
        println!();
    }
    background.abort();
    Ok(())
}

pub fn temporary_notice(to: &nib_model::Destination) -> String {
    let mut text = "Temporary chat. Nothing is saved here, and saved notes and history are not used.".to_string();
    if !to.local {
        text += &format!(" {} still receives what you type and may keep it under its own policy.", to.host);
    }
    text
}

/// Read a line, or `None` when nobody is there.
pub fn ask(prompt: &str) -> Option<String> {
    if !std::io::stdin().is_terminal() {
        let mut line = String::new();
        print!("{prompt}");
        let _ = std::io::stdout().flush();
        return (std::io::stdin().read_line(&mut line).ok()? > 0).then(|| {
            println!();
            line.trim().to_string()
        });
    }
    DefaultEditor::new().ok()?.readline(prompt).ok().map(|l| l.trim().to_string())
}

pub fn confirm(prompt: &str) -> bool {
    ask(&format!("{prompt} [y/N] ")).is_some_and(|a| matches!(a.to_lowercase().as_str(), "y" | "yes"))
}
