use std::sync::Arc;

use nib_turn::{Effect, Output, Tool, ToolError};
use serde_json::json;

use super::{desk_tool, spec, text};
use crate::{
    part::{Desk, Part},
    store::split_ref,
};

/// Facts the person asked it to keep. Editable, dated and forgettable.
pub struct Notes;

impl Part for Notes {
    fn name(&self) -> &str {
        "notes"
    }
    fn about(&self) -> &str {
        "keeps facts you ask it to remember, on this computer"
    }
    fn for_shared_rooms(&self) -> bool {
        true
    }
    fn tools(&self, desk: &Arc<Desk>) -> Vec<Arc<dyn Tool>> {
        let day = json!({ "type": "string", "description": "a day like 2031-04-03" });
        let remember = spec(
            "remember",
            "Save a fact the person asked you to keep or corrected. For a one-off exception give the days it covers \
             and leave the usual note alone. When something changed for good, name the note it replaces.",
            &[
                ("text", json!({ "type": "string", "description": "the whole fact, understandable on its own" })),
                ("?from", day.clone()),
                ("?until", day),
                ("?replaces", json!({ "type": "string", "description": "a note such as n3" })),
            ],
        );
        let forget = spec(
            "forget",
            "Erase a note the person wants gone.",
            &[("note", json!({ "type": "string", "description": "such as n3" }))],
        );
        vec![
            desk_tool(desk, remember, Effect::Keep, |desk, a| async move {
                let (from, until) = (text(&a, "from"), text(&a, "until"));
                let days = match (from, until) {
                    ("", "") => None,
                    ("", d) | (d, "") => Some((d, d)),
                    both => Some(both),
                };
                let replaces = match text(&a, "replaces") {
                    "" => None,
                    reference => match split_ref(reference) {
                        Some(('n', id)) => Some(id),
                        _ => return Err(ToolError::Arguments(format!("{reference} is not a note like n3"))),
                    },
                };
                // A model that mixes these up would lose the usual fact for good.
                if let (Some(_), Some(old)) = (days, replaces)
                    && desk.store.note(desk.space, old).is_ok_and(|n| n.days.is_none())
                {
                    return Err(ToolError::Arguments(format!(
                        "n{old} is a usual fact, and something for certain days does not replace it. \
                         Nothing was saved. Call remember again without replaces, and both will be kept"
                    )));
                }
                let id = desk
                    .store
                    .add_note(desk.space, text(&a, "text"), days, desk.message, replaces)
                    .map_err(|e| ToolError::Failed(e.to_string()))?;
                let mut view = format!("Saved as n{id}: {}", text(&a, "text"));
                if let Some((from, until)) = days {
                    view += &if from == until { format!(" (only {from})") } else { format!(" ({from} to {until})") };
                }
                if let Some(old) = replaces {
                    desk.let_go([format!("n{old}")]);
                    view += &format!(". It replaces n{old}");
                }
                Ok(Output::data(json!({ "note": format!("n{id}") })).view(view))
            }),
            desk_tool(desk, forget, Effect::Keep, |desk, a| async move {
                let reference = text(&a, "note");
                if !matches!(split_ref(reference), Some(('n', _))) {
                    return Err(ToolError::Arguments(format!("{reference:?} is not a note like n3")));
                }
                let gone = desk.store.forget(desk.space, reference).map_err(|e| ToolError::Failed(e.to_string()))?;
                desk.let_go(gone.gone);
                let transcript = match gone.transcript {
                    Some(id) => format!(
                        " The message it came from (m{id}) is still in the transcript but will not be recalled. \
                         `nib forget m{id}` erases that too."
                    ),
                    None => String::new(),
                };
                Ok(Output::data(json!({ "forgotten": reference })).view(format!("Forgot {reference}.{transcript}")))
            }),
        ]
    }
}
