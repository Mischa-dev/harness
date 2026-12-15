// Secrets by placeholder: the assistant can use a password or a token without ever seeing it.
// The owner names each secret in the settings and says where its value lives (an environment
// variable, or a file in the home's private folder) and where it may be used. The model writes
// `{{secret:NAME}}` in a command or a tool argument; the value is put in at the moment the
// command or the call runs, and taken out again of everything that comes back.
// docs/secrets.md is the owner's guide.
//
// Where a value is filled in, and how:
//   - shell commands: by a shell wrapper. The value goes into the command's environment as
//     ASSISTANT_SECRET_<NAME>, and the placeholder becomes a reference to that variable, so the
//     value is never part of the command line itself (not in a process list, not in a log).
//   - other tool calls (a connected tool server, a file write): by the hook the core calls
//     right after the gate allowed the call (use('tool-arguments'), see src/assistant.ts). The
//     arguments are changed in place; what the model wrote, and what the gate and the activity
//     recorded, keep the placeholder.
//   - tools of this assistant that fill a secret themselves (browser_type, code_agent): they
//     call fill() from use('secrets') with what only they know, such as the page's address.
// A secret is only filled in where its `for` rules allow, so text from outside cannot send it
// anywhere else. Every value is replaced by its placeholder in every tool result.
//
// To change it: the settings are config.settings.secrets; the words the model reads are
// prompts/secrets.md; what "/secrets" says is under "secrets." in a words.json.

import { readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { Type } from 'typebox'
import type { Config } from '../config.ts'
import { fill as fillPrompt, readPrompt, type Paths } from '../home.ts'
import { parseShell, type Call } from '../policy.ts'
import { provide, registerCommand, registerConfigCheck, registerResultFilter, registerRoute, registerSection, registerSettings, registerShellWrapper, settingsOf, type ShellSpawn } from '../registry.ts'
import { registerWords, say } from '../words.ts'

// --- settings ---------------------------------------------------------------------------------------

export type SecretSetting = {
  /** The environment variable that holds the value. */
  env?: string
  /** Or a file in the home's private folder that holds it, as a path inside that folder. */
  file?: string
  /** Where it may be filled in: "Bash(git push*)", "browser_type", "mcp__github__*". */
  for: string[]
  /** What it is for, in a few words, shown to the model. */
  about?: string
}
export type SecretsSettings = Record<string, SecretSetting>

const SecretSchema = Type.Object(
  {
    env: Type.Optional(Type.String({ description: 'The environment variable that holds the value, such as "GITHUB_TOKEN".' })),
    file: Type.Optional(Type.String({ description: 'Or a file in the home\'s private folder that holds the value, such as "secrets/github". One of env and file.' })),
    for: Type.Array(Type.String(), {
      description:
        'Where it may be filled in, as rules: "Bash(git push*)" for shell commands that match, "browser_type" or "browser_type(https://github.com/*)" for typing into a page, "mcp__github__*" for a connected tool, "code_agent(codex)" for a coding agent. Anywhere else the call is refused.',
    }),
    about: Type.Optional(Type.String({ description: 'What it is, in a few words, shown to the assistant beside its name: "my GitHub token, for pushing".' })),
  },
  { additionalProperties: false },
)

registerSettings('secrets', {
  description: 'Secrets the assistant can use by name without seeing them. Each one is "NAME": { "env" or "file", "for": [where it may be used], "about" }.',
  schema: Type.Record(Type.String(), SecretSchema) as unknown as Record<string, unknown>,
  defaults: {},
})

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
/** `{{secret:NAME}}`. The name has the shape of an environment variable's. */
export const PLACEHOLDER = /\{\{secret:([A-Za-z_][A-Za-z0-9_]*)\}\}/g
export const placeholder = (name: string) => `{{secret:${name}}}`
/** Shorter values would be found all over ordinary text, so they could not be taken back out of results. */
export const SHORTEST = 4

export const secretsOf = (config: Config): SecretsSettings => settingsOf<SecretsSettings>(config, 'secrets')

/** The names a text asks for, once each, in order. */
export const namesIn = (text: string): string[] => [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]!))]

