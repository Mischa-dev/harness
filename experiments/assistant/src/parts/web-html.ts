// Turns a web page into text a model can read: the title, headings as "#", links as
// [text](absolute address), lists, tables as rows, code in fences. Scripts, styles, menus,
// footers and cookie banners are left out. It is used by web_fetch (src/parts/web.ts).
//
// It registers nothing: it is a helper that lives beside the part that uses it.
// How it works: tokenize() cuts the page into tags and text and forgives broken markup,
// and htmlToText() walks those once, keeping a stack of the elements that are open.
// To change what is left out, edit ALWAYS_DROPPED, FURNITURE and BANNER below.
// To change how an element is written, find its name in open().

export type Token = { kind: 'open'; name: string; attrs: Record<string, string>; selfClosing: boolean } | { kind: 'close'; name: string } | { kind: 'text'; text: string }

// --- entities: &amp; &#8217; &#x1F600; -----------------------------------------------------------

const range = (from: number, names: string) => names.split(' ').map((name, i) => [name, String.fromCodePoint(from + i)] as const)
const NAMED: Record<string, string> = Object.fromEntries([
  ...Object.entries({ quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", OElig: 'Œ', oelig: 'œ', Scaron: 'Š', scaron: 'š', Yuml: 'Ÿ', fnof: 'ƒ', circ: 'ˆ', tilde: '˜' }),
  ...Object.entries({ ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', zwnj: '\u200c', zwj: '\u200d', lrm: '\u200e', rlm: '\u200f', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„' }),
  ...Object.entries({ dagger: '†', Dagger: '‡', bull: '•', hellip: '…', permil: '‰', prime: '′', Prime: '″', lsaquo: '‹', rsaquo: '›', oline: '‾', euro: '€', trade: '™', larr: '←', uarr: '↑', rarr: '→', darr: '↓', harr: '↔', rArr: '⇒', hArr: '⇔' }),
  ...Object.entries({ minus: '−', lowast: '∗', radic: '√', infin: '∞', asymp: '≈', ne: '≠', equiv: '≡', le: '≤', ge: '≥', sigmaf: 'ς' }),
  ...range(160, 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest'),
  ...range(192, 'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig'),
  ...range(224, 'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'),
  ...range(913, 'Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho'),
  ...range(931, 'Sigma Tau Upsilon Phi Chi Psi Omega'),
  ...range(945, 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho'),
  ...range(963, 'sigma tau upsilon phi chi psi omega'),
])
/** Old pages write these without the closing semicolon, and browsers accept it. */
const NO_SEMICOLON = new Set(['amp', 'lt', 'gt', 'quot', 'nbsp', 'copy', 'reg'])
/** Numbers 128 to 159 are not characters; pages that use them mean the Windows-1252 ones. */
const WINDOWS_1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ'

export function decodeEntities(text: string): string {
  if (!text.includes('&')) return text
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]{1,31})(;?)/gi, (all, body: string, semicolon: string) => {
    if (body[0] !== '#') {
      const found = NAMED[body] ?? NAMED[body.toLowerCase()]
      return found !== undefined && (semicolon || NO_SEMICOLON.has(body.toLowerCase())) ? found : all
    }
    const code = /^#x/i.test(body) ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
    if (code >= 128 && code <= 159) return WINDOWS_1252[code - 128]!
    if (!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\ufffd'
    return String.fromCodePoint(code)
  })
}

// --- the tokenizer --------------------------------------------------------------------------------

/** What is inside these is not markup, and nobody wants to read it: it is dropped whole. */
const RAW_DROPPED = new Set(['script', 'style'])
/** What is inside these is text only: a "<" in a title is a "<". */
const TEXT_ONLY = new Set(['title', 'textarea'])

/** Cut a page into tags and text. It never throws: markup it cannot make sense of becomes text or is skipped. */
export function* tokenize(html: string): Generator<Token> {
  const n = html.length
  let i = 0
  while (i < n) {
    const lt = html.indexOf('<', i)
    if (lt < 0) {
      yield { kind: 'text', text: decodeEntities(html.slice(i)) }
      return
    }
    if (lt > i) yield { kind: 'text', text: decodeEntities(html.slice(i, lt)) }
    i = lt
    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4)
      i = end < 0 ? n : end + 3
      continue
    }
    if (html.startsWith('<![CDATA[', i)) {
      const end = html.indexOf(']]>', i + 9)
      yield { kind: 'text', text: html.slice(i + 9, end < 0 ? n : end) }
      i = end < 0 ? n : end + 3
      continue
    }
    const next = html[i + 1] ?? ''
    if (next === '!' || next === '?') {
      const end = html.indexOf('>', i)
      i = end < 0 ? n : end + 1
      continue
    }
    const closing = next === '/'
    let j = i + (closing ? 2 : 1)
    const start = j
    while (j < n && j - start < 64 && !/[\s/>]/.test(html[j]!)) j++
    const name = html.slice(start, j).toLowerCase()
    if (!/^[a-z][a-z0-9:-]*$/.test(name)) {
      // A bare "<", as in "a < b": it is text.
      yield { kind: 'text', text: '<' }
      i++
      continue
    }
    const attrs: Record<string, string> = {}
    let selfClosing = false
    for (;;) {
      while (j < n && /\s/.test(html[j]!)) j++
      if (j >= n || html[j] === '>') break
      if (html[j] === '/') {
        selfClosing = html[j + 1] === '>'
        j++
        continue
      }
      const keyStart = j
      while (j < n && !/[\s=/>]/.test(html[j]!)) j++
      const key = html.slice(keyStart, j).toLowerCase()
      if (j === keyStart) j++ // a stray "="
      while (j < n && /\s/.test(html[j]!)) j++
      let value = ''
      if (key && html[j] === '=') {
        j++
        while (j < n && /\s/.test(html[j]!)) j++
        const quote = html[j]
        if (quote === '"' || quote === "'") {
          // A ">" inside a quoted value does not end the tag.
          const end = html.indexOf(quote, j + 1)
          value = html.slice(j + 1, end < 0 ? n : end)
          j = end < 0 ? n : end + 1
        } else {
          const valueStart = j
          while (j < n && !/[\s>]/.test(html[j]!)) j++
          value = html.slice(valueStart, j)
        }
      }
      if (key && !(key in attrs)) attrs[key] = decodeEntities(value)
    }
    i = j < n ? j + 1 : n
    if (closing) {
      yield { kind: 'close', name }
      continue
    }
    if (RAW_DROPPED.has(name) || TEXT_ONLY.has(name)) {
      // Everything up to the matching end tag is content, whatever "<" it holds.
      const end = new RegExp(`</${name}[\\s/>]`, 'gi')
      end.lastIndex = i
      const found = end.exec(html)
      const content = html.slice(i, found ? found.index : n)
      const after = found ? html.indexOf('>', found.index) : -1
      i = found ? (after < 0 ? n : after + 1) : n
      if (TEXT_ONLY.has(name)) {
        yield { kind: 'open', name, attrs, selfClosing: false }
        yield { kind: 'text', text: decodeEntities(content) }
        yield { kind: 'close', name }
      }
      continue
    }
    yield { kind: 'open', name, attrs, selfClosing }
  }
}

