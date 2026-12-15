// The wall. Every tool call any engine wants to make is turned into a Call and judged here,
// in code, before it runs. Prompts cannot change the answer; policy.json can.
//
// Three answers: allow, ask (the owner decides, on a card), deny.

import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, isAbsolute, resolve, sep } from 'node:path'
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
}

export type PolicyContext = {
  policy: Policy
  /** Folders it may write in freely: its workspace and its memory. */
  roots: string[]
  /** Files and folders it may never touch: its own rules, keys and database. */
  protected: string[]
  /** Distinctive names of those, so a relative mention in a shell command is caught too. */
  protectedNames: string[]
  cwd: string
  /** This turn has read outside content. */
  tainted: boolean
}

/** Names that suggest credentials. A path or command that mentions one is refused. */
export const SECRET_MARKS = ['.ssh/', '.aws/', '.gnupg/', '.netrc', '.env', 'auth.json', 'id_rsa', 'id_ed25519', '.pem', 'credentials.json', '.kube/config', 'Keychains/']

const glob = (pattern: string) => new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 's')

/** "Tool(arg)" or "Tool". The argument is a glob; without a star it also matches as a leading phrase. */
function ruleMatches(rule: string, tool: string, arg: string): boolean {
  const m = /^([^()]+)(?:\((.*)\))?$/s.exec(rule.trim())
  if (!m) return false
  if (!glob(m[1]!).test(tool)) return false
  if (m[2] === undefined) return true
  if (m[2].includes('*')) return glob(m[2]).test(arg)
  return arg === m[2] || arg.startsWith(m[2] + ' ')
}
const any = (rules: string[], tool: string, arg: string) => rules.some((r) => ruleMatches(r, tool, arg))

const mentionsSecret = (text: string) => SECRET_MARKS.some((mark) => text.includes(mark))

function inside(path: string, dirs: string[]) {
  return dirs.some((dir) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep))
}

function absolute(path: string, cwd: string) {
  const expanded = path === '~' ? homedir() : path.startsWith('~/') ? resolve(homedir(), path.slice(2)) : path
  return isAbsolute(expanded) ? resolve(expanded) : resolve(cwd, expanded)
}

// --- shell ------------------------------------------------------------------------------------

export type Segment = { text: string; words: string[]; writes: string[]; assigns: boolean }

/**
 * Split a command line into simple commands. Returns null for anything this small parser
 * can't be sure about (substitution, subshells, heredocs, background jobs): those always ask.
 */
