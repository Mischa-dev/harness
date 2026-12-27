//! Deciding what the model sees.
//!
//! A [`Context`] is handed permitted material and returns the whole editable
//! model input. It may ignore history, never summarize, or skip the notes. The
//! host checks permissions, provenance and size outside the strategy.

use async_trait::async_trait;
use nib_model::{Message, Request, Response, ToolSpec};
use serde::{Deserialize, Serialize};

/// One piece of saved material, with where it came from.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Passage {
    /// A stable reference such as `n12` for a note or `m340` for a message.
    pub id: String,
    pub kind: Kind,
    /// When it was said or saved, in seconds since 1970.
    pub at: i64,
    /// The local calendar day of `at`, as `2031-04-01`.
    pub day: String,
    pub text: String,
    /// First and last local day it applies to, when it is about certain days.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub days: Option<(String, String)>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Note,
    /// Something the person said.
    Said,
    /// Something the assistant replied.
    Replied,
}

impl Passage {
    /// Whether it applies on a local day. Undated material always may.
    pub fn applies(&self, day: &str) -> bool {
        self.days.as_ref().is_none_or(|(from, to)| from.as_str() <= day && day <= to.as_str())
    }

    pub fn line(&self) -> String {
        let when = match &self.days {
            Some((from, to)) if from == to => format!(", only for {from}"),
            Some((from, to)) => format!(", from {from} to {to}"),
            None => String::new(),
        };
        format!("[{}, {}{when}] {}", self.id, self.day, self.text)
    }
}

/// The owner's local clock when the turn began.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Now {
    pub unix: i64,
    /// `2031-04-03`
    pub day: String,
    /// `17:05`
    pub time: String,
    /// `Thursday`
    pub weekday: String,
    /// `America/New_York`
    pub zone: String,
}

impl Now {
    pub fn line(&self) -> String {
        let zone = if self.zone.is_empty() { "local time" } else { &self.zone };
        format!("[{} {}, {}, {zone}]", self.weekday, self.day, self.time)
    }
}

/// What a strategy has to work with, besides [`Material`].
#[derive(Clone, Debug, Default)]
pub struct Brief {
    pub now: Now,
    /// The owner's instructions, as written.
    pub instructions: String,
    /// Sections other enabled features offer, such as a list of skills.
    pub offers: Vec<String>,
    /// What the person just asked.
    pub question: String,
    /// The tools this run may use.
    pub tools: Vec<ToolSpec>,
    /// The hard ceiling the host will enforce on the result, in bytes.
    pub max_bytes: usize,
}

/// Bounded, permitted access to saved material. Reads return newest first.
/// The host remembers what it handed out and checks it again before sending.
#[async_trait]
pub trait Material: Send + Sync {
    /// Messages of this conversation older than `before`.
    fn messages(&self, before: Option<&str>, limit: usize) -> Result<Vec<Passage>, String>;
    /// The notes that are current.
    fn notes(&self, limit: usize) -> Result<Vec<Passage>, String>;
    /// Notes and past messages that match the words, best first.
    fn search(&self, words: &str, limit: usize) -> Result<Vec<Passage>, String>;
    /// Only notes that match the words, best first.
    fn search_notes(&self, words: &str, limit: usize) -> Result<Vec<Passage>, String> {
        let found = self.search(words, limit)?;
        Ok(found.into_iter().filter(|p| p.kind == Kind::Note).collect())
    }
    /// Text a strategy kept earlier for this conversation. The host deletes it
    /// as soon as anything it was made from is deleted.
    fn derived(&self, key: &str) -> Result<Option<Derived>, String>;
    fn keep_derived(&self, key: &str, derived: &Derived) -> Result<(), String>;
    /// Ask the model on behalf of the strategy. Metered like any other request.
    async fn infer(&self, request: Request) -> Result<Response, String>;
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Derived {
    pub text: String,
    /// Every passage it was made from, oldest first. When the host hands one
    /// back, the first entry stands for all of them and the last is the last.
    pub sources: Vec<String>,
}

/// The complete editable model input, and an account of how it was chosen.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Selection {
    pub system: String,
    pub messages: Vec<Message>,
    /// Passages whose text is in the input, in order.
    pub used: Vec<String>,
    /// Passages it looked at and left out.
    pub omitted: Vec<String>,
}

