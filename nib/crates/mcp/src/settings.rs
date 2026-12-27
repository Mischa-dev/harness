//! What the owner wrote in `local.toml`, and what it would start.

use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};

use nib::{
    Config,
    store::{Result, say},
};
use nib_turn::Effect;
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::text;

/// The only variables a server gets from our environment. The rest it sees
/// are the ones its entry names.
pub(crate) const INHERITED: [&str; 3] = ["PATH", "HOME", "LANG"];

/// One entry under `[extra.mcp.servers]`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Server {
    /// A full path, or a name to find in `PATH`.
    pub command: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub args: Vec<String>,
    /// Variable to the name of the secret that fills it.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub env: BTreeMap<String, String>,
    /// The fingerprint of what the owner reviewed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trusted: Option<String>,
    /// Chosen tools, by the server's own names.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub tools: BTreeMap<String, Choice>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Choice {
    /// Used after the server's name in place of the tool's own name.
    #[serde(default, rename = "as", skip_serializing_if = "Option::is_none")]
    pub local: Option<String>,
    #[serde(default)]
    pub effect: Reach,
    /// The hash of the description and schemas the owner reviewed.
    pub schema: String,
}

/// What the owner believes a tool does. The server's own claim is never used.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Reach {
    Read,
    #[default]
    Act,
}

impl From<Reach> for Effect {
    fn from(reach: Reach) -> Self {
        match reach {
            Reach::Read => Effect::Read,
            Reach::Act => Effect::Act,
        }
    }
}

impl Server {
    /// Whether both entries start the same thing.
    pub(crate) fn starts_like(&self, other: &Self) -> bool {
        (&self.command, &self.args, &self.env, &self.trusted)
            == (&other.command, &other.args, &other.env, &other.trusted)
    }
}

fn entries(config: &Config) -> Option<&toml::Table> {
    config.local.extra.get("mcp")?.get("servers")?.as_table()
}

/// Every configured server, usable or not.
pub fn names(config: &Config) -> Vec<String> {
    entries(config).into_iter().flat_map(|t| t.keys().cloned()).collect()
}

pub fn server(config: &Config, name: &str) -> Result<Server> {
    check_name(name)?;
    let Some(entry) = entries(config).and_then(|t| t.get(name)) else {
        return say(format!("there is no MCP server called {name} in local.toml"));
    };
    let bad = |e: toml::de::Error| format!("the MCP server {name} in local.toml has a mistake.\n{e}");
    Ok(entry.clone().try_into().map_err(bad)?)
}

/// Add or replace an entry in memory. Save it with `config.save_local()`.
pub fn put(config: &mut Config, name: &str, server: &Server) -> Result<()> {
    check_name(name)?;
    let entry = toml::Table::try_from(server).map_err(|e| e.to_string())?;
    let mut table = &mut config.local.extra;
    for key in ["mcp", "servers"] {
        let next = table.entry(key).or_insert_with(|| toml::Table::new().into());
        table = next.as_table_mut().ok_or_else(|| format!("extra.{key} in local.toml is not a table"))?;
    }
    table.insert(name.into(), entry.into());
    Ok(())
}

/// Forget an entry and its review. Save it with `config.save_local()`.
pub fn remove(config: &mut Config, name: &str) -> Result<()> {
    check_name(name)?;
    let servers = config.local.extra.get_mut("mcp").and_then(|m| m.get_mut("servers")).and_then(|s| s.as_table_mut());
    if servers.and_then(|s| s.remove(name)).is_none() {
        return say(format!("there is no MCP server called {name} in local.toml"));
    }
    match std::fs::remove_file(review_file(config, name)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => say(format!("the old review is still there: {e}")),
        _ => Ok(()),
    }
}

/// The name becomes part of a file name.
fn check_name(name: &str) -> Result<()> {
    let fits = (1..=32).contains(&name.len()) && name.chars().all(|c| c.is_ascii_alphanumeric() || "_-".contains(c));
    if fits { Ok(()) } else { say(format!("{name:?} cannot name a server. Use up to 32 letters, digits, - and _")) }
}

/// Servers also start in this folder, so what they load never depends on
/// where nib was started.
pub(crate) fn folder(config: &Config) -> PathBuf {
    config.home.join("mcp")
}
pub(crate) fn review_file(config: &Config, name: &str) -> PathBuf {
    folder(config).join(format!("{name}.json"))
}

/// The program an entry starts, and a fingerprint of everything we can check.
pub(crate) struct Program {
    pub path: PathBuf,
    pub fingerprint: String,
}

/// Reads the whole program file, so keep it off the async threads.
pub(crate) fn program(server: &Server) -> Result<Program> {
    let path = find(&server.command)?;
    let file = if path.is_file() {
        let mut hasher = <sha2::Sha256 as sha2::Digest>::new();
        std::fs::File::open(&path)
            .and_then(|mut f| std::io::copy(&mut f, &mut text::Hashing(&mut hasher)))
            .map_err(|e| format!("cannot read {}: {e}", path.display()))?;
        Some(text::hex(hasher))
    } else {
        None
    };
    let parts = json!([server.command, path.to_string_lossy(), server.args, server.env, file]);
    Ok(Program { fingerprint: text::hash(&parts), path })
}

fn find(command: &str) -> Result<PathBuf> {
    let given = Path::new(command);
    if given.is_absolute() {
        return if given.exists() { Ok(given.into()) } else { say(format!("{command} does not exist")) };
    }
    if given.components().count() != 1 {
        return say(format!("{command:?} depends on the current folder. Use a full path"));
    }
    let folders = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&folders)
        .filter(|folder| folder.is_absolute())
        .map(|folder| folder.join(command))
        .find(|path| runs(path))
        .ok_or_else(|| format!("{command} is not in PATH").into())
}

fn runs(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    path.is_file()
}

/// What starting a server means, for the owner to read before they agree.
pub fn describe_launch(config: &Config, name: &str) -> Result<String> {
    let server = server(config, name)?;
    let path = find(&server.command)?;
    let mut lines = vec![format!("This starts {}", text::clean(&path.display().to_string()))];
    if !server.args.is_empty() {
        lines.push(format!("with the arguments {}", json!(server.args)));
    }
    lines.push(
        "It runs as you. It can read, change, delete and send anything you can, and start other programs. \
         nib cannot limit that. If a tool is called read-only, that is a claim nobody enforces."
            .into(),
    );
    lines.push(format!("From your environment it gets only {}.", INHERITED.join(", ")));
    for (variable, secret) in &server.env {
        lines.push(format!("It also gets your secret {secret} as {variable}."));
    }
    lines.push(
        "nib will notice if this program file, its arguments or its variable names change. It does not check \
         scripts, packages or other files the program loads."
            .into(),
    );
    Ok(lines.join("\n"))
}
