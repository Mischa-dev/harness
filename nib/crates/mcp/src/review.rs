//! What a server offers, what the owner agreed to, and whether both still match.

use std::collections::BTreeMap;

use nib::{
    Config,
    config::replace,
    store::{Result, say},
};
use nib_turn::tool::supported;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{
    server::{Connected, connect, fingerprinted},
    settings::{Choice, Reach, Server, names, put, review_file, server},
    text::{Cleaner, clean, clip, hash},
};

const MOST_DESCRIPTION: usize = 2000;
const MOST_SCHEMA: usize = 16 * 1024;

/// One tool as a server listed it. All of it is the server's text.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Listed {
    pub name: String,
    pub description: String,
    pub schema: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<Value>,
    /// Covers the description and both schemas. If the server changes what a
    /// tool is said to do, that needs a new review too.
    pub hash: String,
    /// What the server says about the tool's effects. Nothing relies on it.
    pub claims: Vec<String>,
    /// Why nib cannot offer it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
}

impl Listed {
    pub(crate) fn new(tool: rmcp::model::Tool, cleaner: &Cleaner) -> Self {
        let schema = cleaner.value(Value::Object((*tool.input_schema).clone()));
        let output = tool.output_schema.map(|s| cleaner.value(Value::Object((*s).clone())));
        let description = tool.description.as_deref().or(tool.title.as_deref()).unwrap_or("");
        let description = clip(cleaner.text(description).trim(), MOST_DESCRIPTION);
        let name = clean(&tool.name);

        let notes = tool.annotations.unwrap_or_default();
        let claims = [
            (notes.read_only_hint, "only reads", "changes things"),
            (notes.destructive_hint, "may destroy things", "destroys nothing"),
            (notes.idempotent_hint, "is safe to repeat", "is not safe to repeat"),
            (notes.open_world_hint, "reaches outside systems", "stays on this computer"),
        ];
        let claims =
            claims.into_iter().filter_map(|(hint, yes, no)| hint.map(|h| if h { yes } else { no }.to_string()));

        let size = schema.to_string().len() + output.as_ref().map_or(0, |o| o.to_string().len());
        // nib's own checker is the one that guards every other tool. A full
        // JSON Schema library would add dozens of crates, and nib would still
        // check these arguments its own way first. What it cannot check is
        // refused, never waved through.
        let problem = if name != tool.name || name.trim().is_empty() || name.len() > 128 {
            Some("its name is not usable".into())
        } else if size > MOST_SCHEMA {
            Some(format!("its schemas take {size} bytes, above the limit of {MOST_SCHEMA}"))
        } else if schema["type"] != "object" {
            Some("its arguments are not an object".into())
        } else {
            let output = output.as_ref().map_or(Ok(()), supported).map_err(|e| format!("in its result, {e}"));
            supported(&schema).and(output).err()
        };
        let hash = contract(&description, &schema, output.as_ref());
        Self { name, description, schema, output, hash, claims: claims.collect(), problem }
    }
}

fn contract(description: &str, schema: &Value, output: Option<&Value>) -> String {
    hash(&json!([description, schema, output]))
}

/// What the owner looks at before trusting a server.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Review {
    pub server: String,
    /// Identifies the program, its arguments and its variable names.
    pub fingerprint: String,
    pub tools: Vec<Listed>,
    /// The server has more tools than are listed here.
    pub more: bool,
}

/// Start a server and list what it offers, then stop it. This is the only call
/// that starts a server nobody has trusted. Show the owner [`describe_launch`]
/// and get a clear yes first.
///
/// [`describe_launch`]: crate::describe_launch
pub async fn inspect(config: &Config, name: &str) -> Result<Review> {
    let entry = server(config, name)?;
    let program = fingerprinted(&entry).await?;
    let Connected { service, tools, more, .. } = connect(config, name, &entry, &program).await?;
    let _ = service.cancel().await;
    Ok(Review { server: name.into(), fingerprint: program.fingerprint, tools, more })
}

/// Record that the owner accepts this review. The server may now be started
/// for tools chosen with [`select`]. Save it with `config.save_local()`.
pub fn trust(config: &mut Config, review: &Review) -> Result<()> {
    let mut entry = server(config, &review.server)?;
    let text = serde_json::to_string_pretty(review).map_err(|e| e.to_string())?;
    let file = review_file(config, &review.server);
    std::fs::create_dir_all(file.parent().expect("it is in a folder")).map_err(|e| e.to_string())?;
    replace(&file, &text)?;
    entry.trusted = Some(review.fingerprint.clone());
    put(config, &review.server, &entry)
}

