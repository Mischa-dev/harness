//! Time: the clock, local days, and the few date phrases people type.

use jiff::{
    Timestamp, ToSpan, Zoned,
    civil::{Date, DateTime, Time, Weekday},
    tz::TimeZone,
};
use nib_turn::Now;

/// All time in the assistant comes from here, so a demo or a test can choose it.
pub trait Clock: Send + Sync {
    fn unix(&self) -> i64;
}

pub struct System;

impl Clock for System {
    fn unix(&self) -> i64 {
        Timestamp::now().as_second()
    }
}

/// A clock that starts at a chosen instant and then runs normally.
pub struct Shifted {
    start: i64,
    since: std::time::Instant,
}

impl Shifted {
    pub fn new(start: i64) -> Self {
        Self { start, since: std::time::Instant::now() }
    }
}

impl Clock for Shifted {
    fn unix(&self) -> i64 {
        self.start + self.since.elapsed().as_secs() as i64
    }
}

pub fn zone(name: &str) -> Result<TimeZone, String> {
    if name.is_empty() {
        return Ok(TimeZone::system());
    }
    TimeZone::get(name).map_err(|_| format!("{name} is not a time zone I know, try one like America/New_York"))
}

pub fn system_zone() -> String {
    name(&TimeZone::system())
}

/// Some computers do not say what their time zone is called. An empty name
/// means the computer's own zone, which [`zone`] understands.
fn name(zone: &TimeZone) -> String {
    match zone.iana_name() {
        Some(name) => name.into(),
        None if *zone == TimeZone::UTC => "UTC".into(),
        None => String::new(),
    }
}

pub fn local(unix: i64, zone: &TimeZone) -> Zoned {
    Timestamp::from_second(unix).unwrap_or(Timestamp::UNIX_EPOCH).to_zoned(zone.clone())
}

pub fn now(unix: i64, zone: &TimeZone) -> Now {
    let local = local(unix, zone);
    Now {
        unix,
        day: local.date().to_string(),
        time: local.strftime("%H:%M").to_string(),
        weekday: local.strftime("%A").to_string(),
        zone: name(zone),
    }
}

/// `Thu 3 Apr 19:00`, with the year only when it is not this year.
pub fn friendly(unix: i64, now: i64, zone: &TimeZone) -> String {
    let (then, today) = (local(unix, zone), local(now, zone));
    let days = (then.date() - today.date()).get_days();
    let time = then.strftime("%H:%M");
    match days {
        0 => format!("today {time}"),
        1 => format!("tomorrow {time}"),
        -1 => format!("yesterday {time}"),
        _ if then.year() == today.year() => then.strftime("%a %-d %b %H:%M").to_string(),
        _ => then.strftime("%a %-d %b %Y %H:%M").to_string(),
    }
}

/// Parse a local wall-clock time such as `2031-04-03T19:00` in a zone. A time
/// skipped or repeated by a clock change resolves the way calendars do.
pub fn at_local(text: &str, zone: &TimeZone) -> Result<i64, String> {
    let bad = || format!("{text:?} is not a local time like 2031-04-03T19:00");
    let civil: DateTime = text.trim().replace(' ', "T").parse().map_err(|_| bad())?;
    Ok(civil.to_zoned(zone.clone()).map_err(|_| bad())?.timestamp().as_second())
}

const MONTHS: [&str; 12] = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
];
const DAYS: [(&str, Weekday); 7] = [
    ("monday", Weekday::Monday),
    ("tuesday", Weekday::Tuesday),
    ("wednesday", Weekday::Wednesday),
    ("thursday", Weekday::Thursday),
    ("friday", Weekday::Friday),
    ("saturday", Weekday::Saturday),
    ("sunday", Weekday::Sunday),
];

fn words(text: &str) -> Vec<String> {
    text.to_lowercase()
        .split(|c: char| !(c.is_alphanumeric() || c == ':' || c == '-'))
        .filter(|w| !w.is_empty())
        .map(str::to_string)
        .collect()
}

fn month(word: &str) -> Option<i8> {
    let i = MONTHS.iter().position(|m| *m == word || (word.len() == 3 && m.starts_with(word)))?;
    // "may" is usually a verb, so it only counts next to a number. See `day_in`.
    Some(i as i8 + 1)
}

fn number(word: &str) -> Option<i8> {
    word.trim_end_matches(['s', 't', 'n', 'd', 'r', 'h']).parse().ok()
}

