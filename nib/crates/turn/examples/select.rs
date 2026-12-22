//! Run a context strategy on saved material. No model, no assistant, no
//! database: `cargo run -p nib-turn --example select "Where on April 3?"`

use async_trait::async_trait;
use nib_model::{Request, Response};
use nib_turn::{Brief, Context, Derived, Kind, Material, Now, Passage, Standard};

struct Saved(Vec<Passage>);

#[async_trait]
impl Material for Saved {
    fn messages(&self, _: Option<&str>, _: usize) -> Result<Vec<Passage>, String> {
        Ok(vec![])
    }
    fn notes(&self, limit: usize) -> Result<Vec<Passage>, String> {
        Ok(self.0.iter().rev().take(limit).cloned().collect())
    }
    fn search(&self, words: &str, limit: usize) -> Result<Vec<Passage>, String> {
        let hit = |p: &&Passage| words.split_whitespace().any(|w| p.text.contains(w));
        Ok(self.0.iter().filter(hit).take(limit).cloned().collect())
    }
    fn derived(&self, _: &str) -> Result<Option<Derived>, String> {
        Ok(None)
    }
    fn keep_derived(&self, _: &str, _: &Derived) -> Result<(), String> {
        Ok(())
    }
    async fn infer(&self, _: Request) -> Result<Response, String> {
        Err("there is no model here".into())
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), String> {
    let note = |id: &str, at: i64, day: &str, text: &str, only: Option<&str>| Passage {
        id: id.into(),
        kind: Kind::Note,
        at,
        day: day.into(),
        text: text.into(),
        days: only.map(|d| (d.into(), d.into())),
    };
    let saved = Saved(vec![
        note("n1", 1, "2031-03-28", "Choir rehearses Thursdays at North Hall at seven.", None),
        note("n2", 2, "2031-04-01", "Rehearsing at the Library instead. Same time.", Some("2031-04-03")),
    ]);
    let brief = Brief {
        now: Now {
            day: "2031-04-02".into(),
            time: "09:00".into(),
            weekday: "Wednesday".into(),
            zone: "America/New_York".into(),
            unix: 0,
        },
        question: std::env::args().nth(1).unwrap_or("Where on April 3?".into()),
        ..Brief::default()
    };
    let selection = Standard::default().select(&brief, &saved).await?;
    println!("{}", serde_json::to_string_pretty(&selection).map_err(|e| e.to_string())?);
    Ok(())
}