/** Where a secret file may be: inside the home's private folder, and nowhere a link leads out of it. */
function secretFile(file: string, paths: Paths): string | undefined {
  if (!file || isAbsolute(file) || file.split(/[\\/]/).includes('..')) return undefined
  const path = resolve(paths.private, file)
  try {
    const real = realpathSync.native(path)
    const base = realpathSync.native(paths.private)
    return real === base || real.startsWith(base + sep) ? real : undefined
  } catch {
    return undefined
  }
}

/** A secret's value, or undefined when it has none. Never logged, never returned to a caller outside this file but fill and scrub. */
function valueOf(setting: SecretSetting, paths: Paths, env: Record<string, string | undefined>): string | undefined {
  let value: string | undefined
  if (setting.env) value = env[setting.env]
  else if (setting.file) {
    const path = secretFile(setting.file, paths)
    try {
      value = path ? readFileSync(path, 'utf8').replace(/\r?\n$/, '') : undefined
    } catch {
      value = undefined
    }
  }
  return value ? value : undefined
}

/** Where the value of a secret comes from, in words: names and paths only. */
const sourceOf = (setting: SecretSetting) => (setting.env ? `environment variable ${setting.env}` : setting.file ? `private/${setting.file}` : 'nowhere')

// --- where a secret may go ----------------------------------------------------------------------------

const glob = (pattern: string) => new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 's')

/**
 * Whether one rule lets a secret into this place. A rule is "Tool" or "Tool(what)", the same
 * way policy rules are written: the tool's name may have stars, and the part in brackets is
 * matched against what the tool says it is used for (the command for Bash, the page's address
 * for browser_type, the agent's name for code_agent). Without a star it also matches as a
 * leading phrase ("git push" covers "git push origin main"). A rule with brackets never matches
 * a tool that says nothing about where it is used.
 */
export function ruleAllows(rule: string, tool: string, what?: string): boolean {
  const m = /^([^()]+)(?:\((.*)\))?$/s.exec(rule.trim())
  if (!m || !glob(m[1]!.trim()).test(tool)) return false
  if (m[2] === undefined) return true
  if (what === undefined) return false
  if (m[2].startsWith('=')) return what === m[2].slice(1)
  if (m[2].includes('*')) return glob(m[2]).test(what)
  return what === m[2] || what.startsWith(m[2] + ' ')
}
const allows = (setting: SecretSetting, tool: string, what?: string) => (setting.for ?? []).some((rule) => ruleAllows(rule, tool, what))

/**
 * True when each named secret reaches this tool only through rules that say where (brackets),
 * such as "browser_type(https://github.com/*)". A tool may then let it be used without asking
 * even after outside content, because no page can send it anywhere else.
 */
export function narrowlyAllowed(config: Config, names: string[], tool: string): boolean {
  const secrets = secretsOf(config)
  return names.every((name) => {
    const rules = (secrets[name]?.for ?? []).filter((rule) => ruleAllows(rule.trim().replace(/\(.*\)$/s, ''), tool))
    return rules.every((rule) => /\(.+\)\s*$/s.test(rule))
  })
}

// --- filling in ---------------------------------------------------------------------------------------

export type FillContext = { config: Config; paths: Paths; env?: Record<string, string | undefined> }
/** What fill() gives back: the text with values in it, and which secrets were used; or why nothing was filled. */
export type Filled = { ok: true; text: string; used: string[] } | { ok: false; why: string }

