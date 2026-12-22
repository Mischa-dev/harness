//! A model stand-in that needs no account and no network.
//!
//! It is a set of rules, not a language model, and says so. It sees only the
//! request, exactly as a real provider would. That makes it useful for trying
//! the product, for tests, and for showing what a context strategy supplied.

use std::time::Duration;

use nib_model::{Destination, End, Event, EventStream, Message, Provider, Request, Stop, ToolCall, Usage};
use nib_turn::Passage;
use serde_json::{Value, json};

use crate::when;

pub struct Offline;

impl Provider for Offline {
    fn destination(&self) -> Destination {
        Destination { model: "offline rules (not a language model)".into(), host: "this process".into(), local: true }
    }

    fn stream(&self, request: Request) -> EventStream {
        let input = request.estimated_tokens();
        let text = match decide(&request) {
            Move::Call(name, arguments) => {
                let call = ToolCall { id: format!("offline-{}", request.messages.len()), name: name.into(), arguments };
                let usage = Some(Usage { input, output: 12, cached: 0 });
                return nib_model::events([Event::End(End { calls: vec![call], usage, ..End::new(Stop::Tools) })]);
            }
            Move::Count(n) => return count(n),
            Move::Say(text) => text,
        };
        let usage = Some(Usage { input, output: text.len().div_ceil(4) as u64, cached: 0 });
        let mut events: Vec<Event> = text.split_inclusive(' ').map(|w| Event::Text(w.to_string())).collect();
        events.push(Event::End(End { usage, ..End::new(Stop::Finished) }));
        nib_model::events(events)
    }
}

