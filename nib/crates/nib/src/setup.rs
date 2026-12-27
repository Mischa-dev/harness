//! From a fresh install to a conversation, with one choice.

use std::{path::Path, time::Duration};

use nib_provider::Protocol;

use crate::{
    config::{Config, Model, STARTING, secret},
    part::Edition,
    term::{Style, ask, confirm},
};

/// A hosted service and the variable its key usually lives in.
const HOSTED: &[(&str, &str, &str, &str)] = &[
    ("Anthropic", "anthropic", "https://api.anthropic.com/v1/", "ANTHROPIC_API_KEY"),
    ("OpenAI", "openai-chat", "https://api.openai.com/v1/", "OPENAI_API_KEY"),
    ("Google Gemini", "gemini", "https://generativelanguage.googleapis.com/v1beta/", "GEMINI_API_KEY"),
    ("OpenRouter", "openai-chat", "https://openrouter.ai/api/v1/", "OPENROUTER_API_KEY"),
];

/// Programs that serve models on this computer.
const LOCAL: &[(&str, &str, u16)] =
    &[("Ollama", "ollama", 11434), ("LM Studio", "openai-chat", 1234), ("llama.cpp", "openai-chat", 8080)];

struct Choice {
    label: String,
    model: Model,
    /// Models still to choose from, for a hosted service.
    service: Option<&'static (&'static str, &'static str, &'static str, &'static str)>,
}

fn protocol(name: &str) -> Protocol {
    serde_json::from_value(name.into()).expect("built-in protocol names are valid")
}

/// Look only at this computer: usual local ports, and whether keys exist.
async fn choices(home: &Path) -> Vec<Choice> {
    let mut out = vec![];
    for (name, wire, port) in LOCAL {
        let endpoint = if *wire == "ollama" {
            format!("http://localhost:{port}/")
        } else {
            format!("http://localhost:{port}/v1/")
        };
        let open =
            tokio::time::timeout(Duration::from_millis(300), tokio::net::TcpStream::connect(("127.0.0.1", *port)));
        if !matches!(open.await, Ok(Ok(_))) {
            continue;
        }
        let Ok(models) = nib_provider::models(protocol(wire), &endpoint, None).await else { continue };
        for model in models.into_iter().take(12) {
            out.push(Choice {
                label: format!("{model}, on this computer with {name}. Private and free"),
                model: Model {
                    protocol: wire.to_string(),
                    endpoint: endpoint.clone(),
                    name: model,
                    ..Model::offline()
                },
                service: None,
            });
        }
    }
    for service in HOSTED {
        let (name, wire, endpoint, key) = *service;
        let found = secret(home, key).is_some();
        let state = if found { format!("using {key}") } else { "needs a key from them".into() };
        out.push(Choice {
            label: format!("{name}, {state}. What you type is sent there and they charge for it"),
            model: Model { protocol: wire.into(), endpoint: endpoint.into(), key: key.into(), ..Model::offline() },
            service: Some(service),
        });
    }
    out.push(Choice {
        label: "Another server that speaks the OpenAI protocol".into(),
        model: Model { protocol: "openai-chat".into(), ..Model::offline() },
        service: None,
    });
    out.push(Choice {
        label: "No model yet. Try nib offline with simple built-in rules".into(),
        model: Model::offline(),
        service: None,
    });
    // Whatever is ready to use comes first.
    out.sort_by_key(|c| match &c.service {
        Some((.., key)) if secret(home, key).is_some() => 1,
        Some(_) => 2,
        None if c.model.protocol == "offline" => 4,
        None if c.model.endpoint.is_empty() => 3,
        None => 0,
    });
    out
}

