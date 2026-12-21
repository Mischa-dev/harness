use std::sync::Arc;

use async_trait::async_trait;
use nib_turn::{Effect, Output, Tool, ToolError};
use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;

use super::{desk_tool, spec, text};
use crate::{
    assistant::Assistant,
    part::{Desk, Part},
    reminders::{Change, NewReminder, Reminder, deliver_due},
    store::Store,
    when,
};

/// Messages to the person at a time they chose.
pub struct Reminders;

impl Store {
    /// One line a person can check at a glance.
    pub fn describe_reminder(&self, r: &Reminder) -> String {
        let zone = when::zone(&r.zone).unwrap_or_else(|_| self.zone.clone());
        let repeat = r.repeat.as_ref().map(|r| format!(", {r}")).unwrap_or_default();
        let place = if r.via == "terminal" { "in the terminal".into() } else { format!("on {}", r.via) };
        let overdue = if r.state == "waiting" && r.due < self.now() - 60 { ", overdue" } else { "" };
        let state = if r.state == "waiting" { String::new() } else { format!(", {}", r.state) };
        let note = r.note.as_ref().map(|n| format!(" ({n})")).unwrap_or_default();
        let mut lines = r.text.lines();
        let text = lines.next().unwrap_or("").to_string() + if lines.next().is_some() { " …" } else { "" };
        format!(
            "{}: {text} — {}{repeat}, {place}{overdue}{state}{note}",
            r.id,
            when::friendly(r.due, self.now(), &zone)
        )
    }

    /// Whether anything is running that can deliver on time.
    pub fn delivery_promise(&self, r: &Reminder) -> String {
        let lock = self.home.join("up.lock");
        let host_up = std::fs::File::open(&lock).is_ok_and(|f| f.try_lock().is_err());
        let has_terminal = std::fs::read_to_string(&lock).is_ok_and(|t| t == "terminal");
        let place = if r.via == "terminal" { "here in the terminal".to_string() } else { format!("on {}", r.via) };
        if host_up && r.via == "terminal" && !has_terminal {
            "`nib up` is running in the background, where it has no terminal to show this in. \
             It arrives when nib is open in a terminal, late if need be. Choose a paired app to be sure."
                .into()
        } else if host_up {
            format!("`nib up` is running, so it will arrive {place} as long as this computer stays awake.")
        } else {
            format!(
                "It arrives {place} only while nib is open or `nib up` is running on this computer. \
                 If it is missed, it comes late and says so."
            )
        }
    }
}

#[async_trait]
impl Part for Reminders {
    fn name(&self) -> &str {
        "reminders"
    }
    fn about(&self) -> &str {
        "reminds you at a time you choose, while nib is running on this computer"
    }
    fn for_shared_rooms(&self) -> bool {
        true
    }
    fn tools(&self, desk: &Arc<Desk>) -> Vec<Arc<dyn Tool>> {
        let remind = spec(
            "remind",
            "Schedule a reminder to the person.",
            &[
                ("text", json!({ "type": "string" })),
                ("at", json!({ "type": "string", "description": "local time like 2031-04-03T19:00" })),
                ("?repeat", json!({ "enum": ["daily", "weekdays", "weekly", "monthly"] })),
                ("?if_missed", json!({ "enum": ["deliver", "skip"] })),
            ],
        );
        let reminders = spec(
            "reminders",
            "List reminders, or change one by its number.",
            &[
                ("?change", json!({ "enum": ["cancel", "pause", "resume", "move"] })),
                ("?id", json!({ "type": "integer" })),
                ("?at", json!({ "type": "string", "description": "the new local time, for move" })),
            ],
        );
        vec![
            desk_tool(desk, remind, Effect::Keep, |desk, a| async move { add(&desk, &a) }),
            desk_tool(desk, reminders, Effect::Keep, |desk, a| async move { change(&desk, &a) }),
        ]
    }

    async fn run(&self, assistant: Arc<Assistant>, stop: CancellationToken) -> Result<(), String> {
        while !stop.is_cancelled() {
            let config = assistant.config()?;
            let destinations = assistant.destinations(&config);
            deliver_due(&assistant.store, &destinations).await?;
            tokio::select! {
                () = stop.cancelled() => {}
                // Short enough to notice a changed clock, a woken laptop or a
                // reminder that another process just added.
                () = tokio::time::sleep(std::time::Duration::from_secs(1)) => {}
            }
        }
        Ok(())
    }
}

fn add(desk: &Desk, a: &Value) -> nib_turn::ToolResult {
    let failed = |e: crate::store::Error| ToolError::Failed(e.to_string());
    let due = when::at_local(text(a, "at"), &desk.store.zone).map_err(ToolError::Arguments)?;
    let made = desk
        .store
        .add_reminder(&NewReminder {
            space: desk.space,
            text: text(a, "text"),
            due,
            repeat: a["repeat"].as_str(),
            via: &desk.via,
            recipient: &desk.recipient,
            late: a["if_missed"].as_str().unwrap_or("deliver"),
        })
        .map_err(failed)?;
    let view = format!("Scheduled {}. {}", desk.store.describe_reminder(&made), desk.store.delivery_promise(&made));
    Ok(Output::data(json!(made)).view(view))
}

fn change(desk: &Desk, a: &Value) -> nib_turn::ToolResult {
    let failed = |e: crate::store::Error| ToolError::Failed(e.to_string());
    let Some(change) = a["change"].as_str() else {
        let all = desk.store.reminders(desk.space, false).map_err(failed)?;
        let lines: Vec<String> = all.iter().map(|r| desk.store.describe_reminder(r)).collect();
        let view = if lines.is_empty() { "No reminders.".into() } else { lines.join("\n") };
        return Ok(Output::data(json!(all)).view(view));
    };
    let id = a["id"].as_i64().ok_or_else(|| ToolError::Arguments("say which reminder with id".into()))?;
    let changed = match change {
        "cancel" => desk.store.change_reminder(desk.space, id, Change::Cancel),
        "pause" => desk.store.change_reminder(desk.space, id, Change::Pause),
        "resume" => desk.store.change_reminder(desk.space, id, Change::Resume),
        _ => {
            let due = when::at_local(text(a, "at"), &desk.store.zone).map_err(ToolError::Arguments)?;
            desk.store.move_reminder(desk.space, id, Some(due), None)
        }
    }
    .map_err(failed)?;
    Ok(Output::data(json!(changed)).view(format!("Now {}", desk.store.describe_reminder(&changed))))
}
