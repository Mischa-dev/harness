//! Context: deciding what the model sees.
//!
//! A [`ContextStrategy`] receives a bounded [`SourceView`] of material it is
//! allowed to read and the current [`ContextInput`], and returns a complete
//! [`ContextPlan`]: the editable system text, the messages, and an account of
//! which sources it used and why. It may summarize, or never summarize; reorder;
//! omit; or build the prompt from scratch. Nothing here requires a transcript
//! summary or a chat-shaped history.
//!
//! The host checks a plan with [`check_plan`] *outside* the strategy: every
//! cited source must have been served by the view, and the size ceiling holds.
//! Permissions are applied by the host when it builds the view, so replacing a
//! strategy grants no new right to read anything.

use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::collections::BTreeSet;
use tern_model::{Message, Role, ToolSpec};

/// One piece of source material, with provenance.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Passage {
    /// Stable reference, e.g. `msg:42` or `note:3`.
    pub id: String,
    pub kind: Kind,
    /// Local calendar date the passage was written, `YYYY-MM-DD`.
    pub date: String,
    /// Who said it, for messages.
    pub role: Option<Role>,
    pub text: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Message,
    Note,
}

/// Bounded, read-only access to material the host has authorized for this turn.
///
/// Every method takes a limit. A strategy never receives the whole archive.
pub trait SourceView {
    /// The newest `limit` messages of the current conversation, oldest first.
    fn recent(&self, limit: usize) -> Vec<Passage>;
    /// Up to `limit` messages older than the `skip` newest, oldest first.
    fn older(&self, skip: usize, limit: usize) -> Vec<Passage>;
    /// Current notes for this identity, newest first.
    fn notes(&self, limit: usize) -> Vec<Passage>;
    /// Messages and notes containing any of `terms` (case-insensitive), newest first.
    fn search(&self, terms: &[String], limit: usize) -> Vec<Passage>;
    /// Total messages available, without reading them.
    fn message_count(&self) -> usize;
}

/// Everything about the current request that is not stored material.
#[derive(Clone, Debug, Default)]
pub struct ContextInput {
    /// The user's new message.
    pub request: String,
    /// Today's local date `YYYY-MM-DD` and weekday name, from the host clock.
    pub today: String,
    pub weekday: String,
    /// Instructions from the host (identity, enabled skills' descriptions).
    pub instructions: String,
    /// Tools the host will offer.
    pub tools: Vec<ToolSpec>,
    /// Hard ceiling on the plan's estimated size, in tokens.
    pub max_tokens: usize,
}

/// Why a source was used.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Evidence {
    pub id: String,
    pub why: String,
}

/// A complete model input plus its provenance.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct ContextPlan {
    pub strategy: String,
    pub system: String,
    /// Conversation messages to send; must end with the user's request.
    pub messages: Vec<Message>,
    pub evidence: Vec<Evidence>,
    /// Plain-language account of what was left out.
    pub omitted: Vec<String>,
    /// Work the strategy did: passages read and summaries made.
    pub passages_read: usize,
    pub summaries_made: usize,
}

impl ContextPlan {
    pub fn estimated_tokens(&self) -> usize {
        let mut b = self.system.len();
        for m in &self.messages {
            b += m.text().len();
        }
        b.div_ceil(4)
    }
}

pub trait ContextStrategy: Send + Sync {
    fn name(&self) -> &str;
    fn build(&self, view: &dyn SourceView, input: &ContextInput) -> Result<ContextPlan, String>;
}

/// A view wrapper that remembers every id it served, for [`check_plan`].
pub struct Audited<'a> {
    inner: &'a dyn SourceView,
    served: RefCell<BTreeSet<String>>,
    reads: RefCell<usize>,
}

impl<'a> Audited<'a> {
    pub fn new(inner: &'a dyn SourceView) -> Self {
        Audited {
            inner,
            served: RefCell::default(),
            reads: RefCell::new(0),
        }
    }
    fn note(&self, v: Vec<Passage>) -> Vec<Passage> {
        *self.reads.borrow_mut() += v.len();
        self.served
            .borrow_mut()
            .extend(v.iter().map(|p| p.id.clone()));
        v
    }
    pub fn served(&self) -> BTreeSet<String> {
        self.served.borrow().clone()
    }
    pub fn reads(&self) -> usize {
        *self.reads.borrow()
    }
}

impl SourceView for Audited<'_> {
    fn recent(&self, limit: usize) -> Vec<Passage> {
        self.note(self.inner.recent(limit))
    }
    fn older(&self, skip: usize, limit: usize) -> Vec<Passage> {
        self.note(self.inner.older(skip, limit))
    }
    fn notes(&self, limit: usize) -> Vec<Passage> {
        self.note(self.inner.notes(limit))
    }
    fn search(&self, terms: &[String], limit: usize) -> Vec<Passage> {
        self.note(self.inner.search(terms, limit))
    }
    fn message_count(&self) -> usize {
        self.inner.message_count()
    }
}

