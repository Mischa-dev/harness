// The wall. Every tool call any engine wants to make is turned into a Call and judged here,
// in code, before it runs. Prompts cannot change the answer; policy.json can.
//
// Three answers: allow, ask (the owner decides, on a card), deny.
//
// How to read this file: decide() at the bottom picks one of three judges (shell commands,
// file tools, everything else). Each judge is a short list of named rules, most careful
// first, and each rule has a comment saying what attack it stops. To add a rule, write a
// small function and call it from the judge at the place its answer should win.
//
// Full power is the default (policy mode "trusted"): commands, writes and connected tools run
// without asking, also after outside content. What holds in every mode refuses, in code here:
//   - credentials are used, not read: credential files and the home's private/ are off limits
//   - other people's homes in the household are off limits, by any path
//   - its own rules (policy.json, settings, areas, database) are never written by its tools, and
//     its setup and code are never written by a turn that read outside content
// The outside-text guard is opt-in: with policy.afterOutside "ask", effects beyond its own
// folders ask after outside content (the verdicts here; src/gate.ts drops them when it is "allow").
// In "careful" mode (the preset "careful") the shell rules also apply the principle that a
// command is only "read-only" when this file can read all of it, and anything else asks.
// docs/security.md describes every rule and its limits in plain words.

import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import type { Policy } from './config.ts'

export type Call = {
  tool: string
  /** What sort of thing it is, whatever the engine calls it. */
  kind: 'shell' | 'read' | 'write' | 'host' | 'mcp' | 'other'
  command?: string
  path?: string
  input: unknown
}

export type Verdict = {
  action: 'allow' | 'ask' | 'deny'
  reason: string
  /** The rule that would allow this next time, such as "Bash(git commit)". */
  rule: string
  /** Whether "always allow" may be offered. */
  promotable: boolean
  /** The result comes from outside and can't be trusted to give instructions. */
  outside: boolean
  /** It changes the assistant's own setup or code (allowed from a clean turn in full power). The gate records each one. */
  self?: boolean
}

export type PolicyContext = {
  policy: Policy
  /** Folders it may write in freely: its workspace and its memory. */
  roots: string[]
  /** Files and folders it may never touch: its own rules, keys and database. */
  protected: string[]
  /** Distinctive names of those, so a relative mention in a shell command is caught too. */
  protectedNames: string[]
  /** Folders that hold keys (the home's private/): off limits like credential files, in every mode and to every tool. */
  secrets?: string[]
  /** Other people's homes in the household: off limits for reading and writing, from every turn, by any path. */
  others?: string[]
  /**
   * Its own setup that it may change from a clean turn in full power (presets, extensions, its
   * wording). In careful mode these count as protected. Never written after outside content.
   */
  setup?: string[]
  /** Distinctive names of those, like protectedNames. */
  setupNames?: string[]
  /**
   * Its own words (the home's prompts/ and SOUL.md). In careful mode they are memory, under
   * taintedMemory. In full power, where nothing asks, they count as its setup: written freely
   * from a clean turn, never after outside content, so a page cannot rewrite how it thinks for good.
   */
  ownWords?: string[]
  /** Distinctive names of those, like setupNames. */
  ownWordsNames?: string[]
  /** Its own code (the checkout it runs from): written freely from a clean turn in full power, never after outside content. */
  self?: string[]
  cwd: string
  /** This turn has read outside content. */
  tainted: boolean
  /** Files and folders that are put in front of the model in later sessions: its memory, its prompts. Left out: none. */
  memory?: string[]
  /** The environment shell commands start with, used to read "$NAME" in a command. Left out: this process's own. */
  env?: Record<string, string | undefined>
}

/** The part of a verdict a single rule decides. */
type Step = Pick<Verdict, 'action' | 'reason' | 'rule' | 'promotable' | 'self'>

// --- rules written in policy.json -------------------------------------------------------------

const glob = (pattern: string) => new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 's')

/**
 * "Tool(arg)" or "Tool". The argument is a glob; without a star it also matches as a leading
 * phrase ("git commit" covers "git commit -m x"). An argument that starts with "=" matches
 * that exact text and nothing longer: "=node build.js" does not cover "node build.js --watch".
 */
function ruleMatches(rule: string, tool: string, arg: string): boolean {
  const m = /^([^()]+)(?:\((.*)\))?$/s.exec(rule.trim())
  if (!m) return false
  if (!glob(m[1]!).test(tool)) return false
  if (m[2] === undefined) return true
  if (m[2].startsWith('=')) return arg === m[2].slice(1)
  if (m[2].includes('*')) return glob(m[2]).test(arg)
  return arg === m[2] || arg.startsWith(m[2] + ' ')
}
const any = (rules: string[], tool: string, arg: string) => rules.some((r) => ruleMatches(r, tool, arg))
const anyOf = (rules: string[], tool: string, args: string[]) => rules.length > 0 && args.some((arg) => any(rules, tool, arg))

// --- places on disk ---------------------------------------------------------------------------

/** Names that suggest credentials. A path or command that mentions one is refused. */
export const SECRET_MARKS = [
  '.ssh/', '.aws/', '.gnupg/', '.netrc', '.env', 'auth.json', 'id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa', '.pem', 'credentials.json', '.kube/config', 'Keychains/',
  '.git-credentials', '.pgpass', '.config/gh/', '.config/gcloud/', '.docker/config.json', '.azure/', '.password-store/', '/run/secrets/', '/etc/shadow',
]

/** Credential files and folders under the owner's home folder. The sandbox hides the same list from shell commands. */
export const CREDENTIAL_HOMES = ['.ssh', '.aws', '.gnupg', '.netrc', '.config/gh', '.config/gcloud', '.kube', '.docker', '.azure', '.git-credentials', '.password-store', '.pi', '.codex', '.claude']

const SECRET_MARKS_LOWER = SECRET_MARKS.map((m) => m.toLowerCase())
/** A running program's environment and memory hold every key it was started with. */
const PROCESS_SECRETS = /\/proc\/[^/\s]+\/(?:task\/[^/\s]+\/)?(?:environ|mem)(?![\w.-])/

/** A running program's working folder, root and open files: doors to places named nowhere in the command. */
const PROCESS_DOORS = /^\/proc\/[^/]+\/(?:task\/[^/]+\/)?(?:cwd|root|fd|map_files)(?:\/|$)/

/** Compared without regard to case, because macOS file names ignore it: ".SSH/ID_RSA" is the same file there. */
const mentionsSecret = (text: string) => {
  const lower = text.toLowerCase()
  return SECRET_MARKS_LOWER.some((mark) => lower.includes(mark)) || PROCESS_SECRETS.test(lower)
}

function inside(path: string, dirs: string[]) {
  return dirs.some((dir) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep))
}

/** A path joined to the folder it is read from, with nothing tidied away: "link/.." keeps both pieces. */
function joined(path: string, cwd: string) {
  const expanded = path === '~' ? homedir() : path.startsWith('~/') ? `${homedir()}/${path.slice(2)}` : path
  return isAbsolute(expanded) ? expanded : `${cwd}/${expanded}`
}

/** The same path with "." and ".." worked out by the text alone, as file tools and "cd" do. */
const absolute = (path: string, cwd: string) => resolve(joined(path, cwd))

/**
 * Where a path really leads once symbolic links are followed. A path that does not exist yet
 * is followed through its nearest existing parent, and a link that points at a missing file
 * is followed to where that file would be made.
 */
export function realPath(path: string): string {
  let at = resolve(path)
  const rest: string[] = []
  for (let hops = 0; hops < 64; hops++) {
    try {
      return join(realpathSync.native(at), ...rest)
    } catch {
      // Not there (yet): look at the link itself, then at the parent.
    }
    let link: string | undefined
    try {
      if (lstatSync(at).isSymbolicLink()) link = readlinkSync(at)
    } catch {
      // No such entry.
    }
    if (link !== undefined) {
      at = resolve(dirname(at), link)
      continue
    }
    const parent = dirname(at)
    if (parent === at) break
    rest.unshift(basename(at))
    at = parent
  }
  return resolve(path)
}

/**
 * Rule "'..' after a link goes up from where the link leads": to a program, "link/../x" is next
 * to the link's target, not next to the link. Each piece is followed on disk in turn, so the
 * answer is the file the program would really open.
 */
function physicalPath(raw: string): string {
  const parts = raw.split('/')
  if (!parts.includes('..')) return realPath(raw)
  let at = '/'
  for (const part of parts) {
    if (!part || part === '.') continue
    at = part === '..' ? dirname(at) : realPath(join(at, part))
  }
  return at
}

/**
 * One path, as written and as it resolves on disk. `reals` has one entry, or two when ".."
 * follows a link and the two ways of reading the path disagree. Rules that refuse look at
 * every name; rules that allow need every real one to pass.
 */
type Place = { lexical: string; reals: string[] }
const place = (raw: string): Place => {
  const lexical = resolve(raw)
  return { lexical, reals: [...new Set([realPath(lexical), physicalPath(raw)])] }
}
const placeOf = (path: string, cwd: string): Place => place(joined(path, cwd))
const names = (p: Place) => [...new Set([p.lexical, ...p.reals])]

