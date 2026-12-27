//! What the page can ask for. Everything goes through nib's public functions.

use std::sync::Arc;

use axum::{
    Json, Router,
    body::Body,
    extract::{Query, State},
    http::{StatusCode, header},
    middleware::from_fn_with_state,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use nib::{
    History,
    outbox::Action,
    reminders::{Change, Reminder},
    store::Error,
    term::temporary_notice,
    when,
};
use nib_model::Message;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    door::{Door, guard},
    hub::{Hub, lock},
};

/// The page's own files. They are the same for everyone and hold nothing private.
pub const OPEN: &[&str] = &["/", "/page.css", "/page.js", "/icon.svg"];

type Hubs = State<Arc<Hub>>;
type Done<T = Json<Value>> = Result<T, Fail>;

/// A refusal in plain words. The page shows it as it is.
pub struct Fail(StatusCode, String);

impl IntoResponse for Fail {
    fn into_response(self) -> Response {
        (self.0, self.1).into_response()
    }
}
impl From<Error> for Fail {
    fn from(e: Error) -> Self {
        let code = if matches!(e, Error::Db(_)) { StatusCode::INTERNAL_SERVER_ERROR } else { StatusCode::CONFLICT };
        Self(code, e.to_string())
    }
}
impl From<String> for Fail {
    fn from(text: String) -> Self {
        Self(StatusCode::BAD_REQUEST, text)
    }
}

pub fn routes(hub: Arc<Hub>, port: u16) -> Router {
    let file =
        |kind: &'static str, text: &'static str| get(move || async move { ([(header::CONTENT_TYPE, kind)], text) });
    Router::new()
        .route("/", file("text/html; charset=utf-8", include_str!("../page/index.html")))
        .route("/page.css", file("text/css; charset=utf-8", include_str!("../page/page.css")))
        .route("/page.js", file("text/javascript; charset=utf-8", include_str!("../page/page.js")))
        .route("/icon.svg", file("image/svg+xml", include_str!("../page/icon.svg")))
        .route("/api/home", get(home))
        .route("/api/conversations", get(conversations))
        .route("/api/chat", get(chat))
        .route("/api/say", post(say))
        .route("/api/live", get(live))
        .route("/api/stop", post(stop))
        .route("/api/answer", post(answer))
        .route("/api/leave", post(leave))
        .route("/api/trace", get(trace))
        .route("/api/actions", get(actions).post(change_action))
        .route("/api/notes", get(notes).post(change_note))
        .route("/api/reminders", get(reminders).post(change_reminder))
        .route("/api/features", get(features).post(change_feature))
        .route("/api/events", get(events))
        .route("/api/seen", post(seen))
        .route("/api/take", post(take))
        .route("/api/shown", post(shown))
        .layer(from_fn_with_state(Door { hub: hub.clone(), port }, guard))
        .with_state(hub)
}

#[derive(Deserialize)]
struct Id {
    id: String,
}

fn lines(body: Body) -> Response {
    ([(header::CONTENT_TYPE, "application/x-ndjson")], body).into_response()
}

fn gone(what: &str) -> Fail {
    Fail(StatusCode::NOT_FOUND, format!("{what} is over"))
}

async fn home(State(hub): Hubs) -> Done {
    let config = hub.assistant.config()?;
    let (to, problem) = match hub.assistant.provider(&config) {
        Ok(provider) => (Some(provider.destination()), None),
        Err(e) => (None, Some(e.to_string())),
    };
    let waiting = hub.assistant.store.actions(hub.space, true, 200)?.len();
    Ok(Json(json!({
        "name": config.agent.name, "examples": config.agent.examples, "problem": problem, "waiting": waiting,
        "temporary": to.as_ref().map(temporary_notice), "to": to,
    })))
}

// Conversations

async fn conversations(State(hub): Hubs) -> Done {
    let store = &hub.assistant.store;
    let all = store.conversations(hub.space, 100)?.into_iter().map(|c| {
        let when = when::friendly(c.last_at, store.now(), &store.zone);
        json!({ "id": c.id.to_string(), "title": c.title, "when": when, "branch": c.parent.is_some() })
    });
    Ok(Json(all.collect()))
}

async fn chat(State(hub): Hubs, Query(ask): Query<Id>) -> Done {
    let (chat, store) = (hub.chat(&ask.id)?, &hub.assistant.store);
    loop {
        let live = hub.running(&ask.id);
        let messages: Vec<Value> = match &chat.history {
            History::Saved(id) => store
                .transcript(*id, 400)?
                .into_iter()
                .map(|m| {
                    let when = when::friendly(m.at, store.now(), &store.zone);
                    json!({ "id": m.id, "you": m.kind == "said", "text": m.text, "state": m.state, "when": when })
                })
                .collect(),
            History::Temporary(all) => {
                let shown = |m: &&Message| !matches!(m, Message::Tool { .. }) && !m.text().is_empty();
                let row = |m: &Message| json!({ "you": matches!(m, Message::User { .. }), "text": m.text() });
                lock(all).iter().filter(shown).map(row).collect()
            }
        };
        // If the answer was saved in between, read again and get it from there.
        if live.as_ref().is_none_or(|l| !l.is_done()) {
            let live = live.map(|l| json!({ "id": l.id, "question": l.question }));
            return Ok(Json(json!({ "id": ask.id, "messages": messages, "live": live })));
        }
    }
}