enum Move {
    Say(String),
    Call(&'static str, Value),
    /// A slow answer, so there is something to stop.
    Count(u32),
}

fn count(n: u32) -> EventStream {
    let (send, receive) = tokio::sync::mpsc::channel(4);
    // Dropping the stream closes the channel, which ends the task.
    tokio::spawn(async move {
        for i in 1..=n {
            if send.send(Event::Text(format!("{i} "))).await.is_err() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(120)).await;
        }
        let _ = send.send(Event::End(End::new(Stop::Finished))).await;
    });
    struct Channel(tokio::sync::mpsc::Receiver<Event>);
    impl nib_model::Stream for Channel {
        type Item = Event;
        fn poll_next(
            mut self: std::pin::Pin<&mut Self>,
            cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<Option<Event>> {
            self.0.poll_recv(cx)
        }
    }
    Box::pin(Channel(receive))
}

fn decide(request: &Request) -> Move {
    let has = |name: &str| request.tools.iter().any(|t| t.name == name);
    let Some(last) = request.messages.last() else { return Move::Say(String::new()) };
    if let Message::Tool { .. } = last {
        let results: Vec<&str> = request
            .messages
            .iter()
            .rev()
            .take_while(|m| matches!(m, Message::Tool { .. }))
            .map(Message::text)
            .collect();
        return Move::Say(results.into_iter().rev().collect::<Vec<_>>().join("\n"));
    }
    let (now, said) = clock(last.text());
    let lower = said.to_lowercase();
    let day = now.as_ref().and_then(|n| when::day_in(said, n.date())).map(|d| d.to_string());
    let any = |words: &[&str]| words.iter().any(|w| contains(&lower, w));

    if let Some(rest) = lower.strip_prefix("count to ") {
        let n = rest.trim_matches(|c: char| !c.is_ascii_digit()).parse().unwrap_or(20);
        return Move::Count(u32::min(n, 500));
    }
    if has("remind") && (lower.starts_with("remind me") || lower.starts_with("every ")) {
        let Some(now) = now else { return Move::Say("I need to know the time for that.".into()) };
        return match when::moment_in(said, &now) {
            None => Move::Say("When should I remind you? Say something like \"tomorrow at 9\".".into()),
            Some(at) => {
                let mut arguments = json!({ "text": subject(said), "at": at.strftime("%Y-%m-%dT%H:%M").to_string() });
                if any(&["every day", "daily"]) {
                    arguments["repeat"] = "daily".into();
                } else if any(&["every weekday", "weekdays"]) {
                    arguments["repeat"] = "weekdays".into();
                } else if any(&["every week", "weekly"]) || (any(&["every"]) && day.is_some()) {
                    arguments["repeat"] = "weekly".into();
                }
                Move::Call("remind", arguments)
            }
        };
    }
    if has("reminders") && any(&["reminders", "my promises"]) {
        return Move::Call("reminders", json!({}));
    }
    if has("send")
        && let Some(rest) =
            ["tell ", "send ", "message "].iter().find_map(|p| lower.starts_with(p).then(|| &said[p.len()..]))
        && let Some((name, body)) = rest.split_once([' ', ':'])
    {
        let body = body.trim().trim_start_matches("that ");
        return Move::Call("send", json!({ "to": name.trim_matches(':').to_lowercase(), "text": body }));
    }
    if has("forget")
        && lower.starts_with("forget")
        && let Some(id) = lower.split_whitespace().find(|w| crate::store::split_ref(w).is_some())
    {
        return Move::Call("forget", json!({ "note": id }));
    }

    let question = said.ends_with('?')
        || ["where", "when", "what", "who", "which", "how", "do ", "did", "is ", "are ", "am "]
            .iter()
            .any(|w| lower.starts_with(w));
    let notes = notes(&request.system);
    if has("remember") && !question {
        if any(&["thinking of", "thinking about", "might", "maybe", "considering"]) {
            return Move::Say("That sounds undecided, so I have not saved anything.".into());
        }
        let text = said.strip_prefix("Remember").or(said.strip_prefix("remember"));
        let text = text.map(|t| t.trim_start_matches([',', ':', ' ']).trim_start_matches("that ").trim());
        if any(&["permanently", "for good", "from now on"])
            && let Some(old) = best(&notes, said, None)
        {
            return Move::Call("remember", json!({ "text": said, "replaces": old.id }));
        }
        if let Some(day) = &day
            && any(&["only", "just", "instead", "except", "this week"])
        {
            return Move::Call("remember", json!({ "text": text.unwrap_or(said), "from": day, "until": day }));
        }
        if let Some(text) = text {
            return Move::Call("remember", json!({ "text": text }));
        }
    }
    if matches!(lower.trim_matches(['!', '.']), "hi" | "hello" | "hey" | "good morning" | "good evening") {
        return Move::Say(
            "Hello. I am running on offline rules, so I can keep notes, set reminders and look things up.".into(),
        );
    }
    if question {
        return Move::Say(answer(&notes, request, said, day.as_deref(), now.map(|n| n.date().to_string())));
    }
    Move::Say("I am running on offline rules, not a language model. Try \"Remember that …\", \"Remind me tomorrow at 9 to …\", a question about your notes, or choose a model with `nib setup`.".into())
}

fn answer(notes: &[Passage], request: &Request, said: &str, day: Option<&str>, today: Option<String>) -> String {
    // Earlier messages in this conversation are evidence too.
    let mut evidence = notes.to_vec();
    for message in request.messages.iter().rev().skip(1) {
        if let Message::User { text } = message
            && !text.trim().ends_with('?')
        {
            let day = String::new();
            evidence.push(Passage {
                id: String::new(),
                kind: nib_turn::Kind::Said,
                at: 0,
                day,
                text: text.clone(),
                days: None,
            });
        }
    }
    let Some(found) = best(&evidence, said, day) else {
        return "I have nothing saved about that.".into();
    };
    let source =
        if found.id.is_empty() { "you said so earlier here".into() } else { format!("{}, {}", found.id, found.day) };
    let mut text = found.text.clone();
    if day.zip(today.as_deref()).is_some_and(|(asked, today)| asked < today) {
        text = format!("The plan for {} was: {text} I cannot tell whether it happened.", day.unwrap_or(""));
    }
    text = format!("{text} ({source})");
    // The exception answers the question. The habit still stands.
    if found.days.is_some() {
        let usual: Vec<Passage> = notes.iter().filter(|n| n.days.is_none()).cloned().collect();
        if let Some(usual) = best(&usual, &format!("{said} {}", found.text), day) {
            text.push_str(&format!(" Usually: {} ({})", usual.text, usual.id));
        }
    }
    text
}

/// The passage that best fits some words and a day.
fn best<'a>(passages: &'a [Passage], words: &str, day: Option<&str>) -> Option<&'a Passage> {
    let wanted = stems(words);
    let weekday =
        day.and_then(|d| d.parse::<jiff::civil::Date>().ok()).map(|d| d.strftime("%A").to_string().to_lowercase());
    let score = |p: &&Passage| -> Option<usize> {
        if day.is_some_and(|d| !p.applies(d)) {
            return None;
        }
        let have = stems(&p.text);
        let overlap = wanted.iter().filter(|w| have.contains(w)).count();
        if !wanted.is_empty() && overlap == 0 {
            return None;
        }
        let dated = day.is_some() && p.days.is_some();
        let habit = weekday.as_ref().is_some_and(|w| p.text.to_lowercase().contains(w.as_str()));
        let total = overlap * 2 + if dated { 3 } else { 0 } + if habit { 2 } else { 0 };
        (total > 0).then_some(total)
    };
    passages
        .iter()
        .filter_map(|p| score(&p).map(|s| (s, p)))
        .max_by_key(|(s, p)| (*s, p.at, p.id.clone()))
        .map(|(_, p)| p)
}