#[async_trait]
pub trait Context: Send + Sync {
    async fn select(&self, brief: &Brief, material: &dyn Material) -> Result<Selection, String>;
}

/// The default. Recent messages word for word, a running summary of older
/// ones, and as many notes as fit.
#[derive(Clone, Debug)]
pub struct Standard {
    pub notes_bytes: usize,
    pub recent_bytes: usize,
    /// How much unsummarized older text to allow before summarizing again.
    pub slack_bytes: usize,
}

impl Default for Standard {
    fn default() -> Self {
        Self { notes_bytes: 4_000, recent_bytes: 16_000, slack_bytes: 8_000 }
    }
}

const SUMMARY: &str = "summary";

#[async_trait]
impl Context for Standard {
    async fn select(&self, brief: &Brief, material: &dyn Material) -> Result<Selection, String> {
        let mut out = Selection { system: preamble(brief), ..Selection::default() };

        let (notes, left_out) = self.pick_notes(brief, material)?;
        if !notes.is_empty() {
            out.system.push_str("\n\nNotes you were asked to keep, oldest first:");
            for note in &notes {
                out.system.push_str("\n- ");
                out.system.push_str(&note.line());
            }
        }
        out.used.extend(notes.into_iter().map(|n| n.id));
        out.omitted.extend(left_out.into_iter().map(|n| n.id));

        // Recent messages, newest first, until the allowance is spent.
        let (mut recent, mut bytes) = (Vec::<Passage>::new(), 0);
        let (mut older, mut behind) = (Vec::<Passage>::new(), 0);
        let summary = material.derived(SUMMARY)?;
        let covered = summary.as_ref().and_then(|s| s.sources.last().cloned());
        let mut before = None;
        'pages: loop {
            let page = material.messages(before.as_deref(), 50)?;
            let Some(last) = page.last() else { break };
            before = Some(last.id.clone());
            for passage in page {
                if Some(&passage.id) == covered.as_ref() {
                    break 'pages;
                }
                if older.is_empty() && bytes + passage.text.len() <= self.recent_bytes {
                    bytes += passage.text.len();
                    recent.push(passage);
                } else {
                    behind += passage.text.len();
                    older.push(passage);
                }
            }
            // Beyond this, `recall` still finds what was said.
            if behind > MOST {
                break;
            }
        }
        older.reverse();
        let waiting: usize = older.iter().map(|p| p.text.len()).sum();
        let summary = if waiting > self.slack_bytes {
            Some(summarize(material, summary, &older, brief.max_bytes).await?)
        } else {
            // Not worth a request yet, so send the older messages as they are.
            older.reverse();
            recent.append(&mut older);
            summary
        };
        if let Some(summary) = summary {
            out.system.push_str("\n\nSummary of the earlier part of this conversation:\n");
            out.system.push_str(&summary.text);
            out.used.extend(summary.sources);
        }
        recent.reverse();
        for passage in recent {
            out.used.push(passage.id);
            out.messages.push(match passage.kind {
                Kind::Replied => Message::assistant(passage.text),
                _ => Message::user(passage.text),
            });
        }
        out.messages.push(question(brief));
        Ok(out)
    }
}

