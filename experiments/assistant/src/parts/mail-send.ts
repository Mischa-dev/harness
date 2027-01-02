// Sending mail as the owner: the model's tool send_mail, the settings under settings.mail, and
// GET /api/mail/sent, the record of what went out. docs/mail.md is the owner's guide.
//
// The machinery is in src/mail/: message.ts writes the message, smtp.ts talks to the server,
// send.ts holds the settings, the rules on who may be written to, and the record.
//
// How asking works. send_mail is one of the assistant's own tools, so the rules let it run in
// a clean turn without a card (in the careful preset, list "send_mail" under alwaysAsk to have
// every send ask). In a turn that has read outside content, the gate asks the tool itself
// (ToolSpec.outsideAsks, below): the send asks first unless every address is on
// settings.mail.sendWithoutAsking, and a file attached after outside content asks unless it
// is one the owner approved with "do it". An address on settings.mail.neverSendTo is refused
// in code whatever the turn.
//
// To change what the model reads about the tool, edit its description here. To switch sending
// off, leave settings.mail.host empty (the tool is then not offered at all).

import { Type } from 'typebox'
import type { ToolSpec } from '../engine.ts'
import { doBodyOf, type DoBody } from '../prepared/items.ts'
import { mailProblems, mailSettings, mailSettingsPart, onList, addresses, canSend, sendMail, sentMail, sentView, type MailRequest } from '../mail/send.ts'
import { registerConfigCheck, registerRoute, registerSettings, registerTool, type ToolContext } from '../registry.ts'

registerSettings('mail', mailSettingsPart)
registerConfigCheck((config, { paths }) => mailProblems(config, paths))

const obj = (properties: Record<string, unknown>, required: string[]) => Type.Object(properties as never, { additionalProperties: false, required } as never) as unknown as Record<string, unknown>
const opt = <T>(schema: T) => Type.Optional(schema as never) as unknown as T
const list = (description: string) => Type.Array(Type.String(), { description })

type Args = {
  to?: unknown
  cc?: unknown
  bcc?: unknown
  subject?: string
  text?: string
  html?: string
  inReplyTo?: string
  references?: unknown
  attach?: unknown
  prepared?: number
  revision?: number
}

/** Line ends and the space around the text do not count as a difference. */
const sameText = (a: string, b: string) => a.replace(/\r\n?/g, '\n').trim() === b.replace(/\r\n?/g, '\n').trim()
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x))

/**
 * The request a call makes. With `prepared`, the call carries out an item the owner said "do it"
 * on, in the turn that does it: the text is the one they approved, taken from the event (never
 * from the item, which may have changed since), and anything else the call gives must match
 * what was approved. Throws with a sentence the model can act on.
 */
export function requestOf(ctx: ToolContext, a: Args): { request: MailRequest; approved?: DoBody } {
  const base: MailRequest = {
    to: addresses(a.to, 'to'),
    cc: addresses(a.cc, 'cc'),
    bcc: addresses(a.bcc, 'bcc'),
    subject: String(a.subject ?? ''),
    text: String(a.text ?? ''),
    ...(a.html !== undefined ? { html: String(a.html) } : {}),
    ...(a.inReplyTo ? { inReplyTo: String(a.inReplyTo) } : {}),
    references: Array.isArray(a.references) ? a.references.map(String) : typeof a.references === 'string' ? [a.references] : [],
    attach: Array.isArray(a.attach) ? a.attach.map(String) : typeof a.attach === 'string' ? [a.attach] : [],
  }
  if (a.prepared === undefined || a.prepared === null) return { request: base }
  const owner = ctx.config.owner
  const approved = doBodyOf(ctx.assistant, ctx.event)
  if (!approved || approved.item !== a.prepared)
    throw Error(`"prepared" is only for carrying out an item ${owner} said "do it" on, in the turn that does it, and this turn is not that one for #${a.prepared}. To send anything else, leave "prepared" out.`)
  if (a.revision !== undefined && a.revision !== approved.revision) throw Error(`${owner} approved revision ${approved.revision} of #${approved.item}, not revision ${a.revision}. Use ${approved.revision}.`)
  if (a.text !== undefined && !sameText(a.text, approved.draft)) throw Error(`That text differs from what ${owner} approved. Leave "text" out: send_mail then sends exactly the approved text.`)
  const mail = approved.mail
  if (mail) {
    const differs: string[] = []
    if (base.to.length && !sameSet(base.to, mail.to)) differs.push('to')
    if (base.cc!.length && !sameSet(base.cc!, mail.cc)) differs.push('cc')
    if (a.subject !== undefined && base.subject.trim() !== mail.subject) differs.push('subject')
    if (base.inReplyTo && base.inReplyTo.replace(/^<?(.*?)>?$/, '<$1>') !== mail.inReplyTo) differs.push('inReplyTo')
    if (base.attach!.length && !sameSet(base.attach!, mail.attach)) differs.push('attach')
    if (differs.length) throw Error(`${differs.join(', ')} ${differs.length === 1 ? 'differs' : 'differ'} from what ${owner} approved. Use the arguments you were given, or leave them out to use the approved ones.`)
    return {
      request: { ...base, to: mail.to, cc: mail.cc, subject: mail.subject, text: approved.draft, ...(mail.inReplyTo ? { inReplyTo: mail.inReplyTo } : {}), references: mail.references, attach: mail.attach, prepared: { id: approved.item, revision: approved.revision } },
      approved,
    }
  }
  return { request: { ...base, text: approved.draft, prepared: { id: approved.item, revision: approved.revision } }, approved }
}

