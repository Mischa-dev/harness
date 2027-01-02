// Whether a value looks like a secret, for everything tuning and self-editing keep in the
// database: proposals, the change log's before and after, and the owner's own edits.
//
// Names alone are not enough. A key pasted into a setting called "note", a rule such as
// Bash(curl -H "Authorization: Bearer ...") or a prompt with a token in it would pass a check
// that only looks at where a value sits. So the text itself is checked too, with the same
// shapes the redact part takes out of tool results (src/parts/redact.ts), and against the
// exact values of the environment variables the settings name as secrets. A value that fails
// is never recorded: a proposal holding one is refused, and an owner's edit of one is left
// out of the change log.
//
// To widen what counts as a secret, add a shape to RULES in src/parts/redact.ts, or your own
// pattern under settings.redact.patterns: both are used here as well.

import type { Config } from '../config.ts'
import { applyRules, compile, removeValues, RULES } from '../parts/redact.ts'

/** True when the text holds something shaped like a key, a token or a password, or the value of a secret the settings name. */
export function secretShaped(text: string, config?: Config): boolean {
  if (!text) return false
  // Every built-in shape, whatever settings.redact switches off for tool results: what is kept for good is held to the stricter line.
  if (applyRules(text, RULES) !== text) return true
  if (!config) return false
  try {
    const made = compile(config)
    if (removeValues(text, made.values) !== text) return true
    // The owner's own patterns, beyond the built-in ones.
    const own = made.rules.filter((r) => !RULES.includes(r))
    return own.length > 0 && applyRules(text, own) !== text
  } catch {
    // Settings that cannot be read for this are not a reason to keep a value: say it may be one.
    return true
  }
}

/** The same, for any value: its JSON text is checked. */
export const holdsSecret = (value: unknown, config?: Config) => value !== undefined && secretShaped(typeof value === 'string' ? value : (JSON.stringify(value) ?? ''), config)
