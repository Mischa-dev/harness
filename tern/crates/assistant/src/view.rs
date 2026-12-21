//! The authorized view a context strategy reads. Built by the host for one
//! identity and one conversation. A temporary chat gets an in-memory view with
//! no notes, so temporary chats have no personal recall.

use crate::store::{Note, Store, StoredMessage};
use std::sync::Mutex;
use tern_turn::context::{Kind, MemView, Passage, SourceView};

pub struct DbView<'a> {
    pub store: &'a Mutex<Store>,
    pub identity: String,
    pub conversation: Option<i64>,
    /// Whether this identity's notes may be read in this conversation.
    pub notes_allowed: bool,
}

fn msg_passage(m: &StoredMessage) -> Passage {
    Passage {
        id: format!("msg:{}", m.id),
        kind: Kind::Message,
        date: m.local_date.clone(),
        role: Some(m.role),
        text: m.message.text(),
    }
}

pub fn note_passage(n: &Note) -> Passage {
    Passage {
        id: format!("note:{}", n.id),
        kind: Kind::Note,
        date: n.local_date.clone(),
        role: None,
        text: n.text.clone(),
    }
}

impl SourceView for DbView<'_> {
    fn recent(&self, limit: usize) -> Vec<Passage> {
        let Some(c) = self.conversation else {
            return vec![];
        };
        self.store
            .lock()
            .unwrap()
            .messages(c, 0, limit)
            .unwrap_or_default()
            .iter()
            .filter(|m| !m.message.text().is_empty())
            .map(msg_passage)
            .collect()
    }
    fn older(&self, skip: usize, limit: usize) -> Vec<Passage> {
        let Some(c) = self.conversation else {
            return vec![];
        };
        self.store
            .lock()
            .unwrap()
            .messages(c, skip, limit)
            .unwrap_or_default()
            .iter()
            .filter(|m| !m.message.text().is_empty())
            .map(msg_passage)
            .collect()
    }
    fn notes(&self, limit: usize) -> Vec<Passage> {
        if !self.notes_allowed {
            return vec![];
        }
        let mut v = self
            .store
            .lock()
            .unwrap()
            .notes(&self.identity, false)
            .unwrap_or_default();
        v.truncate(limit);
        v.iter().map(note_passage).collect()
    }
    fn search(&self, terms: &[String], limit: usize) -> Vec<Passage> {
        let s = self.store.lock().unwrap();
        let mut out: Vec<Passage> = vec![];
        if let Some(c) = self.conversation {
            out.extend(
                s.search_messages(c, terms, limit)
                    .unwrap_or_default()
                    .iter()
                    .map(msg_passage),
            );
        }
        if self.notes_allowed {
            let terms: Vec<String> = terms.iter().map(|t| t.to_lowercase()).collect();
            for n in s.notes(&self.identity, false).unwrap_or_default() {
                let t = n.text.to_lowercase();
                if terms.iter().any(|x| t.contains(x)) {
                    out.push(note_passage(&n));
                }
            }
        }
        // Newest first by date, then id order within kind.
        out.sort_by(|a, b| b.date.cmp(&a.date));
        out.truncate(limit);
        out
    }
    fn message_count(&self) -> usize {
        self.conversation
            .map(|c| self.store.lock().unwrap().message_count(c))
            .unwrap_or(0)
    }
}

/// A temporary conversation's view: only its own in-memory messages.
pub fn temporary(messages: &[Passage]) -> MemView {
    MemView {
        messages: messages.to_vec(),
        notes: vec![],
    }
}
