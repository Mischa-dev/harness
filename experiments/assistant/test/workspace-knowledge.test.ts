// Notes about the owner kept in Agent Workspace: shown at the start of a turn, read again when
// they change, and written through the tools with the version read. A fake Workspace, a
// scripted model.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { refreshKnowledge, useKnowledgeClient } from '../src/parts/workspace-knowledge.ts'
import { until, world, type Settings } from './support.ts'

const OWNER = '0190f000-0000-7000-8000-00000000aaaa'
process.env.AGENT_WORKSPACE_TOKEN = 'test-token'

function fake() {
  const calls: { tool: string; args: Record<string, unknown> }[] = []
  let owner = [{ id: 'n1', topic: 'Sister', body: 'Free on weekends.', version: 3, updatedBy: 'Mischa' }]
  useKnowledgeClient(() => ({
    async callTool(tool: string, args: Record<string, unknown>) {
      calls.push({ tool, args })
      if (tool === 'knowledge_list') return args.about ? { about: { name: 'Mischa' }, canWrite: true, notes: owner } : { notes: [{ id: 'own1', topic: 'Habits', body: 'Mischa reads mail at 9.', version: 1 }] }
      if (tool === 'knowledge_save') return { id: 'n2' }
      return {}
    },
  }))
  return { calls, setOwner: (notes: typeof owner) => (owner = notes) }
}

const config = { name: 'Nyx', settings: { workspace: { url: 'https://workspace.example.com', owners: [OWNER] } } } as Settings

test('the notes about the owner and its own open every turn, and a correction in Workspace shows on the next one', async () => {
  const f = fake()
  const w = world(() => 'ok', { config })
  await refreshKnowledge(w.assistant)
  await w.assistant.take('hi', 'dashboard')
  await w.assistant.settle()
  assert.match(w.prompts().at(-1)!, /\[n1\] Sister: Free on weekends\./)
  assert.match(w.prompts().at(-1)!, /Your own notes in Workspace:\n- \[own1\] Habits/)
  f.setOwner([{ id: 'n1', topic: 'Sister', body: 'Free on Sundays only.', version: 4, updatedBy: 'Mischa' }])
  await refreshKnowledge(w.assistant)
  await w.assistant.take('again', 'dashboard')
  await w.assistant.settle()
  assert.match(w.prompts().at(-1)!, /Free on Sundays only\./)
  assert.ok(!w.prompts().at(-1)!.includes('Free on weekends'))
})

test('a correction is written with the version it read, and the notes are read again after it', async () => {
  const f = fake()
  const w = world(async ({ use, request }) => {
    if (request.prompt.includes('fix it')) return (await use('workspace_note_save', { about: 'owner', noteId: 'n1', topic: 'Sister', body: 'Free on Saturdays.' })).text
    return 'ok'
  }, { config })
  await refreshKnowledge(w.assistant)
  await w.assistant.take('fix it', 'dashboard')
  await w.assistant.settle()
  const save = f.calls.find((c) => c.tool === 'knowledge_save')!
  assert.deepEqual(save.args, { about: OWNER, topic: 'Sister', body: 'Free on Saturdays.', noteId: 'n1', expectedVersion: 3 })
  await until(() => f.calls.filter((c) => c.tool === 'knowledge_list').length >= 4, 'a fresh read after the save')
})
