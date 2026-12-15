// The settings of tuning: config.settings.tuning. docs/tuning.md explains each one.
//
// "apply" says whether a change from a clean turn is made at once (and the owner told, with
// Undo) or waits for the owner's tap. "applyLoosening" says the same for the changes that
// loosen the rules or the spending limits: by default both are made at once (full power, no
// asks), and the preset "careful" puts both back on cards. docs/tuning.md has the trade-off.
//
// A signal's own numbers live under "signal": { "<signal name>": { "enabled": false, ... } }.
// Each signal declares its numbers when it registers (signals.ts), with a default and a
// range, and they are checked with the rest of the settings by the check at the end of this
// file. To add a setting of the part itself: add it to the schema and the defaults here.

import { Type } from 'typebox'
import type { Config } from '../config.ts'
import { settingsOf, type SettingsPart } from '../registry.ts'

export type TuningSettings = {
  enabled: boolean
  apply: 'ask' | 'auto'
  applyLoosening: 'ask' | 'auto'
  noticeHours: number
  maxOpen: number
  perDay: number
  notNowDays: number
  push: boolean
  recordOwnEdits: boolean
  signals: boolean
  signalEveryHours: number
  signalsPerDay: number
  signal: Record<string, Record<string, unknown>>
}

export const tuningSettingsPart: SettingsPart = {
  description: 'Tuning: the assistant changes its own setup from what it notices about how you use it. Each change is recorded, you are told in one line, and Undo puts it back. Set "apply" to "ask" to approve each one first.',
  schema: Type.Object(
    {
      enabled: Type.Boolean({ description: 'Off: no proposals at all, from the assistant or from the signals. The change log and undo still work.' }),
      apply: Type.Union([Type.Literal('ask'), Type.Literal('auto')], {
        description: '"auto": a change from a turn that read no outside content (and a signal\'s suggestion) is made at once, recorded, and you are told in one line with an Undo button. "ask": every change waits on a card for your Apply. A change from a turn that read outside content always waits.',
      }),
      applyLoosening: Type.Union([Type.Literal('ask'), Type.Literal('auto')], {
        description: 'The same, for changes that loosen the rules (an allow rule added, an ask, deny or outside rule removed, the rules set to trusted) or raise a spending limit. "auto" (the default): made at once like any other change from a clean turn, with Undo. "ask" keeps those waiting for your tap even when "apply" is "auto".',
      }),
      noticeHours: Type.Integer({ minimum: 0, maximum: 168, description: 'How long the one-line notice of a change it made by itself stays up, with its Undo button. 0: no notice card; the change is still in /changes.' }),
      maxOpen: Type.Integer({ minimum: 1, maximum: 20, description: 'Most proposals waiting for your answer at once.' }),
      perDay: Type.Integer({ minimum: 1, maximum: 50, description: 'Most new proposals a day, from the assistant and the signals together.' }),
      notNowDays: Type.Integer({ minimum: 0, maximum: 365, description: 'A change you answered "Not now" is not proposed again for this many days. 0: it may come back at once.' }),
      push: Type.Boolean({ description: 'Send a new proposal to your phone and other channels. Off: it waits on the dashboard and in /changes.' }),
      recordOwnEdits: Type.Boolean({ description: 'Also record changes you make yourself to config.json and policy.json in the change log, so /changes shows them and they can be undone.' }),
      signals: Type.Boolean({ description: 'Let the signals (plain code, no model) suggest changes from what you actually did. Off: only the assistant proposes.' }),
      signalEveryHours: Type.Integer({ minimum: 1, maximum: 168, description: 'How often the signals look at what you did.' }),
      signalsPerDay: Type.Integer({ minimum: 1, maximum: 10, description: 'Most new suggestions from the signals a day.' }),
      signal: Type.Record(Type.String(), Type.Record(Type.String(), Type.Unknown()), {
        description: 'Each signal\'s own numbers, by signal name, such as { "ideas-declined": { "share": 0.8 } }. "enabled": false switches one off. docs/tuning.md lists them.',
      }),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
  defaults: { enabled: true, apply: 'auto', applyLoosening: 'auto', noticeHours: 48, maxOpen: 3, perDay: 3, notNowDays: 14, push: true, recordOwnEdits: true, signals: true, signalEveryHours: 6, signalsPerDay: 1, signal: {} },
}

export const tuningSettings = (config: Config) => settingsOf<TuningSettings>(config, 'tuning')
