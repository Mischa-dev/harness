// How a person's name is written in the places a name has to go: the settings, a file name,
// a service name, an environment variable, and the hook another person's assistant posts to.
// Kept in one small file so the sender and the receiver cannot disagree about them.

import { createHash } from 'node:crypto'

/** What a person may be called: up to 40 letters, digits, spaces, dots, dashes or apostrophes. */
export const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._'-]{0,39}$/u

/** Two spellings of one name: capitals and outer spaces do not make a different person. */
export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * A name as a word of plain letters, digits and dashes: safe in a file name, a service name
 * and an address. A name with no such letters at all gets a short code instead, so two of
 * them do not end up with the same word.
 */
export function slug(name: string): string {
  const word = name
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return word || `p${createHash('sha256').update(name.trim().toLowerCase()).digest('hex').slice(0, 10)}`
}

/** Hook names that start with this belong to handoffs. What arrives on them never becomes a turn of the model. */
export const HOOK_PREFIX = 'handoff-'

/** The hook on the receiving assistant that a sender's messages are posted to: one per sender, so each has its own secret. */
export const hookFor = (sender: string) => `${HOOK_PREFIX}${slug(sender)}`.slice(0, 64)

/** The variable that holds the secret one person shares with another, such as HANDOFF_DANA_KEY. */
export const secretName = (other: string) => `HANDOFF_${slug(other).replaceAll('-', '_').toUpperCase()}_KEY`
