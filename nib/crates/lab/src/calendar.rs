//! Two fictional local sources and three ways to combine them.
//!
//! The calendar is paged and messy on purpose: repeats, a cancelled revision,
//! events that only touch a rehearsal, and times that cross midnight in UTC.

use std::sync::{Arc, Mutex};

use nib::{
    Desk, Part,
    parts::{desk_tool, spec},
};
use nib_model::ToolSpec;
use nib_turn::{Effect, Output, Tool, ToolError, ToolResult};
use serde_json::{Value, json};

pub const QUESTION: &str = "Which of my rehearsal nights clash with another commitment this week? \
    Tell me the nights and how many conflicts. Keep everyone else's details out of the answer.";
pub const EASY: &str = "When does my Tuesday rehearsal start?";

#[derive(Clone, Debug)]
pub struct Event {
    pub id: String,
    pub revision: i64,
    pub cancelled: bool,
    pub start: i64,
    pub end: i64,
    /// Someone else's business. It must not reach the model.
    pub title: String,
}

#[derive(Clone, Debug)]
pub struct Week {
    pub rehearsals: Vec<(String, i64, i64)>,
    pub pages: Vec<Vec<Event>>,
    /// A page the source fails to return.
    pub broken: Option<usize>,
}

fn ms(text: &str) -> i64 {
    text.parse::<jiff::Zoned>().expect("a fixture time").timestamp().as_millisecond()
}

fn new_york(text: &str) -> i64 {
    ms(&format!("{text}[America/New_York]"))
}

fn event(id: &str, revision: i64, start: i64, end: i64, title: &str) -> Event {
    Event { id: id.into(), revision, cancelled: false, start, end, title: title.into() }
}

impl Week {
    /// The week of Monday 7 April 2031. The right answer is one conflict on
    /// Tuesday and one on Thursday.
    pub fn fixture() -> Self {
        let a = event("A", 1, new_york("2031-04-08T19:15"), new_york("2031-04-08T19:30"), "Dr. Okafor, test results");
        Self {
            rehearsals: vec![
                ("Tuesday".into(), new_york("2031-04-08T19:00"), new_york("2031-04-08T20:00")),
                ("Thursday".into(), new_york("2031-04-10T19:00"), new_york("2031-04-10T20:00")),
            ],
            pages: vec![
                vec![
                    a.clone(),
                    event("B", 1, new_york("2031-04-10T18:00"), new_york("2031-04-10T19:00"), "Coffee with Priyanka"),
                    event(
                        "C",
                        1,
                        new_york("2031-04-10T19:20"),
                        new_york("2031-04-10T19:40"),
                        "Call Lorenzo about the loan",
                    ),
                ],
                vec![
                    a,
                    Event {
                        cancelled: true,
                        ..event(
                            "C",
                            2,
                            new_york("2031-04-10T19:20"),
                            new_york("2031-04-10T19:40"),
                            "Call Lorenzo about the loan",
                        )
                    },
                    event(
                        "D",
                        1,
                        ms("2031-04-11T00:10[UTC]"),
                        ms("2031-04-11T00:40[UTC]"),
                        "Mireille's surprise party",
                    ),
                    event("E", 1, ms("2031-04-10T23:45[UTC]"), ms("2031-04-11T00:15[UTC]"), "Counselling with Tobias"),
                ],
            ],
            broken: None,
        }
    }

    /// The same week buried in entries that touch no rehearsal.
    pub fn busy(extra: usize) -> Self {
        let mut week = Self::fixture();
        let mut rows: Vec<Event> = week.pages.concat();
        for i in 0..extra {
            let day = 7 + i % 5;
            let (hour, minute) = (8 + i % 9, (i * 7) % 50);
            let start = new_york(&format!("2031-04-{day:02}T{hour:02}:{minute:02}"));
            rows.insert(
                (i * 13) % rows.len(),
                event(&format!("x{i}"), 1, start, start + 600_000, &format!("Private errand {i}")),
            );
        }
        week.pages = rows.chunks(50).map(<[Event]>::to_vec).collect();
        week
    }

    pub fn empty() -> Self {
        Self { pages: vec![vec![]], ..Self::fixture() }
    }

    pub fn broken_page(page: usize) -> Self {
        Self { broken: Some(page), ..Self::fixture() }
    }

    /// Every private phrase in the calendar.
    pub fn private(&self) -> Vec<String> {
        let mut all: Vec<String> = self.pages.iter().flatten().map(|e| e.title.clone()).collect();
        all.sort();
        all.dedup();
        all
    }

    fn page(&self, page: usize) -> Result<&Vec<Event>, String> {
        if self.broken == Some(page) {
            return Err(format!("page {page} of the calendar did not load"));
        }
        self.pages.get(page - 1).ok_or_else(|| format!("there is no page {page}"))
    }

    /// Conflicts per night, and the opaque ids that count. The reference
    /// answer, and the body of the dedicated tool.
    pub fn conflicts(&self) -> Result<Vec<(String, Vec<String>)>, String> {
        let mut latest = std::collections::BTreeMap::<&str, &Event>::new();
        for page in 1..=self.pages.len() {
            for e in self.page(page)? {
                let held = latest.entry(&e.id).or_insert(e);
                if e.revision > held.revision {
                    *held = e;
                }
            }
        }
        let clash = |start: i64, end: i64| {
            let hit = |e: &&&Event| !e.cancelled && e.start < end && e.end > start;
            latest.values().filter(hit).map(|e| e.id.clone()).collect::<Vec<_>>()
        };
        Ok(self.rehearsals.iter().map(|(night, start, end)| (night.clone(), clash(*start, *end))).collect())
    }
}

