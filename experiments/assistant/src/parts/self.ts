// Self: the assistant changes itself, visibly and reversibly. docs/self.md is the owner's guide.
//
//   self_edit     its own files: prompts (the home's copies), the home's presets, its skills,
//                 its extensions. Made at once with a notice and Undo (settings.self.files
//                 "auto"), or on a card for the owner's Apply ("ask").
//   self_change   its own code: a worker makes the change in a git worktree on a new branch,
//                 the tests and the typecheck run there, and only a change that passes is
//                 offered as a card (settings.self.code "propose") or merged and the assistant
//                 restarted ("auto").
//
// Every change goes into the one change log tuning keeps (src/tuning/store.ts), so "/changes"
// lists it and "/changes undo <number>", or the notice's Undo button, takes it back. Neither
// tool works from a turn that read outside content. The machinery is in src/self/:
//   settings.ts   config.settings.self
//   files.ts      self_edit, its checks, and the cards of changes that wait
//   code.ts       self_change, the checks, merge, discard and undo of a change to the code
//   run.ts        git and the checks, as argument arrays, with git's network and hooks off
//   restart.ts    the restart that loads changed code
//   store.ts      the two tables
//
// To switch it off: "settings": { "self": { "files": "off", "code": "off" } }, or leave the part
// out: "parts": { "without": ["self"] }.

import type { Assistant } from '../assistant.ts'
import { fill, readPrompt } from '../home.ts'
import { promptValues } from '../prompt.ts'
import { provide, registerCards, registerCommand, registerHook, registerRoute, registerSection, registerSettings, registerSnapshot, registerTool, registerWake } from '../registry.ts'
import { localStamp } from '../clock.ts'
import { registerWords, say } from '../words.ts'
import { actOnCode, afterSelfChangeTurn, codeCards, selfChangeTool, selfChangeWake, selfSettled, strandedOnStart } from '../self/code.ts'
import { actOnPending, pendingCards, selfEdit, selfEditTool } from '../self/files.ts'
import { selfSettings, selfSettingsPart } from '../self/settings.ts'
import { openPending, recentCode } from '../self/store.ts'

export { selfSettled } from '../self/code.ts'
export { setRestart } from '../self/restart.ts'

registerSettings('self', selfSettingsPart)

registerTool(selfEditTool)
registerTool(selfChangeTool)
registerWake('self-change', selfChangeWake)
registerHook('turn:after', (a, turn) => afterSelfChangeTurn(a, turn))
registerHook('start', (a) => strandedOnStart(a))

// After tuning's own words (660) in the system prompt.
registerSection({
  name: 'self-how',
  where: 'system',
  order: 670,
  render: ({ config, paths }) => {
    const s = selfSettings(config)
    if (s.files === 'off' && s.code === 'off') return undefined
    return fill(readPrompt(paths, 'self.md'), promptValues(config, paths))
  },
})

registerCards({
  part: 'self',
  cards: (a) => [...pendingCards(a), ...codeCards(a)],
  act: (a, id, action) => {
    const edit = /^edit-(\d+)$/.exec(id)
    if (edit) return actOnPending(a, Number(edit[1]), action)
    const code = /^code-(\d+)$/.exec(id)
    if (code) return actOnCode(a, Number(code[1]), action)
    return { ok: false, text: say(a.paths, 'self.edit-missing') }
  },
})

const view = (a: Assistant) => ({
  settings: { files: selfSettings(a.config).files, code: selfSettings(a.config).code },
  pending: openPending(a.store).map((p) => ({ id: p.id, title: p.title, why: p.why, waits: p.waits, created: p.created })),
  code: recentCode(a.store).map((c) => ({ id: c.id, goal: c.goal, branch: c.branch, status: c.status, note: c.note, outside: !!c.tainted, created: c.created, decided: c.decided })),
})

registerSnapshot('self', (a) => ({ pending: openPending(a.store).length, code: recentCode(a.store, 1)[0]?.status ?? null }))
registerRoute('GET', '/api/self', ({ assistant }) => view(assistant))

registerWords('self', {
  'list-none': 'I have not changed my own files or code yet. /changes lists every change to my setup.',
  'list-code': '#{{id}} {{when}} {{status}}: {{goal}}',
  'list-hint': 'Every change I made is in /changes, and "/changes undo <number>" takes one back.',
  'list-waiting': '{{count}} change(s) to my files waiting for your Apply.',
})

registerCommand({
  name: 'self',
  description: 'What I am changing about my own files and code: changes waiting for you, and changes to my code under way or done.',
  run: (a) => {
    const tz = a.config.timezone
    const code = recentCode(a.store, 5).map((c) => say(a.paths, 'self.list-code', { id: c.id, when: localStamp(c.created, tz), status: c.status, goal: c.goal.split('\n')[0]!.slice(0, 80) }))
    const waiting = openPending(a.store).length
    const parts = [waiting ? say(a.paths, 'self.list-waiting', { count: waiting }) : '', code.join('\n')].filter(Boolean)
    return [parts.length ? parts.join('\n\n') : say(a.paths, 'self.list-none'), say(a.paths, 'self.list-hint')].join('\n\n')
  },
})

// For an extension, or another part: change one of the assistant's files through the same checks and the same log.
provide('selfEdit', selfEdit)
provide('selfSettled', selfSettled)