#[derive(Deserialize)]
struct Say {
    /// Absent for a new conversation.
    chat: Option<String>,
    #[serde(default)]
    temporary: bool,
    text: String,
}

async fn say(State(hub): Hubs, Json(ask): Json<Say>) -> Done {
    let text = ask.text.trim();
    if text.is_empty() {
        return Err("there is nothing to send".to_string().into());
    }
    let id = match ask.chat {
        Some(id) => id,
        None => hub.new_chat(ask.temporary)?,
    };
    let live = hub.say(&id, text)?;
    Ok(Json(json!({ "chat": id, "live": live.id })))
}

async fn live(State(hub): Hubs, Query(ask): Query<Id>) -> Done<Response> {
    Ok(lines(hub.live(&ask.id).ok_or_else(|| gone("that answer"))?.read()))
}

async fn stop(State(hub): Hubs, Json(ask): Json<Id>) -> Done {
    hub.live(&ask.id).ok_or_else(|| gone("that answer"))?.stop.cancel();
    Ok(Json(json!({})))
}

#[derive(Deserialize)]
struct Decision {
    live: String,
    question: String,
    yes: bool,
}

async fn answer(State(hub): Hubs, Json(ask): Json<Decision>) -> Done {
    let live = hub.live(&ask.live).ok_or_else(|| gone("that answer"))?;
    if !live.answer(&ask.question, ask.yes) {
        return Err(Fail(StatusCode::CONFLICT, "that question is closed".into()));
    }
    Ok(Json(json!({})))
}

async fn leave(State(hub): Hubs, Json(ask): Json<Id>) -> Done {
    if ask.id.starts_with('t') {
        hub.end_temporary(&ask.id);
    }
    Ok(Json(json!({})))
}

#[derive(Deserialize)]
struct Of {
    message: i64,
}

async fn trace(State(hub): Hubs, Query(ask): Query<Of>) -> Done {
    Ok(Json(hub.trace(&hub.report_of(ask.message)?)))
}

// Messages that wait for a decision

async fn actions(State(hub): Hubs) -> Done {
    let store = &hub.assistant.store;
    let all = store.actions(hub.space, true, 100)?.into_iter().map(|a| {
        let when = when::friendly(a.changed, store.now(), &store.zone);
        json!({ "shown": a, "when": when })
    });
    Ok(Json(all.collect()))
}

#[derive(Deserialize)]
struct ActionChange {
    #[serde(rename = "do")]
    verb: String,
    /// The action as the page showed it.
    shown: Action,
}

async fn change_action(State(hub): Hubs, Json(ask): Json<ActionChange>) -> Done {
    let (store, id) = (&hub.assistant.store, ask.shown.id);
    let note = match ask.verb.as_str() {
        "send" => hub.decide(ask.shown, true).await?,
        "decline" => hub.decide(ask.shown, false).await?,
        "arrived" | "lost" if store.action(id)?.space != hub.space => {
            return Err(format!("there is no action {id}").into());
        }
        "arrived" => {
            store.resolve(id, true)?;
            "Marked as delivered.".into()
        }
        "lost" => {
            store.resolve(id, false)?;
            format!("Marked as not delivered. Nothing was sent. `nib actions again {id}` prepares a new copy.")
        }
        other => return Err(format!("actions cannot {other}").into()),
    };
    Ok(Json(json!({ "note": note })))
}

// Notes

async fn notes(State(hub): Hubs) -> Done {
    let store = &hub.assistant.store;
    let all = store.notes(hub.space, false)?.into_iter().rev().map(|n| {
        // What was said, or nothing once that has been erased.
        let said = n.source.and_then(|m| store.message_text(hub.space, m).ok());
        json!({ "id": n.id, "text": n.text, "days": n.days, "day": n.day, "source": n.source, "said": said })
    });
    Ok(Json(all.collect()))
}

#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "lowercase")]
enum NoteChange {
    Add { text: String, from: Option<String>, until: Option<String> },
    Edit { id: i64, text: String },
    Forget { reference: String },
}

