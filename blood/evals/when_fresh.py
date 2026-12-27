"""30 more sentences for when.py, by an author who had seen neither the harness nor what it had got wrong (27 December 2026)."""
from datetime import date, timedelta


def once(f): g = lambda d: d == f(g.today); g.once = f; g.today = None; return g


# Monday is 0, Sunday is 6.
def nth(d, weekday, n): return d.weekday() == weekday and (d.day - 1) // 7 + 1 == n
def last_day(d): return (d + timedelta(days=1)).month != d.month
def last_of(d, weekday): return d.weekday() == weekday and (d + timedelta(days=7)).month != d.month
def every(d, start, days): return d >= start and (d - start).days % days == 0
def after(t, weekday): return t + timedelta(days=(weekday - t.weekday() - 1) % 7 + 1)
def coming(t, month, day): return date(t.year + ((month, day) < (t.month, t.day)), month, day)


SAID = [
    # --- repeating
    ("evening-daily", "can you remind me to {} every evening at half past six", lambda d: True, ["18:30"]),
    ("mon-to-fri", "pls ping me monday to friday at 7:45 am to {}", lambda d: d.weekday() < 5, ["07:45"]),
    ("tue-thu", "Every Tuesday and Thursday at quarter to nine in the morning, tell me to {}.",
     lambda d: d.weekday() in (1, 3), ["08:45"]),
    ("weekend-noon", "Remind me to {} on Saturdays and Sundays at noon", lambda d: d.weekday() >= 5, ["12:00"]),
    ("first-monday", "First Monday of every month, 10 am: remind me to {}", lambda d: nth(d, 0, 1), ["10:00"]),
    ("last-friday", "I need a nudge to {} on the last Friday of each month at 16:30", lambda d: last_of(d, 4), ["16:30"]),
    ("second-fourth-wed",
     "Our club meets on the second and the fourth Wednesday of every month, so on those days remind me at 5 in the afternoon to {}",
     lambda d: nth(d, 2, 2) or nth(d, 2, 4), ["17:00"]),
    ("first-and-fifteenth", "remind me on the 1st and the 15th of every month at 9 a.m. to {}",
     lambda d: d.day in (1, 15), ["09:00"]),
    ("month-end", "On the last day of every month, at eight in the evening, please remind me to {}.", last_day, ["20:00"]),
    ("three-a-day", "I have to {} three times a day: at 8 am, 2 pm and 10 pm. Remind me every day please",
     lambda d: True, ["08:00", "14:00", "22:00"]),
    ("two-hourly-work", "Monday to Friday, every two hours from 9 am up to and including 5 pm, remind me to {}",
     lambda d: d.weekday() < 5, ["09:00", "11:00", "13:00", "15:00", "17:00"]),
    ("season-sundays",
     "Every year from the beginning of May until the end of September, remind me each Sunday at 7:15 in the morning to {}",
     lambda d: 5 <= d.month <= 9 and d.weekday() == 6, ["07:15"]),
    ("summer-daily", "in june, july and august remind me every day at 21:15 to {}",
     lambda d: d.month in (6, 7, 8), ["21:15"]),
    ("yearly-date", "Every year on October 12th at half past nine in the morning, remind me to {}",
     lambda d: (d.month, d.day) == (10, 12), ["09:30"]),
    ("yearly-ordinal", "Please remind me to {} each year on the second Sunday in May, at 10 o'clock in the morning.",
     lambda d: d.month == 5 and nth(d, 6, 2), ["10:00"]),
    ("six-weekly", "Every six weeks, counting from Monday 4 January 2027, remind me at 7:30 am to {}",
     lambda d: every(d, date(2027, 1, 4), 42), ["07:30"]),
    ("two-weekly", "remind me to {} every 2 weeks on thursday at 6 pm, the count starts on Thursday January 14, 2027",
     lambda d: every(d, date(2027, 1, 14), 14), ["18:00"]),
    ("quarterly", "Remind me to {} on the first day of January, April, July and October, at eleven in the morning.",
     lambda d: d.day == 1 and d.month in (1, 4, 7, 10), ["11:00"]),
    ("de-tue-fri", "Erinner mich bitte jeden Dienstag und jeden Freitag um 18:30 Uhr an Folgendes: {}",
     lambda d: d.weekday() in (1, 4), ["18:30"]),
    ("nl-first-tuesday", "Stuur me elke eerste dinsdag van de maand om kwart over acht 's avonds een herinnering: {}",
     lambda d: nth(d, 1, 1), ["20:15"]),
    ("fr-not-sunday", "Rappelle-moi tous les jours sauf le dimanche à 7 h 40 du matin : {}",
     lambda d: d.weekday() != 6, ["07:40"]),
    ("es-fifth", "Recuérdame esto el día 5 de cada mes a las nueve y media de la mañana: {}",
     lambda d: d.day == 5, ["09:30"]),
    # --- once
    ("it-tomorrow", "Ricordami domani alle otto di sera: {}", once(lambda t: t + timedelta(days=1)), ["20:00"]),
    ("day-after-tomorrow", "remind me the day after tomorrow at 3 in the afternoon to {}",
     once(lambda t: t + timedelta(days=2)), ["15:00"]),
    ("pt-ten-days", "Daqui a dez dias, às 15h30, manda-me um lembrete: {}",
     once(lambda t: t + timedelta(days=10)), ["15:30"]),
    ("three-weeks", "Exactly three weeks from today, at 10:40 in the morning, I have to {}. Remind me then.",
     once(lambda t: t + timedelta(days=21)), ["10:40"]),
    ("week-from-tomorrow", "Can you remind me to {} a week from tomorrow, at ten past eight in the morning?",
     once(lambda t: t + timedelta(days=8)), ["08:10"]),
    ("first-thursday", "Just once, on the first Thursday after today, at 5:45 pm, remind me to {}",
     once(lambda t: after(t, 3)), ["17:45"]),
    ("third-of-march", "Remind me to {} on the 3rd of March at quarter to ten in the evening, just that one time.",
     once(lambda t: coming(t, 3, 3)), ["21:45"]),
    ("december-19", "one-time reminder for December 19th, 10:30 pm: {}",
     once(lambda t: coming(t, 12, 19)), ["22:30"]),
]
