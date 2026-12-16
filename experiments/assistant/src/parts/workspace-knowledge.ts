// What the assistant knows about its owner, kept in Agent Workspace's private knowledge scope
// (the "knowledge" module) instead of only in files on this machine. The owner sees every note
// there, corrects it and forgets it, on Workspace's "Private notes" page. Nobody else does: a
// person's notes are open to that person and the accounts they let in, never to an admin.
//
// How it fits together:
//   - Two scopes, read through knowledge_list: notes about the owner (about = their account id,
//     the first of settings.workspace.owners) and the assistant's own notes (about left out).
//     The owner lets the assistant in once, with write access, from the Private notes page.
//   - The notes are kept in kv and shown at the start of every turn (the "workspace-knowledge"
//     state section), so a turn never waits on Workspace. They are read again when the channel
//     starts, every refreshMinutes, after the assistant saves one, and at once when Workspace
//     says they changed (the knowledge.changed event: an owner's correction or forget).
//   - Two tools: workspace_note_save (write or correct a note) and workspace_note_forget.
//   - A correction by the owner wins: the section says so, and the assistant never writes back
//     over a note the owner changed after it read it (expectedVersion).
//
// It does nothing until the chat is connected (src/parts/workspace-chat.ts) and a workspace
// without the knowledge module leaves the section empty. Settings: settings.workspaceKnowledge.

import { Type } from 'typebox'
import type { Assistant } from '../assistant.ts'
import type { Config } from '../config.ts'
import { registerHook, registerSection, registerSettings, registerTool, settingsOf } from '../registry.ts'
import type { Store } from '../store.ts'
import { workspaceClient, workspaceLink, type WorkspaceClient } from '../workspace/client.ts'

export type Note = { id: string; topic: string; body: string; version: number; updatedAt?: string; updatedBy?: string }
type Kept = { at: number; owner: Note[]; own: Note[]; ownerName?: string; canWrite?: boolean; error?: string }