async fn change_note(State(hub): Hubs, Json(ask): Json<NoteChange>) -> Done {
    let (store, space) = (&hub.assistant.store, hub.space);
    Ok(Json(match ask {
        NoteChange::Add { text, from, until } => {
            let (from, until) = (from.filter(|d| !d.is_empty()), until.filter(|d| !d.is_empty()));
            let days = from.as_deref().or(until.as_deref()).zip(until.as_deref().or(from.as_deref()));
            json!({ "id": store.add_note(space, &text, days, None, None)? })
        }
        NoteChange::Edit { id, text } => {
            let old = store.note(space, id)?;
            let days = old.days.as_ref().map(|(a, b)| (a.as_str(), b.as_str()));
            // It keeps its source, so forgetting it later still reaches the message it came from.
            json!({ "id": store.add_note(space, &text, days, old.source, Some(id))? })
        }
        NoteChange::Forget { reference } => json!(store.forget(space, &reference)?),
    }))
}

// Reminders

async fn reminders(State(hub): Hubs) -> Done {
    let all = hub.assistant.store.reminders(hub.space, false)?;
    Ok(Json(all.iter().map(|r| reminder(&hub, r)).collect()))
}

fn reminder(hub: &Hub, r: &Reminder) -> Value {
    let store = &hub.assistant.store;
    let zone = when::zone(&r.zone).unwrap_or_else(|_| store.zone.clone());
    json!({
        "id": r.id, "text": r.text, "when": when::friendly(r.due, store.now(), &zone), "repeat": r.repeat,
        "via": r.via, "state": r.state, "note": r.note, "overdue": r.state == "waiting" && r.due < store.now() - 60,
    })
}

#[derive(Deserialize)]
struct ReminderChange {
    #[serde(rename = "do")]
    verb: String,
    id: i64,
    #[serde(default)]
    at: String,
}

async fn change_reminder(State(hub): Hubs, Json(ask): Json<ReminderChange>) -> Done {
    let (store, space) = (&hub.assistant.store, hub.space);
    let changed = match ask.verb.as_str() {
        "cancel" => store.change_reminder(space, ask.id, Change::Cancel)?,
        "pause" => store.change_reminder(space, ask.id, Change::Pause)?,
        "resume" => store.change_reminder(space, ask.id, Change::Resume)?,
        "here" => store.move_reminder(space, ask.id, None, Some(("web", "you")))?,
        "move" => {
            let now = when::local(store.now(), &store.zone);
            let unclear = || format!("I do not know when {:?} is. Try \"tomorrow at 9\" or \"in 20 minutes\"", ask.at);
            let due = when::moment_in(&ask.at, &now).ok_or_else(unclear)?;
            store.move_reminder(space, ask.id, Some(due.timestamp().as_second()), None)?
        }
        other => return Err(format!("reminders cannot {other}").into()),
    };
    Ok(Json(reminder(&hub, &changed)))
}

// Features

async fn features(State(hub): Hubs) -> Done {
    let config = hub.assistant.config()?;
    let all = hub.assistant.edition.parts.iter().map(|p| {
        let (name, on) = (p.name(), config.feature(p.name()));
        json!({ "name": name, "about": p.about(), "on": on, "why": config.why(name) })
    });
    Ok(Json(all.collect()))
}

#[derive(Deserialize)]
struct Switch {
    name: String,
    on: bool,
}

/// The same as `nib on` and `nib off`, which only print.
async fn change_feature(State(hub): Hubs, Json(ask): Json<Switch>) -> Done {
    let (store, mut config) = (&hub.assistant.store, hub.assistant.config()?);
    if !hub.assistant.edition.has_part(&ask.name) {
        return Err(format!("there is no feature called {:?}", ask.name).into());
    }
    let paused = if ask.on { 0 } else { store.strand(&ask.name, None, &format!("{} is switched off", ask.name))? };
    config.local.features.insert(ask.name, ask.on);
    config.save_local()?;
    Ok(Json(json!({ "paused": paused })))
}

// Open pages, and reminders that arrive on them

#[derive(Deserialize)]
struct Page {
    #[serde(default)]
    page: String,
    seen: bool,
}

async fn events(State(hub): Hubs, Query(ask): Query<Page>) -> Response {
    lines(hub.pages.connect(ask.seen, hub.stop.clone()))
}

async fn seen(State(hub): Hubs, Json(ask): Json<Page>) -> Done {
    hub.pages.set_seen(&ask.page, ask.seen);
    Ok(Json(json!({})))
}

async fn take(State(hub): Hubs, Json(ask): Json<Id>) -> Done {
    let text = hub.pages.take(&ask.id).ok_or_else(|| gone("that reminder"))?;
    Ok(Json(json!({ "text": text })))
}

async fn shown(State(hub): Hubs, Json(ask): Json<Id>) -> Done {
    if !hub.pages.shown(&ask.id) {
        return Err(gone("that reminder"));
    }
    Ok(Json(json!({})))
}