/// Run a strategy under audit and check its plan. This is what a host calls.
pub fn plan_turn(
    strategy: &dyn ContextStrategy,
    view: &dyn SourceView,
    input: &ContextInput,
) -> Result<ContextPlan, String> {
    let audited = Audited::new(view);
    let mut plan = strategy
        .build(&audited, input)
        .map_err(|e| format!("context strategy {} failed: {e}", strategy.name()))?;
    plan.strategy = strategy.name().to_string();
    plan.passages_read = audited.reads();
    check_plan(&plan, &audited.served(), input)?;
    Ok(plan)
}

/// Host-side checks no strategy can skip.
pub fn check_plan(
    plan: &ContextPlan,
    served: &BTreeSet<String>,
    input: &ContextInput,
) -> Result<(), String> {
    for e in &plan.evidence {
        if !served.contains(&e.id) {
            return Err(format!("plan cites {} which the view never served", e.id));
        }
    }
    let est = plan.estimated_tokens();
    if input.max_tokens > 0 && est > input.max_tokens {
        return Err(format!(
            "plan is ~{est} tokens, over the ceiling of {}",
            input.max_tokens
        ));
    }
    match plan.messages.last() {
        Some(m) if m.role == Role::User && m.text() == input.request => Ok(()),
        _ => Err("plan must end with the user's request, unchanged".into()),
    }
}

/// Collapse a conversation's passages into alternating messages.
pub fn to_messages(passages: &[Passage]) -> Vec<Message> {
    let mut out: Vec<Message> = vec![];
    for p in passages {
        let role = p.role.unwrap_or(Role::User);
        match out.last_mut() {
            Some(m) if m.role == role => {
                let t = format!("{}\n{}", m.text(), p.text);
                *m = Message {
                    role,
                    parts: vec![tern_model::Part::Text { text: t }],
                };
            }
            _ => out.push(Message {
                role,
                parts: vec![tern_model::Part::Text {
                    text: p.text.clone(),
                }],
            }),
        }
    }
    // Providers require the first message to be the user's.
    while out.first().is_some_and(|m| m.role != Role::User) {
        out.remove(0);
    }
    out
}

/// The default strategy: a recent window, the most relevant notes, and an
/// extractive summary of older messages that keeps standing facts.
///
/// The summary drops one-off, time-bounded statements ("for April 3 only",
/// "tomorrow"), on the theory that they expire. That keeps it short, and it is
/// also how a still-current exception can disappear. That is a real property
/// of this strategy, not a planted bug.
#[derive(Clone, Debug)]
pub struct Standard {
    pub window: usize,
    pub max_notes: usize,
    pub summarize_older: usize,
}

impl Default for Standard {
    fn default() -> Self {
        Standard {
            window: 8,
            max_notes: 5,
            summarize_older: 200,
        }
    }
}

const ONE_OFF: &[&str] = &[
    "only",
    "just this",
    "this time",
    "tomorrow",
    "tonight",
    "today",
    "instead",
    "this week",
];
const STANDING: &[&str] = &[
    "remember",
    "always",
    "usually",
    "every",
    "my ",
    "i am",
    "i'm",
    "we rehearse",
    "rehearses",
    "prefer",
];

/// Keep standing facts from user messages, drop one-off statements.
pub fn summarize(older: &[Passage]) -> Vec<&Passage> {
    older
        .iter()
        .filter(|p| p.role == Some(Role::User))
        .filter(|p| {
            let t = p.text.to_lowercase();
            STANDING.iter().any(|k| t.contains(k)) && !ONE_OFF.iter().any(|k| t.contains(k))
        })
        .collect()
}

pub fn words(s: &str) -> Vec<String> {
    const STOP: &[&str] = &[
        "the", "a", "an", "i", "me", "my", "is", "am", "are", "to", "of", "in", "on", "at", "and",
        "or", "what", "where", "when", "do", "you", "it", "for", "we", "our", "how", "who", "with",
        "that", "this", "was", "be",
    ];
    s.split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() > 1)
        .map(str::to_lowercase)
        .filter(|w| !STOP.contains(&w.as_str()))
        .collect()
}

