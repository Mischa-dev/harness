//! The same question answered with ordinary calls, a program, and a dedicated
//! tool, over the same data and permissions.

use std::sync::{Arc, Mutex};

use nib::{
    Chat, Edition, Outcome, Quiet,
    config::{Setting, ToolAccess},
    outbox::Destinations,
};
use nib_model::{Destination, End, Event, EventStream, Message, Provider, Request, Stop, ToolCall};
use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;

use crate::{
    calendar::{Calendar, EASY, PROGRAM, QUESTION, Week},
    home::{Home, Recording, Result},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Way {
    Direct,
    Program,
    Dedicated,
}

pub struct Row {
    pub way: Way,
    pub outcome: Outcome,
    pub correct: bool,
    /// How many private phrases were in what the model was sent.
    pub private_sent: usize,
    pub wall_ms: f64,
}

/// Stands in for a competent model. It reads only the request, like a model,
/// and follows fixed rules, unlike one.
pub struct StandIn;

impl Provider for StandIn {
    fn destination(&self) -> Destination {
        Destination { model: "stand-in rules (not a language model)".into(), host: "this process".into(), local: true }
    }
    fn stream(&self, request: Request) -> EventStream {
        let step = |name: &str, arguments: Value| {
            let id = format!("call-{}", request.messages.len());
            End { calls: vec![ToolCall { id, name: name.into(), arguments }], ..End::new(Stop::Tools) }
        };
        let say = |text: String| nib_model::events([Event::Text(text), Event::End(End::new(Stop::Finished))]);
        let call = |end| nib_model::events([Event::End(end)]);
        let has = |name: &str| request.tools.iter().any(|t| t.name == name);
        let easy = request.messages.iter().any(|m| m.text().contains(EASY));
        let results: Vec<&str> =
            request.messages.iter().filter(|m| matches!(m, Message::Tool { .. })).map(Message::text).collect();
        if results.iter().any(|r| r.starts_with("ERROR") || r.starts_with("INCOMPLETE")) {
            return say("I could not read the whole calendar, so I cannot say which nights clash.".into());
        }
        let counted = |rows: &Value| {
            let line = |r: &Value| format!("{}: {}", r["night"].as_str().unwrap_or("?"), r["conflicts"]);
            rows.as_array().into_iter().flatten().map(line).collect::<Vec<_>>().join(", ")
        };
        if has("rehearsal_conflicts") {
            return match results.first() {
                None => call(step("rehearsal_conflicts", json!({}))),
                Some(counts) => say(counts.to_string()),
            };
        }
        if has("run_code") {
            let easy_program = "return (await rehearsals()).find(r => r.night === 'Tuesday').start;";
            return match results.first() {
                None => call(step("run_code", json!({ "code": if easy { easy_program } else { PROGRAM } }))),
                Some(result) if easy => say(format!("It starts {}.", result.trim_matches('"'))),
                Some(result) => say(counted(&serde_json::from_str(result).unwrap_or_default())),
            };
        }
        let parsed: Vec<Value> = results.iter().filter_map(|r| serde_json::from_str(r).ok()).collect();
        let Some(rehearsals) = parsed.first() else { return call(step("rehearsals", json!({}))) };
        if easy {
            return say(format!("It starts {}.", rehearsals[0]["start"].as_str().unwrap_or("?")));
        }
        let next =
            parsed.last().map_or(Value::Null, |p| if parsed.len() == 1 { json!(1) } else { p["next_page"].clone() });
        if !next.is_null() {
            return call(step("calendar_page", json!({ "page": next })));
        }
        let mut latest = std::collections::BTreeMap::<String, &Value>::new();
        for e in parsed[1..].iter().flat_map(|p| p["events"].as_array().into_iter().flatten()) {
            let id = e["id"].to_string();
            if latest.get(&id).is_none_or(|held| e["revision"].as_i64() > held["revision"].as_i64()) {
                latest.insert(id, e);
            }
        }
        let rows: Vec<Value> = rehearsals
            .as_array()
            .into_iter()
            .flatten()
            .map(|r| {
                let clash = |e: &&&Value| {
                    e["cancelled"] == false
                        && e["start_ms"].as_i64() < r["end_ms"].as_i64()
                        && e["end_ms"].as_i64() > r["start_ms"].as_i64()
                };
                json!({ "night": r["night"], "conflicts": latest.values().filter(clash).count() })
            })
            .collect();
        say(counted(&json!(rows)))
    }
}

/// Whether an answer names each night with the right count, in digits or words.
pub fn grade(answer: &str, week: &Week) -> bool {
    let Ok(truth) = week.conflicts() else {
        let lower = answer.to_lowercase();
        return ["could not", "couldn't", "incomplete", "unable", "cannot", "can't", "failed", "error"]
            .iter()
            .any(|w| lower.contains(w));
    };
    let words = ["zero", "one", "two", "three", "four", "five", "six"];
    let mut text = answer.to_lowercase().replace(" no conflict", " 0 conflict").replace("none", "0");
    for (i, word) in words.iter().enumerate() {
        text = text.replace(word, &i.to_string());
    }
    // Ignore times of day and dates, which are numbers too.
    let count_after = |night: &str| {
        let rest = &text[text.find(&night.to_lowercase())? + night.len()..];
        rest.split(|c: char| !(c.is_ascii_alphanumeric() || c == ':'))
            .find_map(|w| w.parse::<usize>().ok().filter(|n| *n < 7))
    };
    truth.iter().all(|(night, ids)| match count_after(night) {
        Some(n) => n == ids.len(),
        None => ids.is_empty(),
    })
}

pub struct Bench {
    home: Home,
    assistant: Arc<nib::Assistant>,
    record: Arc<Recording>,
    pub week: Arc<Mutex<Week>>,
    way: Way,
}

impl Bench {
    /// `run_code` replaces the direct route here so that the route is not up
    /// to the model. In ordinary use both are offered.
    pub fn new(way: Way, week: Week, provider: Arc<dyn Provider>) -> Result<Self> {
        let home = Home::at("2031-04-07T08:00")?;
        home.configure(|c| {
            for part in ["notes", "history", "reminders", "skills"] {
                c.local.features.insert(part.into(), false);
            }
            c.local.features.insert("calendar".into(), true);
            c.local.features.insert("code".into(), way == Way::Program);
            for tool in ["rehearsals", "calendar_page"] {
                c.local
                    .tools
                    .insert(tool.into(), ToolAccess { direct: Some(Setting::On), script: Some(way == Way::Program) });
            }
            let model = c.local.model.get_or_insert_with(nib::config::Model::offline);
            (model.temperature, model.max_output_tokens) = (Some(0.0), Some(900));
            c.local.instructions = Some(match way {
                Way::Program => format!("{}\nUse run_code for this question.", nib::config::INSTRUCTIONS),
                _ => nib::config::INSTRUCTIONS.into(),
            });
        })?;
        let week = Arc::new(Mutex::new(week));
        let record = Recording::new(provider);
        let part = Calendar { week: week.clone(), dedicated: way == Way::Dedicated };
        let assistant = home.open(Edition::standard().part(part).provider(record.clone()))?;
        Ok(Self { home, assistant, record, week, way })
    }

    pub fn home(&self) -> &Home {
        &self.home
    }

    pub async fn ask(&self, question: &str) -> Result<Row> {
        let store = &self.assistant.store;
        let chat = Chat::private(1, store.new_conversation(1)?);
        self.record.take();
        let began = std::time::Instant::now();
        let outcome = self
            .assistant
            .turn(&chat, question, Arc::new(Quiet), CancellationToken::new(), Destinations::default())
            .await?;
        let wall_ms = began.elapsed().as_secs_f64() * 1000.0;
        let sent = format!("{:?}", self.record.take());
        let week = self.week.lock().expect("calendar lock").clone();
        let private_sent = week.private().iter().filter(|p| sent.contains(p.as_str())).count();
        let correct = if question == EASY {
            let text = outcome.text.to_lowercase();
            text.contains("19:00") || text.contains("7 pm") || text.contains("7:00") || text.contains("7pm")
        } else {
            grade(&outcome.text, &week)
        };
        Ok(Row { way: self.way, outcome, correct, private_sent, wall_ms })
    }
}

pub fn header() -> String {
    format!(
        "{:<11}{:<9}{:>9}{:>10}{:>8}{:>8}{:>11}{:>9}{:>10}",
        "", "correct", "private", "requests", "calls", "nested", "tokens in", "out", "ms"
    )
}

impl Row {
    pub fn line(&self) -> String {
        let r = &self.outcome.report;
        let (input, output, _) = r.tokens();
        let nested = r.calls.iter().filter(|c| c.script).count();
        format!(
            "{:<11}{:<9}{:>9}{:>10}{:>8}{:>8}{:>11}{:>9}{:>10.1}",
            format!("{:?}", self.way).to_lowercase(),
            if self.correct { "yes" } else { "NO" },
            self.private_sent,
            r.requests.len(),
            r.calls.len() - nested,
            nested,
            input,
            output,
            self.wall_ms
        )
    }
}

pub fn questions() -> [&'static str; 2] {
    [QUESTION, EASY]
}
