// A small, forgiving reader for RSS 2.0, RSS 1.0 and Atom feeds. It does not check that the
// XML is well formed: it looks for the entries and takes what it can from each, because real
// feeds are often slightly broken and one bad entry should not cost the rest.
// To read another field, add its element name to the list where that field is taken.

import { decodeEntities, htmlToText, sha } from './text.ts'

export type FeedEntry = { id: string; title: string; text: string; url?: string; at?: number }
export type Feed = { title: string; entries: FeedEntry[] }

/** A name without a prefix also matches the Atom elements some RSS feeds mix in ("atom:link"). */
const tagOf = (name: string) => (name.includes(':') ? name : `(?:atom:|a10:)?${name}`)

/** The first element with one of these names, tried in order: its attributes and what is inside it. */
function element(xml: string, names: string[]): { attrs: string; inner: string } | undefined {
  for (const name of names) {
    const tag = tagOf(name)
    const m = new RegExp(`<${tag}(?=[\\s/>])([^>]*?)(?:/>|>([\\s\\S]*?)</${tag}\\s*>)`, 'i').exec(xml)
    if (m) return { attrs: m[1] ?? '', inner: m[2] ?? '' }
  }
  return undefined
}

function attribute(attrs: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs)
  return m ? decodeEntities(m[1] ?? m[2] ?? '').trim() : undefined
}

/** Tags gone, entities decoded, spacing tidied. Plain text passes through almost untouched. */
const readable = (text: string) => (/<[a-z!/][^>]*>|&(?:#\d+|#x[\da-f]+|[a-z]\w*);/i.test(text) ? htmlToText(text) : text.replace(/[ \t\r]+/g, ' ').trim())

export function parseFeed(xml: string): Feed {
  // CDATA is taken out first and put back as it was, so markup inside it (even "</item>")
  // is never mistaken for the feed's own structure.
  const cdata: string[] = []
  const body = xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_all, inner: string) => `\u0001${cdata.push(inner) - 1}\u0002`).replace(/<!--[\s\S]*?-->/g, '')
  const value = (inner: string) =>
    inner
      .split(/(\u0001\d+\u0002)/)
      .map((part) => {
        const kept = /^\u0001(\d+)\u0002$/.exec(part)
        return kept ? cdata[+kept[1]!]! : decodeEntities(part)
      })
      .join('')
      .trim()
  const textOf = (found: { inner: string } | undefined) => (found ? value(found.inner) : '')

  const blocks = [...body.matchAll(/<(?:[\w-]+:)?(item|entry)(?=[\s>])[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?\1\s*>/gi)]
  if (!blocks.length && !/<(?:rss|feed|rdf:RDF|channel)[\s>]/i.test(body)) throw Error('the answer is not a feed (RSS or Atom)')

  const link = (block: string): string | undefined => {
    let other: string | undefined
    for (const m of block.matchAll(/<(?:atom:|a10:)?link(?=[\s/>])([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:atom:|a10:)?link\s*>)/gi)) {
      const href = attribute(m[1] ?? '', 'href')
      const rel = attribute(m[1] ?? '', 'rel')
      // Atom: the page itself is the link with no rel or rel="alternate". RSS: the address is the element's text.
      if (href && (!rel || rel === 'alternate')) return href
      if (href) other ??= href
      else if (value(m[2] ?? '')) return value(m[2] ?? '')
    }
    return other
  }

  const entries = blocks.map((found): FeedEntry => {
    const block = found[2]!
    const title = readable(textOf(element(block, ['title']))).replace(/\s+/g, ' ')
    const text = readable(textOf(element(block, ['content:encoded', 'description', 'summary', 'content'])))
    const guid = element(block, ['guid', 'id'])
    const given = textOf(guid)
    // An RSS guid is the entry's address unless it says otherwise.
    const url = link(block) ?? (/^https?:\/\//i.test(given) && attribute(guid?.attrs ?? '', 'isPermaLink') !== 'false' ? given : undefined)
    const date = textOf(element(block, ['pubDate', 'published', 'updated', 'dc:date', 'date']))
    const at = date ? Date.parse(date) : NaN
    // Without an id of its own an entry is known by its address, and without that by what it says.
    const id = given || url || sha(`${title}\n${date}\n${text}`).slice(0, 24)
    return { id, title, text, ...(url ? { url } : {}), ...(Number.isNaN(at) ? {} : { at }) }
  })

  const head = blocks.length ? body.slice(0, blocks[0]!.index) : body
  return { title: readable(textOf(element(head, ['title']))).replace(/\s+/g, ' '), entries }
}