/// Distinctive words, cut so that "rehearses" and "rehearsal" agree.
fn stems(text: &str) -> Vec<String> {
    const VAGUE: &[&str] = &[
        "where",
        "when",
        "what",
        "who",
        "which",
        "how",
        "going",
        "tonight",
        "today",
        "tomorrow",
        "yesterday",
        "meet",
        "met",
        "remember",
        "only",
        "just",
        "instead",
        "same",
        "time",
        "usual",
        "place",
        "monday",
        "tuesday",
        "wednesday",
        "thursday",
        "friday",
        "saturday",
        "sunday",
        "january",
        "february",
        "march",
        "april",
        "june",
        "july",
        "august",
        "september",
        "october",
        "november",
        "december",
        "next",
        "last",
        "week",
        "this",
        "that",
        "with",
        "from",
        "have",
        "there",
        "were",
        "does",
        "will",
        "should",
        "about",
        "permanently",
        "moved",
        "your",
        "know",
    ];
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() > 3 && !w.chars().any(|c| c.is_ascii_digit()))
        .filter(|w| !VAGUE.contains(w) && !VAGUE.contains(&w.trim_end_matches('s')))
        .map(|w| w.chars().take(6).collect())
        .collect()
}

fn contains(text: &str, phrase: &str) -> bool {
    text.match_indices(phrase).any(|(i, _)| {
        let edge = |c: Option<char>| c.is_none_or(|c| !c.is_alphanumeric());
        edge(text[..i].chars().next_back()) && edge(text[i + phrase.len()..].chars().next())
    })
}

/// What a reminder is about, without the words that say when.
fn subject(said: &str) -> String {
    let lower = said.to_lowercase();
    for joint in [" to ", " about ", " that "] {
        if let Some(i) = lower.find(joint) {
            let rest = said[i + joint.len()..].trim().trim_end_matches('.');
            let cut = [" tomorrow", " today", " tonight", " at ", " in ", " on ", " every "]
                .iter()
                .filter_map(|w| rest.to_lowercase().find(w))
                .filter(|i| {
                    when::time_in(&rest[*i..]).is_some()
                        || rest[*i..].contains("in ")
                        || rest[*i..].contains("tomorrow")
                })
                .min();
            return cut.map_or(rest, |i| &rest[..i]).to_string();
        }
    }
    said.to_string()
}

/// The time line strategies put before a question, as `Now::line` writes it.
fn clock(text: &str) -> (Option<jiff::Zoned>, &str) {
    let read = || {
        let (line, rest) = text.strip_prefix('[')?.split_once("]\n")?;
        let parts: Vec<&str> = line.split([' ', ',']).filter(|p| !p.is_empty()).collect();
        let [_, day, time, zone @ ..] = &parts[..] else { return None };
        // Only the reading on the clock matters much here, so a computer that
        // does not know its zone, or any zones, can go without.
        let read: jiff::civil::DateTime = format!("{day}T{time}").parse().ok()?;
        let zone = zone.first().and_then(|z| when::zone(z).ok()).unwrap_or(jiff::tz::TimeZone::UTC);
        Some((read.to_zoned(zone).ok(), rest.trim()))
    };
    read().unwrap_or((None, text.trim()))
}

/// Notes as [`Passage::line`] writes them.
fn notes(system: &str) -> Vec<Passage> {
    let read = |line: &str| -> Option<Passage> {
        let (head, text) = line.strip_prefix("- [")?.split_once("] ")?;
        let mut parts = head.split(", ");
        let (id, day) = (parts.next()?, parts.next()?);
        let days = parts.next().and_then(|d| {
            if let Some(one) = d.strip_prefix("only for ") {
                return Some((one.to_string(), one.to_string()));
            }
            let (from, to) = d.strip_prefix("from ")?.split_once(" to ")?;
            Some((from.to_string(), to.to_string()))
        });
        let at = id.trim_start_matches(|c: char| !c.is_ascii_digit()).parse().unwrap_or(0);
        Some(Passage { id: id.into(), kind: nib_turn::Kind::Note, at, day: day.into(), text: text.into(), days })
    };
    system.lines().filter_map(read).collect()
}
