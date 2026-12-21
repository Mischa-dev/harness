//! Setup: direct choices, or one sentence turned into a preview.
//!
//! The sentence is read by a local keyword parser, so describing what you want
//! never sends your description anywhere. A description never grants access:
//! the preview is shown first and only `--apply` writes settings.

use crate::config::Config;
use std::io::{BufRead, Write};
use std::path::Path;

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Wish {
    pub telegram: Option<bool>,
    pub notes: Option<bool>,
    pub reminders: Option<bool>,
    pub local_model: bool,
    pub hosted: Option<String>,
    pub ask_before_messaging: bool,
    pub messaging: Option<bool>,
    pub no_files: bool,
    pub code_mode: Option<bool>,
    pub unknown: Vec<String>,
}

/// Read a sentence into choices. Unrecognized clauses are reported, not guessed.
pub fn understand(text: &str) -> Wish {
    let mut w = Wish::default();
    for clause in text
        .split(['.', ';', '\n'])
        .map(str::trim)
        .filter(|c| !c.is_empty())
    {
        let c = clause.to_lowercase();
        let neg = c.starts_with("no ")
            || c.starts_with("turn off")
            || c.starts_with("don't")
            || c.starts_with("do not")
            || c.starts_with("without")
            || c.contains("disable");
        let mut hit = false;
        if c.contains("telegram") {
            w.telegram = Some(!neg);
            hit = true;
        }
        if c.contains("note") || c.contains("memor") {
            w.notes = Some(!neg);
            hit = true;
        }
        if c.contains("remind") {
            w.reminders = Some(!neg);
            hit = true;
        }
        if c.contains("local model") || c.contains("ollama") || c.contains("my own model") {
            w.local_model = true;
            hit = true;
        }
        for (k, v) in [
            ("claude", "anthropic"),
            ("anthropic", "anthropic"),
            ("openai", "openai"),
            ("gpt", "openai"),
        ] {
            if c.contains(k) {
                w.hosted = Some(v.into());
                hit = true;
            }
        }
        if c.contains("ask before messag")
            || c.contains("ask before send")
            || c.contains("ask me before")
        {
            w.ask_before_messaging = true;
            w.messaging = Some(true);
            hit = true;
        } else if c.contains("messag")
            && (c.contains("anyone") || c.contains("others") || c.contains("people"))
        {
            w.messaging = Some(!neg);
            hit = true;
        }
        if c.contains("file") || c.contains("document") {
            w.no_files = neg || c.contains("no access");
            hit = true;
        }
        if c.contains("code mode") || c.contains("script") {
            w.code_mode = Some(!neg);
            hit = true;
        }
        if c.starts_with("keep everything else") {
            hit = true;
        }
        if !hit {
            w.unknown.push(clause.to_string());
        }
    }
    w
}

/// Apply a wish on top of existing settings: only mentioned choices change.
pub fn apply(mut cfg: Config, w: &Wish) -> Config {
    if let Some(t) = w.telegram {
        cfg.telegram.enabled = t;
    }
    if let Some(r) = w.reminders {
        cfg.features.reminders = r;
    }
    if let Some(m) = w.messaging {
        cfg.features.messaging = m;
    }
    if let Some(c) = w.code_mode {
        cfg.features.code_mode = c;
    }
    if w.local_model {
        cfg.model.provider = "ollama".into();
        if cfg.model.model.is_empty() || cfg.model.model == "reader" {
            cfg.model.model = "llama3.2".into();
        }
        cfg.model.endpoint = "http://localhost:11434/".into();
        cfg.model.api_key_env = String::new();
    } else if let Some(h) = &w.hosted {
        cfg.model.provider = h.clone();
        cfg.model.model = if h == "anthropic" {
            "claude-sonnet-4-5".into()
        } else {
            "gpt-4o-mini".into()
        };
        cfg.model.api_key_env = if h == "anthropic" {
            "ANTHROPIC_API_KEY".into()
        } else {
            "OPENAI_API_KEY".into()
        };
        cfg.model.endpoint = String::new();
    }
    cfg
}

/// The preview, in plain words.
pub fn preview(before: &Config, after: &Config, w: &Wish) -> String {
    let mut out = String::new();
    let mut line = |s: String| {
        out.push_str(&s);
        out.push('\n');
    };
    line("You will get:".into());
    line(format!(
        "  * chat in the terminal, persistent conversations{}",
        if w.notes != Some(false) {
            ", private notes you can edit and forget"
        } else {
            ""
        }
    ));
    if after.features.reminders {
        line("  * reminders. Delivered while `tern serve` (or a chat) is running on this device; if it is off, they arrive late and are marked overdue.".into());
    }
    if after.telegram.enabled {
        line("  * Telegram: you create a bot with @BotFather (a Telegram account is required) and put its token in the TELEGRAM_BOT_TOKEN environment variable, then pair with `tern telegram pair`. The bot answers only the paired account and cannot message your contacts. Telegram needs `tern serve` running.".into());
    }
    if after.features.messaging {
        line("  * messages to other people: each one is shown to you first and needs a one-use approval for that exact recipient and text.".into());
    } else {
        line("  * no messages to anyone but you.".into());
    }
    if after.features.code_mode {
        line("  * Code Mode: the model may write short scripts that call permitted read operations. Needs the separate tern-codemode worker (Linux/macOS).".into());
    }
    line("Where your information goes:".into());
    match after.model.provider.as_str() {
        "offline" => line("  * nowhere: the built-in offline reader runs in-process (it is not a language model).".into()),
        "ollama" => line(format!("  * a model server on this machine ({}, model {}). Nothing leaves the machine. No cost.", after.model.endpoint, after.model.model)),
        p => line(format!("  * {p}: each request (your message plus selected notes and history) is sent to the provider, which bills per token and applies its own retention. Key read from ${}.", after.model.api_key_env)),
    }
    line("  * everything else stays in this machine's tern folder (`tern where`).".into());
    if w.no_files {
        line("Files: tern ships no tool that reads your documents, so with no MCP servers or trusted scripts it cannot browse them. That is enforced by absence, not by an OS sandbox: an MCP server or script you trust later runs with your user's file permissions.".into());
    }
    if before.telegram.enabled && !after.telegram.enabled {
        line("Turning Telegram off: reminders addressed to Telegram will pause (not move elsewhere). `tern reminders` shows them.".into());
    }
    if !w.unknown.is_empty() {
        line(format!(
            "Not understood (nothing changed for these): {}",
            w.unknown.join(" | ")
        ));
    }
    out
}