/// The review the owner last accepted. Reads a file and starts nothing.
pub fn reviewed(config: &Config, name: &str) -> Result<Review> {
    let entry = server(config, name)?;
    let review = std::fs::read_to_string(review_file(config, name)).ok();
    let review: Option<Review> = review.and_then(|text| serde_json::from_str(&text).ok());
    match review {
        Some(review) if Some(&review.fingerprint) == entry.trusted.as_ref() => Ok(review),
        _ => say(format!("the MCP server {name} has not been reviewed as it is now. Review it again")),
    }
}

/// Choose one reviewed tool. `local` replaces the tool's own name after the
/// server's. Returns the name nib will use. Save with `config.save_local()`.
pub fn select(config: &mut Config, name: &str, tool: &str, local: Option<&str>, effect: Reach) -> Result<String> {
    let review = reviewed(config, name)?;
    let Some(listed) = review.tools.iter().find(|t| t.name == tool) else {
        return say(format!("the review of {name} has no tool called {tool}"));
    };
    if let Some(problem) = &listed.problem {
        return say(format!("nib cannot offer {tool} from {name}: {problem}"));
    }
    let own = nib_name(name, local.unwrap_or(tool))?;
    if let Some(other) =
        chosen(config).0.iter().find(|c| c.name == own && (c.server.as_str(), &*c.tool.name) != (name, tool))
    {
        return say(format!("{own} is already {} from {}. Choose another name for it", other.tool.name, other.server));
    }
    let mut entry = server(config, name)?;
    let choice = Choice { local: local.map(Into::into), effect, schema: listed.hash.clone() };
    entry.tools.insert(tool.into(), choice);
    put(config, name, &entry)?;
    Ok(own)
}

fn nib_name(server: &str, tool: &str) -> Result<String> {
    let own: String = format!("{server}_{tool}")
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '_' })
        .collect();
    if own.len() > 64 {
        return say(format!("{own} is longer than 64 characters. Give the tool a shorter name"));
    }
    Ok(own)
}

/// A tool nib will offer.
#[derive(Clone, Debug)]
pub struct Chosen {
    pub name: String,
    pub server: String,
    pub tool: Listed,
    pub effect: Reach,
    pub(crate) entry: Server,
}

/// Every chosen tool that is ready to use, and a sentence about each one that
/// is not. Reads files and starts nothing.
pub fn chosen(config: &Config) -> (Vec<Chosen>, Vec<String>) {
    let (mut ready, mut problems): (Vec<Chosen>, _) = (vec![], vec![]);
    for name in names(config) {
        let found = server(config, &name).and_then(|entry| {
            let review = if entry.tools.is_empty() { None } else { Some(reviewed(config, &name)?) };
            Ok((entry, review))
        });
        let (entry, review) = match found {
            Ok((entry, Some(review))) => (entry, review),
            Ok((_, None)) => continue,
            Err(e) => {
                problems.push(e.to_string());
                continue;
            }
        };
        for (tool, choice) in &entry.tools {
            // Hashing again means an edited review file cannot change what the
            // owner agreed to.
            let same = |t: &&Listed| {
                t.name == *tool
                    && t.problem.is_none()
                    && choice.schema == contract(&t.description, &t.schema, t.output.as_ref())
            };
            let Some(listed) = review.tools.iter().find(same) else {
                problems.push(format!("{tool} from {name} is not what you chose any more. Review it again"));
                continue;
            };
            match nib_name(&name, choice.local.as_deref().unwrap_or(tool)) {
                Ok(own) => ready.push(Chosen {
                    name: own,
                    server: name.clone(),
                    tool: listed.clone(),
                    effect: choice.effect,
                    entry: entry.clone(),
                }),
                Err(e) => problems.push(e.to_string()),
            }
        }
    }
    let mut count = BTreeMap::new();
    for one in &ready {
        *count.entry(one.name.clone()).or_insert(0) += 1;
    }
    count.retain(|_, n| *n > 1);
    problems.extend(count.keys().map(|n| format!("{n} is the name of several MCP tools, so none of them is offered")));
    ready.retain(|c| !count.contains_key(&c.name));
    (ready, problems)
}
