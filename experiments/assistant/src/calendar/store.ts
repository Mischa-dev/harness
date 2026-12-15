// The calendar's settings, its copy of each calendar, and reading events out of that copy.
//
// Each calendar named in settings.calendar.calendars is read on a timer (syncMinutes) into the
// table calendar_resources: one row per CalDAV resource, or one row for a whole ICS file, as
// the server sent it, with its ETag. Everything the assistant shows or plans from is read out
// of that copy, so a slow server never holds up a turn, and the prompt costs no network call.
// A change (add, move, cancel) goes to the server first and the calendar is read again after.
//
// Secrets: a calendar's url and user may hold {{secret:NAME}}, and `secret` names the secret
// that holds its password or token. They are filled in through the secrets part just before a
// request (for the tool name "calendar", so each secret's "for" must list "calendar"), and are
// never stored, logged or shown.

import { Type } from 'typebox'
import type { Assistant } from '../assistant.ts'
import { DAY, MINUTE } from '../clock.ts'
import type { Config } from '../config.ts'
import type { Paths } from '../home.ts'
import { use, type SettingsPart } from '../registry.ts'
import type { Store } from '../store.ts'
import { authHeaders, caldavQuery, icsGet, type Endpoint, type Resource } from './caldav.ts'
import { occurrences, parseCalendar, type Occurrence, type VEvent } from './ical.ts'

export type CalendarEntry = {
  kind: 'caldav' | 'ics'
  url: string
  user?: string
  secret?: string
  label?: string
  writable?: boolean
  enabled?: boolean
}
export type CalendarSettings = {
  calendars: Record<string, CalendarEntry>
  syncMinutes: number
  daysBack: number
  daysAhead: number
  default: string
  me: string[]
  workHours: [string, string]
  workDays: string[]
  bufferMinutes: number
  slotMinutes: number
  section: boolean
  sectionMaxEvents: number
  meetingPrep: { enabled: boolean; minutesBefore: number; by: 'model' | 'code'; lane: string; skip: string[] }
}

const text = (description: string) => Type.String({ description })
const whole = (description: string, minimum = 0, maximum = 100000) => Type.Integer({ description, minimum, maximum })
const flag = (description: string) => Type.Boolean({ description })

