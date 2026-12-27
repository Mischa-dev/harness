//! Sharing a whole agent as a folder.
//!
//! A pack is `agent.toml` plus skills. Opening one runs nothing. It can ask
//! for features and never grants them. The owner's own choices live in
//! `local.toml`, so an update cannot bring back something they removed.

use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};

use crate::{
    config::{Agent, Config, STARTING, replace},
    part::Edition,
    parts::{Skill, find_skills, read_skill},
    term::{Style, confirm},
};

/// What was installed, for comparison with a later version.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Origin {
    pub from: PathBuf,
    pub agent: Agent,
}

pub struct Pack {
    pub folder: PathBuf,
    pub agent: Agent,
    pub skills: Vec<Skill>,
    /// Files that could run. nib never runs them.
    pub executables: Vec<String>,
}

pub fn open(folder: &Path) -> Result<Pack, String> {
    let path = folder.join("agent.toml");
    let text = std::fs::read_to_string(&path).map_err(|e| format!("{} is not an agent: {e}", folder.display()))?;
    let agent: Agent = toml::from_str(&text).map_err(|e| format!("{} has a mistake.\n{e}", path.display()))?;
    let mut skills = vec![];
    for name in &agent.skills {
        if name.contains(['/', '\\']) || name.starts_with('.') {
            return Err(format!("{name:?} is not a skill folder name"));
        }
        if folder.join("skills").join(name).is_dir() {
            skills.push(read_skill(&folder.join("skills").join(name))?);
        }
    }
    let mut executables = vec![];
    walk(folder, folder, &mut |relative, _| {
        let known = ["md", "toml", "txt", "json"];
        if !relative.extension().is_some_and(|e| known.contains(&e.to_string_lossy().as_ref())) {
            executables.push(relative.display().to_string());
        }
        Ok(())
    })?;
    Ok(Pack { folder: folder.to_path_buf(), agent, skills, executables })
}

/// Visit ordinary files. Links are refused, because they can point anywhere.
fn walk(root: &Path, at: &Path, visit: &mut impl FnMut(&Path, &Path) -> Result<(), String>) -> Result<(), String> {
    for entry in std::fs::read_dir(at).map_err(|e| e.to_string())?.flatten() {
        let (path, kind) = (entry.path(), entry.file_type().map_err(|e| e.to_string())?);
        if kind.is_symlink() {
            return Err(format!("{} is a link, so this folder was not used", path.display()));
        }
        if kind.is_dir() {
            walk(root, &path, visit)?;
        } else {
            visit(path.strip_prefix(root).unwrap_or(&path), &path)?;
        }
    }
    Ok(())
}

/// Add a skill folder to this installation. It stays off until switched on.
pub fn install_skill(home: &Path, folder: &Path) -> Result<Skill, String> {
    let skill = read_skill(folder)?;
    let to = home.join("skills").join(&skill.name);
    let staged = home.join("skills").join(format!(".{}-new", skill.name));
    let _ = std::fs::remove_dir_all(&staged);
    let mut total = 0;
    walk(folder, folder, &mut |relative, path| {
        total += path.metadata().map_err(|e| e.to_string())?.len();
        if total > 5 << 20 {
            return Err("a skill can hold up to 5 MB".into());
        }
        let target = staged.join(relative);
        std::fs::create_dir_all(target.parent().unwrap_or(&staged)).map_err(|e| e.to_string())?;
        std::fs::copy(path, target).map_err(|e| e.to_string())?;
        Ok(())
    })?;
    let _ = std::fs::remove_dir_all(&to);
    std::fs::rename(&staged, &to).map_err(|e| e.to_string())?;
    read_skill(&to)
}

fn origin(home: &Path) -> Option<Origin> {
    serde_json::from_str(&std::fs::read_to_string(home.join("origin.json")).ok()?).ok()
}

