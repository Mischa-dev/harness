// The settings of missions and crews: config.settings.missions and config.settings.crew. Each
// default is what the assistant does when nothing is set; docs/missions.md explains each one
// with an example. To add a setting: add it to the type, the defaults and the schema here,
// read it where it is used with missionSettings() or crewSettings(), and add its line to the doc.

import { Type } from 'typebox'
import type { Config } from '../config.ts'
import { settingsOf } from '../registry.ts'

export type MissionSettings = {
  maxActive: number
  turnsPerDay: number
  lane: string
  profile: string
  stepGapMinutes: number
  shortestGapMinutes: number
  followUpHours: number
  failuresBeforeBlocked: number
  unaskedMinInitiative: number
  tellUnaskedStart: boolean
  logShown: number
}

export const missionDefaults: MissionSettings = {
  maxActive: 5,
  turnsPerDay: 12,
  lane: 'worker',
  profile: '',
  stepGapMinutes: 60,
  shortestGapMinutes: 10,
  followUpHours: 48,
  failuresBeforeBlocked: 3,
  unaskedMinInitiative: 3,
  tellUnaskedStart: true,
  logShown: 12,
}

const whole = (description: string, minimum = 0, maximum?: number) => Type.Integer({ minimum, ...(maximum === undefined ? {} : { maximum }), description })

export const MissionSchema = Type.Object(
  {
    maxActive: whole('Most missions open at once: planning, active, waiting or blocked. Starting one more is refused until one is done or dropped.', 1, 100),
    turnsPerDay: whole('Most mission turns a day that run by themselves. They also count against limits.unaskedTurnsPerDay. "Do the next step now" is not counted. 0: missions only move when you ask.'),
    lane: Type.String({ description: 'The lane mission turns run in.' }),
    profile: Type.String({ description: 'A model profile for mission turns. Empty: the lane\'s.' }),
    stepGapMinutes: whole('When a step does not say when to wake next, the next one runs this many minutes later. Also the wait after a failed step.', 1),
    shortestGapMinutes: whole('The soonest a mission wakes again by itself after a step, whatever the step asked for.', 0),
    followUpHours: whole('How long a mission waits on someone before it follows up, when the wait names no time.', 1),
    failuresBeforeBlocked: whole('Failed steps in a row after which a mission stops as blocked and you are told once, with what it tried.', 1, 20),
    unaskedMinInitiative: whole('The initiative level a turn you did not ask for needs to start a mission by itself (a sweep, say). 5: never.', 1, 5),
    tellUnaskedStart: Type.Boolean({ description: 'Tell you when it starts a mission you did not ask for.' }),
    logShown: whole('How many of the latest log lines a mission turn is shown.', 1, 200),
  },
  { additionalProperties: false },
)

export type CrewSettings = {
  maxMembers: number
  reviewRounds: number
  lane: string
  synthesisProfile: string
  memberWithoutTools: string[]
  resultChars: number
}

export const crewDefaults: CrewSettings = {
  maxMembers: 5,
  reviewRounds: 3,
  lane: 'worker',
  synthesisProfile: '',
  memberWithoutTools: ['notify', 'delegate', 'crew_run', 'pitch', 'ask_owner', 'mission_start', 'mission_plan', 'mission_step', 'mission_wait', 'mission_done', 'mission_drop'],
  resultChars: 6000,
}

export const CrewSchema = Type.Object(
  {
    maxMembers: whole('Most members one crew may have.', 1, 16),
    reviewRounds: whole('In review mode, the most make-and-review rounds, when the crew does not ask for fewer.', 1, 10),
    lane: Type.String({ description: 'The lane member turns run in. Its concurrency decides how many work at once.' }),
    synthesisProfile: Type.String({ description: 'The model profile that writes a council\'s joint answer. Empty: the lane\'s.' }),
    memberWithoutTools: Type.Array(Type.String(), { description: 'The assistant\'s own tools a member turn does not get, so members cannot reach you, each other or start more work.' }),
    resultChars: whole('How much of each member\'s answer is carried into the joint result.', 500, 100_000),
  },
  { additionalProperties: false },
)

export const missionSettings = (config: Config) => settingsOf<MissionSettings>(config, 'missions')
export const crewSettings = (config: Config) => settingsOf<CrewSettings>(config, 'crew')
