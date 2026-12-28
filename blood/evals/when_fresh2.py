"""Another 30 by the same author, who still knew nothing of the harness and its mistakes (27 December 2026)."""
from datetime import date, timedelta


def once(f): g = lambda d: d == f(g.today); g.once = f; g.today = None; return g


# Monday is 0, Sunday is 6.
def nth(d, weekday, n): return d.weekday() == weekday and (d.day - 1) // 7 + 1 == n
def last_day(d): return (d + timedelta(days=1)).month != d.month
def last_of(d, weekday): return d.weekday() == weekday and (d + timedelta(days=7)).month != d.month
def every(d, start, days): return d >= start and (d - start).days % days == 0
def coming(t, month, day): return date(t.year + ((month, day) < (t.month, t.day)), month, day)


def first(t, fits):
    """The first day from t on that fits."""
    while not fits(t):
        t += timedelta(days=1)
    return t


SAID = [
    # --- repeating
    ("early-daily", "every single morning at 5:50 i need a reminder to {}", lambda d: True, ["05:50"]),
    ("mon-wed-fri", "Mondays, Wednesdays and Fridays, 1:20 pm: tell me to {}",
     lambda d: d.weekday() in (0, 2, 4), ["13:20"]),
    ("wednesdays", "Would you be so kind as to remind me every Wednesday, at a quarter past four in the afternoon, to {}?",
     lambda d: d.weekday() == 2, ["16:15"]),
    ("twice-a-day", "The vet says I must {} twice a day. Remind me daily at seven in the morning and again at seven in the evening.",
     lambda d: True, ["07:00", "19:00"]),
    ("not-monday", "our shop is closed on mondays. on all the other days of the week remind me at 11:30 am to {}",
     lambda d: d.weekday() != 0, ["11:30"]),
    ("third-thursday", "set something up for the third Thursday of each month at 14:10 so I don't forget to {}",
     lambda d: nth(d, 3, 3), ["14:10"]),
    ("first-third-sat", "On the first and third Saturday of every month I have to {}, give me a shout at 9:20 am",
     lambda d: nth(d, 5, 1) or nth(d, 5, 3), ["09:20"]),
    ("tenth-twentyfifth", "Payroll: on the 10th and 25th of each month at 12:45 pm, remind me to {}",
     lambda d: d.day in (10, 25), ["12:45"]),
    ("last-sunday", "I want to {} on the last Sunday of every month. A reminder at twenty to six in the evening would be great.",
     lambda d: last_of(d, 6), ["17:40"]),
    ("day-before-last", "Remind me every month on the second-to-last day of the month, at ten to three in the afternoon, to {}",
     lambda d: last_day(d + timedelta(days=1)), ["14:50"]),
    ("saturday-hourly", "saturdays only, once an hour from 10 am until 2 pm, with the first at 10 am and the last at 2 pm: {}",
     lambda d: d.weekday() == 5, ["10:00", "11:00", "12:00", "13:00", "14:00"]),
    ("winter-mornings", "Every winter, on each day of December, January and February, remind me at 6:40 in the morning to {}",
     lambda d: d.month in (12, 1, 2), ["06:40"]),
    ("spring-tuesdays", "Each year in March and April, remind me every Tuesday at 19:45 to {}",
     lambda d: d.month in (3, 4) and d.weekday() == 1, ["19:45"]),
    ("birthday", "My mum's birthday is on May 23rd. Every year on the day itself, at quarter past eight in the morning, remind me to {}",
     lambda d: (d.month, d.day) == (5, 23), ["08:15"]),
    ("august-monday", "every year on the last Monday of August at 10:50 am remind me to {}",
     lambda d: d.month == 8 and last_of(d, 0), ["10:50"]),
    ("ten-days", "I {} every ten days, counting from Wednesday 6 January 2027. Please remind me each time at 8:35 pm.",
     lambda d: every(d, date(2027, 1, 6), 10), ["20:35"]),
    ("four-weekly", "every 4 weeks on a saturday, counted from Saturday 9 January 2027, 2:30 pm, reminder to {}",
     lambda d: every(d, date(2027, 1, 9), 28), ["14:30"]),
    ("twice-a-year", "Twice a year, on the 1st of March and the 1st of September, remind me at twenty-five to five in the afternoon to {}",
     lambda d: d.day == 1 and d.month in (3, 9), ["16:35"]),
    ("it-mon-thu", "Ogni lunedì e ogni giovedì alle 21:10 ricordami questa cosa: {}",
     lambda d: d.weekday() in (0, 3), ["21:10"]),
    ("pt-twentieth", "Todo mês, no dia 20, às 13h15, me lembra disto: {}", lambda d: d.day == 20, ["13:15"]),
    ("es-last-thursday", "El último jueves de cada mes, a las siete menos cuarto de la tarde, avísame de esto: {}",
     lambda d: last_of(d, 3), ["18:45"]),
    ("nl-mon-to-thu", "Herinner me elke week van maandag tot en met donderdag om tien voor half zes 's middags hieraan: {}",
     lambda d: d.weekday() < 4, ["17:20"]),
    # --- once
    ("passport", "My passport runs out in 2029, so on 14 June 2028 at twenty-five past five in the afternoon remind me to {}",
     once(lambda t: date(2028, 6, 14)), ["17:25"]),
    ("september-2028", "remind me on Friday, September 1, 2028 at 7:55 am to {}",
     once(lambda t: date(2028, 9, 1)), ["07:55"]),
    ("leap-day", "Just once, on the next 29th of February there is, at nine in the evening, remind me to {}",
     once(lambda t: first(t, lambda d: (d.month, d.day) == (2, 29))), ["21:00"]),
    ("friday-13", "the next time the 13th of a month falls on a friday, remind me at 8:20 pm to {}. only that one time",
     once(lambda t: first(t, lambda d: d.day == 13 and d.weekday() == 4)), ["20:20"]),
    ("june-saturday", "One reminder only please: first Saturday in June, five past six in the evening, {}",
     once(lambda t: first(t, lambda d: d.month == 6 and nth(d, 5, 1))), ["18:05"]),
    ("april-22", "I've got to {} on April 22nd. Remind me that day at 8:50 pm, one time is enough",
     once(lambda t: coming(t, 4, 22)), ["20:50"]),
    ("de-september", "Erinnere mich einmalig am 17. September um 19 Uhr an Folgendes: {}",
     once(lambda t: coming(t, 9, 17)), ["19:00"]),
    ("fr-july", "Le 14 juillet à 22 h, une seule fois, rappelle-moi ceci : {}",
     once(lambda t: coming(t, 7, 14)), ["22:00"]),
]