fn ask(q: &str, default: &str) -> String {
    print!("{q} [{default}]: ");
    let _ = std::io::stdout().flush();
    let mut s = String::new();
    let _ = std::io::stdin().lock().read_line(&mut s);
    let s = s.trim();
    if s.is_empty() {
        default.to_string()
    } else {
        s.to_string()
    }
}

pub async fn run(home: &Path, args: &[String]) -> i32 {
    let before = match Config::load(home) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };
    if let Some(i) = args.iter().position(|a| a == "--describe") {
        let text = args[i + 1..]
            .iter()
            .filter(|a| *a != "--apply")
            .cloned()
            .collect::<Vec<_>>()
            .join(" ");
        let w = understand(&text);
        let after = apply(before.clone(), &w);
        print!("{}", preview(&before, &after, &w));
        if args.iter().any(|a| a == "--apply") {
            if let Err(e) = after.save(home) {
                eprintln!("{e}");
                return 1;
            }
            println!(
                "Saved to {}. Nothing was granted beyond what is listed above.",
                home.join("config.toml").display()
            );
        } else {
            println!("(preview only: add --apply to save)");
        }
        return 0;
    }
    // Direct choices.
    let mut cfg = before.clone();
    println!("tern setup. Enter keeps the value in brackets.");
    let p = ask(
        "Model provider: offline, anthropic, openai, ollama",
        &cfg.model.provider,
    );
    cfg.model.provider = p.clone();
    if p != "offline" {
        let def = match p.as_str() {
            "anthropic" => "claude-sonnet-4-5",
            "openai" => "gpt-4o-mini",
            _ => "llama3.2",
        };
        cfg.model.model = ask(
            "Model",
            if cfg.model.model.is_empty() || cfg.model.model == "reader" {
                def
            } else {
                &cfg.model.model
            },
        );
        cfg.model.endpoint = ask("Endpoint (blank for default)", &cfg.model.endpoint);
        if p != "ollama" {
            let def = if p == "anthropic" {
                "ANTHROPIC_API_KEY"
            } else {
                "OPENAI_API_KEY"
            };
            cfg.model.api_key_env = ask(
                "Environment variable that holds your API key",
                if cfg.model.api_key_env.is_empty() {
                    def
                } else {
                    &cfg.model.api_key_env
                },
            );
        }
    } else {
        cfg.model.model = "reader".into();
    }
    cfg.assistant.purpose = ask("One sentence of purpose (optional)", &cfg.assistant.purpose);
    cfg.features.reminders = ask(
        "Reminders (y/n)",
        if cfg.features.reminders { "y" } else { "n" },
    ) == "y";
    cfg.telegram.enabled = ask(
        "Telegram (y/n)",
        if cfg.telegram.enabled { "y" } else { "n" },
    ) == "y";
    cfg.features.messaging = ask(
        "Allow messages to others, each approved by you (y/n)",
        if cfg.features.messaging { "y" } else { "n" },
    ) == "y";
    cfg.features.code_mode = ask(
        "Code Mode (y/n)",
        if cfg.features.code_mode { "y" } else { "n" },
    ) == "y";
    let tz = ask("Time zone (IANA, blank = system)", &cfg.assistant.timezone);
    cfg.assistant.timezone = tz;
    let w = Wish::default();
    print!("{}", preview(&before, &cfg, &w));
    if ask("Save? (y/n)", "y") == "y" {
        if let Err(e) = cfg.save(home) {
            eprintln!("{e}");
            return 1;
        }
        println!("Saved. Start with: tern");
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_one_sentence_setup() {
        let w = understand(
            "I want Telegram, private notes and reminders. Use my local model. Ask before messaging anyone else. No access to my files.",
        );
        assert_eq!(w.telegram, Some(true));
        assert_eq!(w.reminders, Some(true));
        assert!(w.local_model && w.ask_before_messaging && w.no_files);
        assert!(w.unknown.is_empty(), "{:?}", w.unknown);
        let after = apply(Config::default(), &w);
        assert_eq!(after.model.provider, "ollama");
        assert!(after.telegram.enabled && after.features.messaging);
        let p = preview(&Config::default(), &after, &w);
        assert!(p.contains("Nothing leaves the machine"));
        assert!(p.contains("enforced by absence"));
    }

    #[test]
    fn turning_telegram_off_keeps_the_rest() {
        let on = apply(
            Config::default(),
            &understand("I want Telegram and reminders. Use my local model."),
        );
        let w = understand("Turn off Telegram. Keep everything else.");
        let off = apply(on.clone(), &w);
        assert!(!off.telegram.enabled);
        assert_eq!(off.model.provider, "ollama");
        assert!(off.features.reminders);
        assert!(preview(&on, &off, &w).contains("will pause"));
    }
}