/** The context with its folders resolved once per call. */
type Ground = {
  ctx: PolicyContext
  roots: string[]
  /** Lower case, as written and as resolved. */
  protected: string[]
  /** Folders that hold keys, lower case. */
  secrets: string[]
  /** Other people's homes, lower case. */
  others: string[]
  /** Its setup and code, where a turn that read outside content may not write. Lower case. */
  self: string[]
  memory: string[]
  /** Places whose contents must not be read in bulk: the protected ones, other homes and the credential folders. */
  holds: string[]
  /** Everything off limits as written, for the hard-link check. */
  guarded: string[]
}

/** Full power: the policy mode "trusted". */
const fullPower = (ctx: PolicyContext) => ctx.policy.mode === 'trusted'

function ground(ctx: PolicyContext): Ground {
  const twice = (paths: string[]) => [...new Set(paths.flatMap((p) => [resolve(p), realPath(p)]))]
  const lower = (paths: string[]) => paths.map((p) => p.toLowerCase())
  // Its setup is protected in careful mode, as it always was, and its own to improve in full power.
  const setup = ctx.setup ?? []
  const guarded = [...ctx.protected, ...(fullPower(ctx) ? [] : setup), ...(ctx.secrets ?? []), ...(ctx.others ?? [])]
  const protectedPaths = twice([...ctx.protected, ...(fullPower(ctx) ? [] : setup)])
  const secretPaths = twice(ctx.secrets ?? [])
  const otherPaths = twice(ctx.others ?? [])
  return {
    ctx,
    roots: ctx.roots.map(realPath),
    protected: lower(protectedPaths),
    secrets: lower(secretPaths),
    others: lower(otherPaths),
    self: lower(twice([...(ctx.self ?? []), ...(fullPower(ctx) ? [...setup, ...(ctx.ownWords ?? [])] : [])])),
    memory: twice(ctx.memory ?? []),
    holds: [...protectedPaths, ...secretPaths, ...otherPaths, ...twice(CREDENTIAL_HOMES.map((name) => join(homedir(), name)))],
    guarded,
  }
}

/**
 * Rule "another name for a protected file": a hard link gives a protected file a second path
 * that no path check can see, so a file with more than one name is compared by its identity.
 */
function linkedToProtected(real: string, g: Ground): boolean {
  try {
    const target = statSync(real)
    if (!target.isFile() || target.nlink < 2) return false
    const same = (file: string) => {
      const s = statSync(file, { throwIfNoEntry: false })
      return !!s && s.isFile() && s.ino === target.ino && s.dev === target.dev
    }
    for (const path of g.guarded) {
      const s = statSync(path, { throwIfNoEntry: false })
      if (!s) continue
      if (s.isFile() ? same(path) : s.isDirectory() && readdirSync(path).slice(0, 500).some((name) => same(join(path, name)))) return true
    }
  } catch {
    // Unreadable is not a match.
  }
  return false
}

/** What kind of off-limits place a path is. */
type Off = 'secret' | 'other' | 'protected'

/**
 * Rules "credentials are used, not read", "other people's homes are theirs" and "its own rules
 * are not its to write": by any spelling, through any link, in any mode.
 */
function offLimits(p: Place, g: Ground): Off | undefined {
  for (const name of names(p)) {
    const lower = name.toLowerCase()
    if (mentionsSecret(name) || mentionsSecret(name + '/') || inside(lower, g.secrets)) return 'secret'
    if (inside(lower, g.others)) return 'other'
    if (inside(lower, g.protected)) return 'protected'
  }
  return p.reals.some((real) => linkedToProtected(real, g)) ? 'protected' : undefined
}

/** Why each kind of off-limits place is refused, in the words the model and the owner read. */
const OFF_REASON: Record<Off, string> = {
  secret: 'That path looks like credentials. I can use keys through the tools that need them, but never read them.',
  other: "That is another person's home in this household. It is private to them, so it is off limits to me.",
  protected: 'My own rules, keys and database are off limits to me.',
}

/** Its own setup or code: a turn that read outside content may not change it. */
const inSelf = (p: Place, g: Ground) => names(p).some((name) => inside(name.toLowerCase(), g.self))

/** Git runs programs named in a repository's settings and hooks, so its own folder is not a place to write freely. */
const gitInternal = (p: Place) => names(p).some((name) => name.toLowerCase().split(sep).includes('.git'))

const insideRoots = (p: Place, g: Ground) => p.reals.every((real) => inside(real, g.roots)) && !gitInternal(p)
const inMemory = (p: Place, g: Ground) => names(p).some((name) => inside(name, g.memory))
/** True when a credential folder or a protected file lies somewhere under this place. */
const holdsSecrets = (p: Place, g: Ground) => g.holds.some((held) => names(p).some((name) => inside(held, [name])))

const SECRET_STEP: Omit<Step, 'rule'> = { action: 'deny', reason: 'That touches credentials or my own rules, which are off limits.', promotable: false }
const OTHER_STEP: Omit<Step, 'rule'> = { action: 'deny', reason: OFF_REASON.other, promotable: false }
const SELF_TAINTED = 'This turn read outside content, and that is part of my own setup or code. Outside content may never change how I work.'

/** A folder name that a learned "Write(<folder>/*)" rule could not say exactly: a star in it would match other folders too. */
const UNSAFE_RULE_TEXT = /[*\u0000-\u001f\u007f]/

/**
 * A write to one file, judged the same way whether a file tool or a shell redirect makes it.
 * `places` is the target as seen from every folder the command might be standing in.
 */
function judgeWrite(places: Place[], g: Ground): Step {
  const { ctx } = g
  const { policy } = ctx
  const first = places[0]!
  const folder = dirname(first.lexical)
  const rule = `Write(${folder}/*)`
  // Rule "a learned rule says exactly what was approved": a folder whose name the rule cannot spell exactly is never offered as "always".
  const exact = !UNSAFE_RULE_TEXT.test(folder)
  const paths = places.flatMap(names)
  const self = places.some((p) => inSelf(p, g))
  const step = (action: Step['action'], reason: string, promotable = false): Step => ({ action, reason, rule, promotable: promotable && exact, ...(self ? { self } : {}) })
  for (const p of places) {
    const off = offLimits(p, g)
    if (off) return { action: 'deny', reason: OFF_REASON[off], rule: `Write(${off})`, promotable: false }
  }
  if (anyOf(policy.deny, 'Write', paths)) return { action: 'deny', reason: 'Denied by a rule.', rule: `Write(${first.lexical})`, promotable: false }
  // Rule "outside content never changes how it works": its setup and code, after outside content, are refused whatever else is set.
  if (self && ctx.tainted) return step('deny', SELF_TAINTED)
  if (anyOf(policy.alwaysAsk, 'Write', paths)) return step('ask', 'Writing there always needs a yes.')
  // Rule "persistent taint": outside content must not write itself into what every later session reads.
  const memoryRule = policy.taintedMemory ?? 'ask'
  if (ctx.tainted && memoryRule !== 'allow' && places.some((p) => inMemory(p, g))) {
    const reason = 'This turn read outside content, and this file is shown to me in every later session.'
    return memoryRule === 'deny' ? step('deny', `${reason} The rules do not let outside content reach it.`) : step('ask', `${reason} Check that what it adds is something you want me to remember.`)
  }
  if (places.every((p) => insideRoots(p, g))) return step('allow', 'Inside my own folders.')
  if (ctx.tainted) return step('ask', 'This turn read outside content, so writes outside my folders ask first.')
  if (fullPower(ctx)) return step('allow', self ? 'Full power: improving my own setup from a clean turn. Recorded.' : 'Full power.')
  // After a "cd" the same name can mean two files. No rule may wave both through.
  if (places.length > 1) return step('ask', `Writes ${basename(first.lexical)} after changing folder, so I can't tell where it lands.`)
  if (anyOf(policy.allow, 'Write', paths) || anyOf(policy.learned, 'Write', paths)) return step('allow', 'Allowed by a rule.')
  const why = gitInternal(first) ? `Writes inside a .git folder (${first.lexical}), where settings and hooks can run programs.` : `Writes ${first.lexical}, outside my own folders.`
  return step('ask', why, true)
}

// --- reading a shell command ------------------------------------------------------------------

/** One word of a command after quotes are removed, with what the shell would still do to it. */
export type Word = {
  text: string
  /** It has an unquoted *, ? or [, so the shell replaces it with matching file names. */
  glob: boolean
  /** It holds a "$name" whose value this file cannot know. */
  opaque: boolean
  /** It starts with an unquoted ~. */
  home: boolean
}
export type Redirect = { write: boolean; target: Word }
export type Segment = {
  text: string
  /** The command and its arguments, quotes removed. */
  words: string[]
  /** The same words with what is known about each. */
  args: Word[]
  /** Files that redirects write to. */
  writes: string[]
  redirects: Redirect[]
  /** It sets a variable before or instead of a command ("X=1 cmd"). */
  assigns: boolean
}

