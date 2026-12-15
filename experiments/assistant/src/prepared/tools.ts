// The model's three tools for prepared work: prepare (create or update), prepared_withdraw and
// prepared_list. They only change the assistant's own table: nothing here sends, uploads or
// shares. What each call may and may not do is decided in items.ts; this file is the wording
// and the arguments. To change what the model reads about a tool, edit its description here.

import { Type } from 'typebox'
import type { ToolSpec } from '../engine.ts'
import type { ToolContext } from '../registry.ts'
import { parseWhen } from '../tools.ts'
import { bornOutside, KINDS, listPrepared, originOf, prepare, preparedFor, withdrawPrepared, type Status } from './items.ts'
import { describeItem, describeItems } from './prompt.ts'
import { preparedSettings } from './settings.ts'

const obj = (properties: Record<string, unknown>, required: string[] = Object.keys(properties)) =>
  Type.Object(properties as never, { additionalProperties: false, required } as never) as unknown as Record<string, unknown>
const opt = <T>(schema: T) => Type.Optional(schema as never) as unknown as T

/**
 * The gate writes every tool call into the activity log with its arguments. For these tools
 * that would copy the draft and the reason there, and the activity log is read in more places
 * than the item is. So the entry is cut back to the tool and the item's title.
 */
function hush(ctx: ToolContext, tool: string, title: string) {
  if (ctx.event === null) return
  ctx.store.run("UPDATE activity SET text=? WHERE event=? AND kind='tool' AND instr(text, ?)=1", `${tool} "${title.replace(/\s+/g, ' ').trim().slice(0, 160)}"`, ctx.event, `${tool} {`)
}

