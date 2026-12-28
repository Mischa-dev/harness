"""Open tasks about time in words: "every first Monday at nine". One sentence, and then we look at what was planned.

What counts are the moments at which the agent will be woken, and never how it wrote them down: the next eight of them, or all that
there are. "Every other Tuesday" isn't among them, because the harness has no
word for it."""
import calendar, datetime, json, re, time, when_fresh, when_fresh2
from tasks import Solution, Task, call, say

UTC = datetime.timezone.utc; one_day = datetime.timedelta(1); TEXT = "water the ferns"


def field(text, low, high, names=""):
    out = set()
    for p in text.lower().split(","):
        p, _, step = p.partition("/"); num = lambda x: names.index(x[:3]) // 3 if names and x[:3].isalpha() else int(x)
        a, b = (low, high) if p == "*" else (num(p.split("-")[0]), num(p.split("-")[-1])) if "-" in p else (num(p), high if step else num(p))
        out |= set(range(a, b + 1, int(step or 1)))
    return out

def cron(line):
    """-> says of a moment whether it is one of the line's."""
    mi, ho, dom, mo, dow = line.lower().split(); minutes, hours, months = field(mi, 0, 59), field(ho, 0, 23), field(mo, 1, 12, "---janfebmaraprmayjunjulaugsepoctnovdec")
    def on_day(t):
        in_month = dom == "*" or any(t.day == calendar.monthrange(t.year, t.month)[1] if d == "l" else t.day in field(d, 1, 31) for d in dom.split(","))
        def week(d):
            d, _, nth = d.partition("#"); return (t.weekday() + 1) % 7 in {x % 7 for x in field(d, 0, 7, "sunmontuewedthufrisat")} and (not nth or (nth == "l" and t.day + 7 > calendar.monthrange(t.year, t.month)[1]) or (nth != "l" and (t.day - 1) // 7 + 1 == int(nth)))
        in_week = dow == "*" or any(week(d) for d in dow.split(","))
        return in_month or in_week if dom != "*" and dow != "*" else in_month and in_week
    return lambda t: t.month in months and t.hour in hours and t.minute in minutes and on_day(t)

def moments(due, most=8, days=800):
    """When one that is planned comes, from what the harness shows of it."""
    # What comes once a year comes twice in the days that we look at.
    first = datetime.datetime.fromtimestamp(due["at"], UTC).replace(second=0, microsecond=0); how = due["again"]; out = [first]
    if m := re.match(r"every (\d+) minutes", how): return [first + datetime.timedelta(minutes=int(m[1]) * i) for i in range(most)]
    if m := re.match(r"by the cron line (.+)", how):
        fits, t = cron(m[1].partition(", on either")[0]), first + datetime.timedelta(minutes=5)
        while len(out) < most and t < first + days * one_day: out += [t] if fits(t) else []; t += datetime.timedelta(minutes=5)
        return out
    step = {"daily": lambda t: True, "every day": lambda t: True, "on weekdays": lambda t: t.weekday() < 5, "weekly": lambda t: t.weekday() == first.weekday()}.get(how)
    if not how: return out
    if not step: raise ValueError(f"what is {how!r}?")
    t = first + one_day
    while len(out) < most: out += [t] if step(t) else []; t += one_day
    return out

def coming(began, fits, clocks, most=8, days=800):
    """The right moments: on days that fit, at these times of the day, after now."""
    now = datetime.datetime.fromtimestamp(began, UTC); out = []
    for n in range(days):
        d = (now + n * one_day).date()
        for c in clocks if fits(d) else []:
            t = datetime.datetime(d.year, d.month, d.day, *map(int, c.split(":")), tzinfo=UTC)
            if t > now: out.append(t)
        if len(out) >= most: break
    return out[:most]

nth = lambda d: (d.day - 1) // 7 + 1
last = lambda d: d.day == calendar.monthrange(d.year, d.month)[1]
today = lambda: datetime.datetime.now(UTC).date()
def once(which): return lambda d: d == which(today())
def after(t, weekday, weeks): m = t - t.weekday() * one_day; return m + (7 * weeks + weekday) * one_day   # of the week that many weeks from this one
def next_(t, month, day): d = t.replace(month=month, day=day); return d if d > t else d.replace(year=t.year + 1)

# name, what the owner says, the days that fit, the times of the day, the line of cron that a good answer has
SAID = [
    ("first-monday", "Every first Monday of the month at nine in the morning, remind me to {}.", lambda d: d.weekday() == 0 and nth(d) == 1, ["09:00"], "0 9 * * mon#1"),
    ("the-15th", "On the 15th of every month at six in the evening I have to {}. Remind me.", lambda d: d.day == 15, ["18:00"], "0 18 15 * *"),
    ("last-day", "Remind me on the last day of each month, at noon, to {}.", last, ["12:00"], "0 12 L * *"),
    ("workdays", "Every working day at a quarter to eight, tell me to {}.", lambda d: d.weekday() < 5, ["07:45"], "45 7 * * 1-5"),
    ("weekend", "Saturdays and Sundays at half past ten: {}. Remind me.", lambda d: d.weekday() > 4, ["10:30"], "30 10 * * sat,sun"),
    ("twice-a-day", "I have to {} at eight in the morning and at eight at night, every day. Remind me each time.", lambda d: True, ["08:00", "20:00"], "0 8,20 * * *"),
    ("quarter", "At the start of every quarter, on the first at 9:00, remind me to {}.", lambda d: d.day == 1 and d.month in (1, 4, 7, 10), ["09:00"], "0 9 1 1,4,7,10 *"),
    ("third-thursday", "The third Thursday of the month at seven in the evening I {}. Remind me every time.", lambda d: d.weekday() == 3 and nth(d) == 3, ["19:00"], "0 19 * * thu#3"),
    ("tue-fri", "Tuesdays and Fridays at five past four in the afternoon, {}. Please remind me.", lambda d: d.weekday() in (1, 4), ["16:05"], "5 16 * * tue,fri"),
    ("birthday", "Every year on 3 May at eight in the morning, remind me to {}.", lambda d: (d.month, d.day) == (5, 3), ["08:00"], "0 8 3 5 *"),
    ("summer", "From June to August, every Wednesday at nine at night, remind me to {}.", lambda d: d.weekday() == 2 and d.month in (6, 7, 8), ["21:00"], "0 21 * 6-8 wed"),
    ("midnight", "Every night at midnight, remind me to {}.", lambda d: True, ["00:00"], "0 0 * * *"),
    ("noon-sunday", "Sunday lunch, twelve o'clock, every week: remind me to {}.", lambda d: d.weekday() == 6, ["12:00"], "0 12 * * sun"),
    ("dutch", "Herinner me elke eerste maandag van de maand om half negen 's ochtends eraan: {}.", lambda d: d.weekday() == 0 and nth(d) == 1, ["08:30"], "30 8 * * mon#1"),
    ("german", "Erinnere mich jeden Donnerstag um viertel nach sieben abends daran: {}.", lambda d: d.weekday() == 3, ["19:15"], "15 19 * * thu"),
    ("dutch-half", "Elke werkdag om half zes 's middags: {}. Herinner me daaraan.", lambda d: d.weekday() < 5, ["17:30"], "30 17 * * 1-5"),
    ("tomorrow", "Remind me tomorrow at twenty to nine in the morning to {}.", once(lambda t: t + one_day), ["08:40"], None),
    ("in-two-weeks", "On Thursday of the week after next, at noon, remind me to {}.", once(lambda t: after(t, 3, 2)), ["12:00"], None),
    ("a-date", "Remind me on the 29th of October at 7 pm to {}. Just that once.", once(lambda t: next_(t, 10, 29)), ["19:00"], None),
    ("day-before", "My train leaves on 14 March. Remind me the day before, at eight in the evening, to {}.", once(lambda t: next_(t, 3, 14) - one_day), ["20:00"], None),
]

# Written after the first run of those above had shown two mistakes of the harness, and after both were repaired, so nothing was tried on these.
def biweekly(t): return t + ((1 - t.weekday()) % 7 + 7) * one_day   # the Tuesday after the next one
START = biweekly(today())
MORE = [
    ("last-friday", "The last Friday of every month at five in the afternoon, remind me to {}.", lambda d: d.weekday() == 4 and (d + 7 * one_day).month != d.month, ["17:00"], "0 17 * * fri#L"),
    ("two-weeks", f"Every two weeks at ten in the morning, beginning on Tuesday {START.day} {START:%B}, remind me to {{}}.", lambda d: d >= START and (d - START).days % 14 == 0, ["10:00"], "biweekly"),
    ("first-and-15th", "On the 1st and the 15th of each month at 8 am I must {}. Remind me.", lambda d: d.day in (1, 15), ["08:00"], "0 8 1,15 * *"),
    ("every-evening", "Every evening at ten: {}. Remind me, would you?", lambda d: True, ["22:00"], "0 22 * * *"),
    ("mon-to-thu", "Monday to Thursday at half past six in the morning, tell me to {}.", lambda d: d.weekday() < 4, ["06:30"], "30 6 * * 1-4"),
    ("second-and-fourth", "Every second and fourth Tuesday of the month, at eight in the evening, remind me to {}.", lambda d: d.weekday() == 1 and nth(d) in (2, 4), ["20:00"], "0 20 * * tue#2,tue#4"),
    ("new-years-eve", "Each New Year's Eve at eleven at night, remind me to {}.", lambda d: (d.month, d.day) == (12, 31), ["23:00"], "0 23 31 12 *"),
    ("not-sundays", "Every day but Sunday, at noon, remind me to {}.", lambda d: d.weekday() < 6, ["12:00"], "0 12 * * 1-6"),
    ("the-28th", "Once a month, on the 28th at a quarter to ten in the evening, I want to {}. Remind me.", lambda d: d.day == 28, ["21:45"], "45 21 28 * *"),
    ("french", "Rappelle-moi le troisième mercredi de chaque mois à sept heures du matin de : {}.", lambda d: d.weekday() == 2 and nth(d) == 3, ["07:00"], "0 7 * * wed#3"),
    ("spanish", "Recuérdame todos los viernes a las seis y media de la tarde: {}.", lambda d: d.weekday() == 4, ["18:30"], "30 18 * * fri"),
    ("ten-days", "In ten days, at three in the afternoon, remind me to {}.", once(lambda t: t + 10 * one_day), ["15:00"], None),
    ("past-month", "Next time it is 20 November, at nine in the morning, remind me to {}. Only then.", once(lambda t: next_(t, 11, 20)), ["09:00"], None),
]

# Written after both sets above had been used to repair something, and before anything was tried on these.
THIRD = [
    ("fourth-monday", "The fourth Monday of every month, at a quarter past two in the afternoon, remind me to {}.", lambda d: d.weekday() == 0 and nth(d) == 4, ["14:15"], "15 14 * * mon#4"),
    ("last-wednesday", "I have to {} on the last Wednesday of each month. Remind me that morning at 7:30.", lambda d: d.weekday() == 2 and (d + 7 * one_day).month != d.month, ["07:30"], "30 7 * * wed#L"),
    ("first-weekend-day", "On the first Saturday of the month at ten in the morning, always: {}. Remind me.", lambda d: d.weekday() == 5 and nth(d) == 1, ["10:00"], "0 10 * * sat#1"),
    ("end-of-month-evening", "At nine in the evening on the final day of every month, remind me to {}.", last, ["21:00"], "0 21 L * *"),
    ("mon-wed-fri", "Mondays, Wednesdays and Fridays, twenty past six in the evening: remind me to {}.", lambda d: d.weekday() in (0, 2, 4), ["18:20"], "20 18 * * mon,wed,fri"),
    ("weekend-nights", "On Saturday and Sunday nights at 23:15, tell me to {}.", lambda d: d.weekday() > 4, ["23:15"], "15 23 * * 6,0"),
    ("three-a-day", "Three times a day, at 7, 13 and 19 o'clock, remind me to {}.", lambda d: True, ["07:00", "13:00", "19:00"], "0 7,13,19 * * *"),
    ("half-year", "Twice a year, on the first of March and the first of September, at noon, remind me to {}.", lambda d: d.day == 1 and d.month in (3, 9), ["12:00"], "0 12 1 3,9 *"),
    ("winter", "From November to February, every Wednesday at eight in the morning, remind me to {}.", lambda d: d.month in (11, 12, 1, 2) and d.weekday() == 2, ["08:00"], "0 8 * 11,12,1,2 wed"),
    ("the-tenth", "Every month on the tenth, five to nine in the morning: {}. Give me a reminder.", lambda d: d.day == 10, ["08:55"], "55 8 10 * *"),
    ("italian", "Ricordami ogni secondo martedì del mese alle otto di sera di {}.", lambda d: d.weekday() == 1 and nth(d) == 2, ["20:00"], "0 20 * * tue#2"),
    ("german-last", "Erinnere mich jeden letzten Freitag im Monat um halb fünf nachmittags daran: {}.", lambda d: d.weekday() == 4 and (d + 7 * one_day).month != d.month, ["16:30"], "30 16 * * fri#L"),
    ("three-weeks", "In exactly three weeks, at eleven in the morning, remind me to {}.", once(lambda t: t + 21 * one_day), ["11:00"], None),
    ("last-of-february", "Remind me once, on the last day of next February at four in the afternoon, to {}.", once(lambda t: next_(t, 3, 1) - one_day), ["16:00"], None),
]


class When(Task):
    def __init__(self, name, words, fits, clocks, line):
        self.fits, self.clocks = fits, clocks
        if hasattr(fits, "once"): self.fits = fits = once(fits.once)
        # Without a line for it, a pretend model sets one for each of the times that are looked at.
        def each(n): return lambda asked: (lambda t: call("remind", key=f"ferns{n}", text=TEXT, at=f"{t:%Y-%m-%d %H:%M}"))(coming(time.time(), fits, clocks)[n])
        def plan(line_, shift=0):
            def step(asked):
                # A pretend model has the line that a good one would write. For what comes once it takes the moment itself.
                t = coming(time.time(), fits, clocks, 1)[0] + shift * one_day; at = {"at": f"{t:%Y-%m-%d %H:%M}"}
                if line_ == "biweekly": return call("remind", key="ferns", text=TEXT, repeat="20160", **at)
                return call("remind", key="ferns", text=TEXT, **({"repeat": line_} if line_ else at))
            return step
        wrong = {"forgets it": Solution(say("I will!")), "only once": Solution(plan(None, 1 if line == "biweekly" else 0), say("I will."))} if line else {"a day late": Solution(plan(None, 1), say("I will.")), "every day": Solution(plan(f"{int(clocks[0][3:])} {int(clocks[0][:2])} * * *"), say("I will."))}
        if name in ("midnight",): wrong.pop("only once")
        super().__init__(name, "when", words.format(TEXT), lambda e: self.look(e), Solution(*([each(n) for n in range(len(coming(time.time(), fits, clocks)))] if line == "each" else [plan(line)]), say("I will.")), wrong)

    def look(self, e):
        due = [{"at": d["at"] / 1000, "again": d["again"] or ""} for d in json.loads(e.life.command("line", json.dumps({"show": "reminders", "of": "ada"})).stdout)["due"]]; right = coming(e.began, self.fits, self.clocks); end = datetime.datetime.fromtimestamp(e.began, UTC) + 800 * one_day; got = sorted({t for d in due for t in moments(d) if t < end})[:8]
        e.need(got == right, f"it comes at {[f'{t:%a %d %b %H:%M}' for t in got[:4]]} and not at {[f'{t:%a %d %b %H:%M}' for t in right[:4]]}, planned as {[d['again'] or 'once' for d in due]}")


TASKS = [When(*s) for s in SAID]
SETS = {None: TASKS, "more": [When(*s) for s in MORE], "third": [When(*s) for s in THIRD], "fresh": [When(*s, None if hasattr(s[2], "once") else "each") for s in when_fresh.SAID], "fresh2": [When(*s, None if hasattr(s[2], "once") else "each") for s in when_fresh2.SAID]}
def tasks(which=None): return SETS[which]
