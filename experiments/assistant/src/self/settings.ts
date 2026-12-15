// The settings of self-editing: config.settings.self. docs/self.md explains each one.
//
// "files" is how the assistant's own files change (prompts, the home's presets, skills,
// extensions): at once with a notice and Undo, on a card for the owner's Apply, or not at all.
// "code" is how a change to its own code ends: not at all, as a card with the diff and the
// results of the checks, or merged into the checkout at once. A proposal can never change
// these (src/tuning/changes.ts, offLimits). To add a setting: add it to the schema and the
// defaults here, and a line to docs/self.md.

import { Type } from 'typebox'
import type { Config } from '../config.ts'
import { settingsOf, type SettingsPart } from '../registry.ts'

export type SelfSettings = {
  files: 'off' | 'ask' | 'auto'
  code: 'off' | 'propose' | 'auto'
  editsPerDay: number
  checkout: string
  checks: string[][]
  checkMinutes: number
  restart: boolean
}

export const selfSettingsPart: SettingsPart = {
  description: 'Self-editing: the assistant changes its own prompts, presets, skills and extensions, and hands changes to its own code to a worker, tested before they are offered or merged. Every change is recorded with undo.',
  schema: Type.Object(
    {
      files: Type.Union([Type.Literal('off'), Type.Literal('ask'), Type.Literal('auto')], {
        description: 'Its own prompts, the home\'s presets, its skills and its extensions. "auto": changed at once from a turn that read no outside content, recorded, and you are told with an Undo button. "ask": each change waits on a card for your Apply. "off": it cannot change them this way.',
      }),
      code: Type.Union([Type.Literal('off'), Type.Literal('propose'), Type.Literal('auto')], {
        description: 'Changes to its own code, made by a worker on a new branch and checked there. "auto" (the default): a change whose checks pass is merged into the checkout and the assistant restarts; a change whose worker read outside content still waits on a card. "propose": you get a card with the diff and the check results, and Merge merges it. "off": no self_change tool.',
      }),
      editsPerDay: Type.Integer({ minimum: 1, maximum: 500, description: 'Most changes to its own files a day, made or waiting.' }),
      checkout: Type.String({ description: 'The folder the assistant runs from, inside a git checkout. Empty: the folder this code is in.' }),
      checks: Type.Array(Type.Array(Type.String(), { minItems: 1 }), {
        minItems: 1,
        description: 'What must pass before a change to the code is offered, each a program and its arguments, run in the changed copy. Default: the tests and the typecheck.',
      }),
      checkMinutes: Type.Integer({ minimum: 1, maximum: 240, description: 'How long one check may run before it counts as failed.' }),
      restart: Type.Boolean({ description: 'After merging a change to the code, restart through the service manager when the assistant runs under one. Off, or when it runs in a terminal: you are told to restart it.' }),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
  defaults: { files: 'auto', code: 'auto', editsPerDay: 30, checkout: '', checks: [['npm', 'test'], ['npx', 'tsc', '--noEmit']], checkMinutes: 20, restart: true },
}

export const selfSettings = (config: Config) => settingsOf<SelfSettings>(config, 'self')