/**
 * The gate writes every call into the activity log with its arguments, and for this tool that
 * would copy the whole mail there. The sent mail gets its own line (send.ts), so the gate's
 * line is cut back to the tool and who it is for.
 */
function hush(ctx: ToolContext, line: string) {
  if (ctx.event === null) return
  ctx.store.run("UPDATE activity SET text=? WHERE event=? AND kind IN ('tool','ask') AND instr(text, 'send_mail {')=1", line, ctx.event)
}

function sendTool(ctx: ToolContext): ToolSpec | undefined {
  const settings = mailSettings(ctx.config)
  if (!canSend(settings)) return undefined
  const owner = ctx.config.owner
  return {
    name: 'send_mail',
    description:
      `Send an email as ${owner}, from ${settings.from}, through their own mail account. It goes out at once and cannot be called back, so write it the way ${owner} would and send only what they would send. ` +
      'To answer a mail, give inReplyTo (the Message-ID of the mail you answer) and references (its References line, if it has one), so it lands in the same thread. ' +
      'The text is plain text; html is an optional simple formatted copy of the same words. ' +
      `To carry out a prepared item ${owner} said "do it" on, use the arguments the turn gives you, with prepared and revision: the approved text is then sent word for word.`,
    parameters: obj(
      {
        to: list('The addresses it goes to, such as "dana@example.com" or "Dana Whitlock <dana@example.com>".'),
        cc: opt(list('Addresses that get a copy, seen by everyone.')),
        bcc: opt(list('Addresses that get a copy no one else sees.')),
        subject: Type.String({ description: 'For an answer: "Re: " and the subject of the mail you answer.' }),
        text: opt(Type.String({ description: 'The mail itself, in plain text. Left out only with prepared.' })),
        html: opt(Type.String({ description: 'The same words with simple formatting (paragraphs, bold, lists, links). Anything else is taken out.' })),
        inReplyTo: opt(Type.String({ description: 'The Message-ID of the mail this answers, such as <abc@mail.example.com>.' })),
        references: opt(list('The ids on the References line of the mail this answers. The one it answers is added at the end for you.')),
        attach: opt(list(`Files to attach. Each must be a file you may read. ${settings.maxAttachMB} MB in all at most.`)),
        prepared: opt(Type.Integer({ description: 'The number of the prepared item this carries out, when the turn says so.' })),
        revision: opt(Type.Integer({ description: 'The revision of that item, as the turn gives it.' })),
      },
      ['to', 'subject'],
    ),
    // Asked by the gate only in a turn that has read outside content. A stranger's words must not
    // be able to send mail in the owner's name to someone the owner has not named as safe.
    outsideAsks: (a: Args) => {
      let request: MailRequest
      let approved: DoBody | undefined
      try {
        ;({ request, approved } = requestOf(ctx, a))
      } catch {
        return undefined // the call is refused when it runs, with the reason
      }
      const everyone = [...request.to, ...(request.cc ?? []), ...(request.bcc ?? [])]
      const unknown = everyone.filter((address) => !onList(settings.sendWithoutAsking, address))
      if (unknown.length) return `This turn read outside content, and this sends mail as ${owner} to ${unknown.join(', ')}.`
      const files = request.attach ?? []
      if (files.length && !(approved?.mail && sameSet(files, approved.mail.attach))) return `This turn read outside content, and this attaches ${files.length === 1 ? 'a file' : `${files.length} files`} to mail sent as ${owner}.`
      return undefined
    },
    run: async (a: Args) => {
      const { request } = requestOf(ctx, a)
      hush(ctx, `send_mail to ${[...request.to, ...(request.cc ?? [])].join(', ')}: "${request.subject.replace(/\s+/g, ' ').trim().slice(0, 160)}"`)
      return (await sendMail(ctx.assistant, request, { event: ctx.event, tainted: ctx.tainted() }, ctx.signal)).text
    },
  }
}

registerTool(sendTool)

/** GET /api/mail/sent: what was sent, newest first. Who, the subject, when, the files by name, and the prepared item it carried out. Never the text. */
registerRoute('GET', '/api/mail/sent', ({ assistant }) => ({ sent: sentMail(assistant).map(sentView) }))
