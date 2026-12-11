//! The taste tools: how the agent learns what its owner wants. It records
//! each pitch it puts in front of them (`pitch_record`), records their answer
//! with their reason (`pitch_verdict`), and looks back at similar pitches
//! before it pitches again (`taste_recall`). The evening turn turns the day's
//! answers into lines in `USER.md`.
//!
//! What a pitch earns shows as a level per project and route. It's advice:
//! these tools change no wall, so recording a verdict can't widen what the
//! agent may do without asking.

use std::sync::Arc;

use async_trait::async_trait;
use harness_providers::ToolSpec;
use harness_store::{NewPitch, Pitch, Route, TasteBook, TrackRecord, Verdict};
use serde_json::{Value, json};
use time::UtcOffset;
use time::macros::format_description;

use crate::tool::{Effect, Tool, ToolContext, ToolError, ToolOutput};

const MAX_PROJECT_CHARS: usize = 80;
const MAX_TITLE_CHARS: usize = 120;
const MAX_SUMMARY_CHARS: usize = 1_500;
const MAX_REASON_CHARS: usize = 1_000;
const MAX_LINK_CHARS: usize = 500;
/// Most pitches `taste_recall` shows.
pub const MAX_RECALL: usize = 20;
const DEFAULT_RECALL: usize = 10;

/// The taste store, shared by the tools, the state view and the evening.
pub struct Taste {
    pub book: Arc<TasteBook>,
    pub offset: UtcOffset,
}

pub fn tools(taste: Arc<Taste>) -> Vec<Box<dyn Tool>> {
    vec![
        Box::new(PitchRecord(taste.clone())),
        Box::new(PitchVerdict(taste.clone())),
        Box::new(TasteRecall(taste)),
    ]
}

/// One line for a pitch and where it stands: `#4 [game · idea] Dark mode
/// (no)`. Only the agent's own words, so it can go in the state view.
pub fn describe(pitch: &Pitch) -> String {
    let answer = match pitch.verdict() {
        None => "awaiting an answer".to_string(),
        Some(v) => v.verdict.as_str().to_string(),
    };
    format!(
        "#{} [{} · {}] {} ({answer})",
        pitch.id,
        pitch.project,
        pitch.route.as_str(),
        pitch.title
    )
}

/// One line for a project and route's record.
pub fn describe_record(record: &TrackRecord) -> String {
    let mut counts = vec![format!("{} yes", record.yes)];
    for (n, word) in [
        (record.maybe, "maybe"),
        (record.no, "no"),
        (record.reverted, "reverted"),
    ] {
        if n > 0 {
            counts.push(format!("{n} {word}"));
        }
    }
    format!(
        "{} · {}: {}; earned level {}",
        record.project,
        record.route.as_str(),
        counts.join(", "),
        record.standing.level
    )
}

/// A pitch in full, with the owner's answers, for recall and the evening.
pub fn detail(pitch: &Pitch, offset: UtcOffset) -> String {
    let day = format_description!("[year]-[month]-[day]");
    let date = |at: time::OffsetDateTime| at.to_offset(offset).format(day).unwrap_or_default();
    let mut text = format!(
        "{}, pitched {}\n  {}",
        describe(pitch),
        date(pitch.pitched_at),
        pitch.summary
    );
    if let Some(link) = &pitch.link {
        text.push_str(&format!("\n  {link}"));
    }
    for answer in &pitch.verdicts {
        text.push_str(&format!(
            "\n  {} {}",
            date(answer.at),
            answer.verdict.as_str()
        ));
        if let Some(reason) = &answer.reason {
            text.push_str(&format!(": \"{reason}\""));
        }
    }
    text
}

/// Text collapsed to one line, within `max` characters.
fn line(args: &Value, key: &str, max: usize) -> Result<Option<String>, ToolError> {
    let Some(value) = args.get(key) else {
        return Ok(None);
    };
    let text = value
        .as_str()
        .ok_or_else(|| ToolError::InvalidArguments(format!("{key} must be text")))?
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if text.chars().count() > max {
        return Err(ToolError::InvalidArguments(format!(
            "{key} is longer than {max} characters"
        )));
    }
    Ok((!text.is_empty()).then_some(text))
}

fn required(args: &Value, key: &str, max: usize) -> Result<String, ToolError> {
    line(args, key, max)?.ok_or_else(|| ToolError::InvalidArguments(format!("{key} is empty")))
}

fn failed(e: harness_store::StoreError) -> ToolError {
    ToolError::Failed(format!("the taste store failed: {e}"))
}

struct PitchRecord(Arc<Taste>);

impl PitchRecord {
    fn pitch(args: &Value) -> Result<NewPitch, ToolError> {
        let route = args
            .get("route")
            .and_then(Value::as_str)
            .unwrap_or_default();
        Ok(NewPitch {
            project: required(args, "project", MAX_PROJECT_CHARS)?,
            route: Route::parse(route).ok_or_else(|| {
                ToolError::InvalidArguments(
                    "route must be fix, review, feature, brief or idea".into(),
                )
            })?,
            title: required(args, "title", MAX_TITLE_CHARS)?,
            summary: required(args, "summary", MAX_SUMMARY_CHARS)?,
            link: line(args, "link", MAX_LINK_CHARS)?,
        })
    }
}