pub async fn choose_model(config: &mut Config) -> Result<bool, String> {
    let style = Style::detect();
    println!("{}", style.bold("Which model should answer?"));
    let mut choices = choices(&config.home).await;
    for (i, choice) in choices.iter().enumerate() {
        println!("  {}. {}", i + 1, choice.label);
    }
    let picked = loop {
        let Some(answer) = ask("Number [1]: ") else { return Ok(false) };
        // A number, or a name that fits only one of them, such as "offline".
        let word = answer.to_lowercase();
        let named: Vec<usize> =
            (1..=choices.len()).filter(|i| choices[i - 1].label.to_lowercase().contains(&word)).collect();
        let n = match (answer.parse::<usize>(), &named[..]) {
            (Ok(n), _) => n,
            _ if answer.is_empty() => 1,
            (_, [only]) => *only,
            _ => 0,
        };
        if (1..=choices.len()).contains(&n) {
            break choices.swap_remove(n - 1);
        }
        println!("Type a number from 1 to {}.", choices.len());
    };
    let mut model = picked.model;
    if model.protocol != "offline" && model.endpoint.is_empty() {
        let Some(endpoint) = ask("Address, such as http://localhost:8000/v1/: ").filter(|a| !a.is_empty()) else {
            return Ok(false);
        };
        model.endpoint = endpoint;
        if confirm("Does it need a key?") {
            model.key = "NIB_MODEL_KEY".into();
        }
    }
    if !model.key.is_empty() && secret(&config.home, &model.key).is_none() {
        let Some(key) = ask_secret(&format!("Paste your key ({}): ", model.key)) else { return Ok(false) };
        crate::config::set_secret(&config.home, &model.key, &key)?;
    }
    if model.protocol != "offline" && model.name.is_empty() {
        let key = secret(&config.home, &model.key);
        match nib_provider::models(protocol(&model.protocol), &model.endpoint, key.as_deref()).await {
            Ok(mut names) if !names.is_empty() => {
                names.truncate(40);
                for (i, name) in names.iter().enumerate() {
                    println!("  {}. {name}", i + 1);
                }
                let Some(answer) = ask("Model number or name: ") else { return Ok(false) };
                model.name = match answer.parse::<usize>() {
                    Ok(n) if (1..=names.len()).contains(&n) => names[n - 1].clone(),
                    _ => answer,
                };
            }
            problem => {
                if let Err(e) = problem {
                    println!("{}", style.warn(&format!("The list of models could not be read: {e}")));
                }
                let Some(name) = ask("Model name: ") else { return Ok(false) };
                model.name = name;
            }
        }
        if model.name.is_empty() {
            return Err("a model name is needed".into());
        }
    }
    config.local.model = Some(model);
    config.save_local()?;
    Ok(true)
}

/// Read a key without showing it.
fn ask_secret(prompt: &str) -> Option<String> {
    use std::io::IsTerminal;
    #[cfg(unix)]
    let hide = |on: bool| {
        let flag = if on { "-echo" } else { "echo" };
        let _ = std::process::Command::new("stty").arg(flag).stdin(std::process::Stdio::inherit()).status();
    };
    #[cfg(not(unix))]
    let hide = |_: bool| {};
    let tty = std::io::stdin().is_terminal();
    print!("{prompt}");
    let _ = std::io::Write::flush(&mut std::io::stdout());
    if tty {
        hide(true);
    }
    let mut line = String::new();
    let read = std::io::stdin().read_line(&mut line);
    if tty {
        hide(false);
        println!();
    }
    read.ok()?;
    Some(line.trim().to_string()).filter(|k| !k.is_empty())
}

/// What a one-sentence description asks for, as far as it was understood.
#[derive(Debug, Default, PartialEq)]
pub struct Plan {
    pub on: Vec<String>,
    pub off: Vec<String>,
    /// Things to say in the preview, in the owner's terms.
    pub notes: Vec<String>,
    pub local_model: bool,
    pub not_understood: Vec<String>,
}

/// Read a description with plain rules, on this computer. Nothing is sent
/// anywhere, and nothing is granted by it.
pub fn understand(text: &str, edition: &Edition) -> Plan {
    let mut plan = Plan::default();
    let clauses = text.split(['.', ';', '\n', '!']).map(str::trim).filter(|c| !c.is_empty());
    for clause in clauses {
        let lower = clause.to_lowercase();
        let has = |words: &[&str]| words.iter().any(|w| lower.contains(w));
        let negative = has(&["no ", "not ", "don't", "never", "without", "turn off", "disable", "stop "]);
        let mut understood = false;
        if has(&["ask before", "ask me before", "ask first", "check with me"]) {
            plan.notes.push(
                "Messages to other people always wait for your yes. It can only write to people you list yourself."
                    .into(),
            );
            plan.on.push("messages".into());
            continue;
        }
        if has(&["keep everything else", "keep the rest", "leave the rest"]) {
            continue;
        }
        if has(&["my files", "files", "documents", "folders"]) {
            understood = true;
            if negative {
                plan.off.push("files".into());
                plan.notes.push(
                    "It has no tool that reads your files. It keeps its own data in one folder. nib itself runs as you, \
                     so this is a promise about what the assistant can ask for, not an operating system restriction."
                        .into(),
                );
            } else {
                plan.on.push("files".into());
            }
        }
        let topics: &[(&str, &[&str])] = &[
            ("telegram", &["telegram", "messenger", "my phone"]),
            ("notes", &["note", "memory", "memories", "remember"]),
            ("reminders", &["remind", "schedule"]),
            ("history", &["history", "past conversations", "earlier conversations"]),
            ("skills", &["skill"]),
            ("code", &["code mode", "scripts"]),
            ("mcp", &["mcp"]),
            ("web", &["web page", "browser", "web home"]),
            ("tasks", &["task board", "to-do", "todo"]),
        ];
        for (feature, words) in topics {
            if has(words) {
                understood = true;
                if negative { plan.off.push(feature.to_string()) } else { plan.on.push(feature.to_string()) }
            }
        }
        if has(&["local model", "my own model", "on this computer", "offline"]) {
            understood = true;
            plan.local_model = true;
        }
        if !understood {
            plan.not_understood.push(clause.to_string());
        }
    }
    plan.on.dedup();
    plan.on.retain(|f| !plan.off.contains(f));
    let unknown = |f: &String| !edition.has_part(f);
    for feature in plan.on.clone().iter().filter(|f| unknown(f)) {
        plan.notes.push(format!("This edition has no {feature}, so that part is not possible here."));
    }
    plan.on.retain(|f| edition.has_part(f));
    plan
}

