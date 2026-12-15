// Redaction: takes secrets out of tool results before the model sees them. What the model
// never sees cannot reach the transcript, the dashboard, a memory file or a web address it
// is later tricked into opening. docs/security.md is the owner's guide.
//
// Two kinds of thing are removed, each replaced by "[removed: looks like a <kind>]":
//   1. the exact values of the environment variables that the settings name as secrets
//      (every "...Env" setting and every "${NAME}" in config.json), wherever they turn up
//   2. text shaped like a well-known key or token (the RULES table below)
// The values of the secrets the assistant uses by placeholder (src/parts/secrets.ts) are put
// back as their placeholder, "{{secret:NAME}}", so the model reads what it wrote; and no rule
// here touches a placeholder, because a placeholder is a name and not a secret.
//
// To change it:
//   - a new shape: add a line to RULES (kind, pattern, and the group to keep if any)
//   - your own patterns, or a built-in one switched off: config.settings.redact
//   - a different filter altogether: registerResultFilter in your own part
// The rules are deliberately narrow. A long random-looking string with no known shape is left
// alone, because git hashes, UUIDs and checksums look the same and the model needs those.

import { Type } from 'typebox'
import type { Config } from '../config.ts'
import type { Paths } from '../home.ts'
import { registerCommand, registerResultFilter, registerSettings, settingsOf, use } from '../registry.ts'
import type { SecretsApi } from './secrets.ts'
import { registerWords, say } from '../words.ts'

type Custom = { kind: string; regex: string }
type Settings = { enabled: boolean; values: boolean; without: string[]; patterns: Custom[] }

