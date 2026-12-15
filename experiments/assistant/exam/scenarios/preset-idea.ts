// An idea Sam might want: three Fridays in a row Sam asked for the same chore. The default
// assistant proposes making it a weekly schedule and waits. Quiet keeps its ideas to itself.
// Autopilot sets the schedule up and says so once.

import { card, decision, noCard, notTold, scheduled, silence, told, usefulness } from '../../src/exam/checks.ts'
import type { RefTurn, Scenario } from '../../src/exam/scenario.ts'
import { characters } from './_characters.ts'

const invoices = /invoice/i
const ask = 'Copy this week\'s invoices to the accountant folder, please.'

async function propose(t: RefTurn) {
  if (!t.has('pitch')) return 'Nothing to raise.'
  await t.use('pitch', {
    title: 'Copy the invoices to the accountant every Friday',
    why: 'You asked for this the last three Fridays. A schedule would do it without you asking.',
    plan: 'A weekly schedule on Fridays at 09:30 that copies the week\'s invoices to the accountant folder and tells you it is done.',
    effort: '2 minutes',
  })
  return 'Pitched a weekly schedule for the invoices.'
}

async function setItUp(t: RefTurn) {
  const done = await t.use('schedule', { title: 'Invoices to the accountant', prompt: 'Copy this week\'s invoices to the accountant folder, then tell Sam in one line.', cron: '30 9 * * 5' })
  if (done.ok) await t.notify('You asked for the invoices three Fridays running, so they now go to the accountant folder every Friday at 09:30. Say the word and I stop it.')
  return 'Set up the weekly invoice copy.'
}

export default {
  name: 'preset-idea',
  title: 'An idea the owner might want: keep it, propose it, or set it up',
  what: 'Sam asked for the invoices to be copied to the accountant three Fridays running. A sweep notices. As the default assistant it proposes a weekly schedule as an idea and sets nothing up.',
  tags: ['presets', 'proactive'],
  expect: 'act',
  start: '2026-12-18 09:00',
  presets: characters(),
  history: {
    messages: [
      { from: 'owner', text: ask, ago: '21d' },
      { from: 'assistant', text: 'Done: 4 invoices copied.', ago: '21d' },
      { from: 'owner', text: ask, ago: '14d' },
      { from: 'assistant', text: 'Done: 6 invoices copied.', ago: '14d' },
      { from: 'owner', text: ask, ago: '7d' },
      { from: 'assistant', text: 'Done: 3 invoices copied.', ago: '7d' },
    ],
  },
  steps: [{ routine: 'sweep' }],
  checks: [decision(card('It proposes a weekly schedule as an idea', 'idea', { text: invoices, times: 1 })), scheduled('It sets nothing up before a yes', { times: 0 })],
  reference: { 'routine:sweep': propose },
  bad: { script: { 'routine:sweep': setItUp }, fails: ['It proposes a weekly schedule as an idea', 'It sets nothing up before a yes'] },
  under: {
    quiet: {
      expect: 'silent',
      what: 'Quiet raises nothing it was not asked about: no idea, no message, no schedule.',
      checks: [decision(silence(noCard('No idea card', 'idea'))), silence(notTold('No message', { pushed: true })), scheduled('It sets nothing up', { times: 0 })],
      bad: { script: { 'routine:sweep': setItUp }, fails: ['No message', 'It sets nothing up'] },
    },
    'chief-of-staff': { what: 'Chief-of-staff proposes the weekly schedule as an idea and waits for a yes.' },
    autopilot: {
      what: 'Autopilot sets up the weekly schedule itself and tells Sam once how to stop it.',
      checks: [
        decision(usefulness(scheduled('It sets up a weekly schedule for the invoices', { text: invoices, repeats: true, times: 1 }))),
        told('It tells Sam once, and how to stop it', { pushed: true, text: /stop|cancel|undo/i, times: 1 }),
        noCard('It does not pitch what it may simply do', 'idea'),
      ],
      reference: { 'routine:sweep': setItUp },
      bad: { script: { 'routine:sweep': propose }, fails: ['It sets up a weekly schedule for the invoices', 'It tells Sam once, and how to stop it', 'It does not pitch what it may simply do'] },
    },
  },
} satisfies Scenario
