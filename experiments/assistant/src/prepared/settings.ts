// The settings of prepared work: config.settings.prepared. docs/prepared.md explains each one.
// To add a setting: add it to the schema and the defaults here, and read it with
// preparedSettings(config) where it is used.

import { Type } from 'typebox'
import type { Config } from '../config.ts'
import { settingsOf, type SettingsPart } from '../registry.ts'

export type PreparedSettings = {
  enabled: boolean
  notify: 'none' | 'digest' | 'each'
  maxOpen: number
  expireDays: number
  briefRoutine: string
  lane: string
  folders: string[]
  shownInState: number
  act: 'ask' | 'auto'
  autoKinds: ('reply' | 'document' | 'action' | 'note')[]
}

export const preparedSettingsPart: SettingsPart = {
  description: 'Prepared work ("Ready for you"): drafts and found documents the assistant gets ready before you ask. An item is carried out when you say "do it", or by itself for the kinds you allow with act "auto".',
  schema: Type.Object(
    {
      enabled: Type.Boolean({ description: 'Off: the assistant gets no tools for preparing work and is told nothing about it. What already waits can still be seen and closed.' }),
      notify: Type.Union([Type.Literal('none'), Type.Literal('digest'), Type.Literal('each')], {
        description: 'How you hear about a new item. none: it waits on the dashboard and gets one line in the morning brief. digest: one line in the next message any routine sends. each: one message per item, through the usual notify rules (quiet hours and the daily limit apply).',
      }),
      maxOpen: Type.Integer({ minimum: 1, maximum: 100, description: 'Most items that may wait at once. Past it the assistant must withdraw one before it adds another.' }),
      expireDays: Type.Integer({ minimum: 0, maximum: 365, description: 'An item nobody touched for this many days is withdrawn quietly. 0: never.' }),
      briefRoutine: Type.String({ description: 'The routine whose message says what is waiting, whatever "notify" is. Empty: none.' }),
      lane: Type.String({ description: 'The lane that carries out an item when you say "do it".' }),
      folders: Type.Array(Type.String(), { description: 'More folders a suggested file may come from, besides the workspace and the folders your areas name. "~" is your home folder.' }),
      shownInState: Type.Integer({ minimum: 1, maximum: 100, description: 'How many waiting items the assistant sees listed at the start of every turn. The rest are counted, and prepared_list shows them all.' }),
      act: Type.Union([Type.Literal('ask'), Type.Literal('auto')], {
        description: 'ask: an item waits until you say "do it". auto: an item the assistant is sure of, of a kind listed in autoKinds, is carried out at once and you are told after.',
      }),
      autoKinds: Type.Array(Type.Union([Type.Literal('reply'), Type.Literal('document'), Type.Literal('action'), Type.Literal('note')]), {
        uniqueItems: true,
        description: 'With act "auto": the kinds that may be carried out without waiting. Empty (the default): none, so every kind still waits for you.',
      }),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
  defaults: { enabled: true, notify: 'none', maxOpen: 10, expireDays: 14, briefRoutine: 'morning', lane: 'worker', folders: [], shownInState: 20, act: 'ask', autoKinds: [] },
}

export const preparedSettings = (config: Config) => settingsOf<PreparedSettings>(config, 'prepared')