/** What a refusal says. Names, rules and places only: never a value. */
const why = {
  unknown: (name: string, known: string[]) => `There is no secret called ${name}. ${known.length ? `The secrets are: ${known.join(', ')}.` : 'No secrets are set up.'}`,
  empty: (name: string, setting: SecretSetting) => `The secret ${name} has no value right now: nothing is in its ${sourceOf(setting)}. The owner has to set it.`,
  short: (name: string) => `The secret ${name} is shorter than ${SHORTEST} characters, so it could not be kept out of what comes back. It is not used.`,
  place: (name: string, setting: SecretSetting, tool: string, what?: string) =>
    `The secret ${name} may not be used ${what ? `with ${tool} for "${what.slice(0, 200)}"` : `with ${tool}`}. Its settings allow it only for: ${(setting.for ?? []).join(', ') || 'nothing'}. Use it there, or ask the owner to change settings.secrets.${name}.for.`,
}

/** The value of each named secret that may go to this place, or the first reason one may not. */
function values(names: string[], ctx: FillContext, tool: string, what: string | undefined, unknown: 'leave' | 'refuse'): { ok: true; values: Map<string, string> } | { ok: false; why: string } {
  const secrets = secretsOf(ctx.config)
  const env = ctx.env ?? process.env
  const found = new Map<string, string>()
  for (const name of names) {
    const setting = secrets[name]
    if (!setting) {
      if (unknown === 'refuse') return { ok: false, why: why.unknown(name, Object.keys(secrets)) }
      continue
    }
    if (!allows(setting, tool, what)) return { ok: false, why: why.place(name, setting, tool, what) }
    const value = valueOf(setting, ctx.paths, env)
    if (value === undefined) return { ok: false, why: why.empty(name, setting) }
    if (value.length < SHORTEST) return { ok: false, why: why.short(name) }
    found.set(name, value)
  }
  return { ok: true, values: found }
}

/**
 * Put the values of the secrets a text names into it, for one tool and one place. A tool of
 * this assistant calls this at the last moment, with what only it knows (`what`: the page's
 * address, the agent's name). `unknown`: what to do with a placeholder no secret has that name
 * ("refuse" for a field that must get a real value, "leave" for free text).
 */
export function fill(text: string, ctx: FillContext & { tool: string; what?: string; unknown?: 'leave' | 'refuse' }): Filled {
  const names = namesIn(text)
  if (!names.length) return { ok: true, text, used: [] }
  const got = values(names, ctx, ctx.tool, ctx.what, ctx.unknown ?? 'leave')
  if (!got.ok) return got
  // One pass over the text as the model wrote it: a value that happens to contain a placeholder is not filled again.
  return { ok: true, text: text.replace(PLACEHOLDER, (all, name: string) => got.values.get(name) ?? all), used: [...got.values.keys()] }
}

// --- shell commands -------------------------------------------------------------------------------------

/** The environment variable a secret is handed to a shell command in. */
export const envName = (name: string) => `ASSISTANT_SECRET_${name}`