export function preparedTools(ctx: ToolContext): ToolSpec[] | undefined {
  const settings = preparedSettings(ctx.config)
  if (!settings.enabled) return undefined
  const owner = ctx.config.owner
  // "sure" only means something when the owner lets some kind go without waiting, so it is only offered then.
  const auto = settings.act === 'auto' && settings.autoKinds.length > 0
  return [
    {
      name: 'prepare',
      description:
        `Get a piece of work ready for ${owner} before they ask: a draft reply, a document you found or wrote, an action ready to run, or a note. It appears under "Ready for you". It is private and quiet: nothing is sent and ${owner} is not interrupted. ` +
        `Call it again with the same key when something changes (a correction arrives, you found a better file), and say what changed. Give every field again each time: what you pass replaces your last version. If ${owner} has edited the draft, their text is kept and yours waits beside it. ` +
        `For a reply that goes by mail, give "mail" (who it goes to, the subject, the Message-ID it answers): then "do it" sends it as it stands. ` +
        'The answer says what happened: created, updated, kept their edits, already handled, or ignored.',
      parameters: obj(
        {
          key: Type.String({ description: 'A stable name for the matter, built from what the event gives: where it came from and the thread, ticket or item id, such as source:mail:<thread id>. The same matter must get the same key every time, so never build it from the subject or the date.' }),
          kind: Type.Union(KINDS.map((k) => Type.Literal(k)), { description: 'reply: a message to send. document: a file you found or wrote. action: something ready to run. note: something to know.' }),
          title: Type.String({ description: `What it is, in a few words, as ${owner} will see it in a list` }),
          why: Type.String({ description: `One or two plain sentences: why this is worth ${owner}'s time` }),
          about: Type.String({ description: 'What it responds to, as a short label, such as "Email from Dana: Flyer for Saturday"' }),
          draft: Type.String({ description: 'The text you prepared, complete and ready to use as it stands' }),
          suggestion: opt(
            Type.Object(
              {
                label: Type.String({ description: 'What you suggest, such as "Attach the Saturday flyer"' }),
                path: opt(Type.String({ description: `The file, when the suggestion is one. Look before you name it: it must exist, and it must be in your workspace or in a folder ${owner} opened to you.` })),
                reason: Type.String({ description: 'Why this one and not another, and where you found it' }),
              },
              { additionalProperties: false },
            ),
          ),
          change: opt(Type.String({ description: `For an update: what changed, in one plain sentence for ${owner}. Needed whenever the item already exists.` })),
          eventAt: opt(Type.String({ description: 'When the event you are responding to happened, as it says itself (its date line): YYYY-MM-DD HH:MM or an ISO time. An update older than what the item already reflects is ignored.' })),
          reopen: opt(Type.Boolean({ description: 'Only for a matter that was closed, when a new request has arrived on it since. Give the reason in change.' })),
          mail: opt(
            Type.Object(
              {
                to: Type.Array(Type.String(), { description: 'The addresses it goes to.' }),
                cc: opt(Type.Array(Type.String())),
                subject: Type.String({ description: 'For an answer: "Re: " and the subject of the mail you answer.' }),
                inReplyTo: opt(Type.String({ description: 'The Message-ID of the mail you answer, as its Message-ID line shows it.' })),
                references: opt(Type.Array(Type.String(), { description: 'The ids on that mail\'s References line, if it has one.' })),
                attach: opt(Type.Array(Type.String(), { description: `Files to attach. Each must exist and be in your workspace or a folder ${owner} opened to you.` })),
              },
              { additionalProperties: false },
            ),
          ),
          ...(auto
            ? { sure: opt(Type.Boolean({ description: `Only when you are sure ${owner} would carry this out exactly as it stands. For the kinds ${owner} allows (${settings.autoKinds.join(', ')}), a sure item is carried out at once and ${owner} is told after.` })) }
            : {}),
        },
        ['key', 'kind', 'title', 'why', 'about', 'draft'],
      ),
      run: (a: { key: string; kind: string; title: string; why: string; about: string; draft: string; suggestion?: unknown; change?: string; eventAt?: string; reopen?: boolean; mail?: unknown; sure?: boolean }) => {
        try {
          const eventAt = a.eventAt ? parseWhen(a.eventAt, ctx.config.timezone) : undefined
          return prepare(ctx.assistant, { ...a, eventAt }, { tainted: ctx.tainted(), origin: originOf(ctx.assistant, ctx.event), lane: ctx.lane }).text
        } finally {
          hush(ctx, 'prepare', String(a.title ?? ''))
        }
      },
    },
    {
      name: 'prepared_withdraw',
      description: `Take a prepared item away because the matter is handled or no longer applies: ${owner} answered it themselves, the request was cancelled, it went stale. Say why in a few words. A withdrawn item stays withdrawn: the same event arriving again does not bring it back.`,
      parameters: obj({ key: Type.String({ description: 'The key of the item, as the list of prepared work shows it' }), reason: Type.String() }),
      // An item made in a clean turn is work the owner asked for, or that the assistant chose on
      // its own judgement. Text from outside must not be able to close it unseen, so after outside
      // content that withdrawal asks. An item that was itself made from outside content may go.
      outsideAsks: (a: { key?: unknown }) => {
        const row = typeof a.key === 'string' ? preparedFor(ctx.assistant, a.key) : undefined
        if (!row || row.status !== 'ready' || bornOutside(row)) return undefined
        return `This turn read outside content, and this would close #${row.id} "${row.title}", which was not prepared from outside content.`
      },
      run: (a: { key: string; reason: string }) => {
        const result = withdrawPrepared(ctx.assistant, a.key, a.reason)
        hush(ctx, 'prepared_withdraw', result.item?.title ?? '')
        return result.text
      },
    },
    {
      name: 'prepared_list',
      description: `See what you have prepared for ${owner} and how each item stands: waiting, edited by them, a newer version of yours waiting for them, or closed. Give status to see closed ones. Set drafts to read the texts too.`,
      parameters: obj({ status: opt(Type.Union(['open', 'done', 'withdrawn', 'dismissed', 'all'].map((s) => Type.Literal(s)))), drafts: opt(Type.Boolean()) }, []),
      run: (a: { status?: 'open' | Status | 'all'; drafts?: boolean }) => {
        const which = a.status === 'ready' ? 'open' : (a.status ?? 'open')
        const rows = listPrepared(ctx.assistant, which).slice(0, 50)
        if (!rows.length) return which === 'open' ? `Nothing is waiting for ${owner}.` : 'Nothing there.'
        // A draft written from outside content is text an outsider influenced. It is only read back
        // into a turn that already distrusts what it reads; any other turn gets the labels alone.
        const distrusting = ctx.tainted()
        const withheld = !!a.drafts && !distrusting && rows.some((r) => r.tainted)
        const text = describeItems(rows, owner, (row) => describeItem(row, owner, !!a.drafts && (distrusting || !row.tainted)))
        return withheld ? `${text}\n\nThe texts of the items prepared from outside content are not shown in this turn: they are information from outside, and this turn has read none. ${owner} sees them in Ready for you.` : text
      },
    },
  ]
}