export function parseShell(command: string): Segment[] | null {
  if (/[\n\r`]/.test(command) || command.includes('$(') || command.includes('<<')) return null
  const segments: Segment[] = []
  let words: string[] = []
  let word = ''
  let has = false
  let quote: '"' | "'" | null = null
  let start = 0
  const pushWord = () => {
    if (has) words.push(word)
    word = ''
    has = false
  }
  const pushSegment = (end: number) => {
    pushWord()
    if (words.length) segments.push(toSegment(command.slice(start, end).trim(), words))
    words = []
    start = end
  }
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!
    if (quote) {
      if (c === quote) quote = null
      else if (c === '\\' && quote === '"' && i + 1 < command.length) word += command[++i]
      else word += c
      continue
    }
    if (c === '"' || c === "'") {
      quote = c
      has = true
    } else if (c === '\\' && i + 1 < command.length) {
      word += command[++i]
      has = true
    } else if (c === ' ' || c === '\t') pushWord()
    else if (c === '(' || c === ')' || c === '{' || c === '}') return null
    else if (c === ';') {
      pushSegment(i)
      start = i + 1
    } else if (c === '|' || c === '&') {
      const double = command[i + 1] === c
      if (c === '&' && !double) {
        // "2>&1" and "&>file" are redirects; a lone "&" is a background job.
        if (command[i - 1] === '>' || command[i + 1] === '>') {
          word += c
          has = true
          continue
        }
        return null
      }
      pushSegment(i)
      if (double) i++
      start = i + 1
    } else {
      word += c
      has = true
    }
  }
  if (quote) return null
  pushSegment(command.length)
  return segments
}

function toSegment(text: string, raw: string[]): Segment {
  const words: string[] = []
  const writes: string[] = []
  let assigns = false
  for (let i = 0; i < raw.length; i++) {
    const w = raw[i]!
    const redirect = /^(?:\d*|&)>>?(.*)$/.exec(w)
    if (redirect) {
      const target = redirect[1] || raw[++i] || ''
      if (target && !target.startsWith('&')) writes.push(target)
      continue
    }
    if (w.startsWith('<')) {
      if (w === '<') i++
      continue
    }
    if (!words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) {
      assigns = true
      continue
    }
    words.push(w)
  }
  return { text, words, writes, assigns }
}

const MULTI = new Set(['git', 'gh', 'npm', 'pnpm', 'yarn', 'cargo', 'docker', 'kubectl', 'pip', 'pip3', 'brew', 'apt', 'apt-get', 'uv', 'go', 'make', 'systemctl'])

/** The short name of a command: "git push", "mkdir", "python3". */
export function shellKind(seg: Segment): string {
  const [a, b] = seg.words
  if (!a) return 'empty'
  const name = a.split('/').pop()!
  return MULTI.has(name) && b && !b.startsWith('-') ? `${name} ${b}` : name
}

const READ_ONLY = new Set([
  'ls', 'pwd', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'echo', 'printf', 'date', 'which', 'whoami', 'uname', 'stat', 'file', 'du', 'df',
  'tree', 'sort', 'uniq', 'cut', 'tr', 'jq', 'diff', 'basename', 'dirname', 'realpath', 'test', '[', 'true', 'false', 'cd', 'sleep', 'cal', 'nl', 'column',
  'git status', 'git log', 'git diff', 'git show', 'git rev-parse', 'git ls-files', 'git blame', 'git remote', 'git describe',
])
const GH_READ = /^gh (pr|issue|run|repo|release|workflow) (view|list|status|diff|checks)\b/

function readOnly(seg: Segment): boolean {
  if (seg.assigns || !seg.words.length) return false
  const kind = shellKind(seg)
  const text = seg.words.join(' ')
  if (kind === 'find') return !seg.words.some((w) => ['-exec', '-execdir', '-delete', '-ok', '-okdir', '-fprint', '-fls'].includes(w))
  if (kind === 'sed') return !seg.words.some((w) => w === '-i' || w.startsWith('-i') || w === '--in-place')
  if (kind === 'git branch') return seg.words.length === 2 || seg.words.slice(2).every((w) => ['-a', '-v', '-vv', '--list', '-r'].includes(w))
  if (kind === 'git remote') return seg.words.length === 2 || seg.words[2] === '-v'
  if (kind.startsWith('gh ')) return GH_READ.test(text)
  return READ_ONLY.has(kind)
}

/** Commands whose output comes from the network. */
const NETWORK = /(^|[\s;|&])(curl|wget|gh|http|httpie|lynx|w3m|nc|ncat|telnet|ftp)(\s|$)/

function decideShell(call: Call, ctx: PolicyContext): Verdict {
  const { policy } = ctx
  const command = call.command ?? ''
  const base = { outside: NETWORK.test(command) }
  if (mentionsSecret(command) || [...ctx.protected, ...ctx.protectedNames].some((p) => command.includes(p)))
    return { ...base, action: 'deny', reason: 'That touches credentials or my own rules, which are off limits.', rule: 'Bash(secret)', promotable: false }
  const segments = parseShell(command)
  if (!segments || !segments.length) {
    const rule = 'Bash(complex)'
    if (any(policy.deny, 'Bash', 'complex')) return { ...base, action: 'deny', reason: 'Complex shell commands are denied.', rule, promotable: false }
    const ask = any(policy.alwaysAsk, 'Bash', 'complex') || policy.mode === 'careful' || ctx.tainted
    return { ...base, action: ask ? 'ask' : 'allow', reason: 'A shell command too complex to check piece by piece.', rule, promotable: false }
  }
  for (const seg of segments)
    if (any(policy.deny, 'Bash', seg.text)) return { ...base, action: 'deny', reason: `Denied by a rule: ${shellKind(seg)}.`, rule: `Bash(${shellKind(seg)})`, promotable: false }
  for (const seg of segments)
    if (any(policy.alwaysAsk, 'Bash', seg.text))
      return { ...base, action: 'ask', reason: `"${shellKind(seg)}" always needs a yes.`, rule: `Bash(${shellKind(seg)})`, promotable: false }
  for (const seg of segments) {
    // A redirect is a write: fine inside its own folders, a question anywhere else.
    for (const target of seg.writes) {
      const path = absolute(target, ctx.cwd)
      if (target === '/dev/null') continue
      const moved = segments.some((s) => s.words[0] === 'cd')
      if (moved || !inside(path, ctx.roots))
        return { ...base, action: 'ask', reason: `Writes to ${target}, outside my own folders.`, rule: `Write(${dirname(path)}/*)`, promotable: !ctx.tainted && !moved }
    }
    if (readOnly(seg) && !seg.writes.length) continue
    const rule = `Bash(${shellKind(seg)})`
    if (ctx.tainted) return { ...base, action: 'ask', reason: 'This turn read outside content, so anything with an effect asks first.', rule, promotable: false }
    if (readOnly(seg)) continue
    if (any(policy.allow, 'Bash', seg.text) || any(policy.learned, 'Bash', seg.text) || policy.mode === 'trusted') continue
    return { ...base, action: 'ask', reason: `No rule allows "${shellKind(seg)}" yet.`, rule, promotable: true }
  }
  return { ...base, action: 'allow', reason: 'Allowed.', rule: 'Bash', promotable: false }
}

// --- files ------------------------------------------------------------------------------------

function decideFile(call: Call, ctx: PolicyContext): Verdict {
  const path = absolute(call.path ?? '', ctx.cwd)
  const base = { outside: false, promotable: false }
  const tool = call.kind === 'read' ? 'Read' : 'Write'
  if (mentionsSecret(path) || mentionsSecret(path + '/')) return { ...base, action: 'deny', reason: 'That path looks like credentials.', rule: `${tool}(secret)` }
  if (inside(path, ctx.protected)) return { ...base, action: 'deny', reason: 'My own rules, keys and database are off limits to me.', rule: `${tool}(protected)` }
  if (any(ctx.policy.deny, tool, path)) return { ...base, action: 'deny', reason: 'Denied by a rule.', rule: `${tool}(${path})` }
  if (call.kind === 'read') return { ...base, action: 'allow', reason: 'Allowed.', rule: 'Read' }
  const rule = `Write(${dirname(path)}/*)`
  if (any(ctx.policy.alwaysAsk, 'Write', path)) return { ...base, action: 'ask', reason: 'Writing there always needs a yes.', rule }
  if (inside(path, ctx.roots)) return { ...base, action: 'allow', reason: 'Inside my own folders.', rule }
  if (ctx.tainted) return { ...base, action: 'ask', reason: 'This turn read outside content, so writes outside my folders ask first.', rule }
  if (any(ctx.policy.allow, 'Write', path) || any(ctx.policy.learned, 'Write', path) || ctx.policy.mode === 'trusted') return { ...base, action: 'allow', reason: 'Allowed by a rule.', rule }
  return { ...base, action: 'ask', reason: `Writes ${path}, outside my own folders.`, rule, promotable: true }
}

// --- everything else --------------------------------------------------------------------------

const READ_VERB = /(^|_)(get|list|search|read|find|fetch|view|query|describe|status|overview|briefing)(_|$)/

function decideOther(call: Call, ctx: PolicyContext): Verdict {
  const { policy } = ctx
  const outside = any(policy.outside, call.tool, '')
  const base = { outside, rule: call.tool }
  if (any(policy.deny, call.tool, '')) return { ...base, action: 'deny', reason: 'Denied by a rule.', promotable: false }
  if (any(policy.alwaysAsk, call.tool, '')) return { ...base, action: 'ask', reason: 'This kind of action always needs a yes.', promotable: false }
  // The assistant's own tools carry their own limits (see tools.ts).
  if (call.kind === 'host') {
    // The one way its own tools reach the network. After outside content, an address that could carry data out asks first.
    const url = (call.input as { url?: unknown } | null)?.url
    if (ctx.tainted && outside && typeof url === 'string' && (url.includes('?') || url.length > 200))
      return { ...base, action: 'ask', reason: 'This turn read outside content, and this address could carry information out.', promotable: false }
    return { ...base, action: 'allow', reason: 'One of my own tools.', promotable: false }
  }
  const allowed = any(policy.allow, call.tool, '') || any(policy.learned, call.tool, '')
  const reads = READ_VERB.test(call.tool.split('__').pop() ?? call.tool)
  if (ctx.tainted && !reads) return { ...base, action: 'ask', reason: 'This turn read outside content, so anything with an effect asks first.', promotable: false }
  if (allowed) return { ...base, action: 'allow', reason: 'Allowed by a rule.', promotable: false }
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

/** One line a person can read on an approval card. */
export function describeCall(call: Call): string {
  if (call.kind === 'shell') return call.command ?? ''
  if (call.kind === 'read' || call.kind === 'write') return `${call.tool} ${call.path ?? ''}`
  const text = canonical(call.input)
  return `${call.tool} ${text.length > 600 ? text.slice(0, 600) + '…' : text}`
}