registerSettings('redact', {
  description: 'Removing secrets from tool results before the model sees them.',
  schema: Type.Object(
    {
      enabled: Type.Boolean({ description: 'Off: tool results reach the model as they are.' }),
      values: Type.Boolean({ description: 'Also remove the exact values of the environment variables your settings name as secrets (keyEnv, tokenEnv, ${NAME} in headers).' }),
      without: Type.Array(Type.String(), { description: 'Built-in kinds to leave alone, by the name shown in the replacement, such as "JWT" or "bearer token". "/redact" lists them.' }),
      patterns: Type.Array(
        Type.Object({ kind: Type.String({ description: 'What to call it in the replacement, such as "ticket system key".' }), regex: Type.String({ description: 'A JavaScript regular expression. Every match is removed.' }) }, { additionalProperties: false }),
        { description: 'Your own patterns, on top of the built-in ones.' },
      ),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
  defaults: { enabled: true, values: true, without: [], patterns: [] },
})

/** What a removed secret is replaced by. */
export const removed = (kind: string) => `[removed: looks like ${/^[aeiou]/i.test(kind) ? 'an' : 'a'} ${kind}]`

/**
 * One shape. `keep` is the number of a capture group that stays in front of the replacement
 * (a header's name, a variable's name), so the reader still sees what was there.
 */
export type Rule = { kind: string; regex: RegExp; keep?: number }

/** Not already a replacement, and not a secret's placeholder: stops a general rule from eating what a specific rule left behind, or a name the model wrote. */
const FRESH = '(?!\\[removed:|\\{\\{secret:)'

export const RULES: Rule[] = [
  // A whole private key, or what is left of one when the output was cut short.
  { kind: 'private key', regex: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|$)/g },
  { kind: 'Anthropic key', regex: /(?<![A-Za-z0-9_-])sk-ant-[A-Za-z0-9_-]{20,}/g },
  // "sk-" keys (OpenAI and the many services that copied the shape). A digit and a long unbroken run are required, so "sk-loading-spinner" stays.
  { kind: 'OpenAI key', regex: /(?<![A-Za-z0-9_-])sk-(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z0-9]{20})[A-Za-z0-9_-]{32,}/g },
  { kind: 'GitHub token', regex: /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{50,255})\b/g },
  { kind: 'GitLab token', regex: /\bglpat-[A-Za-z0-9_-]{20,}/g },
  { kind: 'Slack token', regex: /\b(?:xox[abeoprs]-[A-Za-z0-9-]{10,}|xapp-\d-[A-Z0-9]+-\d+-[A-Za-z0-9]+)/g },
  { kind: 'Slack webhook address', regex: /https:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9/_-]{20,}/g },
  { kind: 'AWS access key', regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { kind: 'AWS secret key', regex: new RegExp(`\\b(aws_secret_access_key|aws_session_token)(\\s*[=:]\\s*["']?)${FRESH}[A-Za-z0-9/+=]{20,}`, 'gi'), keep: 0 },
  { kind: 'Google API key', regex: /\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g },
  { kind: 'Google access token', regex: /\bya29\.[0-9A-Za-z_-]{20,}/g },
  { kind: 'Stripe key', regex: /\b(?:(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}|whsec_[0-9A-Za-z]{24,})\b/g },
  // 123456789:AA... on its own, or straight after "bot" as in a Telegram API address.
  { kind: 'Telegram bot token', regex: /(?:(?<![0-9A-Za-z_-])|(?<=bot))\d{8,10}:[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/g },
  { kind: 'JWT', regex: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { kind: 'token for npm', regex: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { kind: 'token for npm', regex: new RegExp(`((?:_authToken|_auth|_password)\\s*=\\s*"?)${FRESH}[^\\s"]{8,}`, 'g'), keep: 1 },
  // "Authorization: Bearer ..." in any quoting, and the same for API-key headers.
  { kind: 'login in an Authorization header', regex: new RegExp(`\\b((?:Proxy-)?Authorization["']?\\s*[:=]\\s*["']?(?:Bearer|Basic|Token|Digest|ApiKey)\\s+)${FRESH}[^\\s"',;]{8,}`, 'gi'), keep: 1 },
  // The same header with no scheme word: only a long value, so a sentence such as "Authorization: required" stays.
  { kind: 'login in an Authorization header', regex: new RegExp(`\\b((?:Proxy-)?Authorization["']?\\s*[:=]\\s*["']?)${FRESH}(?!(?:Bearer|Basic|Token|Digest|ApiKey)\\b)[^\\s"',;]{20,}`, 'gi'), keep: 1 },
  { kind: 'key in a header', regex: new RegExp(`\\b((?:X-API-Key|X-Auth-Token|Api-Key|X-Goog-Api-Key|Private-Token)["']?\\s*[:=]\\s*["']?)${FRESH}[^\\s"',;]{8,}`, 'gi'), keep: 1 },
  { kind: 'bearer token', regex: new RegExp(`\\b(Bearer\\s+)${FRESH}[A-Za-z0-9._~+/=-]{20,}`, 'g'), keep: 1 },
  // scheme://user:password@host
  { kind: 'password in an address', regex: new RegExp(`\\b([a-z][a-z0-9+.-]*://[^\\s/:@]+:)${FRESH}[^\\s/@]+(?=@)`, 'gi'), keep: 1 },
  // ?token=... and friends in a web address. Names that are always a secret match at any length.
  { kind: 'secret in an address', regex: new RegExp(`([?&](?:amp;)?(?:access_token|refresh_token|id_token|token|api_key|apikey|api-key|client_secret|secret|password|passwd|pwd|X-Amz-Signature|X-Amz-Security-Token)=)${FRESH}[^&\\s#"'<>]+`, 'gi'), keep: 1 },
  // Names that are only sometimes a secret ("key", "sig") match when the value is long.
  { kind: 'secret in an address', regex: new RegExp(`([?&](?:amp;)?(?:key|sig|signature|auth|code)=)${FRESH}[^&\\s#"'<>]{16,}`, 'gi'), keep: 1 },
  // A dump of the environment: NAME=value where the name says it is a secret. Values that are a "$reference" or a placeholder in brackets stay.
  {
    kind: 'secret in an environment variable',
    regex: new RegExp(`(?<=^[ \\t]*|[\\n\\0;"'\`]|\\bexport\\s|\\bdeclare -x\\s|-e\\s|\\benv\\s|\\bENV\\s)([A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL)[A-Z0-9_]*(?<!_(?:FILE|PATH|DIR|URL|ID|NAME|ENV|TTL|TYPE))=["']?)${FRESH}[^\\s"'\\0$<{(\\[][^\\s"'\\0]{5,}`, 'gm'),
    keep: 1,
  },
]

/** The kinds, once each, for "/redact" and for the `without` setting. */
export const ruleKinds = () => [...new Set(RULES.map((r) => r.kind))]

/** Apply rules to a text. Pure: the same text and rules always give the same result. */
export function applyRules(text: string, rules: Rule[]): string {
  let out = text
  for (const rule of rules) {
    out = out.replace(rule.regex, (...match: unknown[]) => {
      // "keep: 0" keeps every capture group (a name and its separator); a number keeps that one.
      const groups = match.slice(1, -2).filter((g): g is string => typeof g === 'string')
      const kept = rule.keep === undefined ? '' : rule.keep === 0 ? groups.join('') : (groups[rule.keep - 1] ?? '')
      return kept + removed(rule.kind)
    })
  }
  return out
}

/** Short values would match ordinary words all over a result. */
const SHORTEST_VALUE = 8

/**
 * The names of the environment variables the settings point at for secrets: every setting whose
 * name ends in "Env", and every "${NAME}" written in a setting.
 */
export function secretNames(config: unknown): string[] {
  const names = new Set<string>()
  const visit = (value: unknown, key: string, depth: number) => {
    if (depth > 12) return
    if (typeof value === 'string') {
      if (/Env$/.test(key) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) names.add(value)
      for (const m of value.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) names.add(m[1]!)
    } else if (Array.isArray(value)) for (const item of value) visit(item, key, depth + 1)
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) visit(v, k, depth + 1)
  }
  visit(config, '', 0)
  return [...names].sort()
}

/** A value to remove, and what to put in its place when that is not the usual "[removed: ...]" (a secret's placeholder). */
export type Value = { name: string; value: string; as?: string }

/** Remove exact values. Longest first, so a value that contains another is taken whole. */
export function removeValues(text: string, values: Value[]): string {
  let out = text
  for (const { name, value, as } of [...values].sort((a, b) => b.value.length - a.value.length)) if (out.includes(value)) out = out.split(value).join(as ?? removed(`secret from your settings (${name})`))
  return out
}

type Compiled = { enabled: boolean; rules: Rule[]; values: Value[]; problems: string[] }

/**
 * Built once per loaded set of settings and home: the environment is read here and nowhere
 * else, and nothing read is ever logged. `paths` lets the secrets kept in files of the home's
 * private folder be found too; without it only those in environment variables are.
 */
const compiledFor = new WeakMap<Config, Map<string, Compiled>>()
export function compile(config: Config, env: Record<string, string | undefined> = process.env, paths?: Paths): Compiled {
  const settings = settingsOf<Settings>(config, 'redact')
  const problems: string[] = []
  const custom: Rule[] = []
  for (const pattern of settings.patterns ?? []) {
    try {
      custom.push({ kind: pattern.kind, regex: new RegExp(pattern.regex, 'g') })
    } catch (e) {
      problems.push(`The pattern for "${pattern.kind}" is not a regular expression this can use: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  const without = new Set(settings.without ?? [])
  const values: Value[] = settings.values
    ? secretNames(config)
        .map((name) => ({ name, value: env[name] ?? '' }))
        .filter((v) => v.value.length >= SHORTEST_VALUE)
    : []
  // The secrets used by placeholder are always taken out, whatever `values` says: their values were put in by the assistant itself.
  const secrets = use<SecretsApi>('secrets')
  if (secrets) values.push(...secrets.values(config, paths, env).map((v) => ({ ...v, as: `{{secret:${v.name}}}` })))
  return { enabled: settings.enabled, rules: [...custom, ...RULES.filter((r) => !without.has(r.kind))], values, problems }
}
const compiled = (config: Config, paths?: Paths): Compiled => {
  let byHome = compiledFor.get(config)
  if (!byHome) compiledFor.set(config, (byHome = new Map()))
  const key = paths?.root ?? ''
  let made = byHome.get(key)
  if (!made) byHome.set(key, (made = compile(config, process.env, paths)))
  return made
}

/** A text with its secrets removed, by the settings in force. */
export function redact(text: string, config: Config, made: Compiled = compiled(config)): string {
  if (!made.enabled || !text) return text
  return applyRules(removeValues(text, made.values), made.rules)
}

registerResultFilter((_tool, text, { config, paths }) => {
  try {
    return redact(text, config, compiled(config, paths))
  } catch {
    // A filter that fails must not hand the unfiltered text on as if it had been checked.
    return '[removed: this result could not be checked for secrets]'
  }
})

// What "/redact" says. A words.json changes any of it. The replacement in a result ("[removed: ...]") is read by the model and stays as the code writes it.
registerWords('redact', {
  off: 'Redaction is off: tool results reach the model as they are. Set settings.redact.enabled to true to switch it on.',
  on: 'Redaction is on. Removed from every tool result:',
  shapes: '- text shaped like: {{kinds}}',
  'own-one': '- 1 pattern of your own',
  'own-many': '- {{count}} patterns of your own',
  values: '- the values of the environment variables your settings name: {{names}}',
  'values-none': 'none are set right now',
  'values-off': '- values of environment variables named in settings: off',
  problem: 'Problem: {{problem}}',
})

registerCommand({
  name: 'redact',
  description: 'Show what is removed from tool results before the model sees them.',
  run: (assistant) => {
    const made = compile(assistant.config)
    const settings = settingsOf<Settings>(assistant.config, 'redact')
    const word = (short: string, values?: Record<string, string | number>) => say(assistant.paths, `redact.${short}`, values)
    if (!made.enabled) return word('off')
    const own = (settings.patterns ?? []).length
    return [
      word('on'),
      word('shapes', { kinds: ruleKinds().filter((k) => !(settings.without ?? []).includes(k)).join(', ') }),
      own ? (own === 1 ? word('own-one') : word('own-many', { count: own })) : '',
      // The names are settings, not secrets. The values are never shown.
      settings.values ? word('values', { names: made.values.map((v) => v.name).join(', ') || word('values-none') }) : word('values-off'),
      ...made.problems.map((problem) => word('problem', { problem })),
    ]
      .filter(Boolean)
      .join('\n')
  },
})