/// The day a phrase is about, if it names one, as a local date. Bare dates and
/// weekdays mean the next one, unless the words point to the past.
pub fn day_in(text: &str, today: Date) -> Option<Date> {
    let words = words(text);
    let past = ["was", "were", "did", "met", "went", "ago", "last"].iter().any(|w| words.iter().any(|x| x == w));
    for (i, word) in words.iter().enumerate() {
        let next = words.get(i + 1).map_or("", String::as_str);
        let previous = if i > 0 { words[i - 1].as_str() } else { "" };
        match word.as_str() {
            "today" | "tonight" => return Some(today),
            "tomorrow" => return today.tomorrow().ok(),
            "yesterday" => return today.yesterday().ok(),
            "days" if next == "ago" => {
                return previous.parse::<i64>().ok().and_then(|n| today.checked_sub(n.days()).ok());
            }
            "days" if i > 1 && words[i - 2] == "in" => {
                return previous.parse::<i64>().ok().and_then(|n| today.checked_add(n.days()).ok());
            }
            _ => {}
        }
        if word.len() == 10
            && let Ok(date) = word.parse::<Date>()
        {
            return Some(date);
        }
        if let Some(month) = month(word)
            && let Some(day) =
                number(next).or_else(|| number(if previous == "of" && i > 1 { &words[i - 2] } else { previous }))
        {
            let year = words.get(i + 2).or(words.get(i + 1)).and_then(|y| y.parse::<i16>().ok()).filter(|y| *y > 1900);
            let date = Date::new(year.unwrap_or(today.year()), month, day).ok()?;
            // Without a year, "January 5" said in December means next month.
            let far_past = year.is_none() && !past && date < today.checked_sub(180.days()).ok()?;
            return if far_past { date.checked_add(1.year()).ok() } else { Some(date) };
        }
        if let Some((_, weekday)) =
            DAYS.iter().find(|(name, _)| name == word || (word.len() == 3 && name.starts_with(word.as_str())))
        {
            if previous == "last" || (past && previous != "next") {
                return today.nth_weekday(-1, *weekday).ok();
            }
            if today.weekday() == *weekday && previous != "next" {
                return Some(today);
            }
            return today.nth_weekday(1, *weekday).ok();
        }
    }
    None
}

/// The time of day a phrase names, such as `7pm`, `19:30`, `noon` or `at 9`.
pub fn time_in(text: &str) -> Option<Time> {
    let words = words(text);
    for (i, word) in words.iter().enumerate() {
        match word.as_str() {
            "noon" => return Some(Time::constant(12, 0, 0, 0)),
            "midnight" => return Some(Time::constant(0, 0, 0, 0)),
            _ => {}
        }
        let next = words.get(i + 1).map_or("", String::as_str);
        let (digits, suffix) = match word.find(|c: char| c.is_ascii_alphabetic()) {
            Some(at) => word.split_at(at),
            None => (word.as_str(), if matches!(next, "am" | "pm") { next } else { "" }),
        };
        let after_at = i > 0 && words[i - 1] == "at";
        if !(digits.contains(':') || after_at || matches!(suffix, "am" | "pm")) || !matches!(suffix, "" | "am" | "pm") {
            continue;
        }
        let (hour, minute) = digits.split_once(':').unwrap_or((digits, "0"));
        let (Ok(mut hour), Ok(minute)) = (hour.parse::<i8>(), minute.parse::<i8>()) else { continue };
        match suffix {
            "pm" if hour < 12 => hour += 12,
            "am" if hour == 12 => hour = 0,
            _ => {}
        }
        if let Ok(time) = Time::new(hour, minute, 0, 0) {
            return Some(time);
        }
    }
    None
}

