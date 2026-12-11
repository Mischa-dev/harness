//! `search_sessions`: the agent's way back into earlier days. Each day starts
//! fresh from the memory files, so anything it didn't write down is only in
//! old transcripts; this finds it by full-text search and shows the matching
//! lines, never a whole day (ARCHITECTURE.md, "Memory").

use std::sync::Arc;

use async_trait::async_trait;
use harness_providers::ToolSpec;
use harness_store::{SessionSearch, search::MAX_HITS};
use serde_json::{Value, json};
use time::UtcOffset;
use time::macros::format_description;

use crate::tool::{Effect, Tool, ToolContext, ToolError, ToolOutput};

/// Hits shown when the agent doesn't say how many.
const DEFAULT_HITS: usize = 8;
/// A query's limit, in characters.
const MAX_QUERY_CHARS: usize = 200;

pub struct SearchSessions {
    pub search: Arc<SessionSearch>,
    /// The owner's offset, so days are named as theirs.
    pub offset: UtcOffset,
}

#[async_trait]
impl Tool for SearchSessions {
    fn spec(&self) -> ToolSpec {
        ToolSpec {
            name: "search_sessions".into(),
            description: "Search everything said and done in your past days: messages, your \
                          tool calls and their results. Use it when you half-remember something \
                          you didn't write down, such as what someone asked last week or why you \
                          dropped an approach. Returns the best-matching lines with their day."
                .into(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "Words to look for. All of them must match if any message has them all; otherwise any.",
                    },
                    "limit": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": MAX_HITS,
                        "description": "How many lines to return; 8 if left out.",
                    },
                },
                "required": ["query"],
                "additionalProperties": false,
            }),
        }
    }

    fn effects(&self, args: &Value) -> Result<Vec<Effect>, ToolError> {
        query(args)?;
        Ok(vec![])
    }

    async fn run(&self, args: &Value, _ctx: &ToolContext<'_>) -> Result<ToolOutput, ToolError> {
        let query = query(args)?;
        let limit = args
            .get("limit")
            .and_then(Value::as_u64)
            .map_or(DEFAULT_HITS, |n| n as usize);
        let hits = self
            .search
            .search(query, None, limit)
            .map_err(|e| ToolError::Failed(format!("the search failed: {e}")))?;
        if hits.is_empty() {
            return Ok(ToolOutput::text(format!(
                "Nothing in your past days matches \"{query}\"."
            )));
        }
        let day = format_description!("[weekday repr:short] [year]-[month]-[day]");
        let lines: Vec<String> = hits
            .iter()
            .map(|hit| {
                let date = hit
                    .day_started_at
                    .to_offset(self.offset)
                    .format(day)
                    .unwrap_or_default();
                let who = if hit.role == "assistant" {
                    "you"
                } else {
                    "to you"
                };
                format!(
                    "- {date}, day {} #{} ({who}): {}",
                    hit.day_id, hit.seq, hit.snippet
                )
            })
            .collect();
        Ok(ToolOutput::text(format!(
            "{} from your past days, best first:\n{}",
            if hits.len() == 1 {
                "1 line".to_string()
            } else {
                format!("{} lines", hits.len())
            },
            lines.join("\n")
        )))
    }
}

fn query(args: &Value) -> Result<&str, ToolError> {
    let query = args
        .get("query")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default();
    if query.is_empty() {
        return Err(ToolError::InvalidArguments("query is empty".into()));
    }
    if query.chars().count() > MAX_QUERY_CHARS {
        return Err(ToolError::InvalidArguments(format!(
            "query is longer than {MAX_QUERY_CHARS} characters"
        )));
    }
    Ok(query)
}