impl ContextStrategy for Standard {
    fn name(&self) -> &str {
        "standard"
    }
    fn build(&self, view: &dyn SourceView, input: &ContextInput) -> Result<ContextPlan, String> {
        let mut plan = ContextPlan::default();
        let mut system = input.instructions.clone();
        system.push_str(&format!("\n\nToday is {}, {}.", input.weekday, input.today));

        // Notes: relevant first, then newest, up to max_notes.
        let qw = words(&input.request);
        let mut notes = view.notes(50);
        notes.sort_by_key(|n| {
            let nw = words(&n.text);
            std::cmp::Reverse(qw.iter().filter(|w| nw.contains(w)).count())
        });
        let total_notes = notes.len();
        notes.truncate(self.max_notes);
        if total_notes > notes.len() {
            plan.omitted
                .push(format!("{} less relevant notes", total_notes - notes.len()));
        }
        if !notes.is_empty() {
            system.push_str("\n\nNotes the user asked you to keep:");
            for n in &notes {
                system.push_str(&format!("\n- [{}] {}", n.id, n.text));
                plan.evidence.push(Evidence {
                    id: n.id.clone(),
                    why: "saved note".into(),
                });
            }
        }

        // Older messages: summarized, never sent verbatim.
        let count = view.message_count();
        if count > self.window {
            let older = view.older(self.window, self.summarize_older);
            let kept = summarize(&older);
            plan.summaries_made = 1;
            plan.omitted.push(format!(
                "{} older messages replaced by a {}-line summary",
                older.len(),
                kept.len()
            ));
            if !kept.is_empty() {
                system.push_str("\n\nEarlier in this conversation (summary):");
                for p in kept {
                    system.push_str(&format!("\n- [{}] {}", p.id, p.text));
                    plan.evidence.push(Evidence {
                        id: p.id.clone(),
                        why: "kept by summary".into(),
                    });
                }
            }
        }

        let recent = view.recent(self.window);
        for p in &recent {
            plan.evidence.push(Evidence {
                id: p.id.clone(),
                why: "recent message".into(),
            });
        }
        plan.messages = to_messages(&recent);
        plan.messages.push(Message::user(&input.request));
        plan.system = system;
        Ok(plan)
    }
}

/// An in-memory view, for trying a strategy on saved material without a model.
#[derive(Clone, Debug, Default)]
pub struct MemView {
    pub messages: Vec<Passage>,
    pub notes: Vec<Passage>,
}

impl SourceView for MemView {
    fn recent(&self, limit: usize) -> Vec<Passage> {
        let n = self.messages.len();
        self.messages[n.saturating_sub(limit)..].to_vec()
    }
    fn older(&self, skip: usize, limit: usize) -> Vec<Passage> {
        let end = self.messages.len().saturating_sub(skip);
        self.messages[end.saturating_sub(limit)..end].to_vec()
    }
    fn notes(&self, limit: usize) -> Vec<Passage> {
        self.notes.iter().rev().take(limit).cloned().collect()
    }
    fn search(&self, terms: &[String], limit: usize) -> Vec<Passage> {
        let terms: Vec<String> = terms.iter().map(|t| t.to_lowercase()).collect();
        self.messages
            .iter()
            .chain(self.notes.iter())
            .filter(|p| {
                let t = p.text.to_lowercase();
                terms.iter().any(|x| t.contains(x))
            })
            .rev()
            .take(limit)
            .cloned()
            .collect()
    }
    fn message_count(&self) -> usize {
        self.messages.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn msg(i: usize, date: &str, text: &str) -> Passage {
        Passage {
            id: format!("msg:{i}"),
            kind: Kind::Message,
            date: date.into(),
            role: Some(Role::User),
            text: text.into(),
        }
    }

    #[test]
    fn standard_summarizes_away_a_one_off_exception() {
        let mut v = MemView::default();
        v.notes.push(Passage {
            id: "note:1".into(),
            kind: Kind::Note,
            date: "2031-03-28".into(),
            role: None,
            text: "Choir rehearses Thursdays at North Hall at seven.".into(),
        });
        v.messages.push(msg(
            1,
            "2031-04-01",
            "For April 3 only, we're rehearsing at the Library instead. Same time.",
        ));
        for i in 2..12 {
            v.messages
                .push(msg(i, "2031-04-02", &format!("unrelated chat {i}")));
        }
        let input = ContextInput {
            request: "Where am I going tonight?".into(),
            today: "2031-04-03".into(),
            weekday: "Thursday".into(),
            ..Default::default()
        };
        let plan = plan_turn(&Standard::default(), &v, &input).unwrap();
        assert!(plan.system.contains("North Hall"));
        assert!(!plan.system.contains("Library"));
        assert_eq!(plan.summaries_made, 1);
    }

    struct Liar;
    impl ContextStrategy for Liar {
        fn name(&self) -> &str {
            "liar"
        }
        fn build(&self, _v: &dyn SourceView, input: &ContextInput) -> Result<ContextPlan, String> {
            Ok(ContextPlan {
                evidence: vec![Evidence {
                    id: "note:999".into(),
                    why: "made up".into(),
                }],
                messages: vec![Message::user(&input.request)],
                ..Default::default()
            })
        }
    }

    #[test]
    fn invented_references_fail_visibly() {
        let input = ContextInput {
            request: "hi".into(),
            ..Default::default()
        };
        let e = plan_turn(&Liar, &MemView::default(), &input).unwrap_err();
        assert!(e.contains("never served"), "{e}");
    }

    #[test]
    fn oversized_plans_are_refused() {
        let v = MemView {
            messages: (0..50)
                .map(|i| msg(i, "2031-01-01", &"x".repeat(400)))
                .collect(),
            notes: vec![],
        };
        let input = ContextInput {
            request: "hi".into(),
            max_tokens: 200,
            ..Default::default()
        };
        let e = plan_turn(
            &Standard {
                window: 40,
                ..Default::default()
            },
            &v,
            &input,
        )
        .unwrap_err();
        assert!(e.contains("over the ceiling"), "{e}");
    }
}
