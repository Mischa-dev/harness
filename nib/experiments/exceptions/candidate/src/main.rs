//! Ways of choosing notes when they do not all fit. Everything else is the
//! official assistant.

use async_trait::async_trait;
use nib_model::{Request, Response};
use nib_turn::{Brief, Context, Derived, Material, Passage, Selection, Standard};

#[derive(Clone, Copy)]
enum First {
    /// Notes dated for today.
    Today,
    /// Notes about the day the question names, then habits of that weekday.
    AskedDay,
}

/// The standard strategy with another opinion about which notes matter most.
/// The standard one asks `search` for that opinion, so only that is replaced.
struct Ranked(First);

struct View<'a> {
    inner: &'a dyn Material,
    first: First,
    brief: &'a Brief,
}

impl View<'_> {
    fn rank(&self, words: &str, limit: usize) -> Result<Vec<Passage>, String> {
        let today: jiff::civil::Date = self.brief.now.day.parse().map_err(|e: jiff::Error| e.to_string())?;
        let about = match self.first {
            First::Today => today,
            First::AskedDay => nib::when::day_in(words, today).unwrap_or(today),
        };
        let (day, weekday) = (about.to_string(), about.strftime("%A").to_string().to_lowercase());
        let notes = self.inner.notes(500)?;
        let mut best: Vec<Passage> = notes.iter().filter(|n| n.days.is_some() && n.applies(&day)).cloned().collect();
        if matches!(self.first, First::Today) {
            best.extend(self.inner.search(words, limit)?);
            return Ok(best);
        }
        // The words of an exception help to find the habit behind it.
        let words = best.iter().fold(words.to_string(), |all, n| all + " " + &n.text);
        let found = self.inner.search(&words, limit)?;
        let habit = |n: &&Passage| n.days.is_none() && n.text.to_lowercase().contains(&weekday);
        best.extend(notes.iter().filter(habit).cloned());
        best.extend(found);
        Ok(best)
    }
}

#[async_trait]
impl Material for View<'_> {
    fn messages(&self, before: Option<&str>, limit: usize) -> Result<Vec<Passage>, String> {
        self.inner.messages(before, limit)
    }
    fn notes(&self, limit: usize) -> Result<Vec<Passage>, String> {
        self.inner.notes(limit)
    }
    fn search(&self, words: &str, limit: usize) -> Result<Vec<Passage>, String> {
        self.rank(words, limit)
    }
    fn derived(&self, key: &str) -> Result<Option<Derived>, String> {
        self.inner.derived(key)
    }
    fn keep_derived(&self, key: &str, derived: &Derived) -> Result<(), String> {
        self.inner.keep_derived(key, derived)
    }
    async fn infer(&self, request: Request) -> Result<Response, String> {
        self.inner.infer(request).await
    }
}

#[async_trait]
impl Context for Ranked {
    async fn select(&self, brief: &Brief, material: &dyn Material) -> Result<Selection, String> {
        Standard::default().select(brief, &View { inner: material, first: self.0, brief }).await
    }
}

fn main() -> std::process::ExitCode {
    let edition = nib::Edition::standard()
        .context("more-room", Standard { notes_bytes: 16_000, ..Standard::default() })
        .context("today-first", Ranked(First::Today))
        .context("asked-day", Ranked(First::AskedDay))
        .context("passages", nib_passages::Passages::default());
    nib::cli::main(edition)
}
