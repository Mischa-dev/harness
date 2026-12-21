//! `tern-dated`: an edition built entirely through tern's public extension points.
//!
//! * [`Dated`] replaces the whole context strategy. It never summarizes. It works
//!   out which date the question is about, searches for original passages that
//!   mention that date or its weekday, and puts date-specific passages before
//!   recurring ones, newest first. Nothing about North Hall or choirs is special.
//! * [`Direct`] replaces the loop. Listing requests finish with zero model calls;
//!   questions look up notes *before* asking the model (a different order of
//!   operations) and the model is asked once, without tools.

use jiff::civil::{Date, Weekday};
use serde_json::json;
use tern_model::{BoxFuture, Finish, Message, Request};
use tern_turn::context::{
    ContextInput, ContextPlan, ContextStrategy, Evidence, Kind, Passage, SourceView, to_messages,
    words,
};
use tern_turn::driver::{Driver, End, Host, Start, Status};

pub struct Dated {
    /// Recent messages included verbatim, for conversational continuity.
    pub window: usize,
    /// Most passages to search for.
    pub max_passages: usize,
    /// Read month-less ordinals ("the 11th"). Added after the first held-out run.
    pub ordinals: bool,
    /// Treat "from now on ..." as a standing arrangement. Added after the first held-out run.
    pub standing_changes: bool,
}

impl Default for Dated {
    fn default() -> Self {
        Dated {
            window: 4,
            max_passages: 30,
            ordinals: true,
            standing_changes: true,
        }
    }
}

const MONTHS: [&str; 12] = [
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

fn weekday_name(w: Weekday) -> &'static str {
    match w {
        Weekday::Monday => "monday",
        Weekday::Tuesday => "tuesday",
        Weekday::Wednesday => "wednesday",
        Weekday::Thursday => "thursday",
        Weekday::Friday => "friday",
        Weekday::Saturday => "saturday",
        Weekday::Sunday => "sunday",
    }
}

/// Find the first explicit date in `text` ("April 3", "3 April", "Apr 3rd",
/// "2031-04-03"), or failing that a month-less ordinal ("the 11th"), which means
/// the next such day on or after `near` (when the text was written).
pub fn explicit_date(text: &str, near: Date) -> Option<Date> {
    find_date(text, near, true)
}

fn find_date(text: &str, near: Date, ordinals: bool) -> Option<Date> {
    let t = text.to_lowercase();
    let toks: Vec<&str> = t
        .split(|c: char| !c.is_alphanumeric() && c != '-')
        .filter(|w| !w.is_empty())
        .collect();
    let day = |s: &str| {
        s.trim_end_matches(|c: char| c.is_alphabetic())
            .parse::<i8>()
            .ok()
    };
    for (i, w) in toks.iter().enumerate() {
        if let Ok(d) = w.parse::<Date>() {
            return Some(d);
        }
        let month = MONTHS
            .iter()
            .position(|m| *w == *m || (w.len() >= 3 && m.starts_with(w) && w.len() <= m.len()));
        if let Some(m) = month {
            let d = toks
                .get(i + 1)
                .and_then(|s| day(s))
                .or_else(|| i.checked_sub(1).and_then(|j| day(toks[j])))
                .or_else(|| {
                    // "the 3rd of April"
                    (i >= 2 && toks[i - 1] == "of")
                        .then(|| day(toks[i - 2]))
                        .flatten()
                });
            if let Some(d) = d
                && let Ok(date) = Date::new(near.year(), m as i8 + 1, d)
            {
                return Some(date);
            }
        }
    }
    let ordinal = |s: &str| {
        let n = s.trim_end_matches(|c: char| c.is_alphabetic());
        let suf = &s[n.len()..];
        (["st", "nd", "rd", "th"].contains(&suf))
            .then(|| n.parse::<i8>().ok())
            .flatten()
    };
    for w in toks.windows(2).filter(|_| ordinals) {
        if w[0] == "the"
            && let Some(d) = ordinal(w[1])
        {
            let this = Date::new(near.year(), near.month(), d)
                .ok()
                .filter(|x| *x >= near);
            let next = near
                .first_of_month()
                .checked_add(jiff::Span::new().months(1))
                .ok()
                .and_then(|m| Date::new(m.year(), m.month(), d).ok());
            if let Some(x) = this.or(next) {
                return Some(x);
            }
        }
    }
    None
}

/// The date a question is about, and why.
pub fn target_date(request: &str, today: Date) -> (Date, &'static str) {
    target(request, today, true)
}

fn target(request: &str, today: Date, ordinals: bool) -> (Date, &'static str) {
    if let Some(d) = find_date(request, today, ordinals) {
        return (d, "named in the question");
    }
    let r = request.to_lowercase();
    if r.contains("tomorrow") {
        return (today.tomorrow().unwrap_or(today), "tomorrow");
    }
    for w in [
        Weekday::Monday,
        Weekday::Tuesday,
        Weekday::Wednesday,
        Weekday::Thursday,
        Weekday::Friday,
        Weekday::Saturday,
        Weekday::Sunday,
    ] {
        let name = weekday_name(w);
        if r.split(|c: char| !c.is_alphabetic()).any(|x| x == name) {
            let mut d = today;
            while d.weekday() != w {
                d = d.tomorrow().unwrap_or(d);
            }
            return (d, "the next such weekday");
        }
    }
    (today, "today")
}

