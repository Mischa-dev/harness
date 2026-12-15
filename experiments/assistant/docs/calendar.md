# The calendar

Your calendars, read by CalDAV or from an ICS address. With one connected, the assistant sees today and tomorrow at the top of every turn, lists any other range, finds free time, adds, moves and cancels events in a calendar it may change, and prepares a short brief before each meeting with other people.

It is a part of its own: `src/parts/calendar.ts`, with the reading and writing in `src/calendar/` (`ical.ts` reads and writes iCalendar, `caldav.ts` speaks to the server, `slots.ts` finds free time, `store.ts` keeps the copy, `prep.ts` the briefs). What the model is told is `prompts/calendar.md` and, for a brief, `prompts/meeting-prep.md`. To leave it out, put `"calendar"` in `parts.without`.

The easiest way to connect one is Welcome, step "Connect your things" ([connections.md](connections.md)). This page is the whole of it.

## Connecting a calendar

Each calendar has a short name under `settings.calendar.calendars`.

**CalDAV** (Fastmail, iCloud, Nextcloud, Radicale and most others): the address of the calendar *collection* (the folder of one calendar, not the server's front page), your user name, and an app password kept as a secret:

```json config
{
  "settings": {
    "secrets": {
      "CALENDAR_PASSWORD": { "env": "CALENDAR_PASSWORD", "for": ["calendar"], "about": "the app password of my calendar" }
    },
    "calendar": {
      "calendars": {
        "work": { "kind": "caldav", "url": "https://caldav.fastmail.com/dav/calendars/user/sam@fastmail.com/Default/", "user": "sam@fastmail.com", "secret": "CALENDAR_PASSWORD", "label": "Work" }
      },
      "me": ["sam@fastmail.com"]
    }
  }
}
```

```sh
assistant keys set CALENDAR_PASSWORD
```

**ICS**: an address of a calendar file. It is read only. Most such addresses are private (Google Calendar's "Secret address in iCal format", under Settings, your calendar), so keep the address itself in a secret and write `{{secret:NAME}}`:

```json config
{
  "settings": {
    "secrets": {
      "FAMILY_ICS": { "env": "FAMILY_ICS", "for": ["calendar"], "about": "the private address of the family calendar" }
    },
    "calendar": {
      "calendars": { "family": { "kind": "ics", "url": "{{secret:FAMILY_ICS}}", "label": "Family" } }
    }
  }
}
```

Every secret a calendar names must list `"calendar"` in its `for`, or it is never filled in; the settings check says so when it does not. With `user`, the secret is sent as a password; without, as a bearer token. A value is filled in just before the request and is never stored, logged or shown, and an error names the calendar, never its address.

## The settings

All under `settings.calendar`. Only name what you change.

| Setting | Default | Meaning |
|---|---|---|
| `calendars` | `{}` | Your calendars by name: `kind` (`caldav` or `ics`), `url`, and optionally `user`, `secret`, `label`, `writable` (`false`: never change it), `enabled` (`false`: stop reading it). |
| `syncMinutes` | `15` | Read each calendar again every this many minutes. |
| `daysBack` | `30` | Days of the past kept, for "when did we last meet". |
| `daysAhead` | `60` | Days ahead kept. |
| `default` | `""` | The calendar new events go to. Empty: the first one that can be changed. |
| `me` | `[]` | Your own email addresses, so a meeting is "with people" only when someone else is in it. |
| `workHours` | `["09:00", "17:00"]` | The hours free time is looked for in, in your timezone. |
| `workDays` | `["mon", "tue", "wed", "thu", "fri"]` | The days free time is looked for on. |
| `bufferMinutes` | `10` | Minutes kept free before and after a meeting. |
| `slotMinutes` | `15` | Free time starts on a multiple of this many minutes. |
| `section` | `true` | Today's and tomorrow's events at the top of every turn. |
| `sectionMaxEvents` | `12` | At most this many events a day in that list. |
| `meetingPrep` | see below | The brief before a meeting. |

`meetingPrep` has `enabled` (`true`), `minutesBefore` (`30`), `by` (`"model"` or `"code"`), `lane` (`"background"`) and `skip` (words in a title that mean no brief, such as `"lunch"`). Name only the keys you change:

```json config
{ "settings": { "calendar": { "meetingPrep": { "by": "code", "skip": ["lunch", "focus"] } } } }
```

## How it reads

Each calendar is read on the timer into a copy in the database (the table `calendar_resources`: each event as the server sent it, with its ETag). Everything the assistant shows or plans from comes out of that copy, so a slow server never holds up a turn and the list at the top of a turn costs no request. A calendar that failed is tried again sooner. `calendar_list` with `refresh` reads again first.

From CalDAV it asks for the days between `daysBack` and `daysAhead` (a `calendar-query` REPORT with a time range). An ICS address is fetched whole.

What it understands of iCalendar:

- Events (`VEVENT`) with a start and an end or a duration, whole-day events, places, descriptions, the organiser and the people in it with their answers.
- Times in UTC, in a named timezone (`TZID=Europe/Amsterdam`, and the Windows names Outlook writes), or floating (read in your timezone). Summer time is handled by the timezone database, not by the file.
- Repeats (`RRULE`) by day, week, month and year, with `COUNT`, `UNTIL`, `INTERVAL`, `BYDAY` (also "the second Tuesday", "the last Friday"), `BYMONTHDAY` and `BYMONTH`; extra dates (`RDATE`), left-out dates (`EXDATE`), and single instances moved or changed (`RECURRENCE-ID`). A cancelled instance is left out.

## The tools

| Tool | What it does |
|---|---|
| `calendar_list` | Events in a range (default: the next seven days), from the copy. Each line names the event as `<calendar>/<uid>`. `search`, `calendars`, `details` (description and everyone in it), `refresh`. |
| `calendar_find_time` | Free time of a given length, inside working hours, with the buffer kept, across every calendar (or the ones named). Gives the earliest fitting start in each gap and how long the gap lasts. |
| `calendar_add` | Adds an event to a calendar that can be changed: title, start, end or minutes, place, description, people to invite. `restore` puts back an event `calendar_cancel` removed. |
| `calendar_move` | Moves an event. For a repeating one: `at` moves one instance, `whole` the series. |
| `calendar_cancel` | Removes an event, one instance of a repeating one (`at`) or the whole series (`whole`). |

The three that change a calendar are offered only when one can be changed (a CalDAV calendar not marked `writable: false`). Each change goes to the server first, with the event's ETag, so a change made elsewhere in between is never overwritten: the tool says the event changed and reads the calendar again. People in the event may be told by their calendar, so the prompt asks the model to be sure first.

Titles, descriptions and places are often written by other people. `calendar_list` is in the policy's `outside` list, so a turn that read them counts as having read outside content: with the outside-text guard on, what it does next asks first ([security.md](security.md)). A home whose `policy.json` has its own `outside` list keeps it; add `"calendar_list"` there to get the same.

In chat, `/calendar` shows today and tomorrow. The dashboard reads `GET /api/calendar` (with `from` and `to`), and `POST /api/calendar/sync` reads every calendar now.

## The brief before a meeting

For a meeting with at least one other person (from `me`, not declined, no `skip` word in its title), `minutesBefore` the start it prepares a brief and puts it in **Ready for you** ([prepared.md](prepared.md)): who is in it, when you last met them (from the calendar's past), when they were last mentioned in a conversation, and open loops and prepared work that name them.

- `"by": "model"`: a background turn writes the brief from those facts, and may look in memory (`prompts/meeting-prep.md`).
- `"by": "code"`: the facts are the brief, with no model call. It costs nothing.

Each meeting gets one brief. It is withdrawn an hour after the meeting ends. The turn that writes it counts as having read outside content, because an invitation's text is someone else's.

## Undo

- An added event: cancel it with `calendar_cancel`.
- A moved event: move it back with `calendar_move`.
- A removed event: `calendar_add` with `restore` and the name it had puts the same event back. The removed copy is kept for that in the assistant's own store.

## Limits, stated plainly

- `VTIMEZONE` blocks are not read; a `TZID` is looked up by name in the timezone database. A made-up timezone name falls back to your own.
- Repeats by hour, minute or second show at their first time only. `BYSETPOS`, `BYWEEKNO` and `BYYEARDAY` are not read: a rule that uses them is followed without that part, so it may show more instances than the calendar has.
- An ICS calendar is read only. Google Calendar does not speak CalDAV with a password; use its ICS address, or Google's own tool server ([connections.md](connections.md)).
- Only events: no to-dos (`VTODO`) or free/busy requests to the server. Free time is worked out from the copy.
- Invitations are not answered; a new event with people in it relies on the server to send the invitations, which most do and some do not.