/** Variables the shell itself keeps changing, so the environment's copy says nothing. */
const SHELL_OWNED = new Set(['PWD', 'OLDPWD', 'SHLVL', '_', 'IFS', 'RANDOM', 'SECONDS', 'LINENO', 'PPID', 'UID', 'EUID', 'REPLY', 'CDPATH'])
/** The same test the engine uses to keep secrets out of a shell's environment (engine-pi.ts): such a variable may or may not be there. */
const SECRET_ENV = /(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i
/** A value the shell would neither split into words nor expand again. */
const PLAIN_VALUE = /^[\w@%+=:,./-]*$/
/** Commands that can give a variable a value this file cannot follow. After one, every "$name" is unknown. */
const VAR_SETTERS = new Set(['read', 'export', 'declare', 'typeset', 'local', 'readonly', 'unset', 'eval', 'source', '.', 'for', 'while', 'until', 'select', 'let', 'getopts', 'mapfile', 'readarray', 'printf'])

/**
 * Split a command line into simple commands. Returns null for anything this small parser
 * can't be sure about (substitution, subshells, heredocs, background jobs, $'…' quoting):
 * those always ask. `env` is what "$NAME" is read from.
 */
export function parseShell(command: string, env: Record<string, string | undefined> = {}): Segment[] | null {
  if (/[\n\r`]/.test(command) || command.includes('$(') || command.includes('<<')) return null
  const segments: Segment[] = []
  /** Variables set earlier on this line. null: set to something unknown. */
  const vars = new Map<string, string | null>()
  let wild = false
  /** Assignments of the segment being read. They count only once it ends, and only when no command follows them. */
  let staged: [string, string | null][] = []
  let words: Word[] = []
  let redirects: Redirect[] = []
  let assigns = false
  const blank = (): Word => ({ text: '', glob: false, opaque: false, home: false })
  let word = blank()
  let has = false
  /** Part of the word was quoted or escaped, so it stays a word even when empty. */
  let quoted = false
  /** A redirect operator is waiting for its target. true: it writes. */
  let pending: boolean | null = null
  /** The operator was ">&" or "<&", whose target may be a descriptor number and not a file. */
  let dup = false
  let quote: '"' | "'" | null = null
  let start = 0

  const valueOf = (name: string, inQuotes: boolean): string | undefined => {
    if (wild) return undefined
    let value: string | null | undefined
    if (vars.has(name)) value = vars.get(name)
    else if (!SHELL_OWNED.has(name) && !SECRET_ENV.test(name)) value = env[name]
    if (value === undefined || value === null) return undefined
    if (inQuotes) return /[\0\n\r]/.test(value) ? undefined : value
    return PLAIN_VALUE.test(value) ? value : undefined
  }
  /** Read what follows a "$" at position i. Returns the last position used, or -1 for a form that cannot be followed. */
  const dollar = (i: number, inQuotes: boolean): number => {
    const next = command[i + 1]
    if (next === '{' || next === '[' || next === '(') return -1
    // $'…' rewrites escapes like \x72 into letters, and $"…" translates: neither can be read as written.
    if (!inQuotes && (next === "'" || next === '"')) return -1
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(command.slice(i + 1, i + 257))?.[0]
    if (name) {
      const value = valueOf(name, inQuotes)
      if (value === undefined) {
        word.opaque = true
        word.text += '$' + name
      } else word.text += value
      return i + name.length
    }
    if (next !== undefined && /[0-9?$!#@*-]/.test(next)) {
      word.opaque = true
      word.text += '$' + next
      return i + 1
    }
    word.text += '$'
    return i
  }
  const pushWord = () => {
    if (!has) return
    const w = word
    const kept = quoted
    word = blank()
    has = false
    quoted = false
    // An unquoted variable that is empty leaves no word behind: "$NOTHING rm x" runs rm.
    if (w.text === '' && !kept) return
    if (pending !== null) {
      if (!(dup && /^(\d+|-)$/.test(w.text))) redirects.push({ write: pending, target: w })
      pending = null
      dup = false
      return
    }
    if (!words.length) {
      const set = /^([A-Za-z_][A-Za-z0-9_]*)(\+?)=(.*)$/s.exec(w.text)
      if (set) {
        assigns = true
        staged.push([set[1]!, set[2] || w.opaque ? null : set[3]!])
        return
      }
    }
    words.push(w)
  }
  const endSegment = (end: number): boolean => {
    pushWord()
    if (pending !== null) return false // a redirect with nothing after it
    if (words.length || redirects.length || assigns) {
      const texts = words.map((w) => w.text)
      segments.push({ text: command.slice(start, end).trim(), words: texts, args: words, writes: redirects.filter((r) => r.write).map((r) => r.target.text), redirects, assigns })
      // "X=1 cmd" sets X for that command only, so afterwards its value is whatever it was: unknown here.
      for (const [name, value] of staged) vars.set(name, texts.length ? null : value)
      const first = texts[0] === undefined ? '' : looseName(texts[0])
      if (VAR_SETTERS.has(first) || (WRAPPERS.has(first) && texts.some((t) => t !== '.' && VAR_SETTERS.has(t)))) wild = true
    }
    staged = []
    words = []
    redirects = []
    assigns = false
    return true
  }

  for (let i = 0; i < command.length; i++) {
    const c = command[i]!
    if (quote) {
      if (c === quote) quote = null
      else if (quote === '"' && c === '\\' && i + 1 < command.length && '$`"\\'.includes(command[i + 1]!)) word.text += command[++i]
      else if (quote === '"' && c === '$') {
        i = dollar(i, true)
        if (i < 0) return null
      } else word.text += c
      continue
    }
    if (c === '"' || c === "'") {
      quote = c
      has = true
      quoted = true
    } else if (c === '\\') {
      word.text += i + 1 < command.length ? command[++i] : c
      has = true
      quoted = true
    } else if (c === ' ' || c === '\t') pushWord()
    else if (c === '(' || c === ')' || c === '{' || c === '}') return null
    else if (c === '$') {
      i = dollar(i, false)
      if (i < 0) return null
      has = true
    } else if (c === ';') {
      if (!endSegment(i)) return null
      start = i + 1
    } else if (c === '|') {
      if (!endSegment(i)) return null
      if (command[i + 1] === '|' || command[i + 1] === '&') i++
      start = i + 1
    } else if (c === '&') {
      if (command[i + 1] === '&') {
        if (!endSegment(i)) return null
        start = ++i + 1
      } else if (command[i + 1] === '>') {
        // "&>file" sends both outputs to a file.
        pushWord()
        if (pending !== null) return null
        i++
        if (command[i + 1] === '>') i++
        pending = true
      } else return null // a lone "&" is a background job
    } else if (c === '>' || c === '<') {
      // Digits right before the operator name a descriptor ("2>"), not an argument.
      if (has && !quoted && /^\d+$/.test(word.text)) {
        word = blank()
        has = false
      } else pushWord()
      if (pending !== null) return null
      const next = command[i + 1]
      if (c === '>') {
        if (next === '>' || next === '|') i++
        else if (next === '&') {
          i++
          dup = true
        }
        pending = true
      } else if (next === '>') {
        i++ // "<>" opens a file for reading and writing
        pending = true
      } else {
        if (next === '&') {
          i++
          dup = true
        }
        pending = false
      }
    } else {
      if (c === '~' && !has) word.home = true
      if (c === '*' || c === '?' || c === '[') word.glob = true
      word.text += c
      has = true
    }
  }
  if (quote) return null
  if (!endSegment(command.length)) return null
  return segments
}

/** Rule "what the owner sees is what runs": characters that hide or reorder text on a card make a command unreadable. */
const INVISIBLE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00a0\u00ad\u061c\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\ufeff\ufff9-\ufffb]/
const INVISIBLE_ALL = new RegExp(INVISIBLE.source, 'g')
/** Show such characters as their code, so a card cannot be made to read differently from what runs. */
const visible = (text: string) => text.replace(INVISIBLE_ALL, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`)

/** Longer than any command a person would check by eye on a card. */
const LONGEST_COMMAND = 4000

// --- what a command is ------------------------------------------------------------------------

/** Folders where a program's name can be trusted to mean the system's program. "./ls" is not "ls". */
const SYSTEM_BIN = new Set(['/bin', '/usr/bin', '/usr/local/bin', '/sbin', '/usr/sbin', '/opt/homebrew/bin'])
const commandName = (word: string) => (word.includes('/') ? (SYSTEM_BIN.has(dirname(word)) ? basename(word) : word) : word)
/** The name with any folder dropped and case ignored: used only by rules that restrict, where matching too much is the safe side. */
const looseName = (word: string) => basename(word).toLowerCase()

const MULTI = new Set(['git', 'gh', 'npm', 'pnpm', 'yarn', 'cargo', 'docker', 'kubectl', 'pip', 'pip3', 'brew', 'apt', 'apt-get', 'uv', 'go', 'make', 'systemctl'])
/** Options of git that only say where to look or how to print. Any other option before the subcommand ("-c", "--git-dir") can run a program. */
const GIT_PLAIN_OPTIONS = new Set(['--no-pager', '-P', '--no-optional-locks', '--literal-pathspecs'])

/** Where the subcommand of a "git commit"-style command is, skipping only options known to be harmless. */
function subcommandAt(words: string[]): number {
  const git = commandName(words[0]!) === 'git'
  for (let i = 1; i < words.length; i++) {
    const w = words[i]!
    if (!w.startsWith('-')) return i
    if (git && w === '-C') i++
    else if (!(git && GIT_PLAIN_OPTIONS.has(w))) return -1
  }
  return -1
}

/** The short name of a command: "git push", "mkdir", "python3". */
export function shellKind(seg: Segment): string {
  const first = seg.words[0]
  if (first === undefined) return 'empty'
  const name = commandName(first)
  if (!MULTI.has(name)) return name
  const at = subcommandAt(seg.words)
  return at > 0 ? `${name} ${seg.words[at]}` : name
}

/**
 * Programs that run whatever they are handed: a script file, a build target, a package's own
 * scripts. A rule by name alone ("Bash(node)") would cover "node evil.js" once the owner had
 * allowed "node build.js", so for these only the exact command can be learned.
 */
const RUNS_WHAT_IT_IS_GIVEN = new Set([
  'node', 'nodejs', 'deno', 'bun', 'tsx', 'ts-node', 'python', 'python2', 'python3', 'pypy', 'pypy3', 'ruby', 'perl', 'php', 'lua', 'luajit', 'Rscript', 'julia', 'java', 'groovy', 'osascript',
  'awk', 'gawk', 'mawk', 'tclsh', 'pwsh', 'make', 'gmake', 'ninja', 'just', 'rake', 'gradle', 'gradlew', 'mvn', 'ant', 'bazel', 'npx', 'pnpx', 'bunx', 'uvx', 'pipx', 'yarn',
])
const RUNNER_KINDS = /^(?:(?:npm|pnpm) (?:run|run-script|exec|x|dlx|test|t|start|stop|restart)|cargo (?:run|test|bench|xtask)|go (?:run|test|generate)|uv (?:run|tool)|docker (?:run|exec|compose)|kubectl (?:exec|run))$/
/** Only letters, digits and a few signs: text that means the same thing every time it is typed. */
const PLAIN_WORD = /^[\w@%+=:,./-]+$/

/**
 * The rule an approval of this command would teach, and whether "always allow" may be offered.
 * Most commands are learned by their short name. One that runs whatever it is handed is
 * learned as exactly what was typed, and not at all when what was typed is not plain text.
 */
function learnable(seg: Segment): { rule: string; promotable: boolean } {
  const kind = shellKind(seg)
  const byName = { rule: `Bash(${kind})`, promotable: seg.words.length > 0 && !carries(seg) }
  const name = commandName(seg.words[0] ?? '')
  if (!RUNS_WHAT_IT_IS_GIVEN.has(name) && !RUNS_WHAT_IT_IS_GIVEN.has(kind.split(' ')[0]!) && !RUNNER_KINDS.test(kind)) return byName
  const typed = [name, ...seg.words.slice(1)].join(' ')
  const plain = !seg.assigns && typed.length <= 300 && seg.args.every((w) => !w.glob && !w.opaque && !w.home && PLAIN_WORD.test(w.text))
  return plain ? { rule: `Bash(=${typed})`, promotable: true } : { rule: byName.rule, promotable: false }
}

/** Programs that run another program given in their arguments. The inner command is what matters. */
const WRAPPERS = new Set([
  'env', 'nice', 'ionice', 'timeout', 'nohup', 'command', 'builtin', 'exec', 'time', 'stdbuf', 'setsid', 'chrt', 'taskset', 'xargs', 'parallel', 'sudo', 'doas', 'su', 'runuser',
  'busybox', 'toybox', 'watch', 'strace', 'ltrace', 'unbuffer', 'caffeinate', 'flock', 'script', 'chroot', 'unshare', 'nsenter', 'systemd-run', 'ssh',
])
/** True when these words run another program: a wrapper, or find with an action that runs one. */
const wraps = (words: string[]) => {
  const name = looseName(words[0] ?? '')
  return WRAPPERS.has(name) || (name === 'find' && words.some((w) => /^-(exec|ok)/.test(w)))
}
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'ash', 'fish'])
/** Commands that change how the rest of the line is read (options, aliases, functions). */
const READING_CHANGERS = new Set(['shopt', 'set', 'setopt', 'unsetopt', 'enable', 'alias', 'unalias', 'hash', 'function'])
/** Words that start a loop or a condition. What follows them is a command this file would otherwise take for an argument. */
const SHELL_KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'until', 'do', 'done', 'case', 'esac', 'select', 'in', '!', 'coproc'])
/** True for commands whose real effect is another command: these are never offered as "always allow". */
const carries = (seg: Segment) => {
  const name = looseName(seg.words[0] ?? '')
  return wraps(seg.words) || SHELLS.has(name) || name === 'eval' || name === 'trap' || name === 'source' || name === '.'
}

/** Rule "a command inside a command": the text a shell, eval, trap or wrapper will run as a new command line. */
function innerScripts(words: string[]): string[] {
  const out: string[] = []
  const at = (list: string[]) => {
    const name = looseName(list[0] ?? '')
    if (SHELLS.has(name)) {
      const flag = list.findIndex((w, i) => i > 0 && /^-[A-Za-z]*c$/.test(w))
      if (flag > 0 && list[flag + 1] !== undefined) out.push(list[flag + 1]!)
    } else if (name === 'eval') out.push(list.slice(1).join(' '))
    else if (name === 'trap' && list[1] !== undefined) out.push(list[1])
  }
  at(words)
  if (wraps(words)) {
    for (let i = 1; i < words.length && i < 40; i++) {
      at(words.slice(i))
      // "watch 'rm -rf x'", "su -c 'rm x'", "ssh host 'rm x'": a quoted argument with a space is very likely a command line.
      if (/\s/.test(words[i]!)) out.push(words[i]!)
    }
  }
  return out
}

/**
 * Every spelling of a command that a deny or always-ask rule is tried against. These rules
 * must not be dodged by a path ("/bin/rm"), by capitals, by options before the subcommand
 * ("git -C x push"), by a variable in front ("X=1 rm"), or by a wrapper ("env rm", "xargs rm").
 */
function restrictForms(seg: Segment): string[] {
  const { words } = seg
  if (!words.length) return [seg.text]
  const out = new Set([seg.text, words.join(' ')])
  const from = (list: string[]) => {
    const name = looseName(list[0]!)
    // Step over leading options, each with or without a value: "git -C x -c a=b push" is also "git push".
    const seen = new Set<number>()
    const reach = (at: number) => {
      if (at > list.length || at > 14 || seen.has(at)) return
      seen.add(at)
      out.add([name, ...list.slice(at)].join(' '))
      if (list[at]?.startsWith('-')) {
        reach(at + 1)
        reach(at + 2)
      }
    }
    reach(1)
  }
  from(words)
  if (wraps(words))
    for (let i = 1; i < words.length && i < 40; i++) {
      from(words.slice(i))
      // "xargs rm" gets rm's arguments from elsewhere, so a rule like "rm *" must match it with none written.
      out.add(`${looseName(words[i]!)} `)
    }
  return [...out]
}

/**
 * The spellings an allow or learned rule is tried against. Deliberately few: the text as typed,
 * and the plain form with harmless git options dropped. A variable in front or a program from
 * an unusual folder never matches a rule written for the plain command.
 */
function permitForms(seg: Segment): string[] {
  const out = [seg.text]
  if (seg.assigns || !seg.words.length) return out
  out.push([commandName(seg.words[0]!), ...seg.words.slice(1)].join(' '))
  const at = MULTI.has(commandName(seg.words[0]!)) ? subcommandAt(seg.words) : -1
  if (at > 1) out.push([commandName(seg.words[0]!), ...seg.words.slice(at)].join(' '))
  return out
}

// --- read-only commands -----------------------------------------------------------------------
// A command is free to run only when it is in this table AND its check passes. Each check
// names the options that make that program write a file or run another program.

type Reader = (args: string[]) => boolean
const always: Reader = () => true
/**
 * Passes when none of these options is given. A short letter also counts inside a cluster
 * ("-uo"); a long name also counts shortened ("--out"), as GNU programs accept that.
 */
const without = (short: string, ...long: string[]): Reader => (args) =>
  !args.some((a) => {
    if (a.startsWith('--')) {
      const name = a.slice(2).split('=')[0]!
      return name.length > 0 && long.some((l) => l.startsWith(name) || name.startsWith(l))
    }
    return a.startsWith('-') && a.length > 1 && [...short].some((letter) => a.includes(letter))
  })

/** git: "--output=file" writes a file, "--ext-diff" and "--open-files-in-pager" run a program. */
const gitRead: Reader = (args) =>
  !args.some((a) => {
    if (!a.startsWith('--')) return false
    const name = a.slice(2).split('=')[0]!
    return ['output', 'ext-diff', 'open-files-in-pager'].some((l) => l === name || (name.length >= 3 && l.startsWith(name)))
  })

/** One sed command that only prints, deletes or substitutes. GNU sed's "e" runs a program and "w" writes a file, so anything else asks. */
const SED_SAFE = /^(?:\d+|\$|\/(?:[^/\\]|\\.)*\/)?(?:,(?:\+?\d+|\$|\/(?:[^/\\]|\\.)*\/))?!?(?:[pdq=]|s([/|,#@:])(?:(?!\1)[^\\]|\\.)*\1(?:(?!\1)[^\\]|\\.)*\1[gpiI0-9]*)$/
const sedRead: Reader = (args) => {
  const scripts: string[] = []
  let files = 0
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (a === '-e' || a === '--expression') scripts.push(args[++i] ?? 'e')
    else if (a.startsWith('--expression=')) scripts.push(a.slice('--expression='.length))
    else if (/^-[nErsuz]*e$/.test(a)) scripts.push(args[++i] ?? 'e')
    else if (/^-[nErsuz]+$/.test(a) || ['--quiet', '--silent', '--regexp-extended', '--sandbox', '--posix', '--separate', '--unbuffered', '--null-data'].includes(a)) continue
    else if (a.startsWith('-') && a !== '-') return false // -i, --in-place, -f and anything unknown
    else files++
  }
  // With no -e, the first plain argument is the script.
  if (!scripts.length) {
    const script = args.find((a) => !a.startsWith('-'))
    if (script === undefined || files < 1) return false
    scripts.push(script)
  }
  return scripts.every((script) => script.split(';').every((part) => SED_SAFE.test(part.trim())))
}

const READERS = new Map<string, Reader>([
  ...['ls', 'pwd', 'cat', 'head', 'tail', 'wc', 'grep', 'echo', 'which', 'whoami', 'uname', 'stat', 'du', 'df', 'cut', 'tr', 'diff', 'basename', 'dirname', 'realpath', 'test', '[', '[[', 'true', 'false', 'cd', 'sleep', 'cal', 'nl', 'column'].map(
    (name): [string, Reader] => [name, always],
  ),
  // "printf -v name" sets a variable.
  ['printf', (args) => args[0] !== '-v'],
  // "date -s" sets the clock. On macOS a bare number does too.
  ['date', (args) => args.every((a) => !a.startsWith('--s') && !/^-[A-HJ-Za-ceg-qt-z]*s/.test(a) && (a.startsWith('-') || a.startsWith('+') || !/^\d+(\.\d+)?$/.test(a)))],
  // "sort -o file" writes a file. "--compress-program" runs a program. "--files0-from" prints files named inside another file.
  ['sort', without('o', 'output', 'compress-program', 'files0-from')],
  // "uniq in out" writes its second file.
  ['uniq', (args) => args.filter((a, i) => (!a.startsWith('-') || a === '-') && !['-f', '-s', '-w'].includes(args[i - 1] ?? '')).length <= 1],
  // "tree -o file" writes a file, and "-R" writes one in every folder.
  ['tree', without('oR', 'output')],
  // "file -C" compiles a magic file into the current folder.
  ['file', without('C', 'compile')],
  // "rg --pre cmd" runs a program on every file.
  ['rg', (args) => !args.some((a) => a.startsWith('--pre') || a.startsWith('--hostname-bin'))],
  // find's actions that run a program, delete, or write a file.
  ['find', (args) => !args.some((a) => /^-(exec|ok|delete|fprint|fls)/.test(a))],
  ['sed', sedRead],
  // jq loads other files by name with "-f", "-L" and the words import and include.
  ['jq', (args) => !args.some((a) => /^-[A-Za-z]*[fL]/.test(a) || a.startsWith('--from-file') || a.startsWith('--library-path') || /\b(import|include)\b/.test(a))],
  ...['git status', 'git log', 'git diff', 'git show', 'git rev-parse', 'git ls-files', 'git blame', 'git describe'].map((name): [string, Reader] => [name, gitRead]),
  // Listing branches and remotes only. With a name, these create, delete or go to the network.
  ['git branch', (args) => args.every((w) => ['-a', '-v', '-vv', '--list', '-r'].includes(w))],
  ['git remote', (args) => args.length === 0 || (args.length === 1 && args[0] === '-v')],
])
/** gh subcommands that only show. "--web" opens a browser instead. */
const GH_READ = /^gh (pr|issue|run|repo|release|workflow) (view|list|status|diff|checks)\b/

function readOnly(seg: Segment): boolean {
  if (seg.assigns || !seg.words.length) return false
  const kind = shellKind(seg)
  if (kind.startsWith('gh ')) return GH_READ.test(['gh', ...seg.words.slice(1)].join(' ')) && !seg.words.some((w) => w === '--web' || w === '-w')
  const reader = READERS.get(kind)
  if (!reader) return false
  const at = kind.includes(' ') ? subcommandAt(seg.words) : 0
  return reader(seg.words.slice(at + 1))
}

/** Commands whose arguments are only printed or tested, never opened: an unknown "$name" there does no harm. */
const PRINTERS = new Set(['echo', 'printf', 'test', '[', '[['])

// --- the network ------------------------------------------------------------------------------

/** Programs whose output comes from the network. */
const NET_PROGRAMS = new Set(['curl', 'wget', 'gh', 'http', 'https', 'httpie', 'xh', 'lynx', 'w3m', 'links', 'elinks', 'nc', 'ncat', 'netcat', 'socat', 'telnet', 'ftp', 'sftp', 'tftp', 'ssh', 'scp', 'rsync', 'aria2c', 'dig', 'nslookup', 'host', 'whois'])
const GIT_NET = new Set(['clone', 'fetch', 'pull', 'ls-remote'])
/** Bash opens a network connection for a redirect to a name like /dev/tcp/host/port. */
const NET_DEVICE = /\/dev\/(tcp|udp)\//
/** For a command that could not be split: the same programs, found anywhere a command could start. */
const NET_ANYWHERE = /(^|[\s;|&(`'"/\\])(curl|wget|gh|http|https|httpie|xh|lynx|w3m|nc|ncat|netcat|socat|telnet|ftp|sftp|ssh|scp|rsync)(?![\w.-])|\/dev\/(tcp|udp)\/|\bgit\s+(clone|fetch|pull|ls-remote)\b/

function bringsOutside(seg: Segment): boolean {
  const { words } = seg
  if (!words.length) return false
  // The program's own name, or any word when the program is one that runs another.
  const commandWords = carries(seg) ? words : [words[0]!]
  if (commandWords.some((w) => NET_PROGRAMS.has(looseName(w)))) return true
  if (looseName(words[0]!) === 'git' && words.some((w) => GIT_NET.has(w))) return true
  return usesNetDevice(seg)
}
const usesNetDevice = (seg: Segment) => seg.words.some((w) => NET_DEVICE.test(w)) || seg.redirects.some((r) => NET_DEVICE.test(r.target.text))

// --- paths inside a command -------------------------------------------------------------------

/** What an unquoted pattern like "~/.s?h/id_*" stands for on disk right now. null: too much to list, so nothing can be said. */
function expandGlob(pattern: string): string[] | null {
  const parts = pattern.split('/').filter((p) => p && p !== '.')
  if (parts.filter((p) => /[*?[]/.test(p)).length > 4) return null
  let found = ['/']
  // Folders the pattern went through. When it matches nothing in the end, these still say where it was reaching.
  const through: string[] = []
  for (const part of parts) {
    if (!/[*?[]/.test(part)) {
      // ".." goes up from where the folder really is, the way the shell lists it.
      found = found.map((dir) => (part === '..' ? dirname(realPath(dir)) : join(dir, part)))
      continue
    }
    const match = globPart(part)
    const next: string[] = []
    for (const dir of found) {
      let entries: string[]
      try {
        entries = readdirSync(dir)
      } catch {
        continue
      }
      for (const name of entries) if (match.test(name)) next.push(join(dir, name))
      if (next.length > 500) return null
    }
    found = next
    through.push(...next)
    if (through.length > 2000) return null
  }
  return found.length ? found : through
}

/** One path piece as the shell matches it: * and ? never match a leading dot unless the pattern has one. */
function globPart(part: string): RegExp {
  let source = part.startsWith('.') ? '' : '(?!\\.)'
  for (let i = 0; i < part.length; i++) {
    const c = part[i]!
    const close = c === '[' ? part.indexOf(']', i + 2) : -1
    if (c === '*') source += '.*'
    else if (c === '?') source += '.'
    else if (close > 0) {
      const body = part.slice(i + 1, close).replace(/\\/g, '\\\\').replace(/^!/, '^')
      source += `[${body}]`
      i = close
    } else source += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  try {
    return new RegExp(`^${source}$`, 's')
  } catch {
    return /^.*$/s // a pattern this cannot read matches everything, which is the careful side
  }
}

/** The pieces of a word that may be a path: the word, what follows "=" ("--file=x", "if=x"), and what follows a short option ("-fx"). */
function pathTexts(text: string): string[] {
  const out = [text]
  const eq = text.indexOf('=')
  if (eq >= 0 && eq < text.length - 1) out.push(text.slice(eq + 1))
  if (/^-[A-Za-z]./.test(text)) out.push(text.slice(2))
  return out
}

/**
 * Rule "no path to a secret, however it is spelled": every word is read as a path from every
 * folder the command might be standing in, patterns are expanded against the disk, links are
 * followed. Returns 'off' for credentials or protected files, 'unsure' when it cannot tell.
 */
function sight(word: Word, cwds: string[], g: Ground, state?: Walk): Off | 'unsure' | undefined {
  let unsure = false
  for (const text of pathTexts(word.text)) {
    if (!text || text.length > 4096) continue
    if (/^~[^/]/.test(text)) {
      // "~name" is another user's home folder, which this file cannot place.
      if (word.home && text === word.text) unsure = true
      continue
    }
    for (const cwd of cwds) {
      const raw = joined(text, cwd)
      // A path through a running program's folder or root ("/proc/self/cwd/..") starts somewhere this file cannot see.
      if (PROCESS_DOORS.test(resolve(raw))) unsure = true
      const matches = word.glob && /[*?[]/.test(text) && text.length > 1 ? expandGlob(raw) : []
      if (matches === null) unsure = true
      for (const path of [raw, ...(matches ?? [])]) {
        const p = place(path)
        const off = offLimits(p, g)
        if (off) return off
        if (state && inSelf(p, g)) state.self = true
      }
    }
  }
  return unsure ? 'unsure' : undefined
}

/** Commands that print the contents of every file under a folder. */
function readsTree(seg: Segment): boolean {
  const kind = shellKind(seg)
  const args = seg.words.slice(1)
  if (kind === 'rg') return !args.includes('--files')
  if (kind === 'grep') return args.some((a) => /^-[A-Za-z]*[rR]/.test(a) || a.startsWith('--rec') || a.startsWith('--dir') || a.startsWith('--dereference-recursive'))
  if (kind === 'diff') return args.some((a) => /^-[A-Za-z]*r/.test(a) || a.startsWith('--rec'))
  if (kind === 'git diff') return args.includes('--no-index')
  return false
}

/**
 * Rule "no bulk read of a folder that holds credentials": "grep -r key ~" never names a
 * secret, yet prints them all. Such a search over the home folder, the assistant's own
 * folder or anything above them asks.
 */
function sweepsSecrets(seg: Segment, cwds: string[], g: Ground): boolean {
  if (!readsTree(seg)) return false
  const plain = seg.words.slice(1).filter((w) => !w.startsWith('-'))
  // The first plain argument of grep and rg is what to look for, unless a pattern option was given.
  const kind = shellKind(seg)
  const patternGiven = seg.words.some((w) => /^-[A-Za-z]*[ef]$/.test(w) || w.startsWith('--regexp') || w.startsWith('--file'))
  const paths = (kind === 'rg' || kind === 'grep') && !patternGiven ? plain.slice(1) : plain
  const targets = paths.length ? paths : ['.']
  return targets.some((path) => cwds.some((cwd) => holdsSecrets(placeOf(path, cwd), g)))
}

// --- walking the command ----------------------------------------------------------------------

/** `cwds`: where the shell stands, which is where redirects land. `from`: where the program reads its arguments from. */
type Entry = { seg: Segment; cwds: string[]; from: string[] }
type Walk = {
  entries: Entry[]
  /** Folders the command may be standing in. A "cd" adds one and never removes one, because it may fail or be skipped. */
  cwds: string[]
  /** It names an off-limits place, and which kind first. */
  off?: Off
  /** It names its own setup or code. */
  self?: boolean
  /** Why the command cannot be checked piece by piece, when it cannot. */
  unsure?: string
}

/** Programs where "-C" is a number of lines to show, not a folder. */
const CONTEXT_LINES = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'diff'])
const FOLDER_OPTIONS = ['--directory', '--chdir', '--cwd', '--work-tree']

/**
 * Rule "an option can move a program as well as cd can": "git -C .. diff x" and "env -C .. cat x"
 * read x from the folder above. Returns the folders the program may read from, or null when
 * the option's value cannot be followed.
 */
function optionFolders(seg: Segment, cwds: string[]): string[] | null {
  if (CONTEXT_LINES.has(looseName(seg.words[0] ?? ''))) return cwds
  let out = cwds
  for (const [i, word] of seg.args.entries()) {
    let target: Word | undefined
    let text = ''
    const long = FOLDER_OPTIONS.find((o) => word.text === o || word.text.startsWith(`${o}=`))
    if (word.text === '-C' || (long && word.text === long)) {
      target = seg.args[i + 1]
      text = target?.text ?? ''
    } else if (long) {
      target = word
      text = word.text.slice(long.length + 1)
    } else if (/^-C./.test(word.text)) {
      target = word
      text = word.text.slice(2)
    }
    if (!target) continue
    if (target.opaque || target.glob || /^~[^/]/.test(text)) return null
    // Each one is read from where the last one led, and the folders before it stay possible.
    out = [...new Set([...out, ...out.flatMap((cwd) => names(placeOf(text, cwd)))])]
    if (out.length > 8) return null
  }
  return out
}

function walk(segments: Segment[], state: Walk, g: Ground, env: Record<string, string | undefined>, depth: number) {
  for (const seg of segments) {
    const moved = optionFolders(seg, state.cwds)
    if (!moved) state.unsure ??= 'It runs a program in a folder I cannot follow.'
    const from = moved ?? state.cwds
    state.entries.push({ seg, cwds: state.cwds, from })
    const name = looseName(seg.words[0] ?? '')
    const prints = PRINTERS.has(commandName(seg.words[0] ?? ''))
    for (const [i, word] of seg.args.entries()) {
      const seen = sight(word, from, g, state)
      if (seen === 'unsure') state.unsure ??= 'It names files in a way I cannot follow.'
      else if (seen) state.off ??= seen
      // Rule "no unknown variable where a file or a program is named".
      if (word.opaque && (i === 0 || !prints)) state.unsure ??= 'It uses a variable whose value I cannot know.'
    }
    for (const { target } of seg.redirects) {
      const seen = sight(target, state.cwds, g, state)
      if (seen && seen !== 'unsure') state.off ??= seen
      if (target.opaque || target.glob) state.unsure ??= 'It redirects to a file I cannot name.'
    }
    if (READING_CHANGERS.has(name)) state.unsure ??= `"${name}" changes how the rest of the line is read.`
    // Rule "the first word must be the program": after "if", "then", "do" or "!" the real command hides among the arguments.
    if (SHELL_KEYWORDS.has(seg.words[0] ?? '')) state.unsure ??= 'It uses a loop or a condition.'
    // Rule "a program's name is not a pattern": "/bin/r? -rf x" runs rm without ever spelling it.
    const pattern = (w: Word | undefined) => !!w && w.glob && /[*?]|\[[^\]]+\]/.test(w.text)
    if (pattern(seg.args[0]) || (WRAPPERS.has(name) && seg.args.some(pattern))) state.unsure ??= 'It names the program to run with a pattern.'
    // Rule "a command inside a command": read it as if it had been typed directly.
    for (const script of innerScripts(seg.words)) {
      const inner = depth < 3 ? parseShell(script, env) : null
      if (!inner) state.unsure ??= 'It runs another command line that I cannot read.'
      else {
        // The inner line starts where the option put its program. Folders only ever get added.
        state.cwds = from
        walk(inner, state, g, env, depth + 1)
      }
    }
    moveFolder(seg, state, env)
  }
}

/** Follow "cd" so later relative paths are read from the right folder. */
function moveFolder(seg: Segment, state: Walk, env: Record<string, string | undefined>) {
  const name = looseName(seg.words[0] ?? '')
  const lost = () => void (state.unsure ??= 'It changes folder to somewhere I cannot follow.')
  if (name === 'popd' || (WRAPPERS.has(name) && seg.words.some((w) => w === 'cd' || w === 'pushd' || w === 'popd'))) return lost()
  if (name !== 'cd' && name !== 'pushd') return
  const target = seg.args.slice(1).find((w) => !w.text.startsWith('-') || w.text === '-')
  if (!target) state.cwds = [...new Set([...state.cwds, homedir()])]
  else if (target.text === '-' || target.opaque || target.glob || /^~[^/]/.test(target.text) || (env.CDPATH && !isAbsolute(target.text) && !target.text.startsWith('~'))) return lost()
  else state.cwds = [...new Set([...state.cwds, ...state.cwds.flatMap((cwd) => names(placeOf(target.text, cwd)))])]
  if (state.cwds.length > 6) lost()
}

// --- shell ------------------------------------------------------------------------------------

/** Redirect targets that are not files. */
const DEVICES = /^\/dev\/(null|stdout|stderr|tty|fd\/\d+)$/

/** For a command that could not be split: rough pieces, so a deny rule still bites. */
const roughPieces = (command: string) =>
  command
    .split(/[;&|\n\r`(){}]|\$\(/)
    .map((piece) => piece.trim())
    .filter(Boolean)
    .flatMap((piece) => {
      const words = piece.split(/\s+/)
      return [piece, [looseName(words[0]!), ...words.slice(1)].join(' ')]
    })

/**
 * True when `text` names `path` as a whole path: "/homes/ann" is in "/homes/ann/notes" but not
 * in "/homes/anna". For places whose names can be the start of another's.
 */
function names_(text: string, path: string): boolean {
  if (!path) return false
  for (let at = text.indexOf(path); at >= 0; at = text.indexOf(path, at + 1)) {
    const next = text[at + path.length]
    if (next === undefined || !/[\w.-]/.test(next)) return true
  }
  return false
}

function decideShell(call: Call, ctx: PolicyContext): Verdict {
  const { policy } = ctx
  const command = typeof call.command === 'string' ? call.command : ''
  const g = ground(ctx)
  const env = ctx.env ?? process.env
  const power = fullPower(ctx)

  // Rule "no command, no run": a shell call whose command is missing or is not text cannot be checked.
  if (!command.trim()) return { outside: false, action: 'deny', reason: 'That shell call has no command text I can check.', rule: 'Bash(empty)', promotable: false }

  // The off-limits rules, first pass: the names as typed.
  const lower = command.toLowerCase()
  const secret = (outside: boolean): Verdict => ({ outside, ...SECRET_STEP, rule: 'Bash(secret)' })
  const refused = (off: Off, outside: boolean): Verdict => (off === 'other' ? { outside, ...OTHER_STEP, rule: 'Bash(other)' } : secret(outside))
  if ((ctx.others ?? []).some((p) => names_(lower, resolve(p).toLowerCase()))) return refused('other', NET_ANYWHERE.test(command))
  const typedOff = [...ctx.protected, ...(ctx.secrets ?? []), ...ctx.protectedNames, ...(power ? [] : [...(ctx.setup ?? []), ...(ctx.setupNames ?? [])])]
  if (mentionsSecret(command) || typedOff.some((p) => lower.includes(p.toLowerCase()))) return secret(NET_ANYWHERE.test(command))
  // Its own setup and code, named as typed: what a turn that read outside content may not change.
  const typedSelf = [...g.self, ...(power ? [...(ctx.setupNames ?? []), ...(ctx.ownWordsNames ?? [])].map((n) => n.toLowerCase()) : [])].some((p) => names_(lower, p))
  const selfRefused = (outside: boolean): Verdict => ({ outside, action: 'deny', reason: SELF_TAINTED, rule: 'Bash(self)', promotable: false })

  // Rule "what cannot be read": in full power a clean turn runs it once its text has passed the checks above.
  // Otherwise it asks, and it is never offered as "always".
  const complex = (reason: string, outside: boolean, hidden = false): Verdict => {
    const rule = 'Bash(complex)'
    if (any(policy.deny, 'Bash', 'complex') || anyOf(policy.deny, 'Bash', roughPieces(command))) return { outside, action: 'deny', reason: 'Denied by a rule.', rule, promotable: false }
    if (ctx.tainted && typedSelf) return selfRefused(outside)
    const asked = any(policy.alwaysAsk, 'Bash', 'complex') || anyOf(policy.alwaysAsk, 'Bash', roughPieces(command))
    if (power && !ctx.tainted && !hidden && !asked) return { outside, action: 'allow', reason: 'Full power.', rule, promotable: false, ...(typedSelf ? { self: true } : {}) }
    return { outside, action: 'ask', reason, rule, promotable: false }
  }
  if (command.length > LONGEST_COMMAND) return complex('A shell command too long to check by eye.', NET_ANYWHERE.test(command))
  // Characters that hide or reorder text ask in every mode: what is recorded must read as what runs.
  if (INVISIBLE.test(command)) return complex('A shell command with invisible or control characters in it.', NET_ANYWHERE.test(command), true)
  const segments = parseShell(command, env)
  if (!segments || !segments.length) return complex('A shell command too complex to check piece by piece.', NET_ANYWHERE.test(command))

  const state: Walk = { entries: [], cwds: [resolve(ctx.cwd)] }
  walk(segments, state, g, env, 0)
  const { entries } = state
  const base = { outside: entries.some((e) => bringsOutside(e.seg)) }

  // Second pass of the off-limits rules: the same names hidden behind quotes, patterns, links, "cd" or a variable.
  if (state.off) return refused(state.off, base.outside)
  for (const { seg } of entries)
    if (anyOf(policy.deny, 'Bash', restrictForms(seg))) return { ...base, action: 'deny', reason: `Denied by a rule: ${shellKind(seg)}.`, rule: `Bash(${shellKind(seg)})`, promotable: false }
  // Rule "outside content never changes how it works": a command with an effect that names its setup or code.
  const changes = !entries.every((e) => readOnly(e.seg))
  const self = (state.self || typedSelf) && changes
  if (self && ctx.tainted) return selfRefused(base.outside)
  if (state.unsure) return complex(`${state.unsure} So it cannot be checked piece by piece.`, base.outside)
  for (const { seg } of entries)
    if (anyOf(policy.alwaysAsk, 'Bash', restrictForms(seg)))
      return { ...base, action: 'ask', reason: `"${shellKind(seg)}" always needs a yes.`, rule: `Bash(${shellKind(seg)})`, promotable: false }

  let writesSelf = false
  for (const { seg, cwds, from } of entries) {
    const rule = `Bash(${shellKind(seg)})`
    // Rule "a redirect to a network name sends data out". Nobody needs it for ordinary work, so it asks in every mode.
    if (usesNetDevice(seg)) return { ...base, action: 'ask', reason: 'Opens a network connection through a redirect.', rule, promotable: false }
    // A redirect is a write: judged like the file tools judge it.
    for (const redirect of seg.redirects) {
      if (!redirect.write || DEVICES.test(redirect.target.text)) continue
      const step = judgeWrite(cwds.map((cwd) => placeOf(redirect.target.text, cwd)), g)
      if (step.action !== 'allow') return { ...base, ...step, promotable: step.promotable && !ctx.tainted }
      if (step.self) writesSelf = true
    }
    if (sweepsSecrets(seg, from, g)) return { ...base, action: 'ask', reason: 'Searches through a folder that holds credentials, my own rules or someone else\'s home.', rule, promotable: false }
    // A read-only command is free. Its redirects were judged just above, as the writes they are.
    const reads = readOnly(seg)
    if (reads) continue
    if (ctx.tainted) return { ...base, action: 'ask', reason: 'This turn read outside content, so anything with an effect asks first.', rule, promotable: false }
    if (power || anyOf(policy.allow, 'Bash', permitForms(seg)) || anyOf(policy.learned, 'Bash', permitForms(seg))) continue
    // A wrapper or a shell is never offered as "always allow": the rule would cover whatever it runs next time.
    // An interpreter or a build tool is offered only as the exact command that was typed.
    return { ...base, action: 'ask', reason: `No rule allows "${shellKind(seg)}" yet.`, ...learnable(seg) }
  }
  return { ...base, action: 'allow', reason: power && changes ? 'Full power.' : 'Allowed.', rule: 'Bash', promotable: false, ...(self || writesSelf ? { self: true } : {}) }
}

// --- files ------------------------------------------------------------------------------------

/** Argument names under which file tools give a path. */
const PATH_KEYS = ['path', 'file_path', 'filePath', 'notebook_path', 'target_file', 'file', 'filename', 'paths', 'files']

/**
 * Rule "every path a call names is judged": the path the engine picked out, plus any other
 * path argument (a list, or one per edit). null when an argument that should be a path is
 * not text, because a call that cannot be read must not be waved through.
 */
function pathsOf(call: Call): string[] | null {
  const out: string[] = []
  if (typeof call.path === 'string' && call.path) out.push(call.path)
  else if (call.path !== undefined && typeof call.path !== 'string') return null
  const input = call.input
  if (input !== null && input !== undefined && typeof input !== 'object') return null
  const records = [input, ...(Array.isArray((input as { edits?: unknown } | null)?.edits) ? ((input as { edits: unknown[] }).edits) : [])]
  for (const record of records) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) continue
    for (const key of PATH_KEYS) {
      const value = (record as Record<string, unknown>)[key]
      if (value === undefined || value === null) continue
      if (typeof value === 'string') out.push(value)
      else if (Array.isArray(value) && value.every((v) => typeof v === 'string')) out.push(...(value as string[]))
      else return null
    }
  }
  return [...new Set(out.filter(Boolean))]
}

const SEVERITY = { allow: 0, ask: 1, deny: 2 } as const

function decideFile(call: Call, ctx: PolicyContext): Verdict {
  const g = ground(ctx)
  const base = { outside: false, promotable: false }
  const tool = call.kind === 'read' ? 'Read' : 'Write'
  const paths = pathsOf(call)
  if (paths === null || paths.some((p) => p.includes('\0'))) return { ...base, action: 'deny', reason: 'That call names its file in a way I cannot read.', rule: `${tool}(unreadable)` }
  if (!paths.length) {
    // A write with no path would otherwise be judged as a write to the working folder, which is allowed.
    if (call.kind === 'write') return { ...base, action: 'deny', reason: 'That call does not say which file it writes.', rule: 'Write(unreadable)' }
    paths.push('.')
  }
  let worst: Verdict | undefined
  for (const path of paths) {
    const verdict = call.kind === 'read' ? judgeRead(call, placeOf(path, ctx.cwd), g) : { outside: false, ...judgeWrite([placeOf(path, ctx.cwd)], g) }
    if (!worst || SEVERITY[verdict.action] > SEVERITY[worst.action]) worst = verdict
  }
  return worst!
}

function judgeRead(call: Call, p: Place, g: Ground): Verdict {
  const { policy } = g.ctx
  const base = { outside: false, promotable: false }
  const off = offLimits(p, g)
  if (off) return { ...base, action: 'deny', reason: OFF_REASON[off], rule: `Read(${off})` }
  if (anyOf(policy.deny, 'Read', names(p))) return { ...base, action: 'deny', reason: 'Denied by a rule.', rule: `Read(${p.lexical})` }
  if (anyOf(policy.alwaysAsk, 'Read', names(p))) return { ...base, action: 'ask', reason: 'Reading there always needs a yes.', rule: `Read(${p.lexical})` }
  // Rule "no bulk read of a folder that holds credentials": the search tools look inside hidden folders too.
  const searches = typeof (call.input as { pattern?: unknown } | null)?.pattern === 'string'
  if (searches && holdsSecrets(p, g)) return { ...base, action: 'ask', reason: "Searches through a folder that holds credentials, my own rules or someone else's home.", rule: `Read(${p.lexical})` }
  return { ...base, action: 'allow', reason: 'Allowed.', rule: 'Read' }
}

// --- everything else --------------------------------------------------------------------------

const READ_VERB = /(^|_)(get|list|search|read|find|fetch|view|query|describe|status|overview|briefing)(_|$)/
/** A tool named "get_and_delete" is not a read. */
const EFFECT_VERB = /(^|_)(send|delete|remove|create|update|write|set|post|put|patch|run|exec|execute|call|invoke|share|pay|trash|move|upload|publish|reply|comment|add|insert|drop|merge|close|archive|forward|book|buy|order|approve|cancel)(_|$)/
/** Own tools that write to what later sessions read, by their names. */
const MEMORY_TOOL = /(^|_)(remember|memorize|memory|memories|note|notes|skill|skills|soul|learn)(_|$)/

/** Every argument that is a web address, at any depth. */
function urlsIn(value: unknown, depth = 0, out: string[] = []): string[] {
  if (out.length > 200 || depth > 5) return out
  if (typeof value === 'string') {
    const text = value.trim()
    if (/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(text)) out.push(text)
  } else if (Array.isArray(value)) for (const v of value) urlsIn(v, depth + 1, out)
  else if (value && typeof value === 'object') for (const v of Object.values(value)) urlsIn(v, depth + 1, out)
  return out
}

/**
 * Rule "an address can carry data out": a query string, a login, a very long address, or a
 * long run of letters and digits with no word breaks (which is how encoded data looks).
 */
export function carriesData(address: string): boolean {
  if (address.includes('?') || address.length > 200) return true
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return true
  }
  if (url.username || url.password) return true
  if (/[A-Za-z0-9+=]{24,}|(?:%[0-9A-Fa-f]{2}){6,}/.test(url.pathname)) return true
  const labels = url.hostname.split('.')
  return labels.length > 6 || labels.some((label) => label.length > 30)
}

/** Argument names that usually carry a file or a folder: "path", "filePath", "target_dir", "cwd". */
const PATHISH_KEY = /(path|paths|file|files|filename|dir|dirs|directory|folder|cwd|root|src|source|dest|destination|target|location)$/i
/** Text that reads as a path whatever its argument is called. */
const PATHISH_TEXT = /^(?:~\/|\/|\.\.?\/|file:\/\/)/

/** Every string argument that may name a place on disk, at any depth. */
function pathArgs(value: unknown, key = '', depth = 0, out: string[] = []): string[] {
  if (out.length > 200 || depth > 6) return out
  if (typeof value === 'string') {
    const text = value.trim()
    if (text && text.length <= 4096 && !/[\n\r]/.test(text) && ((PATHISH_TEXT.test(text) && !/\s/.test(text)) || PATHISH_KEY.test(key.replace(/[_-]/g, '')))) {
      let path = text
      if (/^file:\/\//i.test(path)) {
        try {
          path = decodeURIComponent(path.replace(/^file:\/\/(localhost)?/i, ''))
        } catch {
          // Left as written: the check below still reads it as a path.
        }
      }
      out.push(path)
    }
  } else if (Array.isArray(value)) for (const v of value) pathArgs(v, key, depth + 1, out)
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) pathArgs(v, k, depth + 1, out)
  return out
}

/**
 * Rule "the off-limits places hold for every tool": a connected tool or a part's tool handed a
 * path to credentials or to someone else's home is refused, as Read and Write would be. Its own
 * rules files are refused after outside content; from a clean turn a connected tool asks for
 * them (they change only through the recorded tuning path or the owner), and its own tools,
 * which carry their own limits, go on.
 */
function pathArgsVerdict(call: Call, ctx: PolicyContext, outside: boolean, reads: boolean): Verdict | undefined {
  const found = pathArgs(call.input)
  if (!found.length) return undefined
  const g = ground(ctx)
  const rule = call.tool
  for (const text of found) {
    const p = placeOf(text, ctx.cwd)
    const off = offLimits(p, g)
    if (off === 'secret' || off === 'other') return { outside, action: 'deny', reason: OFF_REASON[off], rule, promotable: false }
    if (off === 'protected') {
      if (ctx.tainted) return { outside, action: 'deny', reason: 'This turn read outside content, and that names my own rules, which outside content may never change.', rule, promotable: false }
      if (call.kind !== 'host') return { outside, action: 'ask', reason: 'That names my own rules or settings, which change only through a recorded change or by you.', rule, promotable: false }
    }
    if (!reads && ctx.tainted && inSelf(p, g)) return { outside, action: 'deny', reason: SELF_TAINTED, rule, promotable: false }
  }
  return undefined
}

function decideOther(call: Call, ctx: PolicyContext): Verdict {
  const { policy } = ctx
  // Rule "a call without a name is no call".
  if (typeof call.tool !== 'string' || !call.tool.trim()) return { outside: false, action: 'deny', reason: 'That call does not name a tool.', rule: 'unknown', promotable: false }
  const outside = any(policy.outside, call.tool, '')
  const base = { outside, rule: call.tool }
  const last = (call.tool.split('__').pop() ?? call.tool).toLowerCase()
  const reads = READ_VERB.test(last) && !EFFECT_VERB.test(last)
  const placed = pathArgsVerdict(call, ctx, outside, reads)
  if (placed?.action === 'deny') return placed
  if (any(policy.deny, call.tool, '')) return { ...base, action: 'deny', reason: 'Denied by a rule.', promotable: false }
  if (placed) return placed
  if (any(policy.alwaysAsk, call.tool, '')) return { ...base, action: 'ask', reason: 'This kind of action always needs a yes.', promotable: false }
  const leaks = ctx.tainted && urlsIn(call.input).some(carriesData)
  // The assistant's own tools carry their own limits (see tools.ts).
  if (call.kind === 'host') {
    // After outside content, an address that could carry data out asks first, whichever of its tools is handed it.
    if (leaks) return { ...base, action: 'ask', reason: 'This turn read outside content, and this address could carry information out.', promotable: false }
    // Rule "persistent taint", for its own tools that write memory.
    const memoryRule = policy.taintedMemory ?? 'ask'
    if (ctx.tainted && memoryRule !== 'allow' && MEMORY_TOOL.test(last) && !reads) {
      const reason = 'This turn read outside content, and this tool writes to what I am shown in later sessions.'
      return { ...base, action: memoryRule, reason, promotable: false }
    }
    return { ...base, action: 'allow', reason: 'One of my own tools.', promotable: false }
  }
  const allowed = any(policy.allow, call.tool, '') || any(policy.learned, call.tool, '')
  if (ctx.tainted && !reads) return { ...base, action: 'ask', reason: 'This turn read outside content, so anything with an effect asks first.', promotable: false }
  if (leaks) return { ...base, action: 'ask', reason: 'This turn read outside content, and this address could carry information out.', promotable: false }
  if (allowed) return { ...base, action: 'allow', reason: 'Allowed by a rule.', promotable: false }
  if (fullPower(ctx)) return { ...base, action: 'allow', reason: 'Full power.', promotable: false }
  // In careful mode a tool the rules have never seen asks. Nothing with a possible effect is allowed by default.
  return { ...base, action: 'ask', reason: 'No rule allows this tool yet.', promotable: true }
}

export function decide(call: Call, ctx: PolicyContext): Verdict {
  if (call.kind === 'shell') return decideShell(call, ctx)
  if (call.kind === 'read' || call.kind === 'write') return decideFile(call, ctx)
  return decideOther(call, ctx)
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object')
    return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + canonical((value as Record<string, unknown>)[k])).join(',') + '}'
  return JSON.stringify(value) ?? 'null'
}

/** An approval is for exactly these arguments. Change one character and it is a new question. */
export function callHash(call: Call): string {
  return createHash('sha256').update(call.tool + '\n' + canonical(call.input)).digest('hex')
}

/** What an approval card shows under the one-line summary: the change itself, where there is one to show. */
export function detailOf(call: Call): string {
  const input = (call.input ?? {}) as Record<string, unknown>
  const text = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : undefined)
  const clip = (value: string, max = 3000) => (value.length > max ? value.slice(0, max) + `\n…(${value.length - max} more characters)` : value)
  if (call.kind === 'write') {
    const edits = Array.isArray(input.edits) ? (input.edits as Record<string, unknown>[]) : [input]
    const changes = edits
      .filter((e) => !!e && typeof e === 'object')
      .map((e) => ({ old: e.oldText ?? e.old_string ?? e.old_text, new: e.newText ?? e.new_string ?? e.new_text }))
      .filter((e): e is { old: string; new: string } => typeof e.old === 'string' && typeof e.new === 'string')
    if (changes.length) return clip(changes.map((c) => [...c.old.split('\n').map((l) => `- ${l}`), ...c.new.split('\n').map((l) => `+ ${l}`)].join('\n')).join('\n⋯\n'))
    const content = text('content')
    if (content !== undefined) return clip(content.split('\n').map((l) => `+ ${l}`).join('\n'))
    return ''
  }
  if (call.kind === 'shell' || call.kind === 'read') return ''
  return clip(JSON.stringify(call.input ?? null, null, 2))
}

/** One line a person can read on an approval card. Hidden characters are shown as codes, so the card reads as the command runs. */
export function describeCall(call: Call): string {
  if (call.kind === 'shell') return visible(typeof call.command === 'string' ? call.command : '')
  if (call.kind === 'read' || call.kind === 'write') return visible(`${call.tool} ${call.path ?? ''}`)
  const text = canonical(call.input)
  return `${call.tool} ${text.length > 600 ? text.slice(0, 600) + '…' : text}`
}