#[async_trait]
impl Tool for PitchRecord {
    fn spec(&self) -> ToolSpec {
        ToolSpec {
            name: "pitch_record".into(),
            description: "Record something you've put in front of your owner to judge: a fix, a \
                          PR for review findings, a feature, a brief, or a raw idea. Record every \
                          one, so their answers can teach you their taste. Returns its number \
                          for pitch_verdict."
                .into(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "project": {"type": "string", "description": "The project it's for, by its short name."},
                    "route": {
                        "type": "string",
                        "enum": ["fix", "review", "feature", "brief", "idea"],
                        "description": "fix: a bug fix you verified. review: review findings nobody handled. feature: a feature already discussed. brief: an idea researched into options. idea: a raw idea.",
                    },
                    "title": {"type": "string", "description": "One line, in your words."},
                    "summary": {"type": "string", "description": "What it is and why it matters, in a few sentences."},
                    "link": {"type": "string", "description": "Where it is: the PR, thread, page or task."},
                },
                "required": ["project", "route", "title", "summary"],
                "additionalProperties": false,
            }),
        }
    }

    fn effects(&self, args: &Value) -> Result<Vec<Effect>, ToolError> {
        Self::pitch(args)?;
        Ok(vec![Effect::Action {
            name: "taste".into(),
        }])
    }

    async fn run(&self, args: &Value, ctx: &ToolContext<'_>) -> Result<ToolOutput, ToolError> {
        let pitch = self
            .0
            .book
            .record_pitch(&Self::pitch(args)?, ctx.clock.now())
            .map_err(failed)?;
        Ok(ToolOutput::text(format!(
            "Recorded pitch {}. When you learn what your owner thinks of it, record that with \
             pitch_verdict.",
            describe(&pitch)
        )))
    }
}

struct PitchVerdict(Arc<Taste>);

struct Answer {
    pitch: i64,
    verdict: Verdict,
    reason: Option<String>,
    evidence: Option<String>,
}

impl PitchVerdict {
    fn answer(args: &Value) -> Result<Answer, ToolError> {
        let pitch = args
            .get("pitch")
            .and_then(Value::as_i64)
            .filter(|id| *id > 0)
            .ok_or_else(|| ToolError::InvalidArguments("pitch must be a pitch number".into()))?;
        let verdict = args
            .get("verdict")
            .and_then(Value::as_str)
            .unwrap_or_default();
        Ok(Answer {
            pitch,
            verdict: Verdict::parse(verdict).ok_or_else(|| {
                ToolError::InvalidArguments("verdict must be yes, maybe, no or reverted".into())
            })?,
            reason: line(args, "reason", MAX_REASON_CHARS)?,
            evidence: line(args, "evidence", MAX_LINK_CHARS)?,
        })
    }
}

#[async_trait]
impl Tool for PitchVerdict {
    fn spec(&self) -> ToolSpec {
        ToolSpec {
            name: "pitch_verdict".into(),
            description: "Record your owner's answer to one of your pitches: yes (merged, \
                          accepted, \"do it\"), maybe (later, not now), no (closed, declined), or \
                          reverted (something already done was undone or objected to). Only \
                          record what they actually said or did, with their reason in their own \
                          words when they gave one. Never guess an answer."
                .into(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "pitch": {"type": "integer", "description": "The pitch's number."},
                    "verdict": {"type": "string", "enum": ["yes", "maybe", "no", "reverted"]},
                    "reason": {"type": "string", "description": "Their reason, quoted or closely paraphrased."},
                    "evidence": {"type": "string", "description": "Where they said or did it: a message, PR or page link."},
                },
                "required": ["pitch", "verdict"],
                "additionalProperties": false,
            }),
        }
    }

    fn effects(&self, args: &Value) -> Result<Vec<Effect>, ToolError> {
        Self::answer(args)?;
        Ok(vec![Effect::Action {
            name: "taste".into(),
        }])
    }

    async fn run(&self, args: &Value, ctx: &ToolContext<'_>) -> Result<ToolOutput, ToolError> {
        let answer = Self::answer(args)?;
        let book = &self.0.book;
        let Some(pitch) = book
            .record_verdict(
                answer.pitch,
                answer.verdict,
                answer.reason.as_deref(),
                answer.evidence.as_deref(),
                ctx.clock.now(),
            )
            .map_err(failed)?
        else {
            return Err(ToolError::InvalidArguments(format!(
                "there's no pitch #{}",
                answer.pitch
            )));
        };
        let record = book
            .track_record(&pitch.project, pitch.route)
            .map_err(failed)?;
        Ok(ToolOutput::text(format!(
            "Recorded: {}.\nTrack record: {}.\nIf it says something about what your owner \
             wants, carry that into USER.md at your evening turn.",
            describe(&pitch),
            describe_record(&record)
        )))
    }
}

