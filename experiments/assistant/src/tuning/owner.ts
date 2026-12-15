// The owner's side of tuning: the cards, the routes the dashboard uses, and the chat commands
// "/changes" (what changed lately, by whom, and undo) and "/tune" (the interview, or a look
// by the signals now). Every button, route and command ends in the same few functions of
// proposals.ts, so they cannot behave differently.

import type { Assistant } from '../assistant.ts'
import { DAY, localStamp } from '../clock.ts'
import { refuse, type CardSource, type Command, type RouteHandler } from '../registry.ts'
import { registerWords, say } from '../words.ts'
import { actOnCard, changeView, noticesUp, proposalCards, proposalView, undoAnyChange } from './proposals.ts'
import { tuningSettings } from './settings.ts'
import { runSignals } from './signals.ts'
import { changeById, openProposals, proposalById, recentChanges, recentProposals, tables } from './store.ts'

registerWords('tuning', {
  'by-you': { text: 'you', note: 'Who made a change, in /changes.' },
  'by-proposal': { text: 'you, from a proposal', note: 'Who made a change, in /changes.' },
  'by-assistant': { text: 'me, by myself', note: 'Who made a change, in /changes: the assistant, at once, without waiting for a tap.' },
  'undone-mark': { text: ' (undone)', note: 'Added after a change in /changes that was undone. Keep the space at the start.' },
  'change-line': '#{{id}} {{when}}, {{by}}: {{title}}{{undone}}',
  'changes-none': 'Nothing about my setup has changed yet.',
  'changes-waiting': '{{count}} proposed change(s) waiting for your answer.',
  'changes-hint': 'To undo one: /changes undo <number>.',
  'changes-usage': 'Usage: /changes, or /changes undo <number>.',
  'tune-start': 'A few questions about how you want me to work, one at a time. Answer in your own words, and skip any you like.',
  'tune-off': 'Proposals are switched off (settings.tuning.enabled), so there is nothing to tune from here.',
  'tune-usage': 'Usage: /tune to start the questions, or /tune check to let the signals look now.',
  'check-made': 'The "{{signal}}" signal suggested a change. It is on a card now.',
  'check-off': 'Proposals are switched off (settings.tuning.enabled).',
  'check-signals-off': 'The signals are switched off (settings.tuning.signals).',
  'check-not-yet': 'The signals looked recently. They look again later.',
  'check-away': 'The signals wait while you are away.',
  'check-full': 'Enough changes are already waiting for your answer.',
  'check-enough-today': 'Enough was suggested today.',
  'check-nothing': 'Nothing to suggest: what you did lately does not point at a change.',
})

// --- cards ---------------------------------------------------------------------------------------------

export const cardSource: CardSource = {
  part: 'tuning',
  cards: proposalCards,
  act: (a, id, action) => actOnCard(a, id, action),
}

// --- routes --------------------------------------------------------------------------------------------

/** GET /api/tuning: the proposals (open ones first) and the change log, newest first. */
export const listRoute: RouteHandler = ({ assistant }) => ({ proposals: recentProposals(assistant.store).map(proposalView), changes: recentChanges(assistant.store).map(changeView) })

const idOf = (text: string | undefined) => (/^\d+$/.test(text ?? '') ? Number(text) : NaN)

/** POST /api/tuning/changes/:id/undo */
export const undoRoute: RouteHandler = ({ assistant, params }) => {
  const id = idOf(params.id)
  if (!changeById(assistant.store, id)) throw refuse(404, 'No such change.')
  return undoAnyChange(assistant, id)
}

/** POST /api/tuning/proposals/:id/:action, the same as pressing the card's button. */
export const actRoute: RouteHandler = ({ assistant, params }) => {
  const id = idOf(params.id)
  if (!proposalById(assistant.store, id)) throw refuse(404, 'No such proposal.')
  if (!['apply', 'later', 'never'].includes(params.action ?? '')) throw refuse(400, 'The action is apply, later or never.')
  return assistant.act('tuning', String(id), params.action!)
}

export const snapshot = (a: Assistant) => ({
  open: openProposals(a.store).length,
  notices: noticesUp(a).length,
  changesThisWeek: tables(a.store).get<{ n: number }>('SELECT COUNT(*) n FROM tuning_changes WHERE at>=?', a.clock.now() - 7 * DAY)!.n,
})

// --- chat commands ---------------------------------------------------------------------------------------

export const changesCommand: Command = {
  name: 'changes',
  usage: 'changes [undo <number>]',
  description: 'What changed in my setup lately, and by whom. "undo <number>" puts one back.',
  run: async (a, args) => {
    const words = args.trim().split(/\s+/).filter(Boolean)
    if (words[0] === 'undo') {
      const id = Number((words[1] ?? '').replace('#', ''))
      if (!Number.isInteger(id) || id <= 0) return say(a.paths, 'tuning.changes-usage')
      return (await undoAnyChange(a, id)).text
    }
    if (words.length) return say(a.paths, 'tuning.changes-usage')
    const rows = recentChanges(a.store, 10)
    const waiting = openProposals(a.store).length
    const tz = a.config.timezone
    const lines = rows.map((r) =>
      say(a.paths, 'tuning.change-line', { id: r.id, when: localStamp(r.at, tz), by: say(a.paths, r.by === 'proposal' ? 'tuning.by-proposal' : r.by === 'assistant' ? 'tuning.by-assistant' : 'tuning.by-you'), title: r.title, undone: r.undone ? say(a.paths, 'tuning.undone-mark') : '' }),
    )
    return [rows.length ? lines.join('\n') : say(a.paths, 'tuning.changes-none'), waiting ? say(a.paths, 'tuning.changes-waiting', { count: waiting }) : '', rows.length ? say(a.paths, 'tuning.changes-hint') : ''].filter(Boolean).join('\n\n')
  },
}

export const tuneCommand: Command = {
  name: 'tune',
  usage: 'tune [check]',
  description: 'A few questions about how you want me to work, ending in changes you can apply. "check" lets the signals look now.',
  run: (a, args) => {
    const verb = args.trim()
    if (verb === 'check') {
      const look = runSignals(a, { force: true })
      return say(a.paths, `tuning.check-${look.result}`, { signal: look.signal ?? '' })
    }
    if (verb) return say(a.paths, 'tuning.tune-usage')
    if (!tuningSettings(a.config).enabled) return say(a.paths, 'tuning.tune-off')
    a.enqueue('tune', 'chat', {})
    return say(a.paths, 'tuning.tune-start')
  },
}
