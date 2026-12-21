//! Agent packs: a readable folder that describes an assistant.
//!
//! ```text
//! my-pack/
//!   pack.toml        name, version, choices, requested access, requirements
//!   instructions.md  optional personality / purpose
//!   skills/NAME/SKILL.md
//! ```
//!
//! Opening a pack is passive: `inspect` reads files and prints a diff. A pack
//! can *ask* for access; only `apply --grant X` grants it, locally. Removals the
//! owner made are remembered separately, so re-applying an update never turns a
//! removed skill back on. No credentials, history or schedules travel in a pack.

use crate::Assistant;
use crate::config::Config;
use serde::Deserialize;
use std::collections::BTreeSet;
use std::path::Path;

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Pack {
    pub name: String,
    pub version: String,
    pub description: String,
    pub choices: Choices,
    pub requests: Requests,
    pub requires: Requires,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Choices {
    pub context: Option<String>,
    #[serde(rename = "loop")]
    pub driver: Option<String>,
    pub reminders: Option<bool>,
    pub skills: Vec<String>,
    pub purpose: Option<String>,
    pub name: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Requests {
    /// Access the pack would like: "messaging", "code_mode", "telegram".
    pub access: Vec<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Requires {
    /// Executable components by name and version requirement, e.g. "tern-dated >=0.1".
    pub editions: Vec<String>,
}

pub fn load(dir: &Path) -> Result<Pack, String> {
    let s = std::fs::read_to_string(dir.join("pack.toml"))
        .map_err(|e| format!("{}: {e}", dir.join("pack.toml").display()))?;
    let mut p: Pack = toml::from_str(&s).map_err(|e| format!("pack.toml: {e}"))?;
    if let Ok(i) = std::fs::read_to_string(dir.join("instructions.md")) {
        p.choices.purpose = Some(i.trim().to_string());
    }
    Ok(p)
}

/// What applying would change, plus what is missing and what is requested.
pub struct Review {
    pub changes: Vec<String>,
    pub missing: Vec<String>,
    pub requested: Vec<String>,
    pub skipped_by_owner: Vec<String>,
    pub executables: Vec<String>,
}

pub fn review(a: &Assistant, dir: &Path, p: &Pack) -> Review {
    let cfg = &a.cfg;
    let mut r = Review {
        changes: vec![],
        missing: vec![],
        requested: p.requests.access.clone(),
        skipped_by_owner: vec![],
        executables: vec![],
    };
    let removed = removed_skills(a);
    if let Some(c) = &p.choices.context {
        if c != &cfg.assistant.context {
            r.changes.push(format!(
                "context strategy: {} -> {c}",
                cfg.assistant.context
            ));
        }
        if !a.contexts.contains_key(c) {
            r.missing.push(format!("context strategy {c:?} is not in this edition ({}); it needs an edition that includes it", a.edition));
        }
    }
    if let Some(d) = &p.choices.driver {
        if d != &cfg.assistant.driver {
            r.changes
                .push(format!("loop: {} -> {d}", cfg.assistant.driver));
        }
        if !a.drivers.contains_key(d) {
            r.missing
                .push(format!("loop {d:?} is not in this edition ({})", a.edition));
        }
    }
    if let Some(x) = p.choices.reminders
        && x != cfg.features.reminders
    {
        r.changes
            .push(format!("reminders: {} -> {x}", cfg.features.reminders));
    }
    if let Some(n) = &p.choices.name {
        r.changes
            .push(format!("name: {} -> {n}", cfg.assistant.name));
    }
    if p.choices.purpose.is_some() {
        r.changes
            .push("instructions: replaced by the pack's instructions.md".into());
    }
    for s in &p.choices.skills {
        if removed.contains(s) {
            r.skipped_by_owner.push(s.clone());
            continue;
        }
        if !cfg.features.skills.contains(s) {
            r.changes.push(format!("add skill {s}"));
        }
        let sd = dir.join("skills").join(s);
        if !sd.join("SKILL.md").exists() && !a.home.join("skills").join(s).join("SKILL.md").exists()
        {
            r.missing
                .push(format!("skill {s} has no SKILL.md in the pack or locally"));
        }
        if let Ok(rd) = std::fs::read_dir(&sd) {
            for e in rd.flatten() {
                if e.file_name() != "SKILL.md" {
                    r.executables
                        .push(format!("skills/{s}/{}", e.file_name().to_string_lossy()));
                }
            }
        }
    }
    for e in &p.requires.editions {
        let name = e.split_whitespace().next().unwrap_or("");
        if name != a.edition && format!("tern-{}", a.edition) != name {
            r.missing.push(format!(
                "requires executable {e}; this is edition {} {}",
                a.edition,
                env!("CARGO_PKG_VERSION")
            ));
        }
    }
    r
}

fn removed_skills(a: &Assistant) -> BTreeSet<String> {
    a.store
        .lock()
        .unwrap()
        .setting("owner.removed_skills")
        .map(|s| {
            s.split(',')
                .filter(|x| !x.is_empty())
                .map(String::from)
                .collect()
        })
        .unwrap_or_default()
}

/// Remove a skill as the owner. Remembered so a pack update cannot re-add it.
pub fn remove_skill(a: &mut Assistant, name: &str) -> Result<(), String> {
    a.cfg.features.skills.retain(|s| s != name);
    a.cfg.save(&a.home)?;
    let mut r = removed_skills(a);
    r.insert(name.into());
    a.store.lock().unwrap().set_setting(
        "owner.removed_skills",
        &r.into_iter().collect::<Vec<_>>().join(","),
    )
}

pub fn apply(a: &Assistant, dir: &Path, p: &Pack, grants: &[String]) -> Result<Config, String> {
    let rv = review(a, dir, p);
    if !rv.missing.is_empty() {
        return Err(format!("cannot apply: {}", rv.missing.join("; ")));
    }
    let mut cfg = a.cfg.clone();
    if let Some(c) = &p.choices.context {
        cfg.assistant.context = c.clone();
    }
    if let Some(d) = &p.choices.driver {
        cfg.assistant.driver = d.clone();
    }
    if let Some(x) = p.choices.reminders {
        cfg.features.reminders = x;
    }
    if let Some(n) = &p.choices.name {
        cfg.assistant.name = n.clone();
    }
    if let Some(pp) = &p.choices.purpose {
        cfg.assistant.purpose = pp.clone();
    }
    for s in &p.choices.skills {
        if rv.skipped_by_owner.contains(s) {
            continue;
        }
        let src = dir.join("skills").join(s).join("SKILL.md");
        if src.exists() {
            let dst = a.home.join("skills").join(s);
            std::fs::create_dir_all(&dst).map_err(|e| e.to_string())?;
            // Only SKILL.md is copied. Included executables are never installed implicitly.
            std::fs::copy(&src, dst.join("SKILL.md")).map_err(|e| e.to_string())?;
        }
        if !cfg.features.skills.contains(s) {
            cfg.features.skills.push(s.clone());
        }
    }
    for g in grants {
        if !p.requests.access.contains(g) {
            return Err(format!("the pack did not ask for {g}"));
        }
        match g.as_str() {
            "messaging" => cfg.features.messaging = true,
            "code_mode" => cfg.features.code_mode = true,
            "telegram" => cfg.telegram.enabled = true,
            other => return Err(format!("unknown access {other}")),
        }
    }
    cfg.save(&a.home)?;
    a.store
        .lock()
        .unwrap()
        .set_setting("pack.applied", &format!("{} {}", p.name, p.version))?;
    Ok(cfg)
}

pub fn cli(a: &Assistant, args: &[String]) -> Result<(), String> {
    let dir = args
        .get(1)
        .map(Path::new)
        .ok_or("usage: tern pack inspect|apply DIR [--grant ACCESS]...")?;
    let p = load(dir)?;
    let rv = review(a, dir, &p);
    println!("{} {}: {}", p.name, p.version, p.description);
    for c in &rv.changes {
        println!("  change   {c}");
    }
    for s in &rv.skipped_by_owner {
        println!("  skipped  skill {s} (you removed it before)");
    }
    for m in &rv.missing {
        println!("  missing  {m}");
    }
    for r in &rv.requested {
        println!("  requests {r} (not granted unless you pass --grant {r})");
    }
    for x in &rv.executables {
        println!("  contains {x} (not installed, never run automatically)");
    }
    println!("  carries  no history, credentials, approvals or schedules");
    if args[0] == "apply" {
        let grants: Vec<String> = args
            .windows(2)
            .filter(|w| w[0] == "--grant")
            .map(|w| w[1].clone())
            .collect();
        apply(a, dir, &p, &grants)?;
        println!("applied. `tern status` shows the result.");
    }
    Ok(())
}