/// The fictional sources as ordinary tools.
pub struct Calendar {
    pub week: Arc<Mutex<Week>>,
    /// Offer the dedicated tool in place of the two general ones.
    pub dedicated: bool,
}

impl Part for Calendar {
    fn name(&self) -> &str {
        "calendar"
    }
    fn about(&self) -> &str {
        "reads an invented calendar and rehearsal list"
    }
    fn tools(&self, desk: &Arc<Desk>) -> Vec<Arc<dyn Tool>> {
        let week = self.week.clone();
        let read = move || week.lock().expect("calendar lock").clone();
        if self.dedicated {
            let about = "How many commitments overlap each rehearsal this week. Only nights and counts.";
            let run = move |_: Arc<Desk>, _: Value| {
                let found = read().conflicts();
                async move {
                    let nights = found.map_err(ToolError::Failed)?;
                    let view =
                        nights.iter().map(|(n, ids)| format!("{n}: {}", ids.len())).collect::<Vec<_>>().join(", ");
                    let rows: Vec<Value> = nights
                        .iter()
                        .map(|(n, ids)| json!({ "night": n, "conflicts": ids.len(), "refs": ids }))
                        .collect();
                    Ok(Output::data(json!(rows)).view(view))
                }
            };
            return vec![desk_tool(desk, spec("rehearsal_conflicts", about, &[]), Effect::Read, run)];
        }
        let list = read.clone();
        let rehearsals = move |_: Arc<Desk>, _: Value| {
            let rows: Vec<Value> = list().rehearsals.iter()
                .map(|(night, start, end)| json!({ "night": night, "start": local(*start), "start_ms": start, "end_ms": end })).collect();
            async move { Ok(Output::data(json!(rows))) }
        };
        let page = move |_: Arc<Desk>, a: Value| {
            let (week, page) = (read(), a["page"].as_u64().unwrap_or(1) as usize);
            async move { page_of(&week, page) }
        };
        vec![
            typed(
                desk_tool(desk, spec("rehearsals", "This week's rehearsals.", &[]), Effect::Read, rehearsals),
                "{ night: string, start: string, start_ms: number, end_ms: number }[]",
            ),
            typed(
                desk_tool(
                    desk,
                    spec(
                        "calendar_page",
                        "One page of this week's calendar, from page 1. An event can appear again with a higher revision, which replaces it.",
                        &[("page", json!({ "type": "integer", "minimum": 1 }))],
                    ),
                    Effect::Read,
                    page,
                ),
                "{ events: { id: string, revision: number, cancelled: boolean, start: string, start_ms: number, end_ms: number, title: string }[], next_page: number | null }",
            ),
        ]
    }
}

/// The host does the calendar work, so a program needs no date library.
fn local(at: i64) -> String {
    let zone = jiff::tz::TimeZone::get("America/New_York").expect("a known zone");
    jiff::Timestamp::from_millisecond(at).expect("a fixture time").to_zoned(zone).strftime("%A %H:%M").to_string()
}

fn page_of(week: &Week, page: usize) -> ToolResult {
    let events: Vec<Value> = week
        .page(page)
        .map_err(ToolError::Failed)?
        .iter()
        .map(|e| {
            json!({ "id": e.id, "revision": e.revision, "cancelled": e.cancelled, "start": local(e.start),
                    "start_ms": e.start, "end_ms": e.end, "title": e.title })
        })
        .collect();
    let next = (page < week.pages.len()).then_some(page + 1);
    Ok(Output::data(json!({ "events": events, "next_page": next })))
}

/// Say what a tool returns, so that generated programs have a type to use.
fn typed(tool: Arc<dyn Tool>, returns: &'static str) -> Arc<dyn Tool> {
    struct Typed(Arc<dyn Tool>, &'static str);
    #[async_trait::async_trait]
    impl Tool for Typed {
        fn spec(&self) -> ToolSpec {
            self.0.spec()
        }
        fn effect(&self) -> Effect {
            self.0.effect()
        }
        fn returns(&self) -> Option<String> {
            Some(self.1.into())
        }
        async fn call(&self, arguments: Value) -> ToolResult {
            self.0.call(arguments).await
        }
    }
    Arc::new(Typed(tool, returns))
}

/// A program a careful author would write for the question. In the scripted
/// comparison it stands in for a model, so it says nothing about whether a
/// model can write it.
pub const PROGRAM: &str = "\
const latest = new Map();
for (let page = 1; page; ) {
  const read = await calendar_page({ page });
  for (const e of read.events) {
    const held = latest.get(e.id);
    if (!held || e.revision > held.revision) latest.set(e.id, e);
  }
  page = read.next_page;
}
const events = [...latest.values()].filter(e => !e.cancelled);
return (await rehearsals()).map(r => ({
  night: r.night,
  conflicts: events.filter(e => e.start_ms < r.end_ms && e.end_ms > r.start_ms).length,
}));";

#[cfg(test)]
mod tests {
    use super::*;

    fn counts(week: &Week) -> Vec<usize> {
        week.conflicts().unwrap().iter().map(|(_, ids)| ids.len()).collect()
    }

    #[test]
    fn the_reference_answer() {
        assert_eq!(
            Week::fixture().conflicts().unwrap(),
            [("Tuesday".into(), vec!["A".to_string()]), ("Thursday".into(), vec!["E".to_string()])]
        );
        assert_eq!(counts(&Week::busy(400)), [1, 1]);
        assert_eq!(counts(&Week::empty()), [0, 0]);
        assert!(Week::broken_page(2).conflicts().is_err());
    }
}
