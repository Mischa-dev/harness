// The chief of staff: the routines that run the owner's day. docs/chief-of-staff.md is the
// owner's guide.
//
//   the plan       early each day, a ranked list of what matters most and why, what it will do
//                  itself, and time blocks when there is a calendar; one message, and the Today
//                  block on the Now view
//   inbox triage   new mail sorted into needs you, reply drafted, FYI and ignore, learning from
//                  what the owner does with the drafts which senders and topics want one
//   weekly review  done, slipped, waiting on others, decisions, suggestions; a file under state/
//                  and a short message
//   tomorrow       at the end of the day, a note that rolls unfinished items forward, written in
//                  the evening reflection's turn when that is on
//
// This file only registers the pieces. The machinery is in src/chief/:
//   settings.ts  config.settings.chief, and the checks the schema cannot make
//   store.ts     the tables
//   facts.ts     what each turn is shown, and registerFacts for other parts to add to it
//   plan.ts      the plan's wake, plan_today and plan_done, the message, the Today block's data
//   inbox.ts     triage: the words added to a mail turn, inbox_sort, what it learns
//   review.ts    the weekly review's wake and weekly_review
//   tomorrow.ts  the note's wake, tomorrow_note, and riding along with the reflection
//   schedule.ts  the timer
//   owner.ts     routes, "/plan" and "/inbox", the state's parts.chief
// The words the model reads are prompts/plan.md, inbox.md, week.md and tomorrow.md.
//
// To switch it all off: "settings": { "chief": { "enabled": false } }. Each of the four has its
// own "enabled" too. Another part adds to what the plan sees with use('registerChiefFacts').

import type { Assistant } from '../assistant.ts'
import { beforeTurn as inboxBefore, inboxTool, learnTick } from '../chief/inbox.ts'
import { registerFacts } from '../chief/facts.ts'
import { doneRoute, inboxCommand, planCommand, runRoute, snapshot, stateRoute } from '../chief/owner.ts'
import { beforeTurn as planBefore, planTools, planWake } from '../chief/plan.ts'
import { reviewTool, reviewWake } from '../chief/review.ts'
import { runNow, tick } from '../chief/schedule.ts'
import { chiefProblems, chiefSettingsPart } from '../chief/settings.ts'
import { beforeTurn as tomorrowBefore, tomorrowTool, tomorrowWake } from '../chief/tomorrow.ts'
import { provide, registerCommand, registerConfigCheck, registerHook, registerRoute, registerSettings, registerSnapshot, registerTool, registerWake } from '../registry.ts'

registerSettings('chief', chiefSettingsPart)
registerConfigCheck((config) => chiefProblems(config))

// One kind of event for the three timed jobs; the body names which.
registerWake('chief', (a, event, body: { name?: string; asked?: boolean }) => {
  if (body.name === 'plan') return planWake(a, event, body)
  if (body.name === 'review') return reviewWake(a, event, body)
  if (body.name === 'tomorrow') return tomorrowWake(a, event, body)
  return { prompt: '', skip: `There is no chief-of-staff job called "${body.name}".` }
})

registerTool(planTools)
registerTool(inboxTool)
registerTool(reviewTool)
registerTool(tomorrowTool)

// Words added to turns other parts start: the morning brief hears what the plan said, a mail
// delivery is told how to sort, and the evening reflection is asked for the note.
registerHook('turn:before', (a, turn) => {
  planBefore(a, turn)
  inboxBefore(a, turn)
  tomorrowBefore(a, turn)
})

registerHook('tick', (a: Assistant, now: number) => {
  tick(a, now)
  learnTick(a, now)
})

registerSnapshot('chief', snapshot)
registerRoute('GET', '/api/chief', stateRoute)
registerRoute('POST', '/api/chief/plan/:n', doneRoute)
registerRoute('POST', '/api/chief/run/:job', runRoute)
registerCommand(planCommand)
registerCommand(inboxCommand)

// For other parts and extensions: add a section to what the plan, the note and the review see,
// or start one of the jobs from code.
provide('registerChiefFacts', registerFacts)
provide('runChief', runNow)
