//! Something prepared for you at a set time, such as a morning brief.
//!
//! Writing it is an ordinary turn. Delivering it is an ordinary reminder, so
//! it arrives once, retries when it certainly failed, and says when in doubt.

use std::{path::Path, sync::Arc, time::Duration};

use async_trait::async_trait;
use nib::{
    Assistant, Chat, Part, Quiet,
    config::replace,
    outbox::Destinations,
    reminders::{MAX_TEXT, NewReminder},
    when,
};
use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;

pub struct Briefs;

/// Later than this and the moment has passed.
const TOO_LATE: i64 = 3 * 3600;

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Brief {
    id: u32,
    ask: String,
    /// The next local time, such as `2031-04-03T07:30`.
    next: String,
    due: i64,
    repeat: String,
    via: String,
    recipient: String,
    space: i64,
    /// What happened last time.
    last: String,
}

fn read(home: &Path) -> Result<Vec<Brief>, String> {
    match std::fs::read_to_string(home.join("briefs.json")) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| format!("briefs.json has a mistake: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(e.to_string()),
    }
}

/// Change the list under a lock shared by every program that uses it.
fn change<T>(home: &Path, f: impl FnOnce(&mut Vec<Brief>) -> Result<T, String>) -> Result<T, String> {
    let lock = std::fs::File::create(home.join("briefs.lock")).map_err(|e| e.to_string())?;
    lock.lock().map_err(|e| e.to_string())?;
    let mut all = read(home)?;
    let out = f(&mut all)?;
    replace(&home.join("briefs.json"), &serde_json::to_string_pretty(&all).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(out)
}

/// Take what is due and move it to its next time first. If nib stops while
/// writing one, that one is lost and the list says so. It is never sent twice.
fn claim(assistant: &Assistant) -> Result<Vec<Brief>, String> {
    let (store, now) = (&assistant.store, assistant.store.now());
    if !read(&store.home)?.iter().any(|b| b.due <= now) {
        return Ok(vec![]);
    }
    change(&store.home, |all| {
        let mut taken = vec![];
        for b in all.iter_mut().filter(|b| b.due <= now) {
            let late = now - b.due > TOO_LATE;
            let was = b.next.clone();
            let Some((next, due)) = when::next_repeat(&b.next, &b.repeat, now, &store.zone) else {
                return Err(format!("brief {} has no next time", b.id));
            };
            (b.next, b.due) = (next, due);
            b.last = if late {
                format!("skipped {was}, because nib was not running until much later")
            } else {
                format!("started {was} and did not finish")
            };
            if !late {
                taken.push(b.clone());
            }
        }
        Ok(taken)
    })
}

/// Write one and hand it to the reminders to deliver.
async fn write(assistant: &Assistant, b: &Brief, stop: CancellationToken) -> Result<(), String> {
    let store = &assistant.store;
    let mut chat = Chat::private(b.space, store.new_conversation(b.space)?);
    (chat.via, chat.recipient) = (b.via.clone(), b.recipient.clone());
    // Nobody is here to approve anything, so a brief can only read and keep.
    let done = assistant.turn(&chat, &b.ask, Arc::new(Quiet), stop, Destinations::default()).await;
    let (text, last) = match done {
        Ok(o) if o.report.ended == "done" => (o.text, format!("written {}", store.moment().day)),
        Ok(o) => {
            let why = o.report.why.unwrap_or(o.report.ended);
            (format!("I could not write this: {why}"), format!("failed: {why}"))
        }
        Err(e) => (format!("I could not write this: {e}"), format!("failed: {e}")),
    };
    let mut text = format!("{}\n\n{text}", b.ask);
    if text.len() > MAX_TEXT {
        let mut end = MAX_TEXT - 100;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        text.truncate(end);
        text += "\n\n(cut here, the rest is in the conversation)";
    }
    store.add_reminder(&NewReminder {
        space: b.space,
        text: &text,
        due: store.now(),
        repeat: None,
        via: &b.via,
        recipient: &b.recipient,
        late: "deliver",
    })?;
    change(&store.home, |all| {
        all.iter_mut().filter(|x| x.id == b.id).for_each(|x| x.last.clone_from(&last));
        Ok(())
    })
}

#[async_trait]
impl Part for Briefs {
    fn name(&self) -> &str {
        "briefs"
    }
    fn about(&self) -> &str {
        "asks itself a question at times you set and sends you the answer, while `up` is running"
    }

    async fn run(&self, assistant: Arc<Assistant>, stop: CancellationToken) -> Result<(), String> {
        let mut said = None;
        while !stop.is_cancelled() {
            // One mistake, such as a half-edited file, does not end the rest.
            let problem = match claim(&assistant) {
                Ok(due) => {
                    let mut problem = None;
                    for brief in due {
                        problem = write(&assistant, &brief, stop.clone()).await.err().or(problem);
                    }
                    problem
                }
                Err(e) => Some(e),
            };
            if problem != said {
                problem.iter().for_each(|e| eprintln!("briefs: {e}"));
                said = problem;
            }
            tokio::select! {
                () = stop.cancelled() => {}
                () = tokio::time::sleep(Duration::from_secs(5)) => {}
            }
        }
        Ok(())
    }

    async fn command(&self, assistant: &Arc<Assistant>, arguments: &[String]) -> Result<(), String> {
        let store = &assistant.store;
        let word = |i: usize| arguments.get(i).map_or("", String::as_str);
        let number = || word(1).parse::<u32>().map_err(|_| "say which brief by its number".to_string());
        match word(0) {
            "" => {
                let all = read(&store.home)?;
                if all.is_empty() {
                    println!(
                        "No briefs. Try: briefs add 07:30 weekdays What is on my board and in my notes for today?"
                    );
                }
                for b in all {
                    println!(
                        "{}: {} ({}, next {}, to {})\n   {}",
                        b.id,
                        b.ask,
                        b.repeat,
                        b.next.replace('T', " "),
                        b.via,
                        b.last
                    );
                }
            }
            "add" => {
                let (time, repeat, mut rest) = (word(1), word(2), arguments.get(3..).unwrap_or(&[]));
                let mut via = "terminal";
                if let [on, name, others @ ..] = rest
                    && on == "on"
                {
                    (via, rest) = (name, others);
                }
                if rest.is_empty() || !["daily", "weekdays", "weekly"].contains(&repeat) {
                    return Err("write it as: briefs add 07:30 weekdays [on telegram] WHAT TO ASK".into());
                }
                let (via, recipient) = assistant.place(&assistant.config()?, 1, via)?;
                // The first time is the first repeat after now, counted from
                // the last day it could have been.
                let mut before = when::local(store.now(), &store.zone).date();
                for _ in 0..if repeat == "weekly" { 7 } else { 1 } {
                    before = before.yesterday().map_err(|e| e.to_string())?;
                }
                let (next, due) = when::next_repeat(&format!("{before}T{time}"), repeat, store.now(), &store.zone)
                    .ok_or_else(|| format!("{time:?} is not a time like 07:30"))?;
                let shown = next.replace('T', " ");
                change(&store.home, |all| {
                    let id = all.iter().map(|b| b.id).max().unwrap_or(0) + 1;
                    let last = "not written yet".to_string();
                    all.push(Brief {
                        id,
                        ask: rest.join(" "),
                        next,
                        due,
                        repeat: repeat.into(),
                        via,
                        recipient,
                        space: 1,
                        last,
                    });
                    Ok(())
                })?;
                println!("The first one comes {shown}, as long as `up` is running here.");
            }
            "remove" => {
                let id = number()?;
                change(&store.home, |all| {
                    let before = all.len();
                    all.retain(|b| b.id != id);
                    if all.len() == before { Err(format!("there is no brief {id}")) } else { Ok(()) }
                })?;
                println!("Removed.");
            }
            "now" => {
                let id = number()?;
                let brief =
                    read(&store.home)?.into_iter().find(|b| b.id == id).ok_or(format!("there is no brief {id}"))?;
                write(assistant, &brief, CancellationToken::new()).await?;
                println!("Written. It arrives like any reminder.");
            }
            _ => return Err("use `briefs`, `briefs add`, `briefs now N` or `briefs remove N`".into()),
        }
        Ok(())
    }
}