export const calendarSettingsPart: SettingsPart = {
  description: 'Your calendars, read by CalDAV or an ICS address: what the assistant sees of your days, the free time it finds, the events it can add, move and cancel, and the briefs before meetings. docs/calendar.md.',
  schema: Type.Object(
    {
      calendars: Type.Record(
        Type.String(),
        Type.Object(
          {
            kind: Type.Union([Type.Literal('caldav'), Type.Literal('ics')], { description: '"caldav": a CalDAV calendar collection (Fastmail, iCloud, Nextcloud, Radicale), which it can also change. "ics": a calendar file at an address, read only.' }),
            url: text('The address of the calendar collection or the .ics file. A private address (one with a token in it) belongs in a secret: write {{secret:NAME}} here instead.'),
            user: Type.Optional(text('The user name for a CalDAV server.')),
            secret: Type.Optional(text('The name of a secret (settings.secrets) that holds the password, app password or token. Its "for" must list "calendar". With a user: sent as a password; without: as a bearer token.')),
            label: Type.Optional(text('A name to show instead of the key, such as "Work".')),
            writable: Type.Optional(flag('False: never change this calendar, even when it is CalDAV. Left out: CalDAV calendars can be changed, ICS ones never.')),
            enabled: Type.Optional(flag('False: stop reading it, keep the entry.')),
          },
          { additionalProperties: false },
        ),
        { description: 'Your calendars, by a short name such as "work" or "family".' },
      ),
      syncMinutes: whole('Read each calendar again every this many minutes.', 1, 1440),
      daysBack: whole('Keep this many days of the past, for "when did we last meet".', 0, 366),
      daysAhead: whole('Keep this many days ahead.', 1, 732),
      default: text('The calendar new events go to, by its name. Empty: the first one that can be changed.'),
      me: Type.Array(Type.String(), { description: 'Your own email addresses, so a meeting counts as "with people" only when someone else is in it, and you are left out of a brief\'s list of who.' }),
      workHours: Type.Tuple([Type.String(), Type.String()], { description: 'The hours free time is looked for in, as ["HH:MM", "HH:MM"] in your timezone, unless a call says otherwise.' }),
      workDays: Type.Array(Type.String(), { description: 'The days free time is looked for on: "mon" to "sun".' }),
      bufferMinutes: whole('Minutes kept free before and after a meeting when free time is looked for.', 0, 240),
      slotMinutes: whole('Free time starts on a multiple of this many minutes (15: 10:00, 10:15, ...).', 1, 120),
      section: flag('Show today\'s and tomorrow\'s events at the top of every turn. The words are prompts/calendar.md.'),
      sectionMaxEvents: whole('At most this many events a day in that list.', 1, 100),
      meetingPrep: Type.Object(
        {
          enabled: Type.Optional(flag('Before a meeting with other people, prepare a short brief: who, when you last met or spoke, and what is open with them. It lands in Ready (prepared work).')),
          minutesBefore: Type.Optional(whole('How many minutes before the start the brief is prepared.', 1, 1440)),
          by: Type.Optional(Type.Union([Type.Literal('model'), Type.Literal('code')], { description: '"model": a background turn writes the brief from the facts code gathered, and can look in memory (prompts/meeting-prep.md). "code": the facts are put together as the brief with no model call, which costs nothing.' })),
          lane: Type.Optional(text('The lane the brief is written in when "by" is "model".')),
          skip: Type.Optional(Type.Array(Type.String(), { description: 'Words in a title that mean no brief, such as "lunch" or "focus". Matched without regard to case.' })),
        },
        { additionalProperties: false, description: 'The brief before a meeting. Name only the keys you change.' },
      ),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
  defaults: {
    calendars: {},
    syncMinutes: 15,
    daysBack: 30,
    daysAhead: 60,
    default: '',
    me: [],
    workHours: ['09:00', '17:00'],
    workDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
    bufferMinutes: 10,
    slotMinutes: 15,
    section: true,
    sectionMaxEvents: 12,
    meetingPrep: { enabled: true, minutesBefore: 30, by: 'model', lane: 'background', skip: [] },
  },
}

export const calendarSettings = (config: Config): CalendarSettings => {
  // The defaults are filled in here too, so code that runs without the part loaded (doctor, setup) reads the same.
  const s = { ...calendarSettingsPart.defaults, ...((config.settings?.calendar as Record<string, unknown> | undefined) ?? {}) } as CalendarSettings
  // meetingPrep is a group: a home that sets one key of it keeps the defaults of the others.
  return { ...s, meetingPrep: { ...(calendarSettingsPart.defaults.meetingPrep as CalendarSettings['meetingPrep']), ...s.meetingPrep } }
}

/** The calendars that are on, by name. */
export const activeCalendars = (config: Config) => Object.entries(calendarSettings(config).calendars).filter(([, c]) => c.enabled !== false)
export const canWrite = (c: CalendarEntry) => c.kind === 'caldav' && c.writable !== false
export const labelOf = (name: string, c: CalendarEntry | undefined) => c?.label || name

// --- secrets and addresses ---------------------------------------------------------------------------

type SecretsApi = { fill(text: string, ctx: { config: Config; paths: Paths; tool: string; what?: string; unknown?: 'leave' | 'refuse' }): { ok: true; text: string } | { ok: false; why: string } }

/** The calendar with its secrets filled in, ready for a request. Throws with a reason that names no value. */
export function endpointOf(name: string, c: CalendarEntry, config: Config, paths: Paths): Endpoint {
  const secrets = use<SecretsApi>('secrets')
  const fill = (value: string) => {
    if (!value.includes('{{secret:')) return value
    if (!secrets) throw Error(`The calendar "${name}" names a secret, and the secrets part is not loaded.`)
    const got = secrets.fill(value, { config, paths, tool: 'calendar', unknown: 'refuse' })
    if (!got.ok) throw Error(got.why)
    return got.text
  }
  const url = fill(c.url)
  if (!/^https?:\/\//i.test(url)) throw Error(`The calendar "${name}" needs an http or https address.`)
  const user = c.user ? fill(c.user) : undefined
  const password = c.secret ? fill(`{{secret:${c.secret}}}`) : undefined
  return { name: labelOf(name, c), url, headers: authHeaders(user, password) }
}

// --- the copy ---------------------------------------------------------------------------------------------

const made = new WeakSet<Store>()
export function table(store: Store): Store {
  if (!made.has(store)) {
    store.db.exec('CREATE TABLE IF NOT EXISTS calendar_resources(calendar TEXT NOT NULL, href TEXT NOT NULL, etag TEXT NOT NULL, ics TEXT NOT NULL, synced INTEGER NOT NULL, PRIMARY KEY(calendar, href))')
    made.add(store)
  }
  return store
}

export type SyncState = { at: number; ok: boolean; error?: string; events?: number }
export const syncState = (store: Store, name: string): SyncState | undefined => {
  try {
    return JSON.parse(store.kv(`calendar:sync:${name}`) ?? 'null') ?? undefined
  } catch {
    return undefined
  }
}

/** Read one calendar from its server into the copy. Gives the number of resources read. */
export async function syncOne(assistant: Assistant, name: string, signal?: AbortSignal): Promise<number> {
  const { config, paths, clock } = assistant
  const store = table(assistant.store)
  const settings = calendarSettings(config)
  const entry = settings.calendars[name]
  if (!entry) throw Error(`There is no calendar called "${name}".`)
  const now = clock.now()
  let end: Endpoint | undefined
  try {
    end = endpointOf(name, entry, config, paths)
    const resources: Resource[] = entry.kind === 'ics' ? [await icsGet(end, signal)] : await caldavQuery(end, now - settings.daysBack * DAY, now + settings.daysAhead * DAY, signal)
    store.tx(() => {
      store.run('DELETE FROM calendar_resources WHERE calendar=?', name)
      for (const r of resources) store.run('INSERT OR REPLACE INTO calendar_resources(calendar, href, etag, ics, synced) VALUES (?,?,?,?,?)', name, r.href, r.etag, r.ics, now)
    })
    store.setKv(`calendar:sync:${name}`, JSON.stringify({ at: now, ok: true, events: resources.length } satisfies SyncState))
    return resources.length
  } catch (e) {
    // An address can carry a private token: it never goes into what is kept or shown.
    const said = e instanceof Error ? e.message : String(e)
    const error = end ? said.split(end.url).join('(the calendar address)') : said
    store.setKv(`calendar:sync:${name}`, JSON.stringify({ at: now, ok: false, error } satisfies SyncState))
    throw Error(error)
  }
}

const running = new WeakMap<Assistant, Set<string>>()
/** Read every calendar that is due. Calendars already being read are left alone. Failures are kept in the sync state, not thrown. */
export async function syncDue(assistant: Assistant, force = false): Promise<void> {
  const now = assistant.clock.now()
  const settings = calendarSettings(assistant.config)
  const busy = running.get(assistant) ?? new Set<string>()
  running.set(assistant, busy)
  const due = activeCalendars(assistant.config).filter(([name]) => {
    if (busy.has(name)) return false
    const last = syncState(assistant.store, name)
    // A failure is tried again sooner than the usual round, but not on every tick.
    const wait = last?.ok === false ? Math.min(settings.syncMinutes, 5) : settings.syncMinutes
    return force || !last || now - last.at >= wait * MINUTE
  })
  await Promise.all(
    due.map(async ([name]) => {
      busy.add(name)
      try {
        await syncOne(assistant, name)
      } catch {
        // Kept in the sync state: the prompt and the connections view say it.
      } finally {
        busy.delete(name)
      }
    }),
  )
}

// --- reading ---------------------------------------------------------------------------------------------

export type CalendarEvent = Occurrence & { calendar: string; href: string; etag: string }
type Row = { calendar: string; href: string; etag: string; ics: string }

/** Parsed resources, kept while they do not change, so a turn does not parse the same file twice. */
const parsed = new WeakMap<Store, Map<string, VEvent[]>>()
function eventsOf(store: Store, row: Row, tz: string): VEvent[] {
  const cache = parsed.get(store) ?? new Map<string, VEvent[]>()
  parsed.set(store, cache)
  const key = `${row.calendar}\n${row.href}\n${row.etag}\n${row.ics.length}\n${tz}`
  let events = cache.get(key)
  if (!events) {
    events = parseCalendar(row.ics, tz)
    if (cache.size > 2000) cache.clear()
    cache.set(key, events)
  }
  return events
}

/** Every event in the copy that overlaps [from, to), earliest first, with where it is kept. */
export function eventsBetween(assistant: Assistant, from: number, to: number, only?: string[]): { events: CalendarEvent[]; problems: string[] } {
  const store = table(assistant.store)
  const tz = assistant.config.timezone
  const names = activeCalendars(assistant.config).map(([n]) => n).filter((n) => !only?.length || only.includes(n))
  const out: CalendarEvent[] = []
  const problems: string[] = []
  for (const name of names) {
    for (const row of store.all<Row>('SELECT calendar, href, etag, ics FROM calendar_resources WHERE calendar=?', name)) {
      const got = occurrences(eventsOf(store, row, tz), from, to)
      problems.push(...got.problems.map((p) => `${name}: ${p}`))
      for (const o of got.list) out.push({ ...o, calendar: name, href: row.href, etag: row.etag })
    }
  }
  out.sort((a, b) => a.start - b.start || a.end - b.end || a.title.localeCompare(b.title))
  return { events: out, problems: [...new Set(problems)] }
}

/** The stored resource that holds an event, by its calendar and uid. */
export function resourceOf(assistant: Assistant, calendar: string, uid: string): Row | undefined {
  const store = table(assistant.store)
  return store.all<Row>('SELECT calendar, href, etag, ics FROM calendar_resources WHERE calendar=?', calendar).find((row) => eventsOf(store, row, assistant.config.timezone).some((e) => e.uid === uid))
}

/** The people in an event other than the owner, once each. */
export function peopleIn(event: Pick<Occurrence, 'attendees' | 'organizer'>, me: string[]): { name?: string; email?: string }[] {
  const mine = new Set(me.map((m) => m.toLowerCase()))
  const seen = new Set<string>()
  const out: { name?: string; email?: string }[] = []
  for (const p of [...(event.organizer ? [event.organizer] : []), ...event.attendees]) {
    const key = (p.email ?? p.name ?? '').toLowerCase()
    if (!key || mine.has(key) || seen.has(key)) continue
    seen.add(key)
    out.push({ ...(p.name ? { name: p.name } : {}), ...(p.email ? { email: p.email } : {}) })
  }
  return out
}