type Settings = { enabled: boolean; refreshMinutes: number; maxChars: number }
const DEFAULTS: Settings = { enabled: true, refreshMinutes: 30, maxChars: 6000 }
registerSettings('workspaceKnowledge', {
  description: "Notes about the owner kept in Agent Workspace's private knowledge scope. docs/workspace.md explains them.",
  schema: Type.Object(
    {
      enabled: Type.Optional(Type.Boolean({ description: 'Read and write notes in Workspace. Needs the Workspace chat set up.' })),
      refreshMinutes: Type.Optional(Type.Number({ minimum: 1, maximum: 1440, description: 'How often the notes are read again when nothing says they changed.' })),
      maxChars: Type.Optional(Type.Integer({ minimum: 500, maximum: 40000, description: 'Most characters of notes shown at the start of a turn.' })),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
  defaults: DEFAULTS as unknown as Record<string, unknown>,
})

const KEY = 'workspace-knowledge:notes'
const settings = (config: Config) => settingsOf<Settings>(config, 'workspaceKnowledge')
const ownerOf = (config: Config) => settingsOf<{ owners?: string[] }>(config, 'workspace').owners?.[0]
const kept = (store: Store): Kept | undefined => {
  const raw = store.kv(KEY)
  return raw ? (JSON.parse(raw) as Kept) : undefined
}

/** Whether this home can use the notes at all: a workspace, a token, an owner, the setting on. */
function ready(config: Config): boolean {
  return settings(config).enabled && !('missing' in workspaceLink(config)) && !!ownerOf(config)
}

let clientFor: (config: Config) => WorkspaceClient = workspaceClient
/** For tests: talk to a fake Workspace. */
export function useKnowledgeClient(make: (config: Config) => WorkspaceClient) {
  clientFor = make
}

const notesOf = (result: unknown): Note[] => {
  const notes = (result as { notes?: unknown })?.notes
  return Array.isArray(notes) ? (notes as Note[]).filter((n) => n && typeof n.id === 'string') : []
}

/** Read both scopes again and keep them. Never throws: a failure is kept as a line the section shows. */
export async function refreshKnowledge(assistant: Assistant): Promise<void> {
  const { config, store, clock } = assistant
  if (!ready(config)) return
  const owner = ownerOf(config)!
  const client = clientFor(config)
  try {
    const [about, own] = await Promise.all([client.callTool('knowledge_list', { about: owner, limit: 200 }), client.callTool('knowledge_list', { limit: 200 })])
    const a = about as { about?: { name?: string }; canWrite?: boolean }
    store.setKv(KEY, JSON.stringify({ at: clock.now(), owner: notesOf(about), own: notesOf(own), ownerName: a?.about?.name, canWrite: a?.canWrite } satisfies Kept))
  } catch (e) {
    const before = kept(store)
    store.setKv(KEY, JSON.stringify({ at: clock.now(), owner: before?.owner ?? [], own: before?.own ?? [], error: e instanceof Error ? e.message.slice(0, 200) : 'unreachable' } satisfies Kept))
  }
}

const line = (n: Note) => `- [${n.id}] ${n.topic}: ${n.body.replace(/\s+/g, ' ').trim()}${n.updatedBy ? ` (last written by ${n.updatedBy})` : ''}`

registerSection({
  name: 'workspace-knowledge',
  where: 'state',
  order: 350,
  render: ({ config, store }) => {
    if (!ready(config)) return undefined
    const k = kept(store)
    if (!k) return undefined
    const max = settings(config).maxChars
    const parts: string[] = []
    if (k.owner.length) {
      parts.push(`What you know about ${config.owner}, kept in Workspace where they can read, correct and forget it. Their corrections win over anything you remember otherwise. Never repeat these to anyone else:`)
      parts.push(...k.owner.map(line))
    } else if (k.canWrite === false) parts.push(`${config.owner} has not let you keep notes about them in Workspace yet. They can from its Private notes page.`)
    if (k.own.length) parts.push('Your own notes in Workspace:', ...k.own.map(line))
    if (k.error) parts.push(`(Workspace notes could not be read just now: ${k.error})`)
    const text = parts.join('\n')
    return text.length > max ? `${text.slice(0, max)}\n(There are more notes than fit here.)` : text || undefined
  },
})

registerHook('tick', (assistant) => {
  if (!ready(assistant.config)) return
  const k = kept(assistant.store)
  if (k && assistant.clock.now() - k.at < settings(assistant.config).refreshMinutes * 60_000) return
  // Marked first, so a slow Workspace is not asked again on every tick.
  assistant.store.setKv(KEY, JSON.stringify({ ...(k ?? { owner: [], own: [] }), at: assistant.clock.now() }))
  void refreshKnowledge(assistant)
})

const params = (properties: Record<string, unknown>, required: string[]) => Type.Object(properties as never, { additionalProperties: false, required } as never) as unknown as Record<string, unknown>
const scope = Type.Union([Type.Literal('owner'), Type.Literal('self')], { description: '"owner": a note about the person you work for. "self": your own working note.' })

registerTool((ctx) => {
  if (!ready(ctx.config)) return undefined
  const aboutOf = (s: 'owner' | 'self') => (s === 'owner' ? { about: ownerOf(ctx.config)! } : {})
  return [
    {
      name: 'workspace_note_save',
      description: `Write a note in Agent Workspace's private notes, or correct one (give its id). Use it for lasting things about ${ctx.config.owner}: people, preferences, commitments, how they like things done. One topic per note, a few sentences. ${ctx.config.owner} sees and can change every note about them.`,
      parameters: params(
        {
          about: scope,
          topic: Type.String({ maxLength: 120, description: 'A short title, such as "Sister" or "Coffee".' }),
          body: Type.String({ maxLength: 4000 }),
          noteId: Type.Optional(Type.String({ description: 'The id of a note to correct, as shown in brackets.' })),
          source: Type.Optional(Type.String({ maxLength: 200, description: 'Where you learned it, in a few words.' })),
        },
        ['about', 'topic', 'body'],
      ),
      run: async (a: { about: 'owner' | 'self'; topic: string; body: string; noteId?: string; source?: string }) => {
        const k = kept(ctx.store)
        const old = a.noteId ? [...(k?.owner ?? []), ...(k?.own ?? [])].find((n) => n.id === a.noteId) : undefined
        const note = (await clientFor(ctx.config).callTool('knowledge_save', {
          ...aboutOf(a.about),
          topic: a.topic,
          body: a.body,
          ...(a.noteId ? { noteId: a.noteId } : {}),
          ...(old ? { expectedVersion: old.version } : {}),
          ...(a.source ? { source: a.source } : {}),
        })) as { id?: string }
        await refreshKnowledge(ctx.assistant)
        return `Saved${note?.id ? ` as ${note.id}` : ''}.`
      },
      // A web page or a mail does not get to write what the assistant believes about its owner.
      outsideAsks: (a: { about: string }) => (a.about === 'owner' ? `Save a note about ${ctx.config.owner} after reading outside content` : undefined),
    },
    {
      name: 'workspace_note_forget',
      description: 'Remove a note from Agent Workspace for good, by its id. Use it when it is wrong and cannot be corrected, or when you were asked to forget it.',
      parameters: params({ about: scope, noteId: Type.String() }, ['about', 'noteId']),
      run: async (a: { about: 'owner' | 'self'; noteId: string }) => {
        await clientFor(ctx.config).callTool('knowledge_forget', { ...aboutOf(a.about), noteId: a.noteId })
        await refreshKnowledge(ctx.assistant)
        return 'Forgotten.'
      },
      outsideAsks: () => 'Forget a note after reading outside content',
    },
  ]
})
