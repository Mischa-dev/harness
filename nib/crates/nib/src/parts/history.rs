use std::sync::Arc;

use nib_turn::{Effect, Kind, Output, Tool, ToolError};
use serde_json::json;

use super::{desk_tool, spec, text};
use crate::part::{Desk, Part};

/// Looking things up in earlier conversations.
pub struct History;

impl Part for History {
    fn name(&self) -> &str {
        "history"
    }
    fn about(&self) -> &str {
        "can look through your earlier conversations here"
    }
    fn for_shared_rooms(&self) -> bool {
        true
    }
    fn tools(&self, desk: &Arc<Desk>) -> Vec<Arc<dyn Tool>> {
        let recall = spec(
            "recall",
            "Search earlier conversations and notes. Use it when the person refers to something you cannot see.",
            &[
                ("words", json!({ "type": "string", "description": "a few likely words" })),
                ("?limit", json!({ "type": "integer", "minimum": 1, "maximum": 20 })),
            ],
        );
        vec![desk_tool(desk, recall, Effect::Read, |desk, a| async move {
            let limit = a["limit"].as_u64().unwrap_or(8) as usize;
            let mut found = desk
                .store
                .search(desk.space, text(&a, "words"), desk.message, limit)
                .map_err(|e| ToolError::Failed(e.to_string()))?;
            found.retain(|p| p.kind != Kind::Note || desk.config.feature("notes"));
            let lines: Vec<String> = found
                .iter()
                .map(|p| {
                    let mut short = p.clone();
                    if short.text.chars().count() > 400 {
                        short.text = short.text.chars().take(400).chain("…".chars()).collect();
                    }
                    let who = match p.kind {
                        Kind::Note => "note",
                        Kind::Said => "person",
                        Kind::Replied => "you",
                    };
                    format!("{who} {}", short.line())
                })
                .collect();
            let view = if lines.is_empty() { "Nothing matches.".into() } else { lines.join("\n") };
            Ok(Output::data(json!(found)).view(view))
        })]
    }
}
