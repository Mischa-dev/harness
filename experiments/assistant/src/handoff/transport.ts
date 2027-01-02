// How an approved handoff message travels to the other person's assistant. A transport is one
// function: it is handed the exact text to deliver and says whether it arrived. The one built
// in is "http": a POST to the hook the peer's assistant keeps for this sender (door.ts), signed
// with the pair's shared secret (sign.ts).
//
// To add another way (a shared folder, a message queue):
//   registerHandoffTransport('name', async (ctx) => { ...; return { ok: true } })
// and set "transport": "name" on the peer in settings.handoff.peers. The receiving end of a
// transport of your own authenticates the sender itself and then calls accept() from core.ts.
//
// A transport never reads what the peer answers beyond "it arrived or not": another person's
// assistant must not be able to put words into this one through an error message.

import type { Assistant } from '../assistant.ts'
import { hookFor } from './names.ts'
import { HEADERS, secretFrom, sign } from './sign.ts'

export type SendContext = {
  assistant: Assistant
  /** Who it goes to: the name and the peer's entry from the settings. */
  peer: { name: string; url: string; secretEnv: string }
  /** This person's own name, as the other side knows them. */
  from: string
  /** The exact JSON text to deliver. Send these bytes unchanged: they are what the owner approved. */
  body: string
  /** The assistant's clock, in milliseconds. */
  now: number
  timeoutMs: number
  signal: AbortSignal
}
/**
 * `retry: false` means the other side understood and refused, so sending it again cannot help. `why` is shown to the owner.
 * `reached: true` means the other assistant answered and did not take it (it is full, or the secrets differ), so the
 * owner is told `why` at once instead of "could not be reached".
 */
export type SendResult = { ok: true } | { ok: false; retry: boolean; why: string; reached?: boolean }
export type HandoffTransport = (ctx: SendContext) => Promise<SendResult>

const transports = new Map<string, HandoffTransport>()
export function registerHandoffTransport(name: string, transport: HandoffTransport) {
  transports.set(name, transport)
}
export const handoffTransport = (name: string) => transports.get(name)
export const handoffTransportNames = () => [...transports.keys()]

/** Where the peer's door for this sender is: /hook/handoff-<sender> under the address in the settings. */
export function doorOf(base: string, sender: string): URL | undefined {
  try {
    const url = new URL(`hook/${hookFor(sender)}`, base.endsWith('/') ? base : `${base}/`)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : undefined
  } catch {
    return undefined
  }
}

registerHandoffTransport('http', async ({ peer, from, body, now, timeoutMs, signal }) => {
  // Fail closed: without the pair's secret nothing is sent, not even unsigned.
  const secret = secretFrom(process.env, peer.secretEnv)
  if (!secret) return { ok: false, retry: true, why: `the shared secret for ${peer.name} is not set here (${peer.secretEnv || 'no secretEnv in the settings'})` }
  const url = doorOf(peer.url, from)
  if (!url) return { ok: false, retry: true, why: `the address for ${peer.name} in the settings is not an http or https address` }
  try {
    const response = await fetch(url, {
      method: 'POST',
      // A name may hold letters a header cannot carry, so it travels encoded.
      headers: { 'content-type': 'application/json', [HEADERS.from]: encodeURIComponent(from), [HEADERS.time]: String(now), [HEADERS.signature]: sign(secret, now, body) },
      body,
      // A signed message is for one door only: it does not follow a redirect to another.
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    })
    await response.arrayBuffer().catch(() => undefined)
    if (response.ok) return { ok: true }
    if ([400, 409, 413, 422].includes(response.status)) return { ok: false, retry: false, reached: true, why: `${peer.name}'s assistant refused it as too long or not in a form it reads (${response.status})` }
    if (response.status === 401 || response.status === 403) return { ok: false, retry: true, reached: true, why: `${peer.name}'s assistant did not let it in. Both sides need the same secret, each other's names in their settings, and clocks that agree` }
    if (response.status === 429) return { ok: false, retry: true, reached: true, why: `${peer.name} has too many requests waiting for an answer` }
    return { ok: false, retry: true, reached: true, why: `${peer.name}'s assistant answered ${response.status}` }
  } catch {
    return { ok: false, retry: true, why: `${peer.name}'s assistant did not answer` }
  }
})
