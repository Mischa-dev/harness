//! Agent Skills (SKILL.md). Only selected skills are read; their descriptions
//! enter the instructions and the body loads on demand with `skill_read`.
//! Catalog, installed, selected and included-in-this-request are separate facts:
//! `tern skills` shows all four.

use std::path::Path;

#[derive(Clone, Debug)]
pub struct Skill {
    pub name: String,
    pub description: String,
    pub has_executables: bool,
}

/// Parse the YAML-ish front matter of a SKILL.md (name, description).
pub fn parse(text: &str) -> Option<(String, String)> {
    let rest = text.strip_prefix("---")?;
    let end = rest.find("\n---")?;
    let (mut name, mut desc) = (None, None);
    for l in rest[..end].lines() {
        if let Some(v) = l.strip_prefix("name:") {
            name = Some(v.trim().trim_matches('"').to_string());
        }
        if let Some(v) = l.strip_prefix("description:") {
            desc = Some(v.trim().trim_matches('"').to_string());
        }
    }
    Some((name?, desc.unwrap_or_default()))
}

fn load(home: &Path, dir: &str) -> Option<Skill> {
    let d = home.join("skills").join(dir);
    let text = std::fs::read_to_string(d.join("SKILL.md")).ok()?;
    let (name, description) = parse(&text)?;
    let has_executables = std::fs::read_dir(&d)
        .ok()?
        .flatten()
        .any(|e| e.file_name() != "SKILL.md");
    Some(Skill {
        name,
        description,
        has_executables,
    })
}

/// Selected skills only. Unselected skills cost nothing: not even a directory read.
pub fn selected(home: &Path, names: &[String]) -> Vec<Skill> {
    names.iter().filter_map(|n| load(home, n)).collect()
}

/// Everything installed (only when the owner asks).
pub fn installed(home: &Path) -> Vec<(String, Option<Skill>)> {
    let mut v: Vec<_> = std::fs::read_dir(home.join("skills"))
        .map(|r| {
            r.flatten()
                .filter(|e| e.path().is_dir())
                .map(|e| e.file_name().to_string_lossy().to_string())
                .collect()
        })
        .unwrap_or_default();
    v.sort();
    v.into_iter()
        .map(|n| {
            let s = load(home, &n);
            (n, s)
        })
        .collect()
}

pub fn body(home: &Path, name: &str) -> Result<serde_json::Value, String> {
    if name.contains('/') || name.contains("..") {
        return Err("bad skill name".into());
    }
    let text = std::fs::read_to_string(home.join("skills").join(name).join("SKILL.md"))
        .map_err(|e| e.to_string())?;
    let body = text
        .split("\n---")
        .nth(1)
        .map(|b| b.trim_start_matches(['\n', '-']).to_string())
        .unwrap_or(text);
    Ok(serde_json::Value::String(body.trim().to_string()))
}
