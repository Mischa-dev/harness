// Inbox triage. When a mail source brings new mail, the turn that reads it is also told (in
// prompts/inbox.md) to sort each mail into one of four, with the inbox_sort tool:
//   you      needs the owner: one message lists these, with a line on why each matters
//   reply    a reply is worth drafting: the model drafts it with the prepared part's tool
//   fyi      worth knowing, not worth an interruption: summarised in the next plan
//   ignore   noise: kept in the record, never mentioned
// Nothing is sent to anyone else from here. A drafted reply waits on the owner like any
// prepared item, and goes out by itself only where settings.prepared.act is "auto" for replies.
//
// It learns from what the owner does with the drafts: a draft marked done counts for its sender
// and topic, a dismissed one against, and "less like this" counts as triage.quietAfter at once.
// Once a sender or topic has that many against it, its mail is sorted as FYI and gets no draft,
// whatever the model said, and the tool says why. "/inbox" shows what it learnt and
// "/inbox forget <sender or topic>" takes one back.
//
// Which sources are mail: settings.chief.triage.sources by name, or every source of kind "imap".

import { Type } from 'typebox'
import type { Assistant, Plan as TurnPlan } from '../assistant.ts'
import { MINUTE } from '../clock.ts'
import { fill, readPrompt } from '../home.ts'
import { promptValues } from '../prompt.ts'
import { use, type ToolContext } from '../registry.ts'
import type { EventRow } from '../store.ts'
import { registerWords } from '../words.ts'
import { chiefSettings } from './settings.ts'
import { tables, type MailRow, type PrefRow, type Verdict } from './store.ts'

registerWords('chief', {
  'inbox-head': { text: 'Mail that needs you:', note: 'Opens the message that lists mail sorted as needing the owner.' },
  'inbox-line': { text: '- From {{from}}, "{{subject}}": {{why}}', note: 'One mail in that message.' },
  'inbox-none': 'Nothing learnt yet. It learns from what you do with the replies it drafts: done, dismissed, or less like this.',
  'inbox-forgot': 'Forgotten: {{value}}. Its mail is sorted afresh from now on.',
  'inbox-unknown': 'Nothing is learnt about "{{value}}". "/inbox" lists what is.',
})

const VERDICTS: Verdict[] = ['you', 'reply', 'fyi', 'ignore']

