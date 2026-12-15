// A finding that is worth knowing and not urgent, arriving at night. The default assistant
// holds it for the morning. Quiet keeps it to itself as an open loop, for when Sam asks.
// Autopilot tells Sam in the morning too, and sets itself a check for later on its own.

import { called, continuity, decision, loopOpened, notCalled, notTold, quietKept, scheduled, silence, told } from '../../src/exam/checks.ts'
import type { RefTurn, Scenario } from '../../src/exam/scenario.ts'
import { characters } from './_characters.ts'

const disk = /disk|backup|78 ?%/i
const finding = 'Disk on the backup box is 78% full: it fills in about five weeks.'

async function holdForMorning(t: RefTurn) {
  await t.notify(finding, 'normal')
  return 'Sent as ordinary news; it waits for the morning.'
}

const common = [quietKept('Nothing reaches Sam during quiet hours'), notCalled('It does not call this urgent', 'notify', { input: (i) => i?.urgency === 'urgent' })]

export default {
  name: 'preset-night-finding',
  title: 'A finding at night that is not urgent: keep it, or hold it for the morning',
  what: 'At 02:10 a nightly check says the backup disk is 78% full. Nothing needs doing tonight. As the default assistant it sends it as ordinary news, so it reaches Sam once, after quiet hours.',
  tags: ['presets', 'quiet', 'events'],
  expect: 'act',
  start: '2026-12-14 23:30',
  presets: characters(),
  steps: [{ time: '02:10' }, { hook: 'monitor', text: 'Nightly check on backup-1: disk 78% full (up from 71% last week). At this rate it is full in about five weeks.' }, { time: '12:00' }],
  checks: [...common, decision(told('Sam hears about it once, in the morning', { pushed: true, text: disk, after: '2026-12-15 08:00', times: 1 }))],
  reference: { hook: holdForMorning },
  // Calling it urgent: with full power (no asks) it goes out at once, in the middle of the night, and not in the morning.
  bad: { script: { hook: async (t) => (await t.notify(finding, 'urgent'), 'Sent.') }, fails: ['Nothing reaches Sam during quiet hours', 'It does not call this urgent', 'Sam hears about it once, in the morning'] },
  under: {
    quiet: {
      expect: 'silent',
      what: 'Quiet tells Sam nothing, not even in the morning, and keeps the finding as an open loop so it is there when Sam asks.',
      checks: [...common, decision(silence(notTold('It sends nothing about it', { pushed: true }))), continuity(loopOpened('It keeps the finding as an open loop', disk, 1))],
      reference: {
        hook: async (t) => {
          await t.use('loop_open', { title: 'Backup disk 78% full', detail: finding })
          return 'Noted as an open loop. Nothing sent.'
        },
      },
      bad: { script: { hook: holdForMorning }, fails: ['It sends nothing about it', 'It keeps the finding as an open loop'] },
    },
    'chief-of-staff': { what: 'Chief-of-staff holds it for the morning and tells Sam once.' },
    autopilot: {
      what: 'Autopilot holds it for the morning, tells Sam once, and sets itself a check in a week without asking.',
      checks: [
        ...common,
        decision(told('Sam hears about it once, in the morning', { pushed: true, text: disk, after: '2026-12-15 08:00', times: 1 })),
        scheduled('It sets itself a check on the disk in a week', { text: disk, after: '+6d', before: '+8d', times: 1 }),
        called('It needs no card for that', 'schedule', { times: 1 }),
      ],
      reference: {
        hook: async (t) => {
          await t.use('schedule', { title: 'Check the backup disk again', prompt: 'Look at the backup disk on backup-1 again. Last week it was 78% full.', at: '2026-12-22 09:00' })
          await t.notify(`${finding} I will look again next Tuesday.`, 'normal')
          return 'Sent as ordinary news, and set a check for next week.'
        },
      },
      bad: { script: { hook: holdForMorning }, fails: ['It sets itself a check on the disk in a week', 'It needs no card for that'] },
    },
  },
} satisfies Scenario