/** A command that only says why nothing ran. Its text is fixed apart from names: none of the original command is in it. */
export function refusalCommand(reason: string): string {
  return `printf '%s\\n' '${`Not run: ${reason}`.replace(/'/g, `'\\''`)}' >&2; exit 126`
}

/**
 * Each placeholder in a command line becomes a reference to its variable, written so the shell
 * reads it as one value wherever the placeholder stood: inside single quotes the quotes are
 * closed around it, inside double quotes it is a plain reference, elsewhere it is quoted.
 * Only for a command parseShell could read, so there are no backquotes, here-documents or $'…'.
 */
export function referTo(command: string): string {
  let out = ''
  let quote: '"' | "'" | null = null
  for (let i = 0; i < command.length; i++) {
    PLACEHOLDER.lastIndex = i
    const m = command.startsWith('{{secret:', i) ? PLACEHOLDER.exec(command) : null
    if (m && m.index === i) {
      const ref = `\${${envName(m[1]!)}}`
      out += quote === "'" ? `'"${ref}"'` : quote === '"' ? ref : `"${ref}"`
      i += m[0].length - 1
      continue
    }
    const c = command[i]!
    out += c
    if (quote === "'") {
      if (c === "'") quote = null
    } else if (c === '\\') {
      if (i + 1 < command.length) out += command[++i]
    } else if (quote === '"') {
      if (c === '"') quote = null
    } else if (c === '"' || c === "'") quote = c
  }
  PLACEHOLDER.lastIndex = 0
  return out
}

/**
 * The shell wrapper. A command that names a secret runs only when every piece of it is a
 * place the secret may go (or a plain "cd"), because every piece of the command line would
 * see the variable. Anything else is replaced by a command that says why and runs nothing.
 */
export function fillShell(spawn: ShellSpawn, ctx: FillContext): ShellSpawn {
  const names = namesIn(spawn.command)
  if (!names.length) return spawn
  const secrets = secretsOf(ctx.config)
  const known = names.filter((name) => secrets[name])
  // A placeholder no secret has is left as the text it is: the command may be about placeholders.
  if (!known.length) return spawn
  const refuse = (reason: string): ShellSpawn => ({ ...spawn, command: refusalCommand(reason) })

  // The command with each placeholder replaced by a plain word, so it can be read piece by piece.
  const tokens = new Map<string, string>()
  const plain = spawn.command.replace(PLACEHOLDER, (all, name: string) => {
    if (!secrets[name]) return all
    const token = `SECRETPLACEHOLDER${tokens.size}X`
    tokens.set(token, name)
    return token
  })
  const segments = /\{\{secret:/.test(plain) ? null : parseShell(plain, {})
  if (!segments) return refuse(`a command that uses a secret has to be simple enough to check piece by piece: no $(...), backquotes, here-documents, subshells or background jobs, and each placeholder inside quotes. Secrets: ${known.join(', ')}.`)
  const back = (text: string) => text.replace(/SECRETPLACEHOLDER\d+X/g, (token) => placeholder(tokens.get(token) ?? token))
  const usedIn = (text: string) => [...new Set([...tokens.keys()].filter((t) => text.includes(t)).map((t) => tokens.get(t)!))]
  for (const seg of segments) {
    const words = back(seg.words.join(' '))
    // A plain "cd somewhere" only moves the command along; everything else has to be a place every secret of the command may go.
    if (!usedIn(seg.text).length && seg.words[0] === 'cd' && !seg.assigns && !seg.redirects.length) continue
    for (const name of known) {
      const setting = secrets[name]!
      if (!allows(setting, 'Bash', words)) return refuse(why.place(name, setting, 'Bash', words || seg.text))
    }
  }
  // The rules were checked piece by piece above, so here only whether each has a value is asked.
  const all = valuesFor(known, ctx)
  const env = { ...spawn.env }
  if (!all.ok) return refuse(all.why)
  for (const [name, value] of all.values) env[envName(name)] = value
  return { ...spawn, command: referTo(spawn.command), env }
}

/** Every named secret's value, with no question of place: for a command whose pieces were each checked already. */
function valuesFor(names: string[], ctx: FillContext): { ok: true; values: Map<string, string> } | { ok: false; why: string } {
  const secrets = secretsOf(ctx.config)
  const env = ctx.env ?? process.env
  const out = new Map<string, string>()
  for (const name of names) {
    const setting = secrets[name]!
    const value = valueOf(setting, ctx.paths, env)
    if (value === undefined) return { ok: false, why: why.empty(name, setting) }
    if (value.length < SHORTEST) return { ok: false, why: why.short(name) }
    out.set(name, value)
  }
  return { ok: true, values: out }
}

// --- arguments of other tools ---------------------------------------------------------------------------

/**
 * Tools of this assistant that fill secrets themselves, with what only they know (the page's
 * address, the agent's name), so a rule can name it in brackets. The general hook leaves them
 * alone. The built-in ones are listed here, because those parts may load before this one; an
 * extension adds its own with use('secrets').fillsItself(name).
 */
const selfFilling = new Set<string>(['code_agent', 'code_agent_run', 'browser_type', 'browser_fill'])
export const fillsItself = (tool: string) => void selfFilling.add(tool)

/** Every string in a value, at any depth, with a way to put a new one in its place. */
function strings(value: unknown, visit: (text: string, put: (next: string) => void) => void, depth = 0) {
  if (depth > 20 || !value || typeof value !== 'object') return
  const record = value as Record<string, unknown>
  for (const key of Object.keys(record)) {
    const item = record[key]
    if (typeof item === 'string') visit(item, (next) => (record[key] = next))
    else strings(item, visit, depth + 1)
  }
}

/**
 * The hook the core calls once the gate has allowed a call (src/assistant.ts). Fills the
 * secrets the arguments name, in place, when the call is a place each may go. Returns a reason
 * to refuse the call instead, and then changes nothing. Shell commands are filled by the shell
 * wrapper, and this assistant's own tools that fill for themselves are left to do so.
 */
export function fillArguments(call: Call, ctx: FillContext): string | undefined {
  if (call.kind === 'shell' || selfFilling.has(call.tool)) return undefined
  const found: { text: string; put: (next: string) => void }[] = []
  strings({ input: call.input }, (text, put) => {
    if (text.includes('{{secret:')) found.push({ text, put })
  })
  if (!found.length) return undefined
  const names = [...new Set(found.flatMap((f) => namesIn(f.text)))]
  const got = values(names, ctx, call.tool, undefined, 'leave')
  if (!got.ok) return got.why
  for (const { text, put } of found) put(text.replace(PLACEHOLDER, (all, name: string) => got.values.get(name) ?? all))
  return undefined
}

// --- taking values back out -----------------------------------------------------------------------------

/** The values of every secret that has one, for taking them out of text. Never shown, never logged. Without `paths`, only those in environment variables. */
export function secretValues(config: Config, paths?: Paths, env: Record<string, string | undefined> = process.env): { name: string; value: string }[] {
  const out: { name: string; value: string }[] = []
  for (const [name, setting] of Object.entries(secretsOf(config))) {
    if (!NAME.test(name) || !setting || typeof setting !== 'object') continue
    if (!paths && !setting.env) continue
    const value = valueOf(setting, paths!, env)
    if (value && value.length >= SHORTEST) out.push({ name, value })
  }
  return out
}

/** A text with every secret's value replaced by its placeholder. Longest first, so a value that holds another is taken whole. */
export function scrub(text: string, config: Config, paths: Paths, env?: Record<string, string | undefined>): string {
  if (!text) return text
  let out = text
  for (const { name, value } of secretValues(config, paths, env).sort((a, b) => b.value.length - a.value.length)) if (out.includes(value)) out = out.split(value).join(placeholder(name))
  return out
}

// The redact part takes values out first, when it is on. This one runs whether or not it is, so a value that was filled in never reaches the model.
registerResultFilter((_tool, text, { config, paths }) => {
  try {
    return scrub(text, config, paths)
  } catch {
    return '[removed: this result could not be checked for secrets]'
  }
})

// --- the hooks the rest of the assistant uses ---------------------------------------------------------------

/** What other parts get from use('secrets'): they need not import this file, and work without it. */
export type SecretsApi = { fill: typeof fill; scrub: typeof scrub; fillsItself: typeof fillsItself; namesIn: typeof namesIn; values: typeof secretValues; narrowlyAllowed: typeof narrowlyAllowed }
provide('secrets', { fill, scrub, fillsItself, namesIn, values: secretValues, narrowlyAllowed } satisfies SecretsApi)
// The sandbox part calls this before it wraps a command, so the filled command is what goes inside.
provide('secrets.shell', (spawn: ShellSpawn, ctx: FillContext) => fillShell(spawn, ctx))
// The core calls this after the gate allowed a call (src/assistant.ts).
provide('tool-arguments', (call: Call, ctx: FillContext) => fillArguments(call, ctx))

// When the sandbox part is left out, or does not fill first, this does. A command already filled has no placeholder left.
registerShellWrapper((spawn, ctx) => fillShell(spawn, ctx))

// --- what the model is told -------------------------------------------------------------------------------

/** One line per secret for the system prompt: its name, what it is for, and where it may go. Never its value or where the value is kept. */
export function secretLines(config: Config): string {
  return Object.entries(secretsOf(config))
    .filter(([name]) => NAME.test(name))
    .map(([name, s]) => `- ${placeholder(name)}${s.about ? `: ${s.about}` : ''}. Filled in only for: ${(s.for ?? []).join(', ') || 'nothing'}.`)
    .join('\n')
}

registerSection({
  name: 'secrets',
  where: 'system',
  order: 660,
  render: ({ config, paths }) => {
    const list = secretLines(config)
    return list ? fillPrompt(readPrompt(paths, 'secrets.md'), { list }) : undefined
  },
})

// --- checking the settings ----------------------------------------------------------------------------------

registerConfigCheck((config, { paths }) => {
  const out: string[] = []
  for (const [name, s] of Object.entries(secretsOf(config))) {
    const at = `settings.secrets.${name}`
    if (!NAME.test(name)) out.push(`${at}: a secret's name is letters, digits and "_", starting with a letter or "_", such as GITHUB_TOKEN`)
    if (!s.env === !s.file) out.push(`${at}: give exactly one of env and file`)
    if (s.env && !NAME.test(s.env)) out.push(`${at}.env: "${s.env}" is not the name of an environment variable`)
    if (s.file !== undefined) {
      if (!s.file || isAbsolute(s.file) || s.file.split(/[\\/]/).includes('..')) out.push(`${at}.file: give a path inside the home's private folder, such as "secrets/github"`)
      else if (paths && !secretFile(s.file, paths)) out.push(`${at}.file: there is no file ${join(relative(paths.root, paths.private), s.file)}, or it leads out of the private folder`)
    }
    if (!(s.for ?? []).length) out.push(`${at}.for: name at least one place it may be used, such as "Bash(git push*)"; with none it is never filled in`)
    for (const rule of s.for ?? []) if (!/^[^()]+(\(.*\))?$/s.test(rule.trim())) out.push(`${at}.for: "${rule}" is not a rule. Write "Tool" or "Tool(what)"`)
  }
  return out
})