/// The instant a phrase means, such as `tomorrow at 9`, `in 20 minutes`,
/// `friday 7pm` or `2031-04-03 19:00`. `None` when it names no time.
pub fn moment_in(text: &str, now: &Zoned) -> Option<Zoned> {
    let words = words(text);
    for (i, word) in words.iter().enumerate() {
        if word != "in" {
            continue;
        }
        let n: i64 = match words.get(i + 1).map(String::as_str) {
            Some("a" | "an" | "one") => 1,
            Some(n) => match n.parse() {
                Ok(n) => n,
                Err(_) => continue,
            },
            None => continue,
        };
        let span = match words.get(i + 2).map(|u| u.trim_end_matches('s')) {
            Some("second" | "sec") => n.seconds(),
            Some("minute" | "min") => n.minutes(),
            Some("hour" | "hr") => n.hours(),
            Some("week") => (n * 7).days(),
            _ => continue,
        };
        return now.checked_add(span).ok();
    }
    let (day, time) = (day_in(text, now.date()), time_in(text));
    let when = match (day, time) {
        (None, None) => return None,
        (Some(day), time) => day.to_datetime(time.unwrap_or(Time::constant(9, 0, 0, 0))),
        (None, Some(time)) => now.date().to_datetime(time),
    };
    let mut when = when.to_zoned(now.time_zone().clone()).ok()?;
    if day.is_none() && when <= *now {
        when = when.checked_add(1.day()).ok()?;
    }
    Some(when)
}

/// The next occurrence of a repeating local time, strictly after `after`.
/// Wall-clock time stays fixed across daylight saving changes.
pub fn next_repeat(local: &str, repeat: &str, after: i64, zone: &TimeZone) -> Option<(String, i64)> {
    let mut civil: DateTime = local.parse().ok()?;
    let after = self::local(after, zone).datetime();
    let step = match repeat {
        "daily" => 1.day(),
        "weekdays" => 1.day(),
        "weekly" => 7.days(),
        "monthly" => 1.month(),
        _ => return None,
    };
    let start = civil;
    // Count from the start so that the 31st does not drift to the 28th.
    let mut n = 0i64;
    loop {
        n += 1;
        civil = start.checked_add(step.checked_mul(n).ok()?).ok()?;
        let weekend = matches!(civil.weekday(), Weekday::Saturday | Weekday::Sunday);
        if civil > after && !(repeat == "weekdays" && weekend) {
            let unix = civil.to_zoned(zone.clone()).ok()?.timestamp().as_second();
            return Some((civil.strftime("%Y-%m-%dT%H:%M").to_string(), unix));
        }
        if n > 100_000 {
            return None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn thursday() -> Zoned {
        "2031-04-03T17:00[America/New_York]".parse().unwrap()
    }
    fn day(text: &str) -> Option<String> {
        day_in(text, thursday().date()).map(|d| d.to_string())
    }
    fn moment(text: &str) -> Option<String> {
        moment_in(text, &thursday()).map(|z| z.strftime("%Y-%m-%dT%H:%M").to_string())
    }

    #[test]
    fn days() {
        assert_eq!(day("Where am I going tonight?").as_deref(), Some("2031-04-03"));
        assert_eq!(day("where on April 10?").as_deref(), Some("2031-04-10"));
        assert_eq!(day("on the 10th of April").as_deref(), Some("2031-04-10"));
        assert_eq!(day("next Thursday").as_deref(), Some("2031-04-10"));
        assert_eq!(day("where did we meet on Tuesday").as_deref(), Some("2031-04-01"));
        assert_eq!(day("January 5").as_deref(), Some("2031-01-05"));
        let december = thursday().date().with().month(12).build().unwrap();
        assert_eq!(day_in("January 5", december).unwrap().to_string(), "2032-01-05");
        assert_eq!(day("I may be late").as_deref(), None);
    }

    #[test]
    fn moments() {
        assert_eq!(moment("tomorrow at 9").as_deref(), Some("2031-04-04T09:00"));
        assert_eq!(moment("in 20 minutes").as_deref(), Some("2031-04-03T17:20"));
        assert_eq!(moment("at 7:30pm").as_deref(), Some("2031-04-03T19:30"));
        assert_eq!(moment("at 8am").as_deref(), Some("2031-04-04T08:00"));
        assert_eq!(moment("friday 7 pm").as_deref(), Some("2031-04-04T19:00"));
        assert_eq!(moment("buy milk"), None);
    }

    #[test]
    fn repeats_keep_wall_time_across_a_clock_change() {
        let zone = zone("America/New_York").unwrap();
        let before = at_local("2031-03-08T09:00", &zone).unwrap();
        let (local, unix) = next_repeat("2031-03-08T09:00", "daily", before, &zone).unwrap();
        assert_eq!(local, "2031-03-09T09:00");
        assert_eq!(unix - before, 23 * 3600);
        let feb = at_local("2031-02-28T09:00", &zone).unwrap();
        assert_eq!(next_repeat("2031-01-31T09:00", "monthly", feb, &zone).unwrap().0, "2031-03-31T09:00");
    }
}