/// Say what a pack is and what it would change, without changing anything.
pub fn show(edition: &Edition, config: &Config, pack: &Pack) {
    let style = Style::detect();
    let agent = &pack.agent;
    let version = if agent.version.is_empty() { String::new() } else { format!(" {}", agent.version) };
    println!("{}{version}", style.bold(&agent.name));
    if !agent.about.is_empty() {
        println!("  {}", agent.about);
    }
    let before = origin(&config.home);
    if let Some(before) = &before
        && before.agent.name == agent.name
    {
        println!("\nChanges since the version you have:");
        let (old, new) = (&before.agent, agent);
        let mut lines = vec![];
        for (what, old, new) in [("asks for", &old.wants, &new.wants), ("brings the skill", &old.skills, &new.skills)] {
            lines.extend(new.iter().filter(|w| !old.contains(w)).map(|w| format!("+ now {what} {w}")));
            lines.extend(old.iter().filter(|w| !new.contains(w)).map(|w| format!("- no longer {what} {w}")));
        }
        for (what, old, new) in [("context", &old.context, &new.context), ("loop", &old.driver, &new.driver)] {
            if old != new {
                lines.push(format!("~ {what} changes from {old} to {new}"));
            }
        }
        if old.instructions != new.instructions {
            lines.push("~ its instructions changed".into());
        }
        if lines.is_empty() {
            lines.push("  nothing you would notice".into());
        }
        lines.iter().for_each(|l| println!("  {l}"));
    }
    println!("\nIt asks for:");
    if agent.wants.is_empty() {
        println!("  nothing beyond a conversation");
    }
    for want in &agent.wants {
        let part = edition.parts.iter().find(|p| p.name() == want);
        let state = match (part, config.local.features.get(want)) {
            (None, _) => "not available in this edition".to_string(),
            (Some(_), Some(false)) => "you switched this off, and it stays off".into(),
            (Some(_), _) if config.feature(want) => "already on".into(),
            (Some(part), _) => format!("off until you agree. It {}", part.about()),
        };
        println!("  {want}: {state}");
    }
    for name in &agent.skills {
        let state = match pack.skills.iter().find(|s| s.name == *name) {
            Some(skill) => skill.description.clone(),
            None if find_skills(&config.home).iter().any(|s| s.name == *name) => "already installed".into(),
            None => style.warn("missing from the folder and not installed"),
        };
        println!("  skill {name}: {state}");
    }
    for schedule in &agent.schedules {
        println!("  schedule: {} at {}, {}. Created only if you agree", schedule.text, schedule.at, schedule.repeat);
    }
    let own = |kind: &str, name: &str, known: bool| {
        if !known {
            println!("  {}", style.warn(&format!("{kind} {name:?} is not in this edition, so it could not answer")));
        }
    };
    own("context", &agent.context, edition.contexts.contains_key(&agent.context));
    own("loop", &agent.driver, edition.drivers.contains_key(&agent.driver));
    for need in &agent.needs {
        println!("  needs {need}");
    }
    if !pack.executables.is_empty() {
        println!(
            "  {}",
            style.warn(&format!("contains files nib cannot assess and will not run: {}", pack.executables.join(", ")))
        );
    }
    println!("\nInstructions it uses:");
    agent.instructions.trim().lines().for_each(|l| println!("  {l}"));
    println!("\nIt brings no accounts, messages, notes or approvals of its own.");
}

/// Switch to a pack. Each thing it asks for is a separate question.
pub fn activate(
    edition: &Edition,
    config: &mut Config,
    pack: &Pack,
    all: bool,
) -> Result<Vec<crate::config::Schedule>, String> {
    let agent = &pack.agent;
    if !edition.contexts.contains_key(&agent.context) || !edition.drivers.contains_key(&agent.driver) {
        return Err("this edition cannot run that agent, so nothing changed".into());
    }
    if let Some(need) = agent.needs.iter().find(|n| n.strip_prefix("edition:").is_some_and(|e| e != edition.name)) {
        return Err(format!("it needs {need} and this is {}, so nothing changed", edition.name));
    }
    let agree = |question: String| all || confirm(&question);
    for skill in &pack.skills {
        // Already decided skills keep the owner's answer, with the new text.
        let decided = config.local.skills.get(&skill.name).copied();
        if decided == Some(false) {
            continue;
        }
        if decided == Some(true) || agree(format!("Add and switch on the skill {}?", skill.name)) {
            install_skill(&config.home, skill.path.parent().unwrap_or(&pack.folder))?;
            config.local.skills.insert(skill.name.clone(), true);
        } else {
            config.local.skills.insert(skill.name.clone(), false);
        }
    }
    for want in &agent.wants {
        let Some(part) = edition.parts.iter().find(|p| p.name() == want) else { continue };
        if config.local.features.contains_key(want) || STARTING.contains(&want.as_str()) {
            continue;
        }
        let yes = agree(format!("Switch on {want}? It {}.", part.about()));
        config.local.features.insert(want.clone(), yes);
    }
    let schedules =
        agent.schedules.iter().filter(|s| agree(format!("Schedule \"{}\" at {}, {}?", s.text, s.at, s.repeat)));
    let schedules = schedules.cloned().collect();

    let previous = toml::to_string_pretty(&config.agent).map_err(|e| e.to_string())?;
    replace(&config.home.join("agent.previous.toml"), &previous)?;
    let origin = Origin { from: pack.folder.clone(), agent: agent.clone() };
    config.agent = agent.clone();
    config.save_agent()?;
    config.save_local()?;
    replace(&config.home.join("origin.json"), &serde_json::to_string_pretty(&origin).map_err(|e| e.to_string())?)?;
    Ok(schedules)
}