impl Standard {
    /// Every current note if they fit. Otherwise the ones that match the
    /// question, then the newest.
    fn pick_notes(&self, brief: &Brief, material: &dyn Material) -> Result<(Vec<Passage>, Vec<Passage>), String> {
        let mut notes = material.notes(500)?;
        let total: usize = notes.iter().map(|n| n.line().len()).sum();
        if total > self.notes_bytes {
            let found = material.search_notes(&brief.question, 50)?;
            let best: Vec<String> = found.iter().map(|p| p.id.clone()).collect();
            // A match can be older than all of the notes read above.
            let read: std::collections::BTreeSet<String> = notes.iter().map(|n| n.id.clone()).collect();
            notes.extend(found.into_iter().filter(|p| !read.contains(&p.id)));
            notes.sort_by_key(|n| best.iter().position(|id| *id == n.id).unwrap_or(usize::MAX));
        }
        let (mut kept, mut left_out, mut bytes) = (vec![], vec![], 0);
        for note in notes {
            bytes += note.line().len();
            if bytes <= self.notes_bytes { kept.push(note) } else { left_out.push(note) }
        }
        kept.sort_by_key(|n| n.at);
        Ok((kept, left_out))
    }
}

/// The owner's instructions and what enabled features offer. It has nothing in
/// it that changes from minute to minute, so a provider can reuse its work on
/// everything that comes before the question.
pub fn preamble(brief: &Brief) -> String {
    let mut text = brief.instructions.trim().to_string();
    for offer in &brief.offers {
        if !text.is_empty() {
            text.push_str("\n\n");
        }
        text.push_str(offer);
    }
    text
}

/// What the person asked, with the local time they asked it.
pub fn question(brief: &Brief) -> Message {
    Message::user(format!("{}\n{}", brief.now.line(), brief.question))
}

/// How much to condense in one request.
const PORTION: usize = 60_000;
/// How far back to go for a first summary. It bounds what one question can
/// cost when a very long conversation has no summary.
const MOST: usize = 6 * PORTION;

/// Condense older messages, in portions when there are many, for example after
/// something in them was forgotten. Each portion is kept when it is done, so a
/// limit reached halfway does not start this over.
async fn summarize(
    material: &dyn Material,
    mut earlier: Option<Derived>,
    mut older: &[Passage],
    max_bytes: usize,
) -> Result<Derived, String> {
    let portion = PORTION.min(max_bytes / 2);
    loop {
        let mut bytes = 0;
        let fits = older.iter().take_while(|p| {
            bytes += p.text.len();
            bytes <= portion
        });
        let (now, later) = older.split_at(fits.count().max(1).min(older.len()));
        let derived = condense(material, earlier, now, portion).await?;
        if later.is_empty() {
            return Ok(derived);
        }
        (earlier, older) = (Some(derived), later);
    }
}

async fn condense(
    material: &dyn Material,
    earlier: Option<Derived>,
    older: &[Passage],
    portion: usize,
) -> Result<Derived, String> {
    let mut text = String::new();
    let mut sources = vec![];
    if let Some(earlier) = earlier {
        text = format!("Summary so far:\n{}\n\n", earlier.text);
        sources = earlier.sources;
    }
    for passage in older {
        let who = if passage.kind == Kind::Replied { "Assistant" } else { "Person" };
        let mut end = passage.text.len().min(portion);
        while !passage.text.is_char_boundary(end) {
            end -= 1;
        }
        let cut = if end < passage.text.len() { " [the rest was too long to include]" } else { "" };
        text.push_str(&format!("{who} on {}: {}{cut}\n", passage.day, &passage.text[..end]));
        sources.push(passage.id.clone());
    }
    let request = Request {
        system: "Condense this conversation for the assistant that will continue it. Keep every correction, \
                 promise, restriction, name, date and open question exactly. Drop pleasantries. Write plain \
                 sentences and add nothing."
            .into(),
        messages: vec![Message::user(text)],
        max_output_tokens: Some(700),
        ..Request::default()
    };
    let response = material.infer(request).await?;
    if response.end.stop != nib_model::Stop::Finished || response.text.trim().is_empty() {
        return Err("older messages could not be summarized, so this turn was not sent".into());
    }
    let derived = Derived { text: response.text.trim().to_string(), sources };
    material.keep_derived(SUMMARY, &derived)?;
    Ok(derived)
}