struct TasteRecall(Arc<Taste>);

#[async_trait]
impl Tool for TasteRecall {
    fn spec(&self) -> ToolSpec {
        ToolSpec {
            name: "taste_recall".into(),
            description: "Look up your past pitches most like what you're about to propose, with \
                          what your owner said about each and why. Use it before you pitch \
                          anything speculative: if they turned down something like it, say what's \
                          different now or don't pitch it. With no query, shows the latest answers."
                .into(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "What you're about to pitch, in a few words."},
                    "project": {"type": "string", "description": "Only this project's pitches."},
                    "limit": {"type": "integer", "minimum": 1, "maximum": MAX_RECALL},
                },
                "additionalProperties": false,
            }),
        }
    }

    fn effects(&self, args: &Value) -> Result<Vec<Effect>, ToolError> {
        line(args, "query", MAX_SUMMARY_CHARS)?;
        line(args, "project", MAX_PROJECT_CHARS)?;
        Ok(vec![])
    }

    async fn run(&self, args: &Value, _ctx: &ToolContext<'_>) -> Result<ToolOutput, ToolError> {
        let query = line(args, "query", MAX_SUMMARY_CHARS)?.unwrap_or_default();
        let project = line(args, "project", MAX_PROJECT_CHARS)?;
        let limit = args
            .get("limit")
            .and_then(Value::as_u64)
            .map_or(DEFAULT_RECALL, |n| (n as usize).clamp(1, MAX_RECALL));
        let pitches = self
            .0
            .book
            .recall(&query, project.as_deref(), limit)
            .map_err(failed)?;
        if pitches.is_empty() {
            return Ok(ToolOutput::text(if query.is_empty() {
                "No answered pitches yet.".to_string()
            } else {
                format!("No past pitches like \"{query}\".")
            }));
        }
        let details: Vec<String> = pitches
            .iter()
            .map(|p| format!("- {}", detail(p, self.0.offset)))
            .collect();
        Ok(ToolOutput::text(format!(
            "Past pitches, most alike first:\n{}",
            details.join("\n")
        )))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use harness_core::FakeClock;
    use time::macros::datetime;

    fn taste() -> Arc<Taste> {
        Arc::new(Taste {
            book: Arc::new(TasteBook::open_in_memory().unwrap()),
            offset: UtcOffset::UTC,
        })
    }

    async fn call(tool: &dyn Tool, args: Value) -> Result<String, ToolError> {
        let clock = FakeClock::new(datetime!(2026-01-05 09:00 UTC));
        tool.effects(&args)?;
        tool.run(&args, &ToolContext { clock: &clock })
            .await
            .map(|out| out.content)
    }

    #[tokio::test]
    async fn a_pitch_and_its_answer_come_back_on_recall() {
        let taste = taste();
        let tools = tools(taste.clone());
        let [record, verdict, recall] = &tools[..] else {
            panic!("three tools")
        };
        let out = call(
            record.as_ref(),
            json!({"project": "game", "route": "idea", "title": "Dark\nmode", "summary": "A night palette."}),
        )
        .await
        .unwrap();
        assert!(
            out.contains("#1 [game · idea] Dark mode (awaiting an answer)"),
            "{out}"
        );
        let out = call(
            verdict.as_ref(),
            json!({"pitch": 1, "verdict": "no", "reason": "cosmetic; I want mechanics"}),
        )
        .await
        .unwrap();
        assert!(out.contains("earned level 1, propose only"), "{out}");
        let out = call(recall.as_ref(), json!({"query": "night palette"}))
            .await
            .unwrap();
        assert!(out.contains("no: \"cosmetic; I want mechanics\""), "{out}");
        let out = call(recall.as_ref(), json!({"query": "multiplayer"}))
            .await
            .unwrap();
        assert!(out.starts_with("No past pitches"), "{out}");
    }

    #[tokio::test]
    async fn bad_calls_change_nothing() {
        let taste = taste();
        let tools = tools(taste.clone());
        for (tool, args) in [
            (
                0,
                json!({"project": "game", "route": "epic", "title": "x", "summary": "y"}),
            ),
            (
                0,
                json!({"project": "game", "route": "idea", "title": " ", "summary": "y"}),
            ),
            (
                0,
                json!({"project": "game", "route": "idea", "title": "x".repeat(200), "summary": "y"}),
            ),
            (1, json!({"pitch": 1, "verdict": "yes"})),
            (1, json!({"pitch": 1, "verdict": "love it"})),
            (1, json!({"pitch": -3, "verdict": "yes"})),
        ] {
            assert!(
                matches!(
                    call(tools[tool].as_ref(), args.clone()).await,
                    Err(ToolError::InvalidArguments(_))
                ),
                "{args}"
            );
        }
        assert_eq!(taste.book.awaiting_count().unwrap(), 0);
        assert!(taste.book.track_records().unwrap().is_empty());
    }
}
