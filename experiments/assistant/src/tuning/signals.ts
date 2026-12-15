// Signals: suggestions worked out by plain code, with no model call, from what the owner
// actually did. Each signal is one function over the store that returns at most one proposed
// change, with the numbers that justify it in its reason.
//
// To add a signal, register it (from a part, or from an extension through use('registerSignal')):
//
//   registerSignal({
//     name: 'my-signal',
//     description: 'What it notices, in a line.',
//     settings: { days: { default: 14, min: 1, max: 365, description: 'How far back it looks.' } },
//     run: (ctx) => (somethingSeen ? { kind: 'setting', path: '...', value: ..., title: '...', why: '... with the numbers' } : undefined),
//   })
//
// Its numbers live in config.json under settings.tuning.signal.<name>, with "enabled": false
// to switch it off, and are checked with every other setting. A suggestion goes through the
// same checks as one from the model (proposals.ts), so a signal cannot get past a wall either.
//
// When they run: from the tick, every settings.tuning.signalEveryHours, never while the owner
// is away (src/limits.ts), at most signalsPerDay new suggestions a day, and never past the
// limits on proposals waiting or made today. The first signal (in registration order) with
// something to say gets its suggestion in; the rest wait for the next look.

import type { Assistant } from '../assistant.ts'
import type { Config } from '../config.ts'
import { HOUR } from '../clock.ts'
import { away } from '../limits.ts'
import type { Store } from '../store.ts'
import type { ProposalInput } from './changes.ts'
import { checkProposal, propose, startOfToday } from './proposals.ts'
import { tuningSettings } from './settings.ts'
import { openProposals, tables } from './store.ts'

export type SignalNumber = { default: number; description: string; min?: number; max?: number }

export type SignalContext = {
  assistant: Assistant
  store: Store
  config: Config
  now: number
  /** This signal's numbers, with the defaults filled in. */
  settings: Record<string, number>
  /** True when this exact change would be refused before the owner saw it: it is in force, it is waiting, they said "Never" or "Not now" to it, or it does not pass the settings check. Use it to fall back to a second choice. */
  blocked(input: ProposalInput): boolean
}

export type Signal = {
  name: string
  description: string
  settings: Record<string, SignalNumber>
  run(ctx: SignalContext): ProposalInput | undefined
}

const signals = new Map<string, Signal>()
export function registerSignal(signal: Signal) {
  signals.set(signal.name, signal)
}
export const signalList = () => [...signals.values()]
export const signalByName = (name: string) => signals.get(name)

/** A signal's numbers as the settings give them, over its defaults, and whether it is on. */
export function signalSettings(config: Config, signal: Signal): { enabled: boolean; values: Record<string, number> } {
  const own = tuningSettings(config).signal[signal.name] ?? {}
  const values = Object.fromEntries(Object.entries(signal.settings).map(([key, n]) => [key, typeof own[key] === 'number' ? (own[key] as number) : n.default]))
  return { enabled: own.enabled !== false, values }
}

/** What is wrong with the signals' settings: for the settings check. A signal nobody registered (an extension not loaded yet) is left alone. */
export function signalProblems(config: Config): string[] {
  const found: string[] = []
  for (const [name, own] of Object.entries(tuningSettings(config).signal ?? {})) {
    const signal = signals.get(name)
    if (!signal) continue
    for (const [key, value] of Object.entries(own)) {
      const at = `settings.tuning.signal.${name}.${key}`
      if (key === 'enabled') {
        if (typeof value !== 'boolean') found.push(`${at}: must be true or false`)
        continue
      }
      const n = signal.settings[key]
      if (!n) found.push(`${at}: the signal "${name}" has no setting "${key}". Its settings: enabled, ${Object.keys(signal.settings).join(', ')}`)
      else if (typeof value !== 'number' || !Number.isFinite(value)) found.push(`${at}: must be a number`)
      else if ((n.min !== undefined && value < n.min) || (n.max !== undefined && value > n.max)) found.push(`${at}: must be between ${n.min ?? '-∞'} and ${n.max ?? '∞'}`)
    }
  }
  return found
}

const LAST = 'tuning:signals:last'

/** Why a look ended: a suggestion was made ("made"), or the reason none was. "/tune check" says it in words. */
export type LookResult = { result: 'made' | 'off' | 'signals-off' | 'not-yet' | 'away' | 'full' | 'enough-today' | 'nothing'; proposed?: number; signal?: string }

/**
 * Let the signals look, and put up at most one suggestion. `force` skips the wait between
 * looks (for "/tune check"); every other limit still holds.
 */
export function runSignals(a: Assistant, options: { force?: boolean } = {}): LookResult {
  const settings = tuningSettings(a.config)
  const now = a.clock.now()
  if (!settings.enabled) return { result: 'off' }
  if (!settings.signals) return { result: 'signals-off' }
  if (!options.force) {
    const last = Number(a.store.kv(LAST) ?? 0)
    if (now - last < settings.signalEveryHours * HOUR) return { result: 'not-yet' }
    a.store.setKv(LAST, String(now))
  }
  // An owner who is away reads nothing: suggesting changes to them then would only pile up.
  if (away(a)) return { result: 'away' }
  if (openProposals(a.store).length >= settings.maxOpen) return { result: 'full' }
  const today = startOfToday(a)
  const made = tables(a.store).get<{ all: number; signals: number }>("SELECT COUNT(*) 'all', COALESCE(SUM(origin='signal'),0) signals FROM tuning_proposals WHERE created>=?", today)!
  if (made.all >= settings.perDay || made.signals >= settings.signalsPerDay) return { result: 'enough-today' }
  for (const signal of signals.values()) {
    const own = signalSettings(a.config, signal)
    if (!own.enabled) continue
    const from = { origin: 'signal' as const, signal: signal.name, outside: false }
    let input: ProposalInput | undefined
    try {
      input = signal.run({
        assistant: a,
        store: a.store,
        config: a.config,
        now,
        settings: own.values,
        blocked: (candidate) => !checkProposal(a, candidate, from, { limits: false }).ok,
      })
    } catch (e) {
      a.store.log('error', `The tuning signal "${signal.name}" failed: ${e instanceof Error ? e.message : String(e)}`)
      continue
    }
    if (!input) continue
    const result = propose(a, input, from)
    if (result.ok) return { result: 'made', proposed: result.id, signal: signal.name }
  }
  return { result: 'nothing' }
}
