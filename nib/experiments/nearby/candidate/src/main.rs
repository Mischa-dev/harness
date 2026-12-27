//! One rule added to the official assistant: when the notes do not all fit,
//! those dated close to today go first, nearest first. It does not try to
//! understand the question.

use async_trait::async_trait;
use nib_model::{Request, Response};
use nib_turn::{Brief, Context, Derived, Material, Passage, Selection, Standard};

const DAYS: i32 = 21;

/// Days between today and the nearest day a note is about.
fn distance(note: &Passage, today: jiff::civil::Date) -> Option<i32> {
    let (from, until) = note.days.as_ref()?;
    let days = |to: &str| Some((to.parse::<jiff::civil::Date>().ok()? - today).get_days());
    let (from, until) = (days(from)?, days(until)?);
    Some(if from <= 0 && 0 <= until { 0 } else { from.abs().min(until.abs()) })
}

struct Nearby(Standard);

/// The standard strategy asks `search` which notes matter most. This puts the
/// nearby ones in front of that answer and changes nothing else.
struct View<'a>(&'a dyn Material, jiff::civil::Date);

#[async_trait]
impl Material for View<'_> {
    fn messages(&self, before: Option<&str>, limit: usize) -> Result<Vec<Passage>, String> {
        self.0.messages(before, limit)
    }
    fn notes(&self, limit: usize) -> Result<Vec<Passage>, String> {
        self.0.notes(limit)
    }
    fn search(&self, words: &str, limit: usize) -> Result<Vec<Passage>, String> {
        let mut near: Vec<(i32, Passage)> = vec![];
        for note in self.0.notes(500)? {
            if let Some(d) = distance(&note, self.1).filter(|d| *d <= DAYS) {
                near.push((d, note));
            }
        }
        near.sort_by_key(|(d, _)| *d);
        let mut all: Vec<Passage> = near.into_iter().map(|(_, note)| note).collect();
        all.extend(self.0.search(words, limit)?);
        Ok(all)
    }
    fn derived(&self, key: &str) -> Result<Option<Derived>, String> {
        self.0.derived(key)
    }
    fn keep_derived(&self, key: &str, derived: &Derived) -> Result<(), String> {
        self.0.keep_derived(key, derived)
    }
    async fn infer(&self, request: Request) -> Result<Response, String> {
        self.0.infer(request).await
    }
}

#[async_trait]
impl Context for Nearby {
    async fn select(&self, brief: &Brief, material: &dyn Material) -> Result<Selection, String> {
        let today = brief.now.day.parse().map_err(|e: jiff::Error| e.to_string())?;
        self.0.select(brief, &View(material, today)).await
    }
}

fn main() -> std::process::ExitCode {
    let roomy = || Standard { notes_bytes: 16_000, ..Standard::default() };
    nib::cli::main(
        nib::Edition::standard()
            .context("more-room", roomy())
            .context("nearby", Nearby(Standard::default()))
            .context("nearby-and-room", Nearby(roomy())),
    )
}
