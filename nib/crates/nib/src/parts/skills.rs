use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

use nib_turn::{Effect, Output, Tool, ToolError};
use serde::Serialize;
use serde_json::json;

use super::{desk_tool, spec, text};
use crate::{
    config::Config,
    part::{Desk, Part},
};

/// Procedures written for people and models, in the Agent Skills format. Only
/// the skills switched on add a line to a request. The rest cost nothing.
pub struct Skills;

#[derive(Clone, Debug, Serialize)]
pub struct Skill {
    pub name: String,
    pub description: String,
    pub path: PathBuf,
}

/// Read one `SKILL.md`: the name and description from its header.
pub fn read_skill(folder: &Path) -> Result<Skill, String> {
    let path = folder.join("SKILL.md");
    let body = std::fs::read_to_string(&path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    let header = body
        .strip_prefix("---")
        .and_then(|rest| rest.split_once("\n---"))
        .map(|(header, _)| header)
        .ok_or_else(|| format!("{} has no header between --- lines", path.display()))?;
    let mut fields = std::collections::BTreeMap::<&str, String>::new();
    let mut last = "";
    for line in header.lines() {
        match line.split_once(':') {
            Some((key, value)) if !line.starts_with([' ', '\t']) => {
                last = key.trim();
                let value = value.trim().trim_matches(['"', '\'']);
                fields
                    .insert(last, if matches!(value, ">" | "|" | ">-" | "|-") { String::new() } else { value.into() });
            }
            // A folded value continues on indented lines.
            _ if !last.is_empty() && !line.trim().is_empty() => {
                let value = fields.entry(last).or_default();
                if !value.is_empty() {
                    value.push(' ');
                }
                value.push_str(line.trim());
            }
            _ => {}
        }
    }
    let field = |key: &str| {
        fields.get(key).filter(|v| !v.is_empty()).cloned().ok_or_else(|| format!("{} has no {key}", path.display()))
    };
    let (name, description) = (field("name")?, field("description")?);
    let fits = !name.is_empty()
        && name.len() <= 64
        && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !fits {
        return Err(format!("{name:?} is not a skill name. Use lowercase letters, digits and hyphens"));
    }
    Ok(Skill { name, description, path })
}

/// Skills installed here, whether or not they are on.
pub fn find_skills(home: &Path) -> Vec<Skill> {
    skills_in(&home.join("skills"))
}

/// Skills in the owner's catalogs. None of them is installed by being there.
pub fn catalog(config: &Config) -> Vec<Skill> {
    config.local.catalogs.iter().flat_map(|folder| skills_in(folder)).collect()
}

/// One skill from a catalog that seems to fit what was just asked. Never one
/// that is installed, was removed, or was dismissed. Runs here, after the
/// answer, and tells no model about it.
pub fn suggestion(config: &Config, question: &str) -> Option<Skill> {
    if config.local.catalogs.is_empty() || !config.feature("skills") {
        return None;
    }
    let words = |text: &str| -> std::collections::BTreeSet<String> {
        let long = text.split(|c: char| !c.is_alphanumeric()).filter(|w| w.chars().count() > 3);
        long.map(|w| w.to_lowercase().trim_end_matches('s').to_string()).collect()
    };
    let asked = words(question);
    let known = |s: &Skill| {
        config.local.dismissed.contains(&s.name)
            || config.local.skills.contains_key(&s.name)
            || config.home.join("skills").join(&s.name).exists()
    };
    let shared = |s: &Skill| words(&format!("{} {}", s.name, s.description)).intersection(&asked).count();
    catalog(config).into_iter().filter(|s| !known(s) && shared(s) >= 2).max_by_key(shared)
}

fn skills_in(folder: &Path) -> Vec<Skill> {
    let mut found: Vec<Skill> =
        std::fs::read_dir(folder).into_iter().flatten().flatten().filter_map(|e| read_skill(&e.path()).ok()).collect();
    found.sort_by(|a, b| a.name.cmp(&b.name));
    found
}

fn active(desk: &Desk) -> Vec<Skill> {
    let on = desk.config.local.skills.iter().filter(|(_, on)| **on);
    on.filter_map(|(name, _)| read_skill(&desk.config.home.join("skills").join(name)).ok()).collect()
}

impl Part for Skills {
    fn name(&self) -> &str {
        "skills"
    }
    fn about(&self) -> &str {
        "follows written procedures you add and switch on"
    }
    fn for_shared_rooms(&self) -> bool {
        true
    }
    fn offer(&self, desk: &Desk, _question: &str) -> Option<String> {
        let skills = active(desk);
        if skills.is_empty() {
            return None;
        }
        let lines: Vec<String> = skills.iter().map(|s| format!("- {}: {}", s.name, s.description)).collect();
        Some(format!("Procedures you can open with use_skill when one fits:\n{}", lines.join("\n")))
    }
    fn tools(&self, desk: &Arc<Desk>) -> Vec<Arc<dyn Tool>> {
        let names: Vec<String> = active(desk).into_iter().map(|s| s.name).collect();
        if names.is_empty() {
            return vec![];
        }
        let open = spec("use_skill", "Open a procedure and follow it.", &[("name", json!({ "enum": names }))]);
        vec![desk_tool(desk, open, Effect::Read, |desk, a| async move {
            let folder = desk.config.home.join("skills").join(text(&a, "name"));
            let skill = read_skill(&folder).map_err(ToolError::Failed)?;
            let body = std::fs::read_to_string(&skill.path).map_err(|e| ToolError::Failed(e.to_string()))?;
            let body = body.splitn(3, "---").nth(2).unwrap_or("").trim().to_string();
            if body.len() > 40_000 {
                return Err(ToolError::Failed("the procedure is longer than 40000 characters".into()));
            }
            Ok(Output::data(json!({ "skill": skill.name })).view(body))
        })]
    }
}
