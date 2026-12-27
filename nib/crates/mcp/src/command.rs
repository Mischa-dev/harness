//! `nib mcp ...`, where the owner reviews servers and chooses tools.

use std::{io::IsTerminal, sync::Arc};

use nib::{Assistant, Config, config::secret, term::confirm};

use crate::{
    review::{Listed, Review, chosen, inspect, reviewed, select, trust},
    server::fingerprinted,
    settings::{Reach, Server, describe_launch, names, put, remove, server},
};

type Done<T = ()> = Result<T, String>;

const USAGE: &str = "use one of these:
  nib mcp                                     what is set up
  nib mcp add NAME COMMAND [ARGS...]          set up a server and review it
  nib mcp review NAME                         review it again
  nib mcp use NAME TOOL [read|act] [as OTHER] offer one of its tools
  nib mcp unuse NAME TOOL
  nib mcp secret NAME VARIABLE SECRET         give it a secret saved with `nib key SECRET`
  nib mcp remove NAME
Write --yes right after add or review to agree without being asked.";

pub async fn run(assistant: &Arc<Assistant>, arguments: &[String]) -> Done {
    let mut words: Vec<&str> = arguments.iter().map(String::as_str).collect();
    // Only here, because a later --yes may belong to the server's own command.
    let yes = matches!(words.as_slice(), ["add" | "review", "--yes", ..]);
    if yes {
        words.remove(1);
    }
    let mut config = assistant.config()?;
    match words.as_slice() {
        [] => list(&config).await?,
        ["add", name, command, args @ ..] => {
            if names(&config).iter().any(|n| n == name) {
                return Err(format!("{name} is already set up. `nib mcp review {name}` or `nib mcp remove {name}`"));
            }
            let args = args.iter().map(ToString::to_string).collect();
            let entry = Server { command: command.to_string(), args, ..Server::default() };
            put(&mut config, name, &entry)?;
            // Finds a wrong command before anything is saved.
            describe_launch(&config, name)?;
            config.save_local()?;
            review(assistant, name, yes).await?;
        }
        ["review", name] => review(assistant, name, yes).await?,
        ["use", name, tool, rest @ ..] => {
            let (reach, local) = match rest {
                [] => (Reach::Act, None),
                ["read"] => (Reach::Read, None),
                ["act"] => (Reach::Act, None),
                ["as", local] | ["act", "as", local] => (Reach::Act, Some(*local)),
                ["read", "as", local] => (Reach::Read, Some(*local)),
                _ => return Err(USAGE.into()),
            };
            let own = select(&mut config, name, tool, local, reach)?;
            refuse_taken(assistant, &config, &own)?;
            config.save_local()?;
            let how = match reach {
                Reach::Read => "may be used without asking, because you say it only reads",
                Reach::Act => "asks you before each use",
            };
            println!("{own} is ready. It {how}. `nib allow {own} on|ask|off` changes that.");
            hint_if_off(&config);
        }
        ["unuse", name, tool] => {
            let mut entry = server(&config, name)?;
            if entry.tools.remove(*tool).is_none() {
                return Err(format!("{tool} from {name} is not in use"));
            }
            put(&mut config, name, &entry)?;
            config.save_local()?;
            println!("{tool} from {name} is no longer offered.");
        }
        ["secret", name, variable, key] => {
            let plain = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
            if !plain(variable) || !plain(key) {
                return Err(
                    "both are names made of letters, digits and _. Save the secret itself with `nib key`".into()
                );
            }
            let mut entry = server(&config, name)?;
            entry.env.insert(variable.to_string(), key.to_string());
            put(&mut config, name, &entry)?;
            config.save_local()?;
            println!("{name} will get {key} as {variable}. Now run `nib mcp review {name}`.");
            if secret(&config.home, key).is_none() {
                println!("{key} has no value yet. `nib key {key}` saves one.");
            }
        }
        ["remove", name] => {
            remove(&mut config, name)?;
            config.save_local()?;
            println!("Removed {name}. The program itself is still installed.");
        }
        _ => return Err(USAGE.into()),
    }
    Ok(())
}

async fn list(config: &Config) -> Done {
    if names(config).is_empty() {
        println!("No MCP server is set up. `nib mcp add NAME COMMAND [ARGS...]` adds one.");
    }
    let (ready, problems) = chosen(config);
    for name in names(config) {
        // A broken entry is among the problems below.
        let Ok(entry) = server(config, &name) else { continue };
        let state = match (&entry.trusted, fingerprinted(&entry).await) {
            (_, Err(e)) => format!("cannot start: {e}"),
            (None, _) => format!("not trusted, so it never starts. `nib mcp review {name}`"),
            (Some(old), Ok(now)) if *old == now.fingerprint => "trusted".into(),
            _ => format!("changed since you reviewed it, so it will not start. `nib mcp review {name}`"),
        };
        println!("{name}: {state}\n  runs {} {}", entry.command, entry.args.join(" "));
        for one in ready.iter().filter(|c| c.server == name) {
            let how = if one.effect == Reach::Read { "reads" } else { "acts" };
            println!("  {} ({how})", one.name);
        }
    }
    for problem in problems {
        println!("Problem: {problem}");
    }
    hint_if_off(config);
    Ok(())
}

