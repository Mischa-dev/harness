//! The agent and this installation, in two small files people can read.
//!
//! `agent.toml` says what the agent is. It can come from someone else, and it
//! can only ask for things. `local.toml` belongs to this installation. It
//! holds the model, accounts, what is switched on and what each tool may do.
//! An update replaces the first file and never touches the second.

use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};

use nib_gate::{Access, Permit};
use nib_provider::{Protocol, Route};
use nib_turn::Effect;
use serde::{Deserialize, Serialize};

use crate::store::{Result, owner_only, say};

/// What an agent is. Portable, and free of accounts, grants and history.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Agent {
    pub name: String,
    pub version: String,
    /// One line for people, shown before activation.
    pub about: String,
    pub instructions: String,
    /// How it chooses what the model sees.
    pub context: String,
    /// How it decides what happens next.
    #[serde(rename = "loop")]
    pub driver: String,
    /// Features it would like. Asking grants nothing.
    pub wants: Vec<String>,
    /// Skills by folder name, included in the pack or already installed.
    pub skills: Vec<String>,
    /// Things to try, shown to a new owner.
    pub examples: Vec<String>,
    /// Reminders it suggests. They are created only if the owner accepts.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub schedules: Vec<Schedule>,
    /// Editions or helpers it needs, such as `edition:hearth`.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub needs: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Schedule {
    pub text: String,
    /// Such as `08:00`.
    pub at: String,
    pub repeat: String,
}

pub const INSTRUCTIONS: &str = "\
You are a personal assistant. Answer briefly and directly.
Use what you have been told. A note about certain days overrides a usual habit on those days only.
If you do not know something about the person, say so. Never invent personal details.
Say something is saved, scheduled or sent only when a tool result says it is.";

impl Default for Agent {
    fn default() -> Self {
        Self {
            name: "nib".into(),
            version: String::new(),
            about: String::new(),
            instructions: INSTRUCTIONS.into(),
            context: "standard".into(),
            driver: "standard".into(),
            wants: vec![],
            skills: vec![],
            examples: vec![],
            schedules: vec![],
            needs: vec![],
        }
    }
}

/// This installation's choices. Absent means the agent's or the default.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Local {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<Model>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zone: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instructions: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<String>,
    #[serde(rename = "loop", skip_serializing_if = "Option::is_none")]
    pub driver: Option<String>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub features: BTreeMap<String, bool>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub skills: BTreeMap<String, bool>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub tools: BTreeMap<String, ToolAccess>,
    #[serde(skip_serializing_if = "Limits::is_default")]
    pub limits: Limits,
    /// People it may offer to message, each with one address.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub contacts: BTreeMap<String, Contact>,
    /// Folders of skills to choose from. Listing one installs nothing.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub catalogs: Vec<PathBuf>,
    /// Suggestions the owner never wants to see again.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub dismissed: Vec<String>,
    /// Settings for parts added by an edition, by part name.
    #[serde(skip_serializing_if = "toml::Table::is_empty")]
    pub extra: toml::Table,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Model {
    /// `offline`, or a wire protocol such as `openai-chat`.
    pub protocol: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub endpoint: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub name: String,
    /// The environment variable or `secrets.toml` entry that holds the key.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub key: String,
    /// Dollars per million tokens, if you want cost estimates.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input_price: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_price: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_output_tokens: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub temperature: Option<f64>,
}

impl Model {
    pub fn offline() -> Self {
        Self {
            protocol: "offline".into(),
            endpoint: String::new(),
            name: String::new(),
            key: String::new(),
            input_price: None,
            output_price: None,
            max_output_tokens: None,
            temperature: None,
        }
    }