/** A snippet of HTML as one line of plain text: tags out, entities decoded. */
export function inlineText(html: string): string {
  let out = ''
  for (const token of tokenize(html)) if (token.kind === 'text') out += token.text
  return out.replace(/\s+/g, ' ').trim()
}

// --- from tokens to readable text -----------------------------------------------------------------

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
/** Never worth reading as text. */
const ALWAYS_DROPPED = new Set(['template', 'svg', 'canvas', 'iframe', 'object', 'audio', 'video', 'map'])
/** Page furniture: menus, footers, side columns, form controls, and what a page shows only when scripts are off. */
const FURNITURE = new Set(['nav', 'footer', 'aside', 'noscript', 'button', 'select', 'dialog'])
/** An id or class that says "cookie banner". */
const BANNER = /cookie[-_ ]?(banner|consent|notice|bar|law|popup|dialog|message|wall)|consent[-_ ]?(banner|manager|popup|dialog|wall)|cookiebot|onetrust|didomi|usercentrics|osano|gdpr|cc-(window|banner)/i
const HIDDEN_STYLE = /display\s*:\s*none|visibility\s*:\s*hidden/i
/** Elements that start on a line of their own. */
const LINE = new Set(['div', 'section', 'article', 'main', 'header', 'figcaption', 'summary', 'form', 'fieldset', 'address', 'dt', 'dd', 'caption', 'thead', 'tbody', 'tfoot', 'body', 'html'])
/** Elements with a blank line around them. */
const BLOCK = new Set(['p', 'ul', 'ol', 'dl', 'table', 'blockquote', 'figure', 'details', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'hr'])
/** An open <p> ends where one of these begins, even with no end tag. */
const ENDS_PARAGRAPH = new Set([...BLOCK, ...LINE, 'li', 'tr'])
const CONTAINERS = ['td', 'th', 'li', 'div', 'blockquote', 'section', 'article', 'main', 'table', 'body', 'dd', 'figure', 'details']
const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']