fn date_forms(d: Date) -> Vec<String> {
    let m = MONTHS[d.month() as usize - 1];
    let day = d.day();
    vec![
        format!("{m} {day}"),
        format!("{} {day}", &m[..3]),
        format!("{day} {m}"),
        d.to_string(),
    ]
}

#[cfg(test)]
fn mentions_date(text: &str, d: Date, said: Date) -> bool {
    mentions(text, d, said, true)
}

fn mentions(text: &str, d: Date, said: Date, ordinals: bool) -> bool {
    let t = text.to_lowercase();
    find_date(&t, said, ordinals) == Some(d)
        || date_forms(d).iter().any(|f| {
            t.match_indices(f.as_str())
                .any(|(i, _)| !t[i + f.len()..].starts_with(|c: char| c.is_ascii_digit()))
        })
}

/// Says a standing arrangement changed for good, not for one occasion.
fn standing_change(t: &str) -> bool {
    [
        "from now on",
        "for good",
        "permanently",
        "going forward",
        "from here on",
        "until further notice",
    ]
    .iter()
    .any(|k| t.contains(k))
}

fn id_num(p: &Passage) -> i64 {
    p.id.split(':')
        .nth(1)
        .and_then(|x| x.parse().ok())
        .unwrap_or(0)
}

impl ContextStrategy for Dated {
    fn name(&self) -> &str {
        "dated"
    }
    fn build(&self, view: &dyn SourceView, input: &ContextInput) -> Result<ContextPlan, String> {
        let today: Date = input.today.parse().map_err(|e| format!("today: {e}"))?;
        let (target, why) = target(&input.request, today, self.ordinals);
        let wd = weekday_name(target.weekday());
        let mut terms = date_forms(target);
        terms.push(wd.to_string());
        // Topic words let ordinary notes about the subject in too.
        let topic: Vec<String> = words(&input.request)
            .into_iter()
            .filter(|w| {
                w.len() > 3
                    && !MONTHS.contains(&w.as_str())
                    && !["tonight", "today", "tomorrow", "going", "where", "when"]
                        .contains(&w.as_str())
            })
            .collect();
        terms.extend(topic.iter().cloned());
        let mut found = view.search(&terms, self.max_passages);
        found.sort_by(|a, b| b.date.cmp(&a.date).then(id_num(b).cmp(&id_num(a))));
        let recent = view.recent(self.window);
        let recent_ids: Vec<&str> = recent.iter().map(|p| p.id.as_str()).collect();

        let mut specific = vec![];
        let mut recurring = vec![];
        let mut other = vec![];
        for p in found
            .iter()
            .filter(|p| p.role != Some(tern_model::Role::Assistant))
        {
            let t = p.text.to_lowercase();
            let said: Date = p.date.parse().unwrap_or(today);
            let on_topic = topic.is_empty() || words(&t).iter().any(|w| topic.contains(w));
            if mentions(&t, target, said, self.ordinals) {
                specific.push(p);
            } else if find_date(&t, said, self.ordinals).is_some() {
                // About some other specific date: not relevant to this one.
                continue;
            } else if t.contains(&format!("{wd}s"))
                || t.contains(&format!("every {wd}"))
                || t.contains(wd)
                || (self.standing_changes && on_topic && standing_change(&t))
            {
                // Standing arrangements, including a later permanent change that
                // names no weekday ("from now on ..."); newest first, so the
                // change outranks what it replaced.
                recurring.push(p);
            } else if p.kind == Kind::Note || !recent_ids.contains(&p.id.as_str()) {
                other.push(p);
            }
        }
        let mut plan = ContextPlan::default();
        let mut system = input.instructions.clone();
        system.push_str(&format!(
            "\n\nToday is {}, {}. This question is about {} {} ({why}).",
            input.weekday, input.today, wd, target
        ));
        let total = specific.len() + recurring.len() + other.len();
        if total > 0 {
            system.push_str("\nRelevant passages, most specific first. A date-specific passage overrides a recurring one for that date; a newer one overrides an older one:");
            for (label, list) in [
                ("about this date", &specific),
                (&format!("recurring {wd}") as &str, &recurring),
                ("related", &other),
            ] {
                for p in list.iter() {
                    system.push_str(&format!(
                        "\n- [{}] {} ({label}; said {})",
                        p.id, p.text, p.date
                    ));
                    plan.evidence.push(Evidence {
                        id: p.id.clone(),
                        why: label.to_string(),
                    });
                }
            }
        }
        if found.len() > total {
            plan.omitted.push(format!(
                "{} passages matched but were about other dates or were assistant replies",
                found.len() - total
            ));
        }
        plan.omitted.push(format!(
            "{} older messages not read at all; nothing summarized",
            view.message_count().saturating_sub(self.window)
        ));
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

/// A loop that never runs the standard one.
pub struct Direct;

impl Driver for Direct {
    fn name(&self) -> &str {
        "direct"
    }
    fn run<'a>(&'a self, start: Start, host: &'a mut dyn Host) -> BoxFuture<'a, End> {
        Box::pin(async move {
            let req = start
                .plan
                .messages
                .last()
                .map(|m| m.text())
                .unwrap_or_default();
            let r = req.to_lowercase();
            let done = |text: String, status, m, t| End {
                messages: vec![Message::assistant(text)],
                status,
                model_calls: m,
                tool_calls: t,
            };
            // Deterministic: listing reminders needs no model at all.
            if r.starts_with("list my reminders")
                || r.starts_with("what reminders")
                || r.starts_with("show my reminders")
            {
                host.status("listing reminders without the model");
                let res = host
                    .call(tern_model::ToolCall {
                        id: "direct-1".into(),
                        name: "reminder_list".into(),
                        arguments: json!({}),
                    })
                    .await;
                let text = if res.is_error {
                    format!("I couldn't list reminders: {}", res.content)
                } else {
                    let v: serde_json::Value =
                        serde_json::from_str(&res.content).unwrap_or_default();
                    let items = v.as_array().cloned().unwrap_or_default();
                    if items.is_empty() {
                        "You have no reminders.".into()
                    } else {
                        items
                            .iter()
                            .map(|x| {
                                format!(
                                    "#{} {} - {} ({})",
                                    x["id"],
                                    x["at"].as_str().unwrap_or(""),
                                    x["text"].as_str().unwrap_or(""),
                                    x["status"].as_str().unwrap_or("")
                                )
                            })
                            .collect::<Vec<_>>()
                            .join("\n")
                    }
                };
                return done(text, Status::Finished, 0, 1);
            }
            // Questions: look up notes first, then ask the model once, without tools.
            let mut system = start.plan.system.clone();
            let mut tc = 0;
            if r.ends_with('?')
                && start.tools.iter().any(|t| t.name == "note_search")
                && !host.stopped()
            {
                tc += 1;
                let res = host
                    .call(tern_model::ToolCall {
                        id: "direct-lookup".into(),
                        name: "note_search".into(),
                        arguments: json!({"query": req}),
                    })
                    .await;
                if !res.is_error && res.content != "[]" {
                    system.push_str(&format!("\nNotes found before asking you: {}", res.content));
                }
            }
            if host.stopped() {
                return End {
                    messages: vec![],
                    status: Status::Stopped,
                    model_calls: 0,
                    tool_calls: tc,
                };
            }
            let out = host
                .model(Request {
                    system: Some(system),
                    messages: start.plan.messages.clone(),
                    ..Default::default()
                })
                .await;
            let status = match out.finish {
                Finish::Stop => Status::Finished,
                Finish::Cancelled => Status::Stopped,
                Finish::Length => Status::Truncated,
                Finish::ToolCalls { .. } => Status::Failed {
                    reason: "the direct loop offers no tools".into(),
                },
                Finish::Incomplete { detail } => Status::Failed { reason: detail },
                Finish::Failed { error } => Status::Failed {
                    reason: error.message,
                },
            };
            done(out.text, status, 1, tc)
        })
    }
}

/// The edition: tern with these parts installed and `dated` selected by default.
pub fn customize(b: tern::Builder) -> tern::Builder {
    b.context(std::sync::Arc::new(Dated::default()))
        .driver(std::sync::Arc::new(Direct))
        .edition("dated")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates() {
        let today: Date = "2031-04-10".parse().unwrap();
        assert_eq!(
            target_date("Where did we meet on April 3?", today)
                .0
                .to_string(),
            "2031-04-03"
        );
        assert_eq!(target_date("Where am I going tonight?", today).0, today);
        assert_eq!(
            target_date("what about 3rd April", today).0.to_string(),
            "2031-04-03"
        );
        assert_eq!(
            target_date("and on Saturday?", today).0.to_string(),
            "2031-04-12"
        );
        let said: Date = "2031-03-28".parse().unwrap();
        assert!(mentions_date(
            "for april 3 only",
            "2031-04-03".parse().unwrap(),
            said
        ));
        assert!(!mentions_date(
            "april 30 party",
            "2031-04-03".parse().unwrap(),
            said
        ));
        // Month-less ordinals resolve from when they were said.
        assert_eq!(
            target_date("Where's swim on the 11th?", "2031-07-01".parse().unwrap())
                .0
                .to_string(),
            "2031-07-11"
        );
        assert_eq!(
            target_date("and the 3rd?", "2031-07-20".parse().unwrap())
                .0
                .to_string(),
            "2031-08-03"
        );
        assert!(mentions_date(
            "friday the 10th is back to normal",
            "2031-10-10".parse().unwrap(),
            "2031-10-07".parse().unwrap()
        ));
        assert_eq!(
            target_date("what about the 3rd of may", today)
                .0
                .to_string(),
            "2031-05-03"
        );
    }
}