fn hint_if_off(config: &Config) {
    if !names(config).is_empty() && !config.feature("mcp") {
        println!("mcp is off, so none of this is used. `nib on mcp` switches it on.");
    }
}

/// Ask a person. Piped input is not a person, so it needs `--yes`.
fn agreed(name: &str, question: &str, yes: bool) -> Done<bool> {
    if !yes && !std::io::stdin().is_terminal() {
        return Err(format!("this needs your answer in a terminal. Or run `nib mcp review --yes {name}`"));
    }
    Ok(yes || confirm(question))
}

async fn review(assistant: &Arc<Assistant>, name: &str, yes: bool) -> Done {
    let config = assistant.config()?;
    println!("{}\n", describe_launch(&config, name)?);
    let later =
        format!("{name} is not trusted. `nib mcp review {name}` continues, `nib mcp remove {name}` forgets it.");
    let old = reviewed(&config, name).ok();
    let not_yet = || if old.is_none() { println!("{later}") } else { println!("Nothing was changed.") };
    if !agreed(name, "Start it once to see its tools?", yes)? {
        not_yet();
        return Ok(());
    }
    let new = inspect(&config, name).await.map_err(|e| format!("{e}\n`nib mcp review {name}` tries again."))?;
    if old.as_ref() == Some(&new) {
        println!("Nothing changed since you accepted it.");
        return Ok(());
    }
    show(old.as_ref(), &new);
    if !agreed(name, &format!("Trust {name} to run when a tool you choose is used?"), yes)? {
        not_yet();
        return Ok(());
    }
    // Something else may have been saved while the owner was reading.
    let mut config = assistant.config()?;
    trust(&mut config, &new)?;
    config.save_local()?;
    println!("{name} is trusted.");
    let entry = server(&config, name)?;
    if entry.tools.is_empty() {
        println!("Choose a tool with `nib mcp use {name} TOOL [read|act]`.");
    }
    for (tool, choice) in &entry.tools {
        match new.tools.iter().find(|t| t.name == *tool) {
            Some(t) if t.hash == choice.schema && t.problem.is_none() => {}
            Some(_) => {
                println!("{tool} changed, so it is not offered until you run `nib mcp use {name} {tool}` again.")
            }
            None => println!("{tool} is gone. `nib mcp unuse {name} {tool}` tidies up."),
        }
    }
    Ok(())
}

fn show(old: Option<&Review>, new: &Review) {
    let Some(old) = old else {
        println!("{} offers {} tools. The descriptions and claims are its own words.", new.server, new.tools.len());
        new.tools.iter().for_each(|t| println!("{}", describe(t)));
        if new.more {
            println!("It has more tools than nib reads. The rest cannot be used.");
        }
        return;
    };
    println!("Since you accepted {}:", new.server);
    if old.fingerprint != new.fingerprint {
        println!("The program, its arguments or its variables changed.");
    }
    let find = |review: &Review, name: &str| review.tools.iter().find(|t| t.name == name).cloned();
    let mut same = 0;
    for tool in &new.tools {
        match find(old, &tool.name) {
            None => println!("New:\n{}", describe(tool)),
            Some(before) if before == *tool => same += 1,
            Some(before) => println!("Changed from:\n{}\nto:\n{}", describe(&before), describe(tool)),
        }
    }
    for gone in old.tools.iter().filter(|t| find(new, &t.name).is_none()) {
        println!("Gone: {}", gone.name);
    }
    println!("{same} tools are the same.");
}

/// Indented throughout, so a description cannot pass for our own words.
fn describe(tool: &Listed) -> String {
    let said = if tool.description.is_empty() { "(no description)" } else { &tool.description };
    let mut lines = vec![said.to_string()];
    lines.push(format!("takes {}", tool.schema.get("properties").unwrap_or(&serde_json::Value::Null)));
    if !tool.claims.is_empty() {
        lines.push(format!("claims: it {}", tool.claims.join(", ")));
    }
    if let Some(problem) = &tool.problem {
        lines.push(format!("cannot be used: {problem}"));
    }
    format!("  {}\n    {}", tool.name.replace('\n', " "), lines.join("\n").replace('\n', "\n    "))
}

/// Tool names are shared by every part, and a clash would stop every message.
/// Parts that are off count too, because they may be switched on later.
fn refuse_taken(assistant: &Arc<Assistant>, config: &Config, own: &str) -> Done {
    let mut all = config.clone();
    for part in &assistant.edition.parts {
        all.local.features.insert(part.name().into(), true);
    }
    let tools = assistant.tool_list(&all, assistant.store.space("me")?)?;
    match tools.iter().find(|(part, spec, _)| part != "mcp" && spec.name == own) {
        Some((part, ..)) => Err(format!("{own} is already a tool of {part}. Add `as OTHER` to call it something else")),
        None => Ok(()),
    }
}
