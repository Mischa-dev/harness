//! Local read-only data sources. Installed only when configured.
//!
//! The calendar source reads a JSON file and serves it a page at a time, the
//! way a real calendar API would. The host normalizes every time to UTC epoch
//! milliseconds and adds a local date label, so neither the model nor a script
//! has to do zone arithmetic.

use jiff::Timestamp;
use jiff::tz::TimeZone;
use serde::Deserialize;
use serde_json::{Value, json};
use std::path::PathBuf;
use tern_turn::tools::{Toolbox, tool};

#[derive(Deserialize)]
struct Cal {
    tz: String,
    rehearsals: Vec<Span>,
    pages: Vec<Vec<Ev>>,
    #[serde(default)]
    fail_pages: Vec<usize>,
}

#[derive(Deserialize)]
struct Span {
    start: String,
    end: String,
}

#[derive(Deserialize)]
struct Ev {
    id: String,
    #[serde(default = "one")]
    rev: u32,
    #[serde(default)]
    status: String,
    start: String,
    end: String,
    title: String,
    #[serde(default)]
    attendees: Vec<String>,
}

fn one() -> u32 {
    1
}

fn ts(s: &str) -> Result<Timestamp, String> {
    s.parse::<jiff::Zoned>()
        .map(|z| z.timestamp())
        .or_else(|_| s.parse::<Timestamp>())
        .map_err(|e| format!("bad time {s}: {e}"))
}

fn load(path: &PathBuf) -> Result<(Cal, TimeZone), String> {
    let c: Cal = serde_json::from_str(
        &std::fs::read_to_string(path).map_err(|e| format!("calendar unavailable: {e}"))?,
    )
    .map_err(|e| e.to_string())?;
    let tz = TimeZone::get(&c.tz).map_err(|e| e.to_string())?;
    Ok((c, tz))
}

fn norm(start: &str, end: &str, tz: &TimeZone) -> Result<(i64, i64, String), String> {
    let (s, e) = (ts(start)?, ts(end)?);
    Ok((
        s.as_millisecond(),
        e.as_millisecond(),
        s.to_zoned(tz.clone()).date().to_string(),
    ))
}

#[derive(Deserialize)]
struct Page {
    #[allow(dead_code)]
    week_start: String,
    #[serde(default)]
    page: Option<usize>,
}

#[derive(Deserialize)]
struct Week {
    #[allow(dead_code)]
    week_start: String,
}

pub fn install(path: PathBuf, tb: &mut Toolbox) {
    let p = path.clone();
    tb.add(tool::<Page, _>(
        "calendar_list",
        "List calendar events for a week, one page at a time. Returns {events:[{ref,id,rev,status,start_ms,end_ms,local_date,title,attendees}], next_page}.",
        json!({"type":"object","properties":{"week_start":{"type":"string","description":"YYYY-MM-DD (Monday)"},"page":{"type":"integer","minimum":1}},"required":["week_start"],"additionalProperties":false}),
        move |_ctx, a| {
            let (c, tz) = load(&p)?;
            let page = a.page.unwrap_or(1);
            if c.fail_pages.contains(&page) {
                return Err(format!("calendar page {page} is unavailable (server error)"));
            }
            let evs = c.pages.get(page - 1).ok_or(format!("no page {page}"))?;
            let mut out = vec![];
            for (i, e) in evs.iter().enumerate() {
                let (s, en, d) = norm(&e.start, &e.end, &tz)?;
                out.push(json!({"ref": format!("cal:p{page}:{i}"), "id": e.id, "rev": e.rev, "status": if e.status.is_empty() { "confirmed" } else { &e.status }, "start_ms": s, "end_ms": en, "local_date": d, "title": e.title, "attendees": e.attendees}));
            }
            let next = if page < c.pages.len() { json!(page + 1) } else { Value::Null };
            Ok(json!({"events": out, "next_page": next}))
        },
    ));
    let p = path.clone();
    tb.add(tool::<Week, _>(
        "rehearsals_list",
        "List the user's rehearsal times for a week: {rehearsals:[{local_date,start_ms,end_ms}]}.",
        json!({"type":"object","properties":{"week_start":{"type":"string"}},"required":["week_start"],"additionalProperties":false}),
        move |_ctx, _a| {
            let (c, tz) = load(&p)?;
            let mut out = vec![];
            for r in &c.rehearsals {
                let (s, e, d) = norm(&r.start, &r.end, &tz)?;
                out.push(json!({"local_date": d, "start_ms": s, "end_ms": e}));
            }
            Ok(json!({"rehearsals": out}))
        },
    ));
    let p = path;
    tb.add(tool::<Week, _>(
        "calendar_conflicts",
        "Count calendar events that overlap each rehearsal this week. Returns only dates and counts, never titles: {complete, nights:[{local_date,conflicts}]}.",
        json!({"type":"object","properties":{"week_start":{"type":"string"}},"required":["week_start"],"additionalProperties":false}),
        move |_ctx, _a| {
            let (c, tz) = load(&p)?;
            let mut latest: std::collections::BTreeMap<&str, &Ev> = Default::default();
            for (i, page) in c.pages.iter().enumerate() {
                if c.fail_pages.contains(&(i + 1)) {
                    return Err(format!("calendar page {} is unavailable; no partial count is given", i + 1));
                }
                for e in page {
                    if latest.get(e.id.as_str()).is_none_or(|x| e.rev > x.rev) {
                        latest.insert(&e.id, e);
                    }
                }
            }
            let mut nights = vec![];
            for r in &c.rehearsals {
                let (rs, re, d) = norm(&r.start, &r.end, &tz)?;
                let mut n = 0;
                for e in latest.values().filter(|e| e.status != "cancelled") {
                    let (s, en, _) = norm(&e.start, &e.end, &tz)?;
                    if s < re && rs < en {
                        n += 1;
                    }
                }
                nights.push(json!({"local_date": d, "conflicts": n}));
            }
            Ok(json!({"complete": true, "nights": nights}))
        },
    ));
}
