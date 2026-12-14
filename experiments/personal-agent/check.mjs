import { readFileSync } from 'node:fs'
import { Workspace, Connections, secret } from './connections.mjs'
import { provider } from './harness.mjs'

const [mode = 'check', path = 'profiles.json', id] = process.argv.slice(2)
if (!['check', 'discover'].includes(mode)) throw Error('Use check or discover')
const profiles = JSON.parse(readFileSync(path, 'utf8')).filter((c) => !id || c.id === id)
if (!profiles.length) throw Error('Profile missing')
for (const profile of profiles) {
  console.log('Profile', profile.id)
  const c = profile.workspace
  if (mode === 'discover') {
    if (!c) throw Error('Set workspace.url and workspace.tokenEnv in your profile')
    const aw = new Workspace(c)
    const { you } = await aw.call('briefing_get')
    console.log('Connected as', you.kind, you.name, you.accountId)
    for (const dm of (await aw.call('conversation_list', { kind: 'dm' })).conversations)
      console.log('DM', dm.name, dm.id)
    if (c.dm) {
      const { conversation, messages } = await aw.call('conversation_get', {
        conversationId: c.dm,
        markRead: false,
        limit: 50,
      })
      if (conversation.kind === 'dm')
        for (const actor of new Set(
          messages
            .filter((m) => !m.removed && m.authorId && m.authorId !== you.accountId)
            .map((m) => m.authorId),
        ))
          console.log('DM partner', actor)
    }
    for (const space of (await aw.call('space_list', { kinds: ['project'] })).spaces)
      console.log('Project', space.key, space.id)
    continue
  }
  const check = async (name, fn) => {
    try {
      console.log(name, await fn())
    } catch (e) {
      process.exitCode = 1
      console.error(name, 'unavailable', e.name)
    }
  }
  await check('Model configuration', () => provider(profile).model.id)
  await check(
    'Time zone',
    () => new Intl.DateTimeFormat('en', { timeZone: profile.timezone }).resolvedOptions().timeZone,
  )
  if (profile.searchKeyEnv) await check('Search key', () => secret(profile.searchKeyEnv) && 'present')
  if (c) {
    const aw = new Workspace(c)
    await check('Workspace owner DM', () => aw.verify())
    for (const key of Object.keys(c.projects ?? {}))
      await check(key, async () => (await aw.project(key)).project.name)
  }
  const pool = new Connections(profile.servers)
  try {
    for (const name of Object.keys(profile.servers ?? {}))
      await check(name, async () => (await pool.open(name)).tools.map((t) => t.name).join(', '))
    for (const [name, feed] of Object.entries(profile.feeds ?? {}))
      await check(name, async () => {
        if (!(await pool.inspect(feed.server, feed.name, feed.args)).approved) throw Error()
        return 'Feed configured'
      })
  } finally {
    await pool.close()
  }
}