/// Go back to the agent that was active before the last switch.
pub fn undo(config: &mut Config) -> Result<(), String> {
    let path = config.home.join("agent.previous.toml");
    let text = std::fs::read_to_string(&path).map_err(|_| "there is no earlier agent to go back to".to_string())?;
    let previous: Agent = toml::from_str(&text).map_err(|e| e.to_string())?;
    let current = toml::to_string_pretty(&config.agent).map_err(|e| e.to_string())?;
    config.agent = previous;
    config.save_agent()?;
    Ok(replace(&path, &current)?)
}

/// Write this agent to a new folder, leaving everything personal behind.
pub fn export(config: &Config, edition: &Edition, to: &Path) -> Result<(), String> {
    if to.exists() {
        return Err(format!("{} already exists", to.display()));
    }
    let on: Vec<String> = config.local.skills.iter().filter(|(_, on)| **on).map(|(n, _)| n.clone()).collect();
    let agent = Agent {
        instructions: config.instructions().into(),
        context: config.context().into(),
        driver: config.driver().into(),
        wants: edition.parts.iter().map(|p| p.name().to_string()).filter(|n| config.feature(n)).collect(),
        skills: on.clone(),
        needs: if edition.name == "nib" { vec![] } else { vec![format!("edition:{}", edition.name)] },
        ..config.agent.clone()
    };
    std::fs::create_dir_all(to).map_err(|e| e.to_string())?;
    replace(&to.join("agent.toml"), &toml::to_string_pretty(&agent).map_err(|e| e.to_string())?)?;
    for name in on {
        let from = config.home.join("skills").join(&name);
        walk(&from, &from, &mut |relative, path| {
            let target = to.join("skills").join(&name).join(relative);
            std::fs::create_dir_all(target.parent().unwrap_or(to)).map_err(|e| e.to_string())?;
            std::fs::copy(path, target).map_err(|e| e.to_string())?;
            Ok(())
        })?;
    }
    Ok(())
}

/// How this installation differs from the agent it started from.
pub fn changes(config: &Config) -> Vec<(String, String)> {
    let (local, agent) = (&config.local, &config.agent);
    let mut out = BTreeMap::new();
    for (name, on) in &local.features {
        out.insert(format!("features.{name}"), if *on { "on".to_string() } else { "off".into() });
    }
    for (name, on) in &local.skills {
        out.insert(format!("skills.{name}"), if *on { "on".to_string() } else { "off".into() });
    }
    for (name, access) in &local.tools {
        let direct = access.direct.map(|d| format!("{d:?}").to_lowercase()).unwrap_or_else(|| "default".into());
        let script = if access.script == Some(true) { ", scripts may call it" } else { "" };
        out.insert(format!("tools.{name}"), format!("{direct}{script}"));
    }
    if let Some(context) = &local.context {
        out.insert("context".into(), format!("{context} (the agent uses {})", agent.context));
    }
    if let Some(driver) = &local.driver {
        out.insert("loop".into(), format!("{driver} (the agent uses {})", agent.driver));
    }
    if local.instructions.is_some() {
        out.insert("instructions".into(), "your own".into());
    }
    out.into_iter().collect()
}

/// Undo one local choice and keep the others.
pub fn reset(config: &mut Config, key: &str) -> Result<(), String> {
    let local = &mut config.local;
    let done = match key.split_once('.') {
        Some(("features", name)) => local.features.remove(name).is_some(),
        Some(("skills", name)) => local.skills.remove(name).is_some(),
        Some(("tools", name)) => local.tools.remove(name).is_some(),
        _ => match key {
            "context" => local.context.take().is_some(),
            "loop" => local.driver.take().is_some(),
            "instructions" => local.instructions.take().is_some(),
            _ => false,
        },
    };
    if !done {
        return Err(format!("{key:?} is not one of your changes. `nib changes` lists them"));
    }
    Ok(config.save_local()?)
}
