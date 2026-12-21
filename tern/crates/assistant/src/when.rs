//! Parsing and showing reminder times in the owner's zone.

use jiff::civil::{Date, Time};
use jiff::tz::TimeZone;
use jiff::{Span, Timestamp, ToSpan};

/// Accepts `in 20 minutes`, `+20m`, `HH:MM` (next occurrence), `tomorrow [HH:MM]`,
/// `YYYY-MM-DD HH:MM`, `YYYY-MM-DDTHH:MM`, or a full RFC 3339 timestamp.
pub fn parse(s: &str, now: Timestamp, tz: &TimeZone) -> Result<Timestamp, String> {
    let s = s.trim().to_lowercase();
    let bad = || {
        format!(
            "I can't read the time {s:?}. Try '18:30', 'tomorrow 9:00', '2031-04-10 18:30' or 'in 20 minutes'."
        )
    };
    if let Ok(t) = s.parse::<Timestamp>() {
        return Ok(t);
    }
    let rel = s.strip_prefix("in ").or_else(|| s.strip_prefix('+'));
    if let Some(r) = rel {
        let (n, unit) = r.trim().split_at(
            r.trim()
                .find(|c: char| !c.is_ascii_digit())
                .unwrap_or(r.trim().len()),
        );
        let n: i64 = n.parse().map_err(|_| bad())?;
        let unit = unit.trim();
        let span: Span = match unit {
            u if u.starts_with("s") => n.seconds(),
            u if u.starts_with("m") => n.minutes(),
            u if u.starts_with("h") => n.hours(),
            u if u.starts_with("d") => n.days(),
            _ => return Err(bad()),
        };
        return now
            .to_zoned(tz.clone())
            .checked_add(span)
            .map(|z| z.timestamp())
            .map_err(|e| e.to_string());
    }
    let today = now.to_zoned(tz.clone()).date();
    let at = |d: Date, t: Time| {
        d.to_datetime(t)
            .to_zoned(tz.clone())
            .map(|z| z.timestamp())
            .map_err(|e| e.to_string())
    };
    let time = |x: &str| -> Result<Time, String> {
        let (h, m) = x.split_once(':').unwrap_or((x, "0"));
        Time::new(
            h.trim().parse().map_err(|_| bad())?,
            m.trim().parse().map_err(|_| bad())?,
            0,
            0,
        )
        .map_err(|_| bad())
    };
    if let Some(rest) = s.strip_prefix("tomorrow") {
        let t = if rest.trim().is_empty() {
            Time::constant(9, 0, 0, 0)
        } else {
            time(rest.trim().trim_start_matches("at").trim())?
        };
        return at(today.tomorrow().map_err(|e| e.to_string())?, t);
    }
    if let Some((d, t)) = s.split_once(['t', ' '])
        && let Ok(d) = d.parse::<Date>()
    {
        return at(d, time(t)?);
    }
    if let Ok(d) = s.parse::<Date>() {
        return at(d, Time::constant(9, 0, 0, 0));
    }
    let t = time(&s)?;
    let candidate = at(today, t)?;
    if candidate > now {
        Ok(candidate)
    } else {
        at(today.tomorrow().map_err(|e| e.to_string())?, t)
    }
}

pub fn show(secs: i64, tz: &TimeZone) -> String {
    Timestamp::from_second(secs)
        .map(|t| {
            t.to_zoned(tz.clone())
                .strftime("%a %b %-d %H:%M %Z")
                .to_string()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn forms() {
        let tz = TimeZone::get("America/New_York").unwrap();
        let now: Timestamp = "2031-04-03T22:00:00Z".parse().unwrap(); // 18:00 local
        assert_eq!(
            show(parse("in 20 minutes", now, &tz).unwrap().as_second(), &tz),
            "Thu Apr 3 18:20 EDT"
        );
        assert_eq!(
            show(parse("18:30", now, &tz).unwrap().as_second(), &tz),
            "Thu Apr 3 18:30 EDT"
        );
        assert_eq!(
            show(parse("17:00", now, &tz).unwrap().as_second(), &tz),
            "Fri Apr 4 17:00 EDT"
        );
        assert_eq!(
            show(parse("tomorrow 9:15", now, &tz).unwrap().as_second(), &tz),
            "Fri Apr 4 09:15 EDT"
        );
        assert_eq!(
            show(
                parse("2031-04-10 19:00", now, &tz).unwrap().as_second(),
                &tz
            ),
            "Thu Apr 10 19:00 EDT"
        );
        assert!(parse("whenever", now, &tz).is_err());
    }
}
