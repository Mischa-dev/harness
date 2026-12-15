// The door another person's assistant delivers a handoff message to.
//
// Every route of this assistant needs the owner's dashboard key, and one person's key must
// never be given to another person's assistant. The server has exactly one way in without
// that key: POST /hook/<name>, opened by that hook's own secret, which the hooks part checks
// (src/server.ts and src/parts/hooks.ts). So each sender gets a hook of their own on the
// receiving assistant, named "handoff-<sender>", whose secret is the one that pair shares:
//
//   "settings": { "hooks": { "handoff-dana": { "secretEnv": "HANDOFF_DANA_KEY",
//       "signatureHeader": "x-handoff-signature", "timestampHeader": "x-handoff-time",
//       "match": { "header:x-handoff-never": "/(?!)/" } } } }
//
// The hooks part lets a message in only when its signature over the time and the exact body
// matches. This file then takes over what happens to it. An ordinary hook wakes the model
// with the event; a handoff must never do that, so hook names that start with "handoff-" are
// answered here instead: the message is checked again against the peer's secret
// (core.ts receive(), which trusts nothing the door did) and becomes a card for the owner.
//
// How the takeover works: the hooks part registers the route POST /hook/:name. This file is
// loaded after it (the import below makes sure) and registers the same route again, which
// replaces it; names that are not ours are handed to the route that was there before. If the
// hooks part ever grows a way to register a handler for a hook name, use that here instead.
//
// To move the door: change hookFor() in names.ts (both sides use it) and the route below.

import '../parts/hooks.ts'
import type { Config } from '../config.ts'
import { hookOf } from '../parts/hooks.ts'
import { findRoute, refuse, registerRoute, type RouteHandler } from '../registry.ts'
import { readRaw } from '../server.ts'
import { handoffSettings, meOf, receive } from './core.ts'
import { HOOK_PREFIX, hookFor, sameName } from './names.ts'
import { HEADERS } from './sign.ts'

/** A handoff message is a few sentences. Anything larger is not one. */
const MAX_BYTES = 64_000

/**
 * A rule no event can pass. If the takeover below is ever missing (this part switched off while
 * the hook stays in settings, or another extension replacing the route), the hooks part would
 * treat a signed handoff message as an ordinary event and wake the model with the other
 * person's words. With this rule it drops the message as filtered instead.
 */
const NEVER_A_HOOK_EVENT = { 'header:x-handoff-never': '/(?!)/' }

/** The entry under settings.hooks that opens the door for one sender. */
export const hookEntry = (secretEnv: string) => ({ secretEnv, signatureHeader: HEADERS.signature, timestampHeader: HEADERS.time, match: NEVER_A_HOOK_EVENT })

/** Peers whose messages cannot get in because the hook for them is missing or set up differently, in words the owner can act on. */
export function doorProblems(config: Config): string[] {
  const s = handoffSettings(config)
  if (!s.enabled) return []
  const found: string[] = []
  for (const [name, peer] of Object.entries(s.peers)) {
    if (sameName(name, meOf(config))) continue
    const hook = hookOf(config, hookFor(name))
    const want = hookEntry(peer.secretEnv)
    if (!hook) found.push(`Messages from "${name}" cannot get in: there is no settings.hooks.${hookFor(name)}. It should be ${JSON.stringify(want)}.`)
    else if (!hook.enabled || hook.secretEnv !== want.secretEnv || hook.signatureHeader !== want.signatureHeader || hook.timestampHeader !== want.timestampHeader)
      found.push(`Messages from "${name}" cannot get in: settings.hooks.${hookFor(name)} should be switched on and hold ${JSON.stringify(want)}.`)
  }
  return found
}

/** Take over the hook route for names that start with "handoff-". Called once, by src/parts/handoff.ts. */
export function openDoor() {
  const before = findRoute('POST', `/hook/${HOOK_PREFIX}probe`)?.route
  const others: RouteHandler =
    before?.handler ??
    (() => {
      throw refuse(404, 'Not found.')
    })
  registerRoute('POST', before?.pattern ?? '/hook/:name', async (ctx) => {
    const name = /^\/hook\/([\w-]{1,64})$/.exec(ctx.url.pathname)?.[1] ?? ''
    if (!name.startsWith(HOOK_PREFIX)) return others(ctx)
    // The exact bytes: the signature is over these, so they are read before anything parses them.
    const answer = receive(ctx.assistant, name, await readRaw(ctx.req, MAX_BYTES), ctx.req.headers)
    ctx.res.statusCode = answer.status
    return answer.body
  })
}
