// How one person's assistant proves to another's that a handoff message is really from it:
// an HMAC-SHA256 over the time and the exact bytes of the body, made with a secret only that
// pair of assistants holds. The receiver recomputes it, compares in constant time, and refuses
// a message whose time is too far from its own clock, so a recorded message cannot be sent
// again later.
//
// The secret never appears in settings: a peer's entry names an environment variable
// (secretEnv), and the value lives in <home>/private/env. A variable that is unset, or holds
// something too short to be a real secret, means "refuse": nothing is ever accepted unsigned.
//
// To change the scheme (another hash, another header layout), change sign() and the header
// names here; both the sender (transport.ts) and the receiving door (core.ts) use only these.

import { createHmac, timingSafeEqual } from 'node:crypto'

/** The three headers a signed handoff message carries. */
export const HEADERS = { from: 'x-handoff-from', time: 'x-handoff-time', signature: 'x-handoff-signature' } as const

/** A shorter value is treated as no secret at all. 32 random bytes in base64url are 43 characters. */
export const MIN_SECRET = 24

/** The signature for a body sent at a time (milliseconds), as it goes in the header. */
export function sign(secret: string, time: number, body: string | Buffer): string {
  return `sha256=${createHmac('sha256', secret).update(`${time}.`).update(body).digest('hex')}`
}

/** True when the signature given is the one this secret makes for this time and body. */
export function verify(secret: string, time: number, body: string | Buffer, given: string): boolean {
  const want = Buffer.from(sign(secret, time, body))
  const got = Buffer.from(given)
  return want.length === got.length && timingSafeEqual(want, got)
}

/** The pair's secret from the environment, or undefined when it is not set or too short to trust. */
export function secretFrom(env: Record<string, string | undefined>, name: string): string | undefined {
  const value = name ? env[name]?.trim() : undefined
  return value && value.length >= MIN_SECRET ? value : undefined
}

/** True when a message's time is within the window around the receiver's own clock. */
export const fresh = (time: number, now: number, windowMs: number) => Number.isFinite(time) && Math.abs(now - time) <= windowMs
