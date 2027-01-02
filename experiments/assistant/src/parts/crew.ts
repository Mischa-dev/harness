// Crews: for a big step, the model puts several workers on it at once with crew_run, in one of
// three ways (parallel, review, council), and gets their results back together. The working
// parts are in src/missions/crew.ts; this file plugs them in:
//
//   settings   config.settings.crew (src/missions/settings.ts), checked below
//   tool       crew_run
//   wakes      "crew-member" (one member's turn) and "crew" (the joint result, back to the
//              turn that started it)
//   hooks      a member's turn does without the tools in crew.memberWithoutTools; a finished
//              member turn, and the timer, move the crew on
//
// docs/missions.md is the owner's guide. To switch crews off, name "crew" in config.parts.without
// or "crew_run" in config.tools.disabled.

import { Type } from 'typebox'
import { advance, crewDoneWake, MODES, memberWake, startCrew, type CrewInput } from '../missions/crew.ts'
import { crewDefaults, CrewSchema, crewSettings } from '../missions/settings.ts'
import { ensureTables } from '../missions/store.ts'
import { registerConfigCheck, registerHook, registerSettings, registerTool, registerWake } from '../registry.ts'

registerSettings('crew', {
  description: 'Crews: several worker turns on one big step at once, started with crew_run (docs/missions.md).',
  schema: CrewSchema as unknown as Record<string, unknown>,
  defaults: crewDefaults as unknown as Record<string, unknown>,
})

registerConfigCheck((config) => {
  const s = crewSettings(config)
  const found: string[] = []
  if (!config.lanes[s.lane]) found.push(`settings.crew.lane: there is no lane called "${s.lane}"`)
  if (s.synthesisProfile && !config.profiles[s.synthesisProfile]) found.push(`settings.crew.synthesisProfile: there is no profile called "${s.synthesisProfile}"`)
  return found
})

const member = Type.Object(
  {
    role: Type.String({ description: 'A short name for what this member is: "researcher", "critic", "maker".' }),
    task: Type.String({ description: 'What this member does, complete: it sees nothing else. In council mode it may be left empty to answer the goal itself.' }),
    profile: Type.Optional(Type.String({ description: 'A model profile for this member, such as "second" or "cheap". Left out: the crew lane\'s.' })),
  },
  { additionalProperties: false },
)

registerTool((ctx) => ({
  name: 'crew_run',
  description:
    'Put a crew of workers on a big step at once. Modes: "parallel" (each member works on its own task at the same time), "review" (the first member makes, the second reviews against the goal, and the maker tries again with the notes until approved or the rounds run out), "council" (members answer the same hard question on their own, on different model profiles if you name them, then one more turn writes a joint answer and says where they disagreed). ' +
    'Members are separate runs of you with fresh context: write each task completely. They cannot reach the owner or each other. Their results come back to you together in a later turn (in a mission\'s turn: into the mission\'s log), so do not wait for them. Use it for work that is worth several turns; one worker is enough for most things (delegate).',
  parameters: Type.Object(
    {
      goal: Type.String({ description: 'What the crew is for, in one or two sentences. Every member sees it.' }),
      mode: Type.Union(MODES.map((m) => Type.Literal(m))),
      members: Type.Array(member, { minItems: 1 }),
      rounds: Type.Optional(Type.Integer({ minimum: 1, description: 'Review mode: the most make-and-review rounds.' })),
      mission: Type.Optional(Type.Integer({ description: 'The mission this crew works for, when it is not the mission of this turn.' })),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
  run: (input: CrewInput) => startCrew(ctx, input),
}))

registerWake('crew-member', memberWake)
registerWake('crew', crewDoneWake)

// A member reports only through its answer: the tools that would reach the owner, start more
// work or call other members are taken out of its turn before the model sees them.
registerHook('request', (assistant, request, event) => {
  if (event.kind !== 'crew-member') return
  const without = new Set(crewSettings(assistant.config).memberWithoutTools)
  request.tools = request.tools.filter((t) => !without.has(t.name))
})

registerHook('turn:after', (assistant, { event }) => {
  if (event.kind !== 'crew-member') return
  const body = JSON.parse(event.body) as { crew?: number }
  if (typeof body.crew === 'number') advance(assistant, body.crew)
})

// The catch-all: a member stopped while it was still waiting, or cut off for good by restarts,
// has no turn end of its own to move the crew on.
registerHook('tick', (assistant) => {
  for (const { id } of ensureTables(assistant.store).all<{ id: number }>("SELECT id FROM crews WHERE status='running'")) advance(assistant, id)
})
