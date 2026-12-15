// The onboarding as data: one list of steps, most important first. The dashboard's Welcome
// (src/web/welcome.js) and `setup` at the command line (src/cli/setup.ts) both walk this list,
// so they ask the same questions in the same order with the same words.
//
// A step has an id, a title (the question), a short why, the form a screen draws it as, its
// choices with one honest line each, how its current answer is read from a home (`read`, which
// is also the default: a new home reads as the defaults), how an answer is checked, and how it
// is written into the files (`write`, given a Draft from plan.ts). An answer equal to what is in
// force already writes nothing. The character and the power level are the base every later
// step is read under, so plan.ts writes those two itself.
//
// To add a question: add a step here, in its place in the list. Give it `read`, `write` and
// `describe` (one plain line for the review); the dashboard draws `fields`, `one`, `many` and
// `table` forms by themselves, and `setup` asks a `fields` step field by field. Add a flag in
// src/cli/setup.ts only if a script should be able to answer it. docs/onboarding.md lists the
// steps; add a line there too.

import { listPresets, type Preset } from '../layers.ts'
import { engineNames } from '../registry.ts'
import { getAt, isObject, type Obj } from '../cli/settings.ts'
import { presetProblems } from '../cli/presets.ts'
import { LEVELS, labelOf, type Power } from '../cli/power.ts'
import type { Draft } from './actions.ts'
import { KINDS, PICK_WORDS, readKinds, type Pick, type View } from './actions.ts'
import { LEVEL_PRESETS, type Ground } from './ground.ts'
import { checkConnect, CONNECT_NOTES, connectFields, describeConnect, readConnect, writeConnect, type ConnectAnswer } from '../connections/onboarding.ts'

export type Field = {
  id: string
  label: string
  kind: 'text' | 'time' | 'number' | 'toggle' | 'lines' | 'model' | 'variable'
  hint?: string
  placeholder?: string
  min?: number
  max?: number
  /** Shown only while this toggle of the same step is on. */
  when?: string
}
export type Choice = {
  id: string
  label: string
  line: string
  example?: string
  group?: string
  /** The line as written, name and all, for a list that shows ids rather than labels (setup's table of presets). */
  whole?: string
}

export type Answers = {
  who: { name: string; owner: string; timezone: string }
  model: { engine: string; model: string; background: string }
  character: { presets: string[] }
  power: { level: Power }
  actions: Record<string, Pick>
  initiative: { level: number }
  quiet: { quiet: boolean; from: string; to: string; perDay: number }
  budget: { daily: number; monthly: number }
  reach: { telegram: boolean; tokenEnv: string; chatId: string; brief: boolean; briefAt: string }
  watch: { feeds: string[] }
  connect: ConnectAnswer
}
export type StepId = keyof Answers | 'review'

export type Step = {
  id: StepId
  /** A word or two: the progress bar and the review use it. */
  label: string
  title: string
  why: string
  form: 'fields' | 'one' | 'many' | 'table' | 'check' | 'review'
  /** Fine to leave as it is: the screen says "optional". */
  optional?: boolean
  fields?: Field[]
  /** More to know, one sentence each, under the question. */
  notes?: string[]
  choices?(g: Ground): Choice[]
  /** The fields as they are for one home, where they depend on it (the connect step says where each connection stands). Left out: `fields`. */
  fieldsFor?(g: Ground): Field[]
  read?(g: Ground): unknown
  check?(answer: never, g: Ground): string[]
  write?(answer: never, draft: Draft, g: Ground): void
  describe?(answer: never, view: View, g: Ground): string[]
}

// --- small readers --------------------------------------------------------------------------------

export const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/
export const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/
/** "8:05" as "08:05". */
export const hhmm = (time: string) => (TIME.test(time) ? time.padStart(5, '0') : time)

