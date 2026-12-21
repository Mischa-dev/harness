use std::sync::Arc;

use nib_turn::{Effect, Output, Tool, ToolError};
use serde_json::json;

use super::{desk_tool, spec, text};
use crate::{
    config::Config,
    outbox::{Attempt, Destination, Destinations, NewAction, Practice},
    part::{Answer, Desk, Part, Question},
    store::{Result, Store},
};

/// Messages to other people, each one approved by the owner.
pub struct Messages;

/// Try an approved action, and say what happened.
pub async fn deliver_approved(store: &Store, destinations: &Destinations, id: i64) -> Result<Attempt> {
    destinations.attempt(store, id).await
}

impl Part for Messages {
    fn name(&self) -> &str {
        "messages"
    }
    fn about(&self) -> &str {
        "can offer to message people listed in local.toml, and asks you about each message"
    }
    fn tools(&self, desk: &Arc<Desk>) -> Vec<Arc<dyn Tool>> {
        let names: Vec<&String> = desk.config.local.contacts.keys().collect();
        if names.is_empty() {
            return vec![];
        }
        let send = spec(
            "send",
            "Write a message to someone. The person must approve it before it goes.",
            &[
                ("to", json!({ "enum": names })),
                ("text", json!({ "type": "string", "minLength": 1, "maxLength": 4000 })),
            ],
        );
        // The tool only proposes. The outbox asks about the exact message, so
        // a second question about the tool itself would add nothing.
        vec![desk_tool(desk, send, Effect::Keep, |desk, a| async move {
            let failed = |e: crate::store::Error| ToolError::Failed(e.to_string());
            let (name, body) = (text(&a, "to"), text(&a, "text"));
            let contact =
                desk.config.local.contacts.get(name).ok_or_else(|| ToolError::Denied("not a contact".into()))?;
            let id = desk
                .store
                .propose(&NewAction {
                    space: desk.space,
                    turn: desk.turn,
                    via: contact.via.clone(),
                    account: "nib".into(),
                    recipient: contact.address.clone(),
                    kind: "message".into(),
                    content: body.into(),
                    ..NewAction::default()
                })
                .map_err(failed)?;
            let action = desk.store.action(id).map_err(failed)?;
            let question = Question {
                title: format!("Send this to {name} ({} via {})?", contact.address, contact.via),
                detail: body.into(),
                action: Some(id),
            };
            let answer = tokio::select! {
                answer = desk.client.decide(&question) => answer,
                () = desk.stop.cancelled() => Answer::No,
            };
            match answer {
                Answer::Later => {
                    let view = format!("Not sent. It waits for the person's approval as action {id}.");
                    Ok(Output::data(json!({ "action": id, "state": "waiting" })).view(view))
                }
                Answer::No => {
                    desk.store.decline(id).map_err(failed)?;
                    if desk.stop.is_cancelled() {
                        return Err(ToolError::Stopped);
                    }
                    Err(ToolError::Denied("the person decided not to send it".into()))
                }
                Answer::Yes => {
                    let seconds = desk.config.local.limits.approval_seconds;
                    desk.store.approve(&action, seconds, "owner").map_err(failed)?;
                    match deliver_approved(&desk.store, &desk.destinations, id).await.map_err(failed)? {
                        Attempt::Delivered(_) => Ok(Output::data(json!({ "action": id, "state": "delivered" }))
                            .view(format!("Sent to {name}."))),
                        Attempt::Unresolved(why) => Err(ToolError::Uncertain(why)),
                        other => Err(ToolError::Failed(other.to_string())),
                    }
                }
            }
        })]
    }

    fn destination(&self, config: &Config) -> Option<Arc<dyn Destination>> {
        let used = config.local.contacts.values().any(|c| c.via == "practice");
        used.then(|| {
            Arc::new(Practice { path: config.home.join("practice-inbox.jsonl"), tracks: false }) as Arc<dyn Destination>
        })
    }
}
