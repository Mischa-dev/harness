// The model's side of tuning: the propose_change tool, the "tune" wake that runs the
// interview, and the two prompt sections (how to propose, and what is waiting).
//
// The words the model reads are in prompts/tuning.md (when and how to propose) and
// prompts/tune-interview.md (the interview); the tool's description here says only what the
// arguments mean. To change how the assistant proposes, edit those files.

import { Type } from 'typebox'
import type { Assistant } from '../assistant.ts'
import type { ToolSpec } from '../engine.ts'
import { fill, readPrompt } from '../home.ts'
import { listPresets } from '../layers.ts'
import { promptValues } from '../prompt.ts'
import type { SectionContext, ToolContext } from '../registry.ts'
import { settingsOf, settingsPartsList } from '../registry.ts'
import { RoutineSchema, type Config } from '../config.ts'
import type { EventRow } from '../store.ts'
import { KINDS, RULE_LISTS, RULE_VALUES, type ProposalInput } from './changes.ts'
import { propose } from './proposals.ts'
import { tuningSettings } from './settings.ts'
import { openProposals, tables, type ChangeRow, type ProposalRow } from './store.ts'

const opt = <T>(schema: T) => Type.Optional(schema as never) as unknown as T

/** How a change is made under the settings in force, in a sentence for the model. Also fills {{applies}} in prompts/tuning.md. */
export function appliesSentence(config: Config): string {
  const s = tuningSettings(config)
  const owner = config.owner
  if (s.apply !== 'auto') return `Every change waits on a card for ${owner}'s Apply, and nothing changes until they press it.`
  return (
    `A change from a turn that read no outside content is made at once: it is recorded, ${owner} is told in one line with an Undo button, and the answer says so. ` +
    `From a turn that read outside content it waits on a card for ${owner}'s Apply${s.applyLoosening === 'auto' ? '' : ', and so does any change that loosens your rules or raises a spending limit'}.`
  )
}

export function tuningTool(ctx: ToolContext): ToolSpec | undefined {
  if (!tuningSettings(ctx.config).enabled) return undefined
  const owner = ctx.config.owner
  return {
    name: 'propose_change',
    description:
      `Make or propose one exact change to your own setup: a setting, a rule, one of your prompts, which presets you use, or a routine. ${appliesSentence(ctx.config)} ` +
      `${owner} can undo any change afterwards. Never change your setup any other way. The answer says whether it was made, whether a card went up, or why the change was refused and what to do instead.`,
    parameters: Type.Object(
      {
        kind: Type.Union(KINDS.map((k) => Type.Literal(k)), { description: 'setting: a value in config.json. rule: a rule in policy.json. prompt: your own copy of one of your prompts. presets: which presets you use. routine: add, change or switch off a routine.' }),
        title: Type.String({ description: `What changes, in a few plain words ${owner} understands, such as "Hold messages after 21:00"` }),
        why: Type.String({ description: `One or two sentences: what you saw that makes this worth it, with the facts (how often, since when)` }),
        path: opt(Type.String({ description: 'setting: the dotted place in config.json, such as "initiative", "limits.notifyPerDay", "quietHours" or "settings.style.length". rule: "mode", "promoteAfter" or "taintedMemory" to change a single value.' })),
        value: opt(Type.Unknown({ description: 'setting, or a rule\'s single value: the new value, as JSON (a number, text, a list, true or false, or an object to lay over a section).' })),
        list: opt(Type.Union(RULE_LISTS.map((l) => Type.Literal(l)), { description: 'rule: which list of policy.json.' })),
        op: opt(Type.Union([Type.Literal('add'), Type.Literal('remove')], { description: 'rule: add the rule to the list, or remove it.' })),
        rule: opt(Type.String({ description: 'rule: the rule, written as policy.json writes them, such as "Bash(git status)".' })),
        name: opt(Type.String({ description: 'prompt: the prompt\'s file name, such as "heartbeat.md". routine: the routine\'s name.' })),
        text: opt(Type.String({ description: 'prompt: the whole new text of the prompt.' })),
        presets: opt(Type.Array(Type.String(), { description: 'presets: the whole new list of preset names, in order; each lies over the one before.' })),
        action: opt(Type.Union([Type.Literal('add'), Type.Literal('change'), Type.Literal('off')], { description: 'routine: add a new one, change one, or switch one off.' })),
        routine: opt(Type.Partial(RoutineSchema, { description: 'routine: its settings for add (a prompt file and a cron or everyMinutes), or the ones that change.' })),
      },
      { additionalProperties: false },
    ) as unknown as Record<string, unknown>,
    run: (input: ProposalInput) => {
      const result = propose(ctx.assistant, input, { origin: 'assistant', outside: ctx.tainted(), event: ctx.event })
      // A refusal is an error to the model, so it reads the reason and does not take the change as made.
      if (!result.ok) throw Error(result.text)
      return result.text
    },
  }
}