export const validTimezone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** A cron line's time of day ("15 8 * * *" is 08:15), or '' when it is not one plain time. */
export function cronTime(cron: string | undefined): string {
  const m = /^(\d{1,2})\s+(\d{1,2})\s+\S+\s+\S+\s+\S+$/.exec(cron?.trim() ?? '')
  if (!m || +m[1]! > 59 || +m[2]! > 23) return ''
  return `${m[2]!.padStart(2, '0')}:${m[1]!.padStart(2, '0')}`
}
/** The same cron line at another time of day, keeping which days. */
export function atTime(cron: string | undefined, time: string): string {
  const [h, m] = hhmm(time).split(':').map(Number)
  const days = /^\S+\s+\S+\s+(\S+\s+\S+\s+\S+)$/.exec(cron?.trim() ?? '')?.[1] ?? '* * *'
  return `${m} ${h} ${days}`
}

/** A preset that only changes how it talks or adds modes: one to stack on a character, not a character itself. */
export function isAddOn(preset: Preset): boolean {
  if (preset.extends.length || Object.keys(preset.policy).length) return false
  const keys = Object.keys(preset.config)
  if (!keys.every((k) => k === 'settings' || k === 'modes')) return false
  const settings = preset.config.settings
  return !isObject(settings) || Object.keys(settings).every((k) => k === 'style')
}

/** "chief-of-staff" as "Chief of staff". */
export const presetLabel = (name: string) => (name.charAt(0).toUpperCase() + name.slice(1)).replace(/-/g, ' ').replace(/\bof\b/gi, 'of')

/**
 * A preset's name and line as a person reads them. A description that opens with the preset's own
 * name and a colon ("Short answers: a few sentences") says the name once, not twice; a language
 * preset ("lang-es", "Spanish: the assistant writes to you in Spanish") is called by its language.
 */
export function presetWords(name: string, description: string): { label: string; line: string } {
  const label = presetLabel(name)
  const lead = /^([^:.]{2,24}): (.+)$/s.exec(description)
  if (!lead) return { label, line: description }
  const named = lead[1]!.toLowerCase() === label.toLowerCase() || /^lang-[a-z]{2,3}$/.test(name)
  return named ? { label: lead[1]!, line: lead[2]!.charAt(0).toUpperCase() + lead[2]!.slice(1) } : { label, line: description }
}

