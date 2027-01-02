// Small text helpers the source kinds share: hashing, JSON paths, turning HTML into what a
// person would read, and saying what changed between two versions of a text.
// Nothing here knows about sources or the assistant, so it can be used anywhere.

import { createHash } from 'node:crypto'

export const sha = (text: string) => createHash('sha256').update(text).digest('hex')

/** JSON with the keys of every object in order, so the same data always gives the same text. */
export function stable(value: unknown, indent?: number): string {
  const sorted = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sorted)
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])]))
    return v
  }
  return JSON.stringify(sorted(value), null, indent) ?? ''
}

/**
 * A value inside JSON by a path such as "data.items[0].name". "$" or an empty path is the
 * whole value, and a negative index counts from the end. A key that itself contains a dot
 * cannot be named.
 */
export function pathGet(value: unknown, path: string | undefined): unknown {
  if (!path || path === '$' || path === '.') return value
  let at: unknown = value
  for (const part of path.replace(/^\$\.?/, '').match(/[^.[\]]+/g) ?? []) {
    if (at === null || typeof at !== 'object') return undefined
    if (Array.isArray(at)) at = /^-?\d+$/.test(part) ? at[+part < 0 ? at.length + +part : +part] : undefined
    else at = (at as Record<string, unknown>)[part]
  }
  return at
}

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  copy: '©', reg: '®', trade: '™', laquo: '«', raquo: '»', euro: '€', pound: '£', middot: '·', bull: '•', deg: '°',
}

/** "&amp;", "&#8217;" and "&#x2019;" as the characters they stand for. An entity it does not know is left as written. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z][\da-z]*);/gi, (all, body: string) => {
    if (body[0] !== '#') return NAMED[body] ?? NAMED[body.toLowerCase()] ?? all
    const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all
  })
}

/** What a person would read on an HTML page: no scripts, styles or tags, one block per line. */
export function htmlToText(html: string): string {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(?:br|hr|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/article|\/blockquote|\/title)\b[^>]*>/gi, '\n')
    // Tags inside a sentence go without a trace, so "<b>out</b>." reads "out." Any other tag separates words.
    .replace(/<\/?(?:a|abbr|b|code|em|font|i|mark|s|small|span|strong|sub|sup|u)\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, ' ')
  return decodeEntities(text)
    .split('\n')
    .map((line) => line.replace(/[ \t\r\f\v ]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

export const looksLikeHtml = (body: string, contentType = '') => /html/i.test(contentType) || /^\s*(<!doctype html|<html[\s>])/i.test(body)

/** The start of a text, cut at a line or word end where one is near. */
export function excerpt(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const at = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf(' '))
  return `${at > max * 0.7 ? cut.slice(0, at) : cut}\n(cut: ${text.length - max} more characters)`
}

/**
 * What differs between two versions of a text, by whole lines: the lines only the new one
 * has and the lines only the old one had. It ignores order, which keeps it small and is
 * enough for a model to see what a page or an output now says that it did not say before.
 */
export function describeChange(before: string, after: string, maxLines = 40): string {
  const was = before.split('\n')
  const is = after.split('\n')
  const inWas = new Set(was)
  const inIs = new Set(is)
  const added = is.filter((line) => line.trim() && !inWas.has(line))
  const removed = was.filter((line) => line.trim() && !inIs.has(line))
  if (!added.length && !removed.length) return 'Only the order or the spacing of the content changed.'
  const block = (label: string, lines: string[], mark: string) =>
    lines.length ? `${label}:\n${lines.slice(0, maxLines).map((line) => `${mark} ${line.length > 400 ? line.slice(0, 400) + '…' : line}`).join('\n')}${lines.length > maxLines ? `\n(and ${lines.length - maxLines} more lines)` : ''}` : ''
  return [block('Added', added, '+'), block('Removed', removed, '-')].filter(Boolean).join('\n\n')
}

/** A file glob as a pattern: "*" and "?" stay inside one folder, "**" crosses folders, "{a,b}" is either. */
export function globToRegExp(glob: string): RegExp {
  const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  let out = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!
    if (c === '*' && glob[i + 1] === '*') {
      i++
      if (glob[i + 1] === '/') {
        i++
        out += '(?:.*/)?'
      } else out += '.*'
    } else if (c === '*') out += '[^/]*'
    else if (c === '?') out += '[^/]'
    else if (c === '{' && glob.indexOf('}', i) > i) {
      const end = glob.indexOf('}', i)
      out += `(?:${glob.slice(i + 1, end).split(',').map(literal).join('|')})`
      i = end
    } else out += literal(c)
  }
  return new RegExp(`^${out}$`)
}
