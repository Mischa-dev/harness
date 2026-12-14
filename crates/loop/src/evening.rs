//! The evening turn: the last wake of a workday, when the agent turns the day
//! into what it keeps (ARCHITECTURE.md, "Workdays"). It writes its journal,
//! learns from the day's answers to its pitches, tidies `MEMORY.md` and
//! `USER.md`, and leaves a handoff note. Then the day ends, and the next wake
//! starts a fresh one from the memory files.
//!
//! The day ends whatever the evening wake does: an evening that fails or
//! runs out of turns is logged, and the agent simply keeps yesterday's
//! memory. Retrying would turn a provider outage into a loop of paid wakes.

use harness_core::WakeReason;
use harness_providers::Message;
use harness_store::{Day, EveningReason, StoreError};
use harness_tools::Taste;
use time::OffsetDateTime;

use crate::day::{DayError, Workday};
use crate::wake::WakeOutcome;

/// The evening's instructions. `{{owner}}` is the owner's name.
pub const EVENING_PROMPT: &str = include_str!("../../../prompts/evening.md");

/// How many unanswered pitches the evening lists.
const AWAITING_SHOWN: usize = 10;

/// Why the day is ending, in words for the agent.
pub fn why(reason: EveningReason) -> &'static str {
    match reason {
        EveningReason::QuietHour => "it's past your owner's quiet hour",
        EveningReason::ContextFull => "today's conversation is full, so it ends early",
    }
}

/// The evening's wake message: the prompt, then what the day's pitches
/// taught, from the taste store.
pub fn message(
    owner: Option<&str>,
    reason: EveningReason,
    day: &Day,
    taste: Option<&Taste>,
) -> Result<String, StoreError> {
    let owner = owner.unwrap_or("your owner");
    let mut text = EVENING_PROMPT.replace("{{owner}}", owner);
    text.push_str(&format!(
        "\n## Today\n\nThe day is ending because {}.\n",
        why(reason)
    ));
    let Some(taste) = taste else {
        return Ok(text);
    };
    let answered = taste.book.answered_since(day.started_at)?;
    text.push_str(&format!(
        "\n### What {owner} said about your pitches today\n\n"
    ));
    if answered.is_empty() {
        text.push_str("No answers today.\n");
    }
    for pitch in &answered {
        text.push_str(&format!(
            "- {}\n",
            harness_tools::taste::detail(pitch, taste.offset)
        ));
    }
    let awaiting = taste.book.awaiting(AWAITING_SHOWN)?;
    if !awaiting.is_empty() {
        text.push_str("\n### Still waiting for an answer\n\n");
        for pitch in &awaiting {
            text.push_str(&format!(
                "- {}\n",
                harness_tools::taste::detail(pitch, taste.offset)
            ));
        }
    }
    let records = taste.book.track_records()?;
    if !records.is_empty() {
        text.push_str("\n### Your track record\n\n");
        for record in &records {
            text.push_str(&format!(
                "- {}\n",
                harness_tools::taste::describe_record(record)
            ));
        }
    }
    Ok(text)
}

/// Runs the evening wake in `day`, then ends the day. The wake's own result
/// comes back for the log and for a breaker it tripped; only a failure to
/// end the day is an error here.
pub async fn run(
    workday: &mut Workday<'_>,
    day: &Day,
    reason: EveningReason,
    message: String,
) -> Result<Result<WakeOutcome, DayError>, StoreError> {
    let wake_reason = WakeReason::Evening {
        why: why(reason).to_string(),
    };
    let result = workday
        .wake(&wake_reason, Message::user_text(message))
        .await;
    end(workday, day, workday.clock.now())?;
    Ok(result)
}

fn end(workday: &Workday<'_>, day: &Day, at: OffsetDateTime) -> Result<(), StoreError> {
    match workday.store.end_day(day.id, at, None) {
        // Something else ended it first; that's the same outcome.
        Ok(()) | Err(StoreError::DayEnded(_)) => Ok(()),
        Err(e) => Err(e),
    }
}
