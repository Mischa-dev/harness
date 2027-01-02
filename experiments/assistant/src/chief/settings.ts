// The chief of staff's settings: config.settings.chief. docs/chief-of-staff.md explains each one.
// To add a setting: add it to the schema and to DEFAULTS here, and read it with
// chiefSettings(config) where it is used. A part of a section that is left out keeps its default,
// so `"chief": { "plan": { "cron": "30 7 * * 1-5" } }` changes only the time of the plan.

import { Type } from 'typebox'
import { parseCron } from '../clock.ts'
import type { Config } from '../config.ts'
import { settingsOf, type SettingsPart } from '../registry.ts'

export type PlanSettings = { enabled: boolean; cron: string; items: number; words: number; mine: number; blocks: boolean; fyi: boolean; withMorning: boolean }
export type TriageSettings = { enabled: boolean; sources: string[]; learn: boolean; quietAfter: number }
export type ReviewSettings = { enabled: boolean; cron: string; words: number; folder: string }
export type TomorrowSettings = { enabled: boolean; cron: string; withReflection: boolean; send: boolean; items: number }
export type ChiefSettings = { enabled: boolean; lane: string; plan: PlanSettings; triage: TriageSettings; review: ReviewSettings; tomorrow: TomorrowSettings }

export const DEFAULTS: ChiefSettings = {
  // On in a new home: a plan for the day, the inbox sorted and a weekly review are what a
  // chief of staff does without being asked. About three unasked turns a day; switch it off with
  // settings.chief.enabled false.
  enabled: true,
  lane: 'background',
  // Five minutes after the default quiet hours end (08:00), so it is the first thing the day brings.
  plan: { enabled: true, cron: '5 8 * * *', items: 5, words: 160, mine: 3, blocks: true, fyi: true, withMorning: true },
  triage: { enabled: true, sources: [], learn: true, quietAfter: 2 },
  review: { enabled: true, cron: '0 16 * * 5', words: 120, folder: 'reviews' },
  tomorrow: { enabled: true, cron: '30 21 * * *', withReflection: true, send: false, items: 5 },
}

const flag = (description: string) => Type.Boolean({ description })
const whole = (description: string, minimum: number, maximum: number) => Type.Integer({ minimum, maximum, description })
const cron = (description: string) => Type.String({ description })
const closed = { additionalProperties: false }

export const chiefSettingsPart: SettingsPart = {
  description: 'The chief of staff: a plan for each day, inbox triage, a weekly review and a note for tomorrow. Each part has its own switch and time.',
  schema: Type.Object(
    {
      enabled: Type.Optional(flag('On: the four run, each by its own switch below. Off in a new home, because it adds unasked turns every day; the chief-of-staff preset switches it on. Off: none of the four runs, and the assistant gets none of their tools. What was written stays.')),
      lane: Type.Optional(Type.String({ description: 'The lane the plan, the review and the note run in.' })),
      plan: Type.Optional(
        Type.Object(
          {
            enabled: Type.Optional(flag('Send a plan for the day.')),
            cron: Type.Optional(cron('When, as "minute hour day month weekday" in your timezone. Default: 08:05 every day, just after quiet hours end.')),
            items: Type.Optional(whole('Most items in the ranked list.', 1, 15)),
            words: Type.Optional(whole('Most words in the plan message.', 40, 600)),
            mine: Type.Optional(whole('Most lines on what it will do itself today.', 0, 10)),
            blocks: Type.Optional(flag('Suggest time blocks for the day when it can see a calendar.')),
            fyi: Type.Optional(flag('End the plan with one line on mail sorted as FYI since the last plan.')),
            withMorning: Type.Optional(flag('When the morning brief runs after the plan went out, tell it what the plan said so it does not say it again.')),
          },
          closed,
        ),
      ),
      triage: Type.Optional(
        Type.Object(
          {
            enabled: Type.Optional(flag('Sort new mail into needs you, reply drafted, FYI and ignore.')),
            sources: Type.Optional(Type.Array(Type.String(), { description: 'The sources whose items are mail to sort, by name. Empty: every source of kind "imap".' })),
            learn: Type.Optional(flag('Learn from what you do with drafted replies (done, dismissed, less like this) which senders and topics need a draft.')),
            quietAfter: Type.Optional(whole('After this many dismissed drafts from one sender or on one topic, its mail is sorted as FYI and gets no draft. "Less like this" counts as this many at once.', 1, 20)),
          },
          closed,
        ),
      ),
      review: Type.Optional(
        Type.Object(
          {
            enabled: Type.Optional(flag('Write a weekly review and send a short summary.')),
            cron: Type.Optional(cron('When. Default: Friday 16:00.')),
            words: Type.Optional(whole('Most words in the summary message. The review file can be longer.', 30, 400)),
            folder: Type.Optional(Type.String({ description: 'The folder under state/ the reviews are written to.' })),
          },
          closed,
        ),
      ),
      tomorrow: Type.Optional(
        Type.Object(
          {
            enabled: Type.Optional(flag('At the end of the day, write a short note for tomorrow that rolls unfinished items forward.')),
            cron: Type.Optional(cron('When it runs on its own. Default: 21:30.')),
            withReflection: Type.Optional(flag('When the evening reflection routine is on, write the note as part of it instead of in a turn of its own.')),
            send: Type.Optional(flag('Also send the note to you. Off: it only feeds the next plan.')),
            items: Type.Optional(whole('Most items carried forward.', 1, 15)),
          },
          closed,
        ),
      ),
    },
    closed,
  ) as unknown as Record<string, unknown>,
  defaults: DEFAULTS as unknown as Record<string, unknown>,
}

/** The settings in force, each section filled in from the defaults (settingsOf only fills the top level). */
export function chiefSettings(config: Config): ChiefSettings {
  const given = settingsOf<Partial<ChiefSettings>>(config, 'chief')
  return {
    enabled: given.enabled ?? DEFAULTS.enabled,
    lane: given.lane ?? DEFAULTS.lane,
    plan: { ...DEFAULTS.plan, ...(given.plan ?? {}) },
    triage: { ...DEFAULTS.triage, ...(given.triage ?? {}) },
    review: { ...DEFAULTS.review, ...(given.review ?? {}) },
    tomorrow: { ...DEFAULTS.tomorrow, ...(given.tomorrow ?? {}) },
  }
}

/** What the schema cannot say: a cron line that will not parse, a lane that does not exist, a folder that climbs out of state/. */
export function chiefProblems(config: Config): string[] {
  if (!config.settings.chief) return []
  const s = chiefSettings(config)
  const found: string[] = []
  for (const job of ['plan', 'review', 'tomorrow'] as const) {
    try {
      parseCron(s[job].cron)
    } catch (e) {
      found.push(`settings.chief.${job}.cron: "${s[job].cron}" is not a schedule. ${e instanceof Error ? e.message : String(e)}. Write it as "minute hour day month weekday", such as "5 8 * * *"`)
    }
  }
  if (!config.lanes[s.lane]) found.push(`settings.chief.lane: there is no lane called "${s.lane}"`)
  if (!s.review.folder.trim() || s.review.folder.split(/[\\/]/).includes('..') || s.review.folder.startsWith('/')) found.push('settings.chief.review.folder: name a folder inside state/, such as "reviews"')
  return found
}