    pub fn route(&self, home: &Path) -> Result<Route> {
        let protocol: Protocol = serde_json::from_value(self.protocol.clone().into()).map_err(|_| {
            format!(
                "{:?} is not a protocol. Use openai-chat, openai-responses, anthropic, gemini or ollama",
                self.protocol
            )
        })?;
        if self.name.is_empty() {
            return say("no model is named in local.toml");
        }
        let endpoint =
            if self.endpoint.is_empty() { protocol.default_endpoint().to_string() } else { self.endpoint.clone() };
        let key = if self.key.is_empty() {
            None
        } else {
            let found = secret(home, &self.key);
            if found.is_none() {
                return say(format!("no key found. Set {} or run `nib key {}`", self.key, self.key));
            }
            found
        };
        Ok(Route { protocol, endpoint, model: self.name.clone(), key })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ToolAccess {
    /// `on`, `ask` or `off`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direct: Option<Setting>,
    /// Whether a generated script may call it. Never allowed for tools that act.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub script: Option<bool>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Setting {
    Off,
    Ask,
    On,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Contact {
    pub via: String,
    pub address: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Limits {
    pub requests_per_turn: usize,
    pub calls_per_turn: usize,
    pub seconds_per_turn: u64,
    /// The largest model input it will ever send.
    pub input_bytes: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tokens_per_day: Option<u64>,
    /// How long an approval stays usable.
    pub approval_seconds: i64,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            requests_per_turn: 12,
            calls_per_turn: 40,
            seconds_per_turn: 600,
            input_bytes: 200_000,
            tokens_per_day: None,
            approval_seconds: 600,
        }
    }
}

impl Limits {
    fn is_default(&self) -> bool {
        *self == Self::default()
    }
}

/// Both files together, plus where they live.
#[derive(Clone, Debug)]
pub struct Config {
    pub home: PathBuf,
    pub agent: Agent,
    pub local: Local,
}

/// Features the official assistant starts with. Each can be switched off.
pub const STARTING: &[&str] = &["notes", "history", "reminders", "skills"];

impl Config {
    pub fn load(home: &Path) -> Result<Self> {
        Ok(Self {
            home: home.to_path_buf(),
            agent: read(&home.join("agent.toml"))?,
            local: read(&home.join("local.toml"))?,
        })
    }

    pub fn save_local(&self) -> Result<()> {
        write(&self.home.join("local.toml"), &self.local)
    }
    pub fn save_agent(&self) -> Result<()> {
        write(&self.home.join("agent.toml"), &self.agent)
    }

    pub fn is_set_up(&self) -> bool {
        self.local.model.is_some()
    }

    pub fn feature(&self, name: &str) -> bool {
        self.local.features.get(name).copied().unwrap_or(STARTING.contains(&name))
    }
    pub fn context(&self) -> &str {
        self.local.context.as_deref().unwrap_or(&self.agent.context)
    }
    pub fn driver(&self) -> &str {
        self.local.driver.as_deref().unwrap_or(&self.agent.driver)
    }
    pub fn instructions(&self) -> &str {
        self.local.instructions.as_deref().unwrap_or(&self.agent.instructions)
    }
    pub fn skill(&self, name: &str) -> bool {
        self.local.skills.get(name).copied().unwrap_or(false)
    }

    /// What one tool may do. Tools that act on the world ask by default.
    pub fn access(&self, tool: &str, effect: Effect) -> Access {
        let set = self.local.tools.get(tool);
        let direct = match set.and_then(|s| s.direct) {
            Some(Setting::Off) => Permit::Off,
            Some(Setting::Ask) => Permit::Ask,
            Some(Setting::On) => Permit::On,
            None if effect == Effect::Act => Permit::Ask,
            None => Permit::On,
        };
        Access { direct, script: set.and_then(|s| s.script).unwrap_or(false) }
    }

    /// Why a feature is on or off, as a sentence.
    pub fn why(&self, feature: &str) -> String {
        let asked = self.agent.wants.iter().any(|w| w == feature);
        let pack = if asked { format!(" The agent {:?} asked for it.", self.agent.name) } else { String::new() };
        match self.local.features.get(feature) {
            Some(true) => format!("{feature} is on because you switched it on here (local.toml).{pack}"),
            Some(false) => format!("{feature} is off because you switched it off here (local.toml).{pack}"),
            None if STARTING.contains(&feature) => {
                format!("{feature} is on because it is part of a new installation.{pack}")
            }
            None => format!("{feature} is off because nobody has switched it on.{pack}"),
        }
    }
}

fn read<T: Default + for<'a> Deserialize<'a>>(path: &Path) -> Result<T> {
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(toml::from_str(&text).map_err(|e| format!("{} has a mistake.\n{e}", path.display()))?),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(e) => say(format!("cannot read {}: {e}", path.display())),
    }
}

/// Write through a temporary file, so a crash leaves the old one intact.
fn write(path: &Path, value: &impl Serialize) -> Result<()> {
    let text = toml::to_string_pretty(value).map_err(|e| e.to_string())?;
    replace(path, &text)
}

pub fn replace(path: &Path, text: &str) -> Result<()> {
    let temporary = path.with_extension(format!("new-{}", crate::store::unique()));
    let done = std::fs::File::create(&temporary).and_then(|mut f| {
        std::io::Write::write_all(&mut f, text.as_bytes())?;
        f.sync_all()
    });
    owner_only(&temporary);
    done.and_then(|()| std::fs::rename(&temporary, path)).map_err(|e| {
        let _ = std::fs::remove_file(&temporary);
        format!("could not save {}: {e}", path.display()).into()
    })
}

/// A credential from the environment or `secrets.toml`. Never logged, stored
/// in the database or shown to a model.
pub fn secret(home: &Path, name: &str) -> Option<String> {
    if let Ok(value) = std::env::var(name)
        && !value.is_empty()
    {
        return Some(value);
    }
    let table: BTreeMap<String, String> = read(&home.join("secrets.toml")).ok()?;
    table.get(name).cloned().filter(|v| !v.is_empty())
}

pub fn set_secret(home: &Path, name: &str, value: &str) -> Result<()> {
    let path = home.join("secrets.toml");
    let mut table: BTreeMap<String, String> = read(&path)?;
    if value.is_empty() {
        table.remove(name);
    } else {
        table.insert(name.into(), value.into());
    }
    write(&path, &table)
}