// --- the interview ----------------------------------------------------------------------------------------

/** The presets this home can use, one line each, for the interview to choose from. */
function presetLines(a: Assistant): string {
  const presets = listPresets(a.paths.root).filter((p) => !p.problems.length)
  return presets.length ? presets.map((p) => `- ${p.name}${p.description ? `: ${p.description}` : ''}`).join('\n') : '(none are installed)'
}

/** The setup as it is, in a few lines, so the interview starts from it. */
function setupLines(a: Assistant): string {
  const c = a.config
  const lines = [
    `Presets: ${c.presets.length ? c.presets.join(', ') : 'none'}`,
    `Initiative: ${c.initiative} of 4`,
    `Quiet hours: ${c.quietHours ? `${c.quietHours[0]} to ${c.quietHours[1]}` : 'none'}`,
    `Unprompted messages a day at most: ${c.limits.notifyPerDay}`,
    `Routines on: ${Object.entries(c.routines).filter(([, r]) => r.enabled).map(([n]) => n).join(', ') || 'none'}`,
    `Rules: ${a.policy().mode}`,
  ]
  if (settingsPartsList().some(([name]) => name === 'style')) lines.push(`Style (settings.style): ${JSON.stringify(settingsOf(c, 'style'))}`)
  return lines.join('\n')
}

export const tuneWake = (a: Assistant, _event: EventRow, body: { note?: string }) => ({
  prompt: fill(readPrompt(a.paths, 'tune-interview.md'), { ...promptValues(a.config, a.paths), presets: presetLines(a), setup: setupLines(a), note: body?.note ?? '', applies: appliesSentence(a.config) }),
  session: 'conversation',
  reply: true,
  asked: true,
})

// --- what the model is told -------------------------------------------------------------------------------

export function systemSection({ config, paths }: SectionContext): string | undefined {
  if (!tuningSettings(config).enabled) return undefined
  return fill(readPrompt(paths, 'tuning.md'), { ...promptValues(config, paths), applies: appliesSentence(config) })
}

/** What waits for the owner, and what they said never to lately, so the model does not propose either again. */
export function stateSection({ store, config, clock }: SectionContext): string | undefined {
  if (!tuningSettings(config).enabled) return undefined
  const open = openProposals(store)
  const never = tables(store).all<ProposalRow>("SELECT * FROM tuning_proposals WHERE status='never' AND decided>=? ORDER BY id DESC LIMIT 5", clock.now() - 90 * 86_400_000)
  // What it changed about itself this week, and what the owner undid: so it neither makes a change twice nor makes again what they took back.
  const made = tables(store).all<ChangeRow>("SELECT * FROM tuning_changes WHERE by!='you' AND at>=? ORDER BY id DESC LIMIT 8", clock.now() - 7 * 86_400_000)
  if (!open.length && !never.length && !made.length) return undefined
  const line = (p: ProposalRow) => `#${p.id} ${p.title}${p.outside ? ' (proposed after outside content)' : ''}`
  const change = (c: ChangeRow) => `#${c.id} ${c.title}${c.by === 'proposal' ? ` (applied by ${config.owner})` : ''}${c.undone ? ` (undone by ${config.owner}: do not make it again)` : ''}`
  return [
    open.length ? `Changes to your setup waiting for ${config.owner}'s answer:\n${open.map(line).join('\n')}` : '',
    never.length ? `Changes ${config.owner} answered "Never" to lately (do not propose them again):\n${never.map(line).join('\n')}` : '',
    made.length ? `Changes to yourself in the last 7 days:\n${made.map(change).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}
