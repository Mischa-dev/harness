// The settings of the life model: config.settings.life. docs/life.md explains each one.
// To add a setting: add it to the schema and the defaults here, and read it with
// lifeSettings(config) where it is used.

import { Type } from 'typebox'
import type { Config } from '../config.ts'
import { settingsOf, type SettingsPart } from '../registry.ts'

export type LifeSettings = {
  enabled: boolean
  folder: string
  budgetTokens: number
  factsShown: number
  recentDays: number
  recentShown: number
  soonHours: number
  afterReflection: boolean
  afterChat: boolean
  profile: string
  minConfidence: number
  inputChars: number
  outsideFacts: boolean
  nudgeHoursBefore: number
  followUps: boolean
  followUpAfterHours: number
  followUpRepeatDays: number
  followUpLane: string
  doneShownDays: number
  dateOnlyTime: string
}

export const LIFE_DEFAULTS: LifeSettings = {
  enabled: true,
  folder: 'life',
  budgetTokens: 350,
  factsShown: 4,
  recentDays: 2,
  recentShown: 2,
  soonHours: 48,
  afterReflection: true,
  afterChat: false,
  profile: '',
  minConfidence: 0.6,
  inputChars: 30_000,
  outsideFacts: true,
  nudgeHoursBefore: 24,
  followUps: true,
  followUpAfterHours: 24,
  followUpRepeatDays: 0,
  followUpLane: 'background',
  doneShownDays: 14,
  dateOnlyTime: '17:00',
}

export const lifeSettingsPart: SettingsPart = {
  description: 'The life model: the people, projects, places, preferences and promises the assistant keeps track of for you, how it learns them, and how much of it each turn sees.',
  defaults: LIFE_DEFAULTS,
  schema: Type.Object(
    {
      enabled: Type.Boolean({ description: 'Off: no life tools, nothing about it in the prompt, no learning and no follow-ups. What is kept stays on disk and on the dashboard.' }),
      folder: Type.String({ pattern: '^[A-Za-z0-9._-]+$', description: 'The folder under the state folder that holds the readable copy (people/, projects/, places/, preferences.md, facts.md, commitments.md). Your edits there are read back.' }),
      budgetTokens: Type.Integer({ minimum: 0, maximum: 4000, description: 'Most tokens (about four characters each) the life section may take at the start of a turn. 0: the section is left out.' }),
      factsShown: Type.Integer({ minimum: 1, maximum: 30, description: 'Most facts about one person or project shown in the life section. The life_find tool shows them all.' }),
      recentDays: Type.Number({ minimum: 0, maximum: 60, description: 'People and projects in touch or changed within this many days count as recent, and may be shown even when the message does not name them.' }),
      recentShown: Type.Integer({ minimum: 0, maximum: 20, description: 'Most recent people or projects shown when the message names nobody. 0: only what the message names.' }),
      soonHours: Type.Integer({ minimum: 1, maximum: 24 * 30, description: 'Your promises due within this many hours are shown in every turn.' }),
      afterReflection: Type.Boolean({ description: 'After the evening reflection, a question to a model with no tools reads the day\'s messages and proposes updates, which code checks before applying.' }),
      afterChat: Type.Boolean({ description: 'Do the same after every chat turn. Off by default because it is one more model call per message.' }),
      profile: Type.String({ description: 'The profile that reads the messages. Empty: "cheap" when there is such a profile, else the background lane\'s.' }),
      minConfidence: Type.Number({ minimum: 0, maximum: 1, description: 'Proposals the reading model is less sure of than this are not applied.' }),
      inputChars: Type.Integer({ minimum: 1000, maximum: 200_000, description: 'Most characters of messages handed to the reading model at once. The newest are kept.' }),
      outsideFacts: Type.Boolean({ description: 'Whether text from outside (an email, a web page) may add facts at all. They are always marked as from outside and never replace or remove what you said.' }),
      nudgeHoursBefore: Type.Number({ minimum: 0, maximum: 24 * 14, description: 'A promise of yours with a due time opens a loop this many hours before it is due, so the assistant reminds you in time.' }),
      followUps: Type.Boolean({ description: 'When someone is late with what they promised you, prepare a follow-up message to them as a draft for you to send.' }),
      followUpAfterHours: Type.Number({ minimum: 0, maximum: 24 * 60, description: 'How many hours late a promise to you must be before the follow-up draft is prepared.' }),
      followUpRepeatDays: Type.Number({ minimum: 0, maximum: 365, description: 'Prepare another follow-up after this many more days if it is still late. 0: only once.' }),
      followUpLane: Type.String({ description: 'The lane that prepares a follow-up draft.' }),
      doneShownDays: Type.Integer({ minimum: 0, maximum: 365, description: 'Promises kept or done within this many days stay listed under "Done lately" in commitments.md.' }),
      dateOnlyTime: Type.String({ pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', description: 'The time of day a due date without a time stands for, as HH:MM.' }),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
}

export const lifeSettings = (config: Config) => settingsOf<LifeSettings>(config, 'life')