/** Where text is collected. Links, cells, headings and code each collect into one of their own, then hand it up. */
type Out = { parts: string[]; empty: boolean; need: number; space: boolean; fresh: boolean }
type Frame = { name: string; skip?: boolean; close?: () => void; list?: { ordered: boolean; next: number }; quote?: boolean; verbatim?: boolean; cells?: string[]; headerCells?: number; rows?: number; lang?: string }

function render(html: string, base: string | undefined, tidy: boolean): string {
  const outs: Out[] = [{ parts: [], empty: true, need: 0, space: false, fresh: false }]
  const stack: Frame[] = []
  let skipping = 0
  let verbatim = 0
  let title = ''
  let baseUrl = base

  const top = () => outs[outs.length - 1]!
  const atStart = (o: Out) => o.empty || o.need > 0 || o.fresh
  /** The start of a line inside quotes and lists. less: one list level back, for the line that carries the marker. */
  const indent = (less = 0) => '> '.repeat(stack.filter((f) => f.quote).length) + '  '.repeat(Math.max(0, stack.filter((f) => f.list).length - less))
  /** Write a piece as it is, after any line breaks that are due. */
  const put = (piece: string, marker?: string) => {
    const o = top()
    if (o.empty || o.need > 0) {
      const lead = outs.length === 1 ? (marker !== undefined ? indent(1) + marker : indent()) : (marker ?? '')
      o.parts.push((o.empty ? '' : '\n'.repeat(o.need)) + lead)
      o.need = 0
    } else if (o.space && !o.fresh) o.parts.push(' ')
    o.parts.push(piece)
    o.empty = false
    o.space = false
    o.fresh = marker !== undefined
  }
  const breakLine = (count: number) => {
    const o = top()
    o.space = false
    // Right after a list marker, the item's first paragraph belongs on the marker's line.
    if (!o.fresh && !o.empty) o.need = Math.max(o.need, count)
  }
  const text = (raw: string) => {
    if (skipping) return
    const o = top()
    if (verbatim) {
      o.parts.push(raw)
      o.empty = false
      return
    }
    const s = raw.replace(/[\u00ad\u200b\ufeff]/g, '').replace(/[ \t\r\n\f\u00a0]+/g, ' ')
    const core = s.trim()
    if (!core) {
      if (s && !atStart(o)) o.space = true
      return
    }
    if (s.startsWith(' ') && !atStart(o)) o.space = true
    put(core)
    o.space = s.endsWith(' ')
  }
  const capture = () => outs.push({ parts: [], empty: true, need: 0, space: false, fresh: false })
  const captured = () => outs.pop()!.parts.join('')
  const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
  const absolute = (href: string | undefined): string | undefined => {
    const value = href?.trim()
    if (!value || value.startsWith('#') || /^(javascript|data|vbscript|blob):/i.test(value)) return undefined
    try {
      return new URL(value, baseUrl).href
    } catch {
      return undefined
    }
  }

  const popTo = (index: number) => {
    while (stack.length > index) {
      const frame = stack.pop()!
      if (frame.skip) skipping--
      if (frame.verbatim) verbatim--
      frame.close?.()
    }
  }
  /** End the nearest open element with one of these names, unless one of the walls is nearer. */
  const endOpen = (names: string[], walls: string[]) => {
    for (let k = stack.length - 1; k >= 0; k--) {
      const frame = stack[k]!
      if (frame.skip || walls.includes(frame.name)) return
      if (names.includes(frame.name)) return popTo(k)
    }
  }
  const nearest = (name: string, wall: string) => {
    for (let k = stack.length - 1; k >= 0; k--) {
      if (stack[k]!.name === name) return stack[k]
      if (stack[k]!.name === wall) return undefined
    }
    return undefined
  }

  const dropped = (name: string, attrs: Record<string, string>) => {
    if (ALWAYS_DROPPED.has(name)) return true
    if (!tidy) return false
    if (FURNITURE.has(name) || attrs.role === 'navigation' || 'hidden' in attrs || attrs['aria-hidden'] === 'true' || HIDDEN_STYLE.test(attrs.style ?? '')) return true
    return !['html', 'body', 'main', 'article'].includes(name) && BANNER.test(`${attrs.id ?? ''} ${attrs.class ?? ''}`)
  }

  const open = (name: string, attrs: Record<string, string>, selfClosing: boolean) => {
    // Markup that leaves end tags out: a new item ends the one before it.
    if (name === 'li') endOpen(['li'], ['ul', 'ol'])
    else if (name === 'dt' || name === 'dd') endOpen(['dt', 'dd'], ['dl'])
    else if (name === 'tr') endOpen(['tr'], ['table'])
    else if (name === 'td' || name === 'th') endOpen(['td', 'th'], ['tr', 'table'])
    else if (name === 'thead' || name === 'tbody' || name === 'tfoot') endOpen(['thead', 'tbody', 'tfoot'], ['table'])
    if (ENDS_PARAGRAPH.has(name)) endOpen(['p'], CONTAINERS)
    if (HEADINGS.includes(name)) endOpen(HEADINGS, CONTAINERS)

    if (skipping) {
      if (!VOID.has(name) && !selfClosing) stack.push({ name })
      return
    }
    if (dropped(name, attrs)) {
      if (!VOID.has(name) && !selfClosing) {
        stack.push({ name, skip: true })
        skipping++
      }
      return
    }
    if (verbatim) {
      // Inside a code block only the text counts, and the language if the page names it.
      if (name === 'br') text('\n')
      const lang = /(?:^|\s)lang(?:uage)?-([\w+#.-]+)/.exec(attrs.class ?? '')?.[1]
      const block = stack.findLast((f) => f.verbatim)
      if (lang && block && !block.lang) block.lang = lang
      if (!VOID.has(name) && !selfClosing) stack.push({ name })
      return
    }

    const frame: Frame = { name }
    if (name === 'base') baseUrl = absolute(attrs.href) ?? baseUrl
    else if (name === 'br') {
      const o = top()
      o.space = false
      if (!o.empty) o.need = Math.min(2, o.need + 1)
    } else if (name === 'hr') {
      breakLine(2)
      put('---')
      breakLine(2)
    } else if (name === 'img') {
      const alt = oneLine(attrs.alt ?? '')
      if (alt) put(`[image: ${alt}]`)
    } else if (name === 'title') {
      capture()
      frame.close = () => void (title ||= oneLine(captured()))
    } else if (HEADINGS.includes(name)) {
      breakLine(2)
      capture()
      frame.close = () => {
        const label = oneLine(captured())
        if (label) put(`${'#'.repeat(+name[1]!)} ${label}`)
        breakLine(2)
      }
    } else if (name === 'a') {
      capture()
      frame.close = () => {
        const label = oneLine(captured())
        const href = absolute(attrs.href)
        if (label) put(href && href !== label ? `[${label}](${href})` : label)
      }
    } else if (name === 'code' || name === 'kbd' || name === 'samp') {
      capture()
      frame.close = () => {
        const code = oneLine(captured())
        if (code) put(`\`${code}\``)
      }
    } else if (name === 'pre') {
      breakLine(2)
      capture()
      frame.verbatim = true
      frame.lang = /(?:^|\s)lang(?:uage)?-([\w+#.-]+)/.exec(attrs.class ?? '')?.[1]
      verbatim++
      frame.close = () => {
        const code = captured().replace(/^\n+|\s+$/g, '')
        if (code) {
          const fence = code.includes('```') ? '````' : '```'
          const lead = outs.length === 1 ? indent() : ''
          put(`${fence}${frame.lang ?? ''}\n${code}\n${fence}`.split('\n').join(`\n${lead}`))
        }
        breakLine(2)
      }
    } else if (name === 'ul' || name === 'ol' || name === 'menu') {
      // A list inside an item sits right under it. A list on its own gets a blank line.
      breakLine(stack.some((f) => f.list) ? 1 : 2)
      frame.list = { ordered: name === 'ol', next: Number.parseInt(attrs.start ?? '', 10) || 1 }
      frame.close = () => breakLine(stack.some((f) => f.list) ? 1 : 2)
    } else if (name === 'li') {
      const list = stack.findLast((f) => f.list)?.list
      breakLine(1)
      put('', list?.ordered ? `${list.next++}. ` : '- ')
      frame.close = () => breakLine(1)
    } else if (name === 'blockquote') {
      breakLine(2)
      frame.quote = true
      frame.close = () => breakLine(2)
    } else if (name === 'table') {
      breakLine(2)
      frame.rows = 0
      frame.close = () => breakLine(2)
    } else if (name === 'tr') {
      frame.cells = []
      frame.headerCells = 0
      frame.close = () => {
        const cells = frame.cells!
        if (!cells.length) return
        breakLine(1)
        put(`| ${cells.join(' | ')} |`)
        // A first row of header cells is marked as the header, the way Markdown tables do it.
        const table = nearest('table', '')
        if (table && table.rows === 0 && frame.headerCells === cells.length) {
          breakLine(1)
          put(`| ${cells.map(() => '---').join(' | ')} |`)
        }
        if (table) table.rows = (table.rows ?? 0) + 1
        breakLine(1)
      }
    } else if (name === 'td' || name === 'th') {
      // A cell with no row around it still gets a row.
      if (!nearest('tr', 'table')) open('tr', {}, false)
      const row = nearest('tr', 'table')!
      capture()
      frame.close = () => {
        row.cells!.push(oneLine(captured()).replace(/\|/g, '\\|'))
        if (name === 'th') row.headerCells!++
      }
    } else if (BLOCK.has(name)) {
      breakLine(2)
      frame.close = () => breakLine(2)
    } else if (LINE.has(name)) {
      breakLine(1)
      frame.close = () => breakLine(1)
    }
    if (VOID.has(name) || selfClosing) frame.close?.()
    else stack.push(frame)
  }

  for (const token of tokenize(html)) {
    if (token.kind === 'text') text(token.text)
    else if (token.kind === 'open') open(token.name, token.attrs, token.selfClosing)
    else {
      const at = stack.findLastIndex((f) => f.name === token.name)
      if (at >= 0) popTo(at)
      else if (token.name === 'p' && !skipping) breakLine(2)
    }
  }
  popTo(0)
  const body = outs[0]!.parts.join('').trim()
  return title && !body.startsWith(`# ${title}`) ? `Title: ${title}${body ? `\n\n${body}` : ''}` : body
}

/**
 * A page as readable text. base is the page's own address: links are written out in full against it.
 * Page furniture is left out, unless that leaves next to nothing: then the page was probably
 * wrapped in something that only looked like furniture, and everything is kept.
 */
export function htmlToText(html: string, base?: string): string {
  const tidy = render(html, base, true)
  if (tidy.length >= 200) return tidy
  const all = render(html, base, false)
  return all.length > tidy.length * 2 + 100 ? all : tidy
}