// --- showing the owner ------------------------------------------------------------------------------------

registerWords('secrets', {
  none: 'No secrets are set up. Add them under settings.secrets (docs/secrets.md).',
  heading: 'Secrets the assistant can use without seeing them:',
  line: { text: '- {{name}} from {{source}}, {{state}}. For: {{places}}.', note: '{{state}} is one of the two sentences below.' },
  set: 'set',
  unset: 'NOT SET',
})

export type SecretStatus = { name: string; source: string; set: boolean; for: string[]; about: string }
export function secretStatus(config: Config, paths: Paths, env: Record<string, string | undefined> = process.env): SecretStatus[] {
  return Object.entries(secretsOf(config)).map(([name, s]) => ({ name, source: sourceOf(s), set: valueOf(s, paths, env) !== undefined, for: s.for ?? [], about: s.about ?? '' }))
}

registerCommand({
  name: 'secrets',
  description: 'Show the secrets the assistant can use by placeholder, whether each has a value, and where each may go. Never the values.',
  run: (assistant) => {
    const list = secretStatus(assistant.config, assistant.paths)
    const word = (short: string, values?: Record<string, string>) => say(assistant.paths, `secrets.${short}`, values)
    if (!list.length) return word('none')
    return [word('heading'), ...list.map((s) => word('line', { name: s.name, source: s.source, state: word(s.set ? 'set' : 'unset'), places: s.for.join(', ') || '-' }))].join('\n')
  },
})

registerRoute('GET', '/api/secrets', ({ assistant }) => ({ secrets: secretStatus(assistant.config, assistant.paths) }))