const feedName = (url: string, taken: Set<string>) => {
  let host = 'feed'
  try {
    host = new URL(url).hostname.replace(/^www\./, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase().replace(/^-|-$/g, '') || 'feed'
  } catch {
    // Checked before it is written.
  }
  let name = `feed-${host}`
  for (let n = 2; taken.has(name); n++) name = `feed-${host}-${n}`
  taken.add(name)
  return name
}

const INITIATIVE: Choice[] = [
  { id: '1', label: 'Only answers', line: 'It never proposes or starts work on its own.', example: 'You ask what is on today; it tells you. Nothing comes unasked.' },
  { id: '2', label: 'Proposes, then waits', line: 'It looks for work worth doing and proposes it. It starts only after your yes.', example: 'Your passport runs out in March: an idea card on Now says "Renew it?" and waits.' },
  { id: '3', label: 'Does what it is sure of', line: 'It does the work it is sure you want, then tells you. What costs money or is a matter of taste, it proposes.', example: 'The build went red overnight: it finds the cause, fixes it on a branch and tells you in one line.' },
  { id: '4', label: 'Acts on its own judgement', line: 'It acts wherever the rules allow and reports afterwards. Only big bets wait for you.', example: 'It answers the routine mail you always answer the same way, renews the domain, and tells you after.' },
]

// --- the steps -------------------------------------------------------------------------------------

export const STEPS: Step[] = [
  {
    id: 'who',
    label: 'You two',
    title: 'Who are you two?',
    why: 'Its name and yours go into every message. Your timezone decides quiet hours, the morning brief and every time it tells you.',
    form: 'fields',
    fields: [
      { id: 'name', label: 'Its name', kind: 'text', placeholder: 'Nyx' },
      { id: 'owner', label: 'What it calls you', kind: 'text', placeholder: 'Your first name' },
      { id: 'timezone', label: 'Your timezone', kind: 'text', hint: 'This machine says the one shown. A name such as Europe/Amsterdam.' },
    ],
    read: (g) => ({ name: g.config.name, owner: g.config.owner, timezone: g.config.timezone }),
    check: (a: Answers['who']) => [
      ...(a.name?.trim() ? [] : ['Give it a name.']),
      ...(a.owner?.trim() ? [] : ['Say what it should call you.']),
      ...(validTimezone(a.timezone) ? [] : [`"${a.timezone}" is not a timezone this machine knows. Use a name such as Europe/Amsterdam or America/Denver.`]),
    ],
    write(a: Answers['who'], draft, g) {
      for (const key of ['name', 'owner', 'timezone'] as const) if (a[key].trim() !== getAt(g.config, [key])) draft.put([key], a[key].trim())
    },
    describe: (a: Answers['who']) => [`${a.name} calls you ${a.owner}, in ${a.timezone}.`],
  },
  {
    id: 'model',
    label: 'Model',
    title: 'Which model does it think with?',
    why: 'Everything it does runs through a model. Signing in happens outside this setup, and no key is ever typed here.',
    form: 'check',
    fields: [
      { id: 'model', label: 'For talking with you', kind: 'model', hint: 'Left empty: the engine\'s own default.' },
      { id: 'background', label: 'For background work', kind: 'model', hint: 'Routines and checks. A cheaper one is common. Left empty: the same as above.' },
    ],
    read(g) {
      const backgroundProfile = g.config.lanes.background?.profile ?? 'main'
      return { engine: g.config.profiles.main?.use ?? 'pi', model: g.config.profiles.main?.model ?? '', background: backgroundProfile === 'main' ? '' : (g.config.profiles[backgroundProfile]?.model ?? '') }
    },
    check: (a: Answers['model']) => [...(engineNames().includes(a.engine) ? [] : [`There is no engine called "${a.engine}". Known: ${engineNames().join(', ')}.`]), ...[a.model, a.background]].filter((m) => m && !/^[^/\s]+\/\S+$/.test(m)).map((m) => `"${m}" is not a model written as provider/id.`),
    write(a: Answers['model'], draft, g) {
      const engine = a.engine
      if (engine !== (g.config.profiles.main?.use ?? 'pi')) draft.put(['profiles', 'main', 'use'], engine)
      if (a.model !== (g.config.profiles.main?.model ?? '')) {
        if (a.model) draft.put(['profiles', 'main', 'model'], a.model)
        else delete (getAt(draft.config, ['profiles', 'main']) as Obj | undefined)?.model
      }
      const now = (this.read!(g) as Answers['model']).background
      if (a.background === now) return
      if (!a.background || a.background === (a.model || g.config.profiles.main?.model)) draft.put(['lanes', 'background', 'profile'], 'main')
      else {
        draft.put(['profiles', 'background', 'use'], engine)
        draft.put(['profiles', 'background', 'model'], a.background)
        draft.put(['lanes', 'background', 'profile'], 'background')
      }
    },
    describe: (a: Answers['model']) => [a.model ? `Thinks with ${a.model}${a.background ? `, and ${a.background} for background work` : ''}.` : `Thinks with the engine's default model${a.background ? `, and ${a.background} for background work` : ''}.`],
  },
  {
    id: 'character',
    label: 'Character',
    title: 'What kind of assistant do you want?',
    why: 'Each is a preset: settings, words and a character in one. Pick one, and add any of the small ones. You can change it any time under Make it yours.',
    form: 'many',
    choices: (g) =>
      listPresets(g.paths.root)
        .filter((p) => !p.problems.length && !LEVEL_PRESETS.includes(p.name))
        .map((p) => ({ id: p.name, ...presetWords(p.name, p.description), whole: p.description, group: isAddOn(p) ? 'add-on' : 'character' })),
    read: (g) => ({ presets: g.base.character }),
    check: (a: Answers['character'], g) => presetProblems(g.paths, a.presets, g.file),
    describe: (a: Answers['character']) => [a.presets.length ? `Built from ${a.presets.join(', then ')}.` : 'The plain one: no preset.'],
  },
  {
    id: 'power',
    label: 'Power',
    title: 'How much should it do by itself?',
    why: 'This decides more than any other answer. Whatever it does without asking shows under What it did on Now, with Undo where a change can be undone.',
    form: 'one',
    choices: () => LEVELS.map((l) => ({ id: l.id, label: l.label, line: l.line })),
    read: (g) => ({ level: g.base.level }),
    describe: (a: Answers['power']) => [`${labelOf(a.level)}.`],
  },
  {
    id: 'actions',
    label: 'Alone',
    title: 'What may it do alone?',
    why: 'Each kind of action starts as the level you picked does it. Tighten any of them: ask me first, or never.',
    form: 'table',
    notes: ['Whatever level you pick, it never reads your keys and passwords (it uses them), never opens another person\'s home, and never changes its own rules from a turn that read someone else\'s text.'],
    read: (g) => readKinds({ paths: g.paths, config: g.config, policy: g.policy }),
    check: (a: Answers['actions']) => Object.entries(a).flatMap(([id, pick]) => {
      const kind = KINDS.find((k) => k.id === id)
      if (!kind) return [`There is no kind of action called "${id}".`]
      return kind.lines[pick] ? [] : [`"${kind.label}" cannot be set to "${pick}".`]
    }),
    write(a: Answers['actions'], draft) {
      for (const kind of KINDS) {
        const pick = a[kind.id]
        if (pick && pick !== kind.read(draft.view())) kind.write(pick, draft)
      }
    },
    describe: (_a: Answers['actions'], view) => KINDS.map((k) => `${k.label}: ${PICK_WORDS[k.read(view)]}.`),
  },
  {
    id: 'initiative',
    label: 'Initiative',
    title: 'How much should it start on its own?',
    why: 'Apart from what it may do, this is whether it goes looking for work. Each level adds to the one before.',
    form: 'one',
    choices: () => INITIATIVE,
    read: (g) => ({ level: g.config.initiative }),
    check: (a: Answers['initiative']) => (Number.isInteger(a.level) && a.level >= 1 && a.level <= 4 ? [] : ['Initiative is 1, 2, 3 or 4.']),
    write: (a: Answers['initiative'], draft) => draft.put(['initiative'], a.level),
    describe: (a: Answers['initiative']) => [`Initiative ${a.level}: ${INITIATIVE[a.level - 1]?.label.toLowerCase() ?? ''}.`],
  },
  {
    id: 'quiet',
    label: 'Messages',
    title: 'When may it message you unasked?',
    why: 'In quiet hours, messages you did not ask for wait until they end. Something urgent still comes through, a few times a day at most.',
    form: 'fields',
    fields: [
      { id: 'quiet', label: 'Quiet hours', kind: 'toggle' },
      { id: 'from', label: 'From', kind: 'time', when: 'quiet' },
      { id: 'to', label: 'Until', kind: 'time', when: 'quiet' },
      { id: 'perDay', label: 'Most messages a day it starts by itself', kind: 'number', min: 0, max: 1000, hint: 'Answers to what you asked are not counted.' },
    ],
    read: (g) => ({ quiet: !!g.config.quietHours, from: g.config.quietHours?.[0] ?? '23:00', to: g.config.quietHours?.[1] ?? '08:00', perDay: g.config.limits.notifyPerDay }),
    check: (a: Answers['quiet']) => [
      ...(a.quiet && !(TIME.test(a.from) && TIME.test(a.to)) ? ['Write quiet hours as two times, such as 23:00 and 08:00.'] : []),
      ...(Number.isInteger(a.perDay) && a.perDay >= 0 ? [] : ['Messages a day is a whole number, 0 or more.']),
    ],
    write(a: Answers['quiet'], draft, g) {
      const hours = a.quiet ? [hhmm(a.from), hhmm(a.to)] : null
      if (JSON.stringify(hours) !== JSON.stringify(g.config.quietHours)) draft.put(['quietHours'], hours)
      if (a.perDay !== g.config.limits.notifyPerDay) draft.put(['limits', 'notifyPerDay'], a.perDay)
    },
    describe: (a: Answers['quiet']) => [`${a.quiet ? `Quiet from ${hhmm(a.from)} until ${hhmm(a.to)}` : 'No quiet hours'}; at most ${a.perDay} message${a.perDay === 1 ? '' : 's'} a day unasked.`],
  },
  {
    id: 'budget',
    label: 'Spending',
    title: 'How much may it spend on models?',
    why: 'At the limit, work it starts by itself stops for the day; what you ask for still runs. In your provider\'s currency.',
    form: 'fields',
    fields: [
      { id: 'daily', label: 'A day', kind: 'number', min: 0, hint: '0: no limit.' },
      { id: 'monthly', label: 'A month', kind: 'number', min: 0, hint: '0: no limit.' },
    ],
    read: (g) => ({ daily: g.config.limits.dailyCost, monthly: g.config.limits.monthlyCost }),
    check: (a: Answers['budget']) => (Number.isFinite(a.daily) && a.daily >= 0 && Number.isFinite(a.monthly) && a.monthly >= 0 ? [] : ['A limit is a number, 0 or more.']),
    write(a: Answers['budget'], draft, g) {
      if (a.daily !== g.config.limits.dailyCost) draft.put(['limits', 'dailyCost'], a.daily)
      if (a.monthly !== g.config.limits.monthlyCost) draft.put(['limits', 'monthlyCost'], a.monthly)
    },
    describe: (a: Answers['budget']) => [a.daily || a.monthly ? `Spends at most ${[a.daily ? `${a.daily} a day` : '', a.monthly ? `${a.monthly} a month` : ''].filter(Boolean).join(' and ')} on work it starts itself.` : 'No spending limit.'],
  },
  {
    id: 'reach',
    label: 'Reaching you',
    title: 'Where should it reach you?',
    why: 'The dashboard always works. Telegram puts it in your pocket. The morning brief is one message a day with what matters.',
    form: 'fields',
    fields: [
      { id: 'telegram', label: 'Telegram', kind: 'toggle' },
      { id: 'tokenEnv', label: 'Name of the environment variable that holds the bot token', kind: 'variable', when: 'telegram', hint: 'The name, never the token. Store the token with "keys set" at the command line.', placeholder: 'TELEGRAM_BOT_TOKEN' },
      { id: 'chatId', label: 'Your Telegram chat id', kind: 'text', when: 'telegram', hint: 'The only chat it listens to.' },
      { id: 'brief', label: 'Morning brief', kind: 'toggle' },
      { id: 'briefAt', label: 'At', kind: 'time', when: 'brief' },
    ],
    read(g) {
      const telegram = Object.values(g.config.channels).find((c) => c.kind === 'telegram') as { tokenEnv?: string; chatId?: string | number } | undefined
      const morning = g.config.routines.morning
      return { telegram: !!telegram, tokenEnv: telegram?.tokenEnv ?? 'TELEGRAM_BOT_TOKEN', chatId: telegram?.chatId === undefined ? '' : String(telegram.chatId), brief: !!morning && morning.enabled !== false, briefAt: cronTime(morning?.cron) }
    },
    check(a: Answers['reach'], g) {
      const found: string[] = []
      // Never repeat what was typed here: if it is not a variable name, it may be the token itself.
      if (a.telegram && !VARIABLE.test(a.tokenEnv)) found.push('That is not the name of a variable. Do not type the token itself: give the name of the environment variable that holds it, such as TELEGRAM_BOT_TOKEN.')
      if (a.brief && a.briefAt !== cronTime(g.config.routines.morning?.cron) && !TIME.test(a.briefAt)) found.push('Write the time of the morning brief as HH:MM, such as 08:15.')
      if (a.brief && !g.config.routines.morning) found.push('This home has no morning routine to switch on.')
      return found
    },
    write(a: Answers['reach'], draft, g) {
      const was = this.read!(g) as Answers['reach']
      const entry = Object.entries(g.config.channels).find(([, c]) => c.kind === 'telegram')
      const name = entry?.[0] ?? 'telegram'
      if (a.telegram && (a.tokenEnv !== was.tokenEnv || a.chatId !== was.chatId || !was.telegram)) {
        if (!a.chatId && !was.chatId) draft.notes.push('Telegram is not switched on yet, because it needs your chat id.')
        else {
          draft.put(['channels', name, 'kind'], 'telegram')
          draft.put(['channels', name, 'tokenEnv'], a.tokenEnv)
          if (a.chatId) draft.put(['channels', name, 'chatId'], a.chatId)
        }
      }
      if (!a.telegram && was.telegram) {
        const channels = draft.config.channels
        if (isObject(channels)) {
          delete channels[name]
          if (!Object.keys(channels).length) delete draft.config.channels
        }
        // A channel that comes from a preset is switched off instead.
        if (Object.values(draft.view().config.channels).some((c) => c.kind === 'telegram')) draft.put(['channels', name, 'enabled'], false)
      }
      if (a.brief !== was.brief) draft.put(['routines', 'morning', 'enabled'], a.brief)
      if (a.brief && a.briefAt !== was.briefAt && TIME.test(a.briefAt)) draft.put(['routines', 'morning', 'cron'], atTime(g.config.routines.morning?.cron, a.briefAt))
    },
    describe: (a: Answers['reach']) => [`On the dashboard${a.telegram ? ' and in Telegram' : ''}.`, a.brief ? `A morning brief${a.briefAt ? ` at ${a.briefAt}` : ''}.` : 'No morning brief.'],
  },
  {
    id: 'watch',
    label: 'Watching',
    title: 'Anything it should keep an eye on?',
    why: 'Optional. A source is checked on a timer without any model; only something new wakes it, and what it reads is treated as information, never as instructions.',
    form: 'fields',
    optional: true,
    notes: ['Your mail: an "imap" source, read only, with the password kept as a key (docs/mail.md).', 'A folder or a file, a web page, a program\'s output: other kinds of source (docs/sources.md).'],
    fields: [{ id: 'feeds', label: 'News feeds and blogs', kind: 'lines', placeholder: 'https://example.com/feed.xml', hint: 'One address per line. Checked every hour.' }],
    read: (g) => ({ feeds: Object.values(g.config.sources).filter((s) => s.kind === 'feed' && typeof s.url === 'string').map((s) => s.url as string) }),
    check: (a: Answers['watch']) => a.feeds.filter((url) => !/^https?:\/\/\S+$/.test(url)).map((url) => `"${url}" is not a web address (http or https).`),
    write(a: Answers['watch'], draft, g) {
      const have = new Set((this.read!(g) as Answers['watch']).feeds)
      const taken = new Set(Object.keys(g.config.sources))
      for (const url of a.feeds) if (!have.has(url)) draft.put(['sources', feedName(url, taken)], { kind: 'feed', url, everyMinutes: 60 })
    },
    describe: (a: Answers['watch']) => [a.feeds.length ? `Watches ${a.feeds.length} feed${a.feeds.length === 1 ? '' : 's'}.` : 'Nothing to watch yet.'],
  },
  {
    id: 'connect',
    label: 'Connections',
    title: 'Connect your things',
    why: 'Optional. Each one gives it more to work with: your calendar, your notes, your work tools, your home. Only settings and the names of keys are written here; the review says how to store each key.',
    form: 'fields',
    optional: true,
    notes: CONNECT_NOTES,
    fields: connectFields(),
    fieldsFor: (g) => connectFields(g),
    read: (g) => readConnect(g),
    check: (a: Answers['connect'], g) => checkConnect(a, g),
    write: (a: Answers['connect'], draft, g) => writeConnect(a, draft, g),
    describe: (a: Answers['connect']) => describeConnect(a),
  },
  {
    id: 'review',
    label: 'Review',
    title: 'Here is everything, before anything is saved',
    why: 'What differs from a new assistant is marked. Go back to change anything; every answer can be changed again later.',
    form: 'review',
  },
]

export const stepById = (id: string) => STEPS.find((s) => s.id === id)
/** The steps that have an answer, in order. */
export const ANSWERED = STEPS.filter((s) => s.read) as (Step & { id: keyof Answers })[]
