//! Choose what the model sees with one file you write: `context.js`.
//!
//! The file runs in the Code Mode sandbox for each message. It gets the same
//! permitted passages a compiled strategy gets and returns references to the
//! ones it wants. It cannot invent one, and if it fails nothing is sent.

use std::path::{Path, PathBuf};

use async_trait::async_trait;
use nib::parts::{Helper, ScriptLimits, run_script};
use nib_model::Message;
use nib_turn::{
    Brief, Context, Kind, Material, Output, Passage, Selection, ToolError,
    context::{preamble, question},
};
use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;

pub struct OwnContext {
    home: PathBuf,
}

impl OwnContext {
    pub fn new(home: &Path) -> Self {
        Self { home: home.into() }
    }
}

const FUNCTIONS: [&str; 4] = ["brief", "notes", "messages", "search"];

#[async_trait]
impl Context for OwnContext {
    async fn select(&self, brief: &Brief, material: &dyn Material) -> Result<Selection, String> {
        let path = self.home.join("context.js");
        let script = std::fs::read_to_string(&path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
        let helper = Helper::find(&self.home).ok_or("context.js needs the nib-code helper next to the program")?;
        let limits = ScriptLimits { wall_ms: 2_000, cpu_ms: 500, calls: 20, ..ScriptLimits::default() };
        let offered = std::sync::Mutex::new(Vec::<Passage>::new());
        let answer = |name: String, a: Value| {
            let limit = a["limit"].as_u64().unwrap_or(100).min(500) as usize;
            let found = match name.as_str() {
                "brief" => Ok(json!({ "question": brief.question, "now": brief.now })),
                "notes" => material.notes(limit).map(|p| give(&offered, p)),
                "messages" => material.messages(None, limit).map(|p| give(&offered, p)),
                _ => material.search(a["words"].as_str().unwrap_or(&brief.question), limit).map(|p| give(&offered, p)),
            };
            std::future::ready(found.map(Output::data).map_err(ToolError::Failed))
        };
        let names = FUNCTIONS.map(String::from);
        let done =
            run_script(&helper, &script, &names, brief.now.unix, &limits, CancellationToken::new(), answer).await?;
        if let Some((kind, why)) = done.error {
            return Err(format!("context.js failed ({kind}): {why}"));
        }
        let chosen = done.result["use"].as_array().ok_or("context.js must return { use: [references] }")?;

        let offered = offered.into_inner().map_err(|e| e.to_string())?;
        let mut picked: Vec<&Passage> = vec![];
        for reference in chosen {
            let passage = offered.iter().find(|p| Some(p.id.as_str()) == reference.as_str());
            let passage = passage.ok_or_else(|| format!("context.js chose {reference}, which it was never given"))?;
            if !picked.iter().any(|p| p.id == passage.id) {
                picked.push(passage);
            }
        }
        let mut out = Selection { system: preamble(brief), ..Selection::default() };
        if let Some(extra) = done.result["say"].as_str() {
            out.system += &format!("\n\n{extra}");
        }
        // Messages from this conversation keep their order. The rest are quoted.
        let here: Vec<String> = material.messages(None, 500)?.into_iter().rev().map(|p| p.id).collect();
        let place = |p: &Passage| here.iter().position(|id| *id == p.id);
        let (mut spoken, quoted): (Vec<&Passage>, Vec<&Passage>) =
            picked.iter().copied().partition(|p| place(p).is_some());
        if !quoted.is_empty() {
            out.system += "\n\nSaved earlier:";
            quoted.iter().for_each(|p| out.system += &format!("\n- {}", p.line()));
        }
        spoken.sort_by_key(|p| place(p));
        for p in spoken {
            out.messages.push(match p.kind {
                Kind::Replied => Message::assistant(p.text.clone()),
                _ => Message::user(p.text.clone()),
            });
        }
        out.messages.push(question(brief));
        out.used = picked.iter().map(|p| p.id.clone()).collect();
        out.omitted = offered.iter().filter(|p| !out.used.contains(&p.id)).map(|p| p.id.clone()).collect();
        out.omitted.sort();
        out.omitted.dedup();
        Ok(out)
    }
}

fn give(offered: &std::sync::Mutex<Vec<Passage>>, passages: Vec<Passage>) -> Value {
    let rows = json!(passages);
    offered.lock().unwrap_or_else(std::sync::PoisonError::into_inner).extend(passages);
    rows
}
