// Tuning: the assistant becomes a different one for each person without that person reading a
// settings reference. It notices how the owner actually uses it and changes its own setup:
// with settings.tuning.apply "auto" (the default) a change from a clean turn is made at once,
// recorded, and the owner told in one line with Undo; with "ask", or from a turn that read
// outside content, or when it loosens the rules, it waits on a card for the owner's tap.
// docs/tuning.md is the owner's guide.
//
// This file only registers the pieces. The machinery is in src/tuning/:
//   changes.ts          what a change is, every check before the owner sees it, apply and undo
//   proposals.ts        proposals as cards, Apply / Not now / Never, the change log
//   signals.ts          registerSignal and when the signals run
//   builtin-signals.ts  the signals that ship (ideas, routines, quiet hours, approvals, limits, prepared work)
//   watch.ts            the owner's own edits of config.json and policy.json, recorded as "by you"
//   model.ts            the propose_change tool, the interview's wake, the prompt sections
//   owner.ts            the cards, the routes, "/changes" and "/tune"
//   settings.ts         config.settings.tuning
//   store.ts            the two tables
//
// An extension adds a signal with use('registerSignal')(...) (see signals.ts). To switch the
// whole part off: "settings": { "tuning": { "enabled": false } }.

import { provide, registerCards, registerCommand, registerConfigCheck, registerHook, registerRoute, registerSection, registerSettings, registerSnapshot, registerTool, registerWake } from '../registry.ts'
import '../tuning/builtin-signals.ts'
import { stateSection, systemSection, tuneWake, tuningTool } from '../tuning/model.ts'
import { actRoute, cardSource, changesCommand, listRoute, snapshot, tuneCommand, undoRoute } from '../tuning/owner.ts'
import { propose, undoAnyChange, undoChange } from '../tuning/proposals.ts'
import { tuningSettingsPart } from '../tuning/settings.ts'
import { registerSignal, runSignals, signalList, signalProblems } from '../tuning/signals.ts'
import { watchOwnEdits } from '../tuning/watch.ts'
import type { Assistant } from '../assistant.ts'

export { registerSignal, signalList } from '../tuning/signals.ts'
export type { Signal, SignalContext } from '../tuning/signals.ts'
export type { ProposalInput } from '../tuning/changes.ts'

registerSettings('tuning', tuningSettingsPart)
registerConfigCheck((config) => signalProblems(config))

registerTool(tuningTool)
registerWake('tune', tuneWake)

// After the prepared-work words (650) in the system prompt; after the cards that wait (400) in the state block.
registerSection({ name: 'tuning-how', where: 'system', order: 660, render: systemSection })
registerSection({ name: 'tuning', where: 'state', order: 460, render: stateSection })

registerCards(cardSource)
registerSnapshot('tuning', snapshot)
registerRoute('GET', '/api/tuning', listRoute)
registerRoute('POST', '/api/tuning/changes/:id/undo', undoRoute)
registerRoute('POST', '/api/tuning/proposals/:id/:action', actRoute)

registerCommand(changesCommand)
registerCommand(tuneCommand)

// The first look by the signals comes one full wait after the part first sees a home, never at once on start.
const started = new WeakSet<Assistant>()
registerHook('tick', (assistant) => {
  watchOwnEdits(assistant)
  if (!started.has(assistant)) {
    started.add(assistant)
    if (!assistant.store.kv('tuning:signals:last')) assistant.store.setKv('tuning:signals:last', String(assistant.clock.now()))
  }
  runSignals(assistant)
})

// For an extension: add a signal, list them, propose a change from code (it goes through every
// check and waits for the owner's press like any other), or undo a change by its number.
provide('registerSignal', registerSignal)
provide('tuningSignals', signalList)
provide('proposeChange', (assistant: Assistant, input: Parameters<typeof propose>[1], signal = 'extension') => propose(assistant, input, { origin: 'signal', signal, outside: false }))
provide('undoChange', undoChange)
// The same, also for a change to the code, which runs git and so answers later.
provide('undoAnyChange', undoAnyChange)