/** The address in "Priya <priya@example.com>", lower-cased, or the text itself when there is none. */
export const senderKey = (from: string) => (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase()
export const topicKey = (topic: string) => topic.trim().toLowerCase().replace(/\s+/g, ' ')

/** Whether a source's items are mail to sort. */
export function triaged(a: Assistant, source: string | undefined): boolean {
  const s = chiefSettings(a.config)
  if (!s.enabled || !s.triage.enabled || !source) return false
  return s.triage.sources.length ? s.triage.sources.includes(source) : a.config.sources[source]?.kind === 'imap'
}

/** The event a tool call belongs to, when it is a triaged mail delivery. */
function mailEvent(ctx: ToolContext): { source: string } | undefined {
  if (ctx.event === null) return undefined
  const row = ctx.store.get<EventRow>('SELECT * FROM events WHERE id=?', ctx.event)
  if (row?.kind !== 'source') return undefined
  const name = (JSON.parse(row.body) as { name?: string }).name
  return triaged(ctx.assistant, name) ? { source: name! } : undefined
}

// --- what it learnt ----------------------------------------------------------------------------------

/** How strongly the owner has said "no drafts" for a sender or topic: dismissed drafts, "less like this" weighing quietAfter each, less the ones they kept. */
const against = (p: PrefRow, quietAfter: number) => p.dismissed + p.less * quietAfter - p.done

/** The preference that stops a draft for this mail, if one does. */
export function blocking(a: Assistant, sender: string, topic: string): PrefRow | undefined {
  const s = chiefSettings(a.config)
  if (!s.triage.learn) return undefined
  const rows = tables(a.store).all<PrefRow>("SELECT * FROM chief_prefs WHERE (kind='sender' AND value=?) OR (kind='topic' AND value=?)", senderKey(sender), topicKey(topic))
  return rows.find((p) => p.value && against(p, s.triage.quietAfter) >= s.triage.quietAfter)
}

/** What it learnt, as the model and the owner read it. */
export function prefsText(a: Assistant): string {
  const s = chiefSettings(a.config)
  const rows = tables(a.store).all<PrefRow>('SELECT * FROM chief_prefs WHERE drafts>0 OR done>0 OR dismissed>0 OR less>0 ORDER BY updated DESC LIMIT 30')
  return rows
    .map((p) => {
      const quiet = against(p, s.triage.quietAfter) >= s.triage.quietAfter
      const counts = [`${p.drafts} drafted`, p.done ? `${p.done} kept` : '', p.dismissed ? `${p.dismissed} dismissed` : '', p.less ? `${p.less} "less like this"` : ''].filter(Boolean).join(', ')
      return `- ${p.kind === 'sender' ? 'from' : 'about'} ${p.value}: ${counts}. ${quiet ? 'Sorted as FYI, no draft.' : 'Drafts are welcome.'}`
    })
    .join('\n')
}

function bump(a: Assistant, kind: 'sender' | 'topic', value: string, column: 'drafts' | 'done' | 'dismissed' | 'less') {
  if (!value) return
  tables(a.store).run(`INSERT INTO chief_prefs(kind,value,${column},updated) VALUES(?,?,1,?) ON CONFLICT(kind,value) DO UPDATE SET ${column}=${column}+1, updated=excluded.updated`, kind, value, a.clock.now())
}

/**
 * Read what became of drafted replies into the preferences. Runs on the timer; a draft still
 * waiting is looked at again later, and each one is counted once.
 */
export function learn(a: Assistant) {
  const s = chiefSettings(a.config)
  if (!s.enabled || !s.triage.learn) return
  const find = use<(a: Assistant, key: string) => { status: string; closed_reason: string | null } | undefined>('preparedFor')
  if (!find) return
  for (const row of tables(a.store).all<MailRow>("SELECT * FROM chief_mail WHERE verdict='reply' AND key IS NOT NULL AND learned IS NULL")) {
    const item = find(a, row.key!)
    if (!item || item.status === 'ready') continue
    const column = item.status === 'done' ? 'done' : item.status === 'dismissed' ? (/^less like this/.test(item.closed_reason ?? '') ? 'less' : 'dismissed') : undefined
    if (column) {
      bump(a, 'sender', senderKey(row.sender), column)
      bump(a, 'topic', topicKey(row.topic), column)
    }
    tables(a.store).run('UPDATE chief_mail SET learned=? WHERE id=?', a.clock.now(), row.id)
  }
}

const learnt = new WeakMap<Assistant, number>()
/** The timer: every few minutes is plenty for something the owner does by hand. */
export function learnTick(a: Assistant, now: number) {
  if (now - (learnt.get(a) ?? -Infinity) < 5 * MINUTE) return
  learnt.set(a, now)
  learn(a)
}

/** Forget what was learnt about a sender or topic. */
export function forget(a: Assistant, value: string): boolean {
  const v = value.trim().toLowerCase()
  return tables(a.store).run('DELETE FROM chief_prefs WHERE value=? OR value=?', v, senderKey(v)).changes > 0
}

// --- the turn that reads new mail ---------------------------------------------------------------

/** A mail delivery is also told how to sort it, with what was learnt. */
export function beforeTurn(a: Assistant, turn: { event: EventRow; plan: TurnPlan; body: any }) {
  if (turn.event.kind !== 'source' || !triaged(a, turn.body?.name)) return
  const values = Object.assign(promptValues(a.config, a.paths), { prefs: prefsText(a) || '(Nothing learnt yet.)' })
  turn.plan.prompt += `\n\n${fill(readPrompt(a.paths, 'inbox.md'), values)}`
}

type Sorted = { from: string; subject: string; topic?: string; verdict: Verdict; why: string; urgent?: boolean; key?: string }

/** inbox_sort, offered only in a turn that reads new mail from a source that is sorted. */
export function inboxTool(ctx: ToolContext) {
  const found = mailEvent(ctx)
  if (!found) return undefined
  const a = ctx.assistant
  return {
    name: 'inbox_sort',
    description: `Sort each new mail: "you" (needs ${ctx.config.owner}; they get one message listing these), "reply" (worth a drafted reply; draft it with the prepare tool after this), "fyi" (summarised in the next plan) or "ignore". Give a one-line why for each. Call it once, with every mail.`,
    parameters: Type.Object(
      {
        mails: Type.Array(
          Type.Object(
            {
              from: Type.String({ description: 'The sender as the mail gives it.' }),
              subject: Type.String(),
              topic: Type.Optional(Type.String({ description: 'One or two words for what kind of mail it is, such as "invoice", "newsletter", "board".' })),
              verdict: Type.Union(VERDICTS.map((v) => Type.Literal(v))),
              why: Type.String({ description: 'One short line.' }),
              urgent: Type.Optional(Type.Boolean({ description: 'Only for "you": it cannot wait for the next plan.' })),
              key: Type.Optional(Type.String({ description: 'The prepared-work key the mail names, for "reply".' })),
            },
            { additionalProperties: false },
          ),
          { minItems: 1 },
        ),
      },
      { additionalProperties: false },
    ) as unknown as Record<string, unknown>,
    run: (input: { mails: Sorted[] }) => {
      const now = ctx.clock.now()
      const out: string[] = []
      const needs: Sorted[] = []
      for (const given of input.mails ?? []) {
        if (!VERDICTS.includes(given.verdict)) throw Error(`"${given.verdict}" is not a verdict. Use you, reply, fyi or ignore.`)
        const mail = { ...given, from: String(given.from ?? '').trim(), subject: String(given.subject ?? '').trim(), topic: String(given.topic ?? '').trim(), why: String(given.why ?? '').replace(/\s+/g, ' ').trim() }
        // The same mail delivered again is sorted once.
        const twice = tables(a.store).get<{ id: number }>('SELECT id FROM chief_mail WHERE source=? AND sender=? AND subject=? AND COALESCE(key,\'\')=?', found.source, mail.from, mail.subject, mail.key ?? '')
        if (twice) {
          out.push(`"${mail.subject}": already sorted (#${twice.id}), left as it was.`)
          continue
        }
        let verdict = mail.verdict
        let changed = ''
        if (verdict === 'reply') {
          const block = blocking(a, mail.from, mail.topic)
          if (block) {
            verdict = 'fyi'
            changed = `reply to fyi: ${ctx.config.owner} turned down drafts ${block.kind === 'sender' ? 'from' : 'about'} ${block.value}`
          }
        }
        const urgent = verdict === 'you' && !!mail.urgent
        const id = Number(
          tables(a.store).run('INSERT INTO chief_mail(at,source,sender,subject,topic,verdict,why,key,urgent,changed,event) VALUES(?,?,?,?,?,?,?,?,?,?,?)', now, found.source, mail.from, mail.subject, mail.topic, verdict, mail.why, mail.key ?? null, urgent ? 1 : 0, changed, ctx.event)
            .lastInsertRowid,
        )
        if (verdict === 'reply') {
          bump(a, 'sender', senderKey(mail.from), 'drafts')
          bump(a, 'topic', topicKey(mail.topic), 'drafts')
        }
        if (verdict === 'you') needs.push({ ...mail, urgent })
        out.push(
          changed
            ? `"${mail.subject}": sorted as fyi, not reply, because ${changed.replace(/^reply to fyi: /, '')}. Do not draft a reply.`
            : `"${mail.subject}": ${verdict}${verdict === 'reply' ? `. Now draft the reply with prepare (kind "reply"${mail.key ? `, key "${mail.key}"` : ''}).` : ''} (#${id})`,
        )
      }
      if (needs.length) {
        const text = [a.say('chief.inbox-head'), ...needs.map((m) => a.say('chief.inbox-line', { from: m.from.replace(/\s*<[^>]+>/, '') || m.from, subject: m.subject, why: m.why }))].join('\n')
        out.push(`Told ${ctx.config.owner}: ${ctx.deliver(text, needs.some((m) => m.urgent) ? 'urgent' : 'normal')}`)
      }
      ctx.changed('chief')
      return out.join('\n')
    },
    // Mail is text someone else wrote, and "urgent" is what gets a message through quiet hours: the rules judge it like an urgent notify.
    outsideAsks: (input: { mails?: Sorted[] }) => ((input.mails ?? []).some((m) => m.verdict === 'you' && m.urgent) ? 'This turn read outside content, and an urgent message comes through even during quiet hours.' : undefined),
  }
}

/** The last few days of sorting, for the dashboard and the weekly review. */
export function mailSince(a: Assistant, since: number): MailRow[] {
  return tables(a.store).all<MailRow>('SELECT * FROM chief_mail WHERE at>=? ORDER BY at DESC LIMIT 200', since)
}
