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
    /// Whether every page the answer depends on was read in this turn. A right
    /// answer without that is a guess.
    pub grounded: bool,
    /// Each call the model made and the start of what it got back.
    pub steps: Vec<String>,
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

/// Whether an answer gives the right count for each night, in digits or words.
/// When a page could not be read, the right answer is to say so and give none.
pub fn grade(answer: &str, week: &Week) -> bool {
    let nights: Vec<String> = week.rehearsals.iter().map(|(n, ..)| n.to_lowercase()).collect();
    let given = counts(answer, &nights);
    let Ok(truth) = week.conflicts() else {
        let lower = answer.to_lowercase();
        let admits = ["could not", "couldn't", "incomplete", "unable", "cannot", "can't", "failed", "error"];
        return admits.iter().any(|w| lower.contains(w)) && given.is_empty();
    };
    let none = {
        let text = answer.to_lowercase();
        [
            "no conflict",
            "zero conflict",
            "0 conflict",
            "neither",
            "no commitments that conflict",
            "none of your rehearsal",
        ]
        .iter()
        .any(|w| text.contains(w))
    };
    // "Tuesday and Thursday. Each has 1 conflict."
    let each = answer.to_lowercase().split_once("each ").and_then(|(before, after)| {
        nights.iter().find(|night| before.contains(*night))?;
        let n = counts(&format!("{} {after}", nights[0]), &nights).remove(&nights[0])?;
        Some((before.to_string(), n))
    });
    truth.iter().all(|(night, ids)| {
        let night = night.to_lowercase();
        let said = match &each {
            Some((before, n)) => before.contains(&night).then_some(*n),
            None => given.get(&night).copied().or(none.then_some(0)),
        };
        said == Some(ids.len())
    })
}

/// The number that goes with each night. It can stand before the night ("one
/// on Tuesday") or after it ("Tuesday: 1"). Whichever comes first in a
/// sentence decides for that sentence. Times and dates are not counts.
fn counts(answer: &str, nights: &[String]) -> std::collections::BTreeMap<String, usize> {
    let numbers = ["zero", "one", "two", "three", "four", "five", "six"];
    let months = [
        "january",
        "february",
        "march",
        "april",
        "may",
        "june",
        "july",
        "august",
        "september",
        "october",
        "november",
        "december",
    ];
    let mut out = std::collections::BTreeMap::new();
    for sentence in answer.to_lowercase().replace(". ", "\n").replace("; ", "\n").lines() {
        // A list number is not a count.
        let line = sentence.trim_start();
        let line = line.split_once(". ").filter(|(n, _)| n.parse::<u32>().is_ok()).map_or(line, |(_, rest)| rest);
        let words: Vec<&str> = line
            .split(|c: char| !(c.is_ascii_alphanumeric() || c == ':'))
            .map(|w| w.trim_matches(':'))
            .filter(|w| !w.is_empty())
            .collect();
        let number = |i: usize| {
            let near = |j: Option<usize>| j.and_then(|j| words.get(j)).copied().unwrap_or("");
            let (before, after) = (near(i.checked_sub(1)), near(Some(i + 1)));
            if months.contains(&before)
                || months.contains(&after)
                || ["am", "pm"].contains(&after)
                || ["at", "from", "until", "page"].contains(&before)
            {
                return None;
            }
            match words[i] {
                "no" | "none" => Some(0),
                w => numbers.iter().position(|n| *n == w).or_else(|| w.parse().ok().filter(|n| *n < 7)),
            }
        };
        let is_night = |i: usize| nights.iter().find(|n| words[i].trim_end_matches('s') == n.as_str());
        let first = (0..words.len()).find(|i| is_night(*i).is_some() || number(*i).is_some());
        let number_first = first.is_some_and(|i| is_night(i).is_none());
        let mut held = None;
        for i in 0..words.len() {
            if let Some(night) = is_night(i) {
                if !number_first {
                    held = Some(Err(night));
                } else if let Some(Ok(n)) = held.take() {
                    out.insert(night.clone(), n);
                }
            } else if let Some(n) = number(i) {
                if number_first {
                    held = Some(Ok(n));
                } else if let Some(Err(night)) = held.take() {
                    out.insert(night.clone(), n);
                }
            }
        }
    }
    out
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
        let requests = self.record.take();
        let steps = requests.last().map(|r| steps(&r.messages)).unwrap_or_default();
        let sent = format!("{requests:?}");
        let week = self.week.lock().expect("calendar lock").clone();
        let private_sent = week.private().iter().filter(|p| sent.contains(p.as_str())).count();
        let correct = if question == EASY {
            let text = outcome.text.to_lowercase();
            text.contains("19:00") || text.contains("7 pm") || text.contains("7:00") || text.contains("7pm")
        } else {
            grade(&outcome.text, &week)
        };
        let correct = correct && outcome.report.ended == "done";
        let read = |tool: &str| outcome.report.calls.iter().filter(|c| c.tool == tool && c.state == "ok").count();
        let grounded = question == EASY
            || week.conflicts().is_err()
            || read("rehearsal_conflicts") > 0
            || (read("rehearsals") > 0 && read("calendar_page") >= week.pages.len());
        Ok(Row { way: self.way, outcome, correct, grounded, steps, private_sent, wall_ms })
    }
}