/// Show what a description would change, then change it if the owner agrees.
pub async fn describe(edition: &Edition, config: &mut Config, text: &str, yes: bool) -> Result<bool, String> {
    let style = Style::detect();
    let plan = understand(text, edition);
    println!("{}", style.bold("Here is what I understood. Nothing has changed yet."));
    let mut any = false;
    for part in &edition.parts {
        let name = part.name();
        let (now, wanted) = (config.feature(name), plan.on.iter().any(|f| f == name));
        let refused = plan.off.iter().any(|f| f == name);
        let line = match (now, wanted, refused) {
            (false, true, _) => format!("+ {name}: {}", part.about()),
            (true, _, true) => format!("- {name}: switched off"),
            (true, true, _) => format!("  {name}: already on"),
            _ => continue,
        };
        any |= !line.starts_with(' ');
        println!("  {line}");
    }
    if plan.on.iter().any(|f| f == "telegram") {
        println!("  Telegram needs a bot token from @BotFather, and this computer must be on with `nib up` running.");
        println!("  Telegram sees those messages. Pairing lets the bot talk to you and to nobody else.");
    }
    if plan.on.iter().any(|f| f == "reminders") {
        println!("  Reminders arrive only while nib is running on this computer. A missed one comes late and says so.");
    }
    if plan.local_model {
        println!("  Your messages go to a model on this computer and are not sent anywhere else.");
    }
    for note in &plan.notes {
        println!("  {note}");
    }
    for clause in &plan.not_understood {
        println!("  {}", style.warn(&format!("I did not understand \"{clause}\", so nothing was done about it.")));
    }
    let need_model = plan.local_model && !config.local.model.as_ref().is_some_and(|m| m.endpoint.contains("localhost"));
    if !any && !need_model && config.is_set_up() {
        println!("That is already how it is set up.");
        return Ok(true);
    }
    if !yes && !confirm("Set it up like this?") {
        println!("Nothing changed.");
        return Ok(false);
    }
    for feature in &plan.on {
        config.local.features.insert(feature.clone(), true);
    }
    for feature in plan.off.iter().filter(|f| edition.has_part(f)) {
        config.local.features.insert(feature.clone(), false);
    }
    config.save_local()?;
    Ok(true)
}

/// The first run.
pub async fn first_run(config: &mut Config) -> Result<bool, String> {
    let style = Style::detect();
    println!("{}", style.bold("Welcome. One choice and you can start."));
    println!("Everything is kept in {} on this computer.", config.home.display());
    if !choose_model(config).await? {
        return Ok(false);
    }
    println!("On to begin with: {}. Change anything later with /features.\n", STARTING.join(", "));
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_example_sentence_is_understood() {
        let text = "I want Telegram, private notes and reminders. Use my local model. Ask before messaging anyone else. No access to my files.";
        let plan = understand(text, &Edition::standard());
        let asked = ["telegram", "notes", "reminders", "messages"];
        let edition = Edition::standard();
        let possible: Vec<_> = asked.into_iter().filter(|f| edition.has_part(f)).collect();
        assert_eq!(plan.on, possible);
        assert_eq!(plan.off, ["files"]);
        assert!(plan.local_model && plan.not_understood.is_empty());
        let plan = understand("Turn off Telegram. Keep everything else. Paint it blue.", &Edition::standard());
        assert_eq!((plan.on.len(), plan.off), (0, vec!["telegram".to_string()]));
        assert_eq!(plan.not_understood, ["Paint it blue"]);
    }
}
