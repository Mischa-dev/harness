//! A context strategy that disagrees with the default one.
//!
//! It never summarizes anything. It works out which day a question is about
//! and sends the few original passages that bear on that day or share its
//! words. An outside author can write this. It uses nothing private.

use async_trait::async_trait;
use nib_turn::{
    Brief, Context, Kind, Material, Passage, Selection,
    context::{preamble, question},
};

#[derive(Clone, Debug)]
pub struct Passages {
    /// Room for passages chosen from everything saved.
    pub chosen_bytes: usize,
    /// Room for the latest messages of this conversation.
    pub recent_bytes: usize,
}

impl Default for Passages {
    fn default() -> Self {
        Self { chosen_bytes: 1_500, recent_bytes: 4_000 }
    }
}

#[async_trait]
impl Context for Passages {
    async fn select(&self, brief: &Brief, material: &dyn Material) -> Result<Selection, String> {
        let today = brief.now.day.parse::<jiff::civil::Date>().map_err(|e| e.to_string())?;
        let about = nib::when::day_in(&brief.question, today).unwrap_or(today);
        let (day, weekday) = (about.to_string(), about.strftime("%A").to_string().to_lowercase());

        // First whatever was said about that very day. Its words then help to
        // find the habit it is an exception to.
        let notes = material.notes(500)?;
        let noted: Vec<String> = notes.iter().map(|n| n.text.clone()).collect();
        let (dated, standing): (Vec<Passage>, Vec<Passage>) = notes.into_iter().partition(|n| n.days.is_some());
        let (mut chosen, mut omitted): (Vec<Passage>, Vec<Passage>) = dated.into_iter().partition(|n| n.applies(&day));
        let words = chosen.iter().fold(brief.question.clone(), |words, n| words + " " + &n.text);
        let found = material.search(&words, 30)?;
        let fits = |n: &Passage| {
            let place = found.iter().position(|f| f.id == n.id);
            let habit = n.text.to_lowercase().contains(&weekday);
            (place.is_some() || habit).then_some((!habit, place.unwrap_or(usize::MAX)))
        };
        let mut related: Vec<_> = vec![];
        for note in standing {
            match fits(&note) {
                Some(rank) => related.push((rank, note)),
                None => omitted.push(note),
            }
        }
        related.sort_by_key(|(rank, _)| *rank);
        chosen.extend(related.into_iter().map(|(_, note)| note));

        // The latest messages here, word for word.
        let (mut recent, mut bytes) = (vec![], 0);
        for passage in material.messages(None, 40)? {
            bytes += passage.text.len();
            if bytes > self.recent_bytes {
                break;
            }
            recent.push(passage);
        }
        // Then statements from other conversations that match, unless a note
        // already says the same.
        let elsewhere = |p: &&Passage| {
            p.kind == Kind::Said
                && !p.text.trim_end().ends_with('?')
                && !recent.iter().any(|r| r.id == p.id)
                && !noted.iter().any(|n| p.text.contains(n.as_str()))
        };
        chosen.extend(found.iter().filter(elsewhere).take(3).cloned());

        let mut out = Selection { system: preamble(brief), ..Selection::default() };
        let mut bytes = 0;
        for passage in chosen {
            let line = passage.line();
            bytes += line.len();
            if bytes > self.chosen_bytes {
                omitted.push(passage);
                continue;
            }
            if out.used.is_empty() {
                out.system.push_str("\n\nWhat the person said that bears on this, in their own words:");
            }
            out.system.push_str("\n- ");
            out.system.push_str(&line);
            out.used.push(passage.id);
        }
        out.omitted = omitted.into_iter().map(|p| p.id).collect();
        for passage in recent.into_iter().rev() {
            out.used.push(passage.id);
            out.messages.push(match passage.kind {
                Kind::Replied => nib_model::Message::assistant(passage.text),
                _ => nib_model::Message::user(passage.text),
            });
        }
        out.messages.push(question(brief));
        Ok(out)
    }
}