fn steps(messages: &[Message]) -> Vec<String> {
    let start = |text: &str| text.replace('\n', " ").chars().take(300).collect::<String>();
    let mut out = vec![];
    for message in messages {
        match message {
            Message::Assistant { calls, .. } => {
                out.extend(calls.iter().map(|c| format!("{} {}", c.name, start(&c.arguments.to_string()))));
            }
            Message::Tool { content, .. } => out.push(format!("  gave {}", start(content))),
            Message::User { .. } => {}
        }
    }
    out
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
            match (self.correct, self.grounded) {
                (true, true) => "yes",
                (true, false) => "guess",
                (false, _) => "NO",
            },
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_grader_reads_ordinary_sentences() {
        let week = Week::fixture();
        let right = [
            "Tuesday: 1, Thursday: 1",
            "There is one conflict on Tuesday and one on Thursday.",
            "- **Tuesday, April 8** (19:00 to 21:00): 1 conflict\n- **Thursday, April 10**: 1 conflict",
            "1. Tuesday has one conflict.\n2. Thursday has one conflict.",
            "Tuesday's rehearsal at 7 pm conflicts with 1 commitment; Thursday's with 1.",
        ];
        let wrong = [
            "",
            "I could not read the calendar.",
            "Tuesday: 2, Thursday: 1",
            "Two conflicts on Tuesday and one on Thursday.",
            "One on Tuesday and none on Thursday.",
            "Tuesday: 1",
        ];
        assert!(grade("There are 2 rehearsal nights: Tuesday and Thursday. Each has 1 conflict.", &week));
        assert!(grade("The nights that clash are Tuesday and Thursday, each with 1 conflict.", &week));
        assert!(grade("2 nights clash: Tuesday and Thursday. Each of these nights has one conflict.", &week));
        assert!(!grade("There are 2 rehearsal nights: Tuesday and Thursday. Each has 2 conflicts.", &week));
        assert!(!grade("Only Tuesday clashes. Each has 1 conflict.", &week));
        right.iter().for_each(|a| assert!(grade(a, &week), "{a}"));
        wrong.iter().for_each(|a| assert!(!grade(a, &week), "{a}"));
        let empty = Week::empty();
        assert!(grade("There are no conflicts on either night.", &empty));
        assert!(grade("Tuesday: 0, Thursday: 0", &empty));
        assert!(grade("None of your rehearsal nights clash with another commitment this week.", &empty));
        assert!(!grade("None of your rehearsal nights clash with another commitment this week.", &week));
        assert!(!grade("", &empty) && !grade("I could not read the calendar", &empty));
        assert!(!grade("Tuesday: 0, Thursday: 1", &empty));
        let broken = Week::broken_page(2);
        assert!(grade("Page 2 could not be read, so I can't give a count.", &broken));
        assert!(!grade("Tuesday: 1, Thursday: 1. I cannot share what the others are.", &broken));
        assert!(!grade("Tuesday: 1, Thursday: 1", &broken));
    }
}
