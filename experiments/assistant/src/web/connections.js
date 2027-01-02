// The thinking behind the Connections view, kept apart from the drawing: how the cards are
// grouped and ordered, how a status reads, the one-line count at the top, and the steps a card
// shows to set a connection up. Pure functions with no browser API, so test/connections.test.ts
// checks them under Node. view-connections.js draws them.

/** The groups in the order the page shows them. A group the catalogue adds later comes last. */
export const GROUPS = ['Calendar and mail', 'Files and notes', 'Work', 'Home', 'Reading']

/** How a status looks: the tag's colour, and whether it asks for something. */
const TONES = { connected: 'ok', 'set-up': 'accent', 'needs-key': 'warn', 'needs-step': 'warn', off: 'plain', 'not-set-up': 'plain' }
export const toneOf = (status) => TONES[status] ?? 'plain'
export const needsSomething = (status) => status === 'needs-key' || status === 'needs-step'

/** Cards by group, in catalogue order inside each; within a group, the ones that need something first, then the set-up ones. */
export function groupCards(list, filter = 'all') {
  const rank = (c) => (needsSomething(c.status) ? 0 : c.status === 'not-set-up' ? 2 : 1)
  const shown = (list ?? []).filter((c) => filter === 'all' || (filter === 'set-up' ? c.status !== 'not-set-up' : c.status === 'not-set-up'))
  const names = [...GROUPS, ...new Set(shown.map((c) => c.group).filter((g) => !GROUPS.includes(g)))]
  return names
    .map((group) => ({ group, cards: shown.filter((c) => c.group === group).map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map(({ c }) => c) }))
    .filter((g) => g.cards.length)
}

/** "2 connected · 1 needs a key · 9 not set up", in that order, leaving out what is zero. */
export function summaryLine(list) {
  const count = (pick) => (list ?? []).filter(pick).length
  const parts = [
    [count((c) => c.status === 'connected' || c.status === 'set-up'), 'connected', 'connected'],
    [count((c) => c.status === 'needs-key'), 'needs a key', 'need a key'],
    [count((c) => c.status === 'needs-step'), 'needs a step', 'need a step'],
    [count((c) => c.status === 'off'), 'switched off', 'switched off'],
    [count((c) => c.status === 'not-set-up'), 'not set up', 'not set up'],
  ]
  return parts.filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`).join(' · ')
}

/**
 * What a card says to do. While something is missing: exactly that, first. Then the steps of
 * setting it up by hand, and the keys it uses, each with where to make it and the command that
 * stores it. `command` turns "keys set NAME" into the line to type on this machine.
 */
export function setupLines(card, command = (line) => line) {
  const missing = (card.missing ?? []).map((line) => line.replace(/^Store the key (\w+): keys set \1$/, (_all, name) => `Store the key ${name}: ${command(`keys set ${name}`)}`))
  const keys = (card.needs?.keys ?? []).map((k) => `${k.name}${k.optional ? ' (optional)' : ''}: ${k.about}. Make it in ${k.where}. Store it: ${command(`keys set ${k.name}`)}`)
  return { missing: card.status === 'not-set-up' ? [] : missing, steps: card.steps ?? [], keys }
}

/** The line under a card's name: where it stands, and for a set-up one what it is connected to. */
export function standingLine(card) {
  if (card.status === 'not-set-up') return card.onboarding === 'watch' ? 'Set up feeds under Welcome, or as sources.' : card.onboarding === 'none' ? 'Nothing to set up here.' : 'Connect it in Welcome, step "Connect your things".'
  return card.detail || ''
}
