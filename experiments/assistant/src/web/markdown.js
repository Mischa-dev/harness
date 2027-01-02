// A small Markdown reader for what the assistant writes: headings, lists (nested, numbered,
// task boxes), code blocks, quotes, tables, links, bold, italic, strike-through, inline code.
//
// It is safe by construction. parse() turns text into a tree of plain objects; toDom() builds
// elements from the tree with text nodes only, so nothing in the text can become markup or
// script. Links open only http, https and mailto addresses, in a new tab, with rel=noopener.
// Images are shown as links: the page never fetches anything from outside.
//
// parse() and toHtml() use no browser API, so test/web.test.ts checks them under Node.
// To support more syntax: add a block rule in blocks() or an inline rule in inline(), and
// its case in toDom() and toHtml().

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/
const RULE = /^ {0,3}([-*_])( *\1){2,} *$/
const QUOTE = /^ {0,3}>/
const ITEM = /^( *)([-*+]|\d{1,9}[.)])\s+(.*)$/
const SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

const indentOf = (line) => line.length - line.trimStart().length
const isSeparator = (line) => line !== undefined && line.includes('-') && SEPARATOR.test(line)

function cells(line) {
  let row = line.trim()
  if (row.startsWith('|')) row = row.slice(1)
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1)
  return row.split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll('\\|', '|'))
}

/** True when this line starts something other than more of the paragraph before it. */
function startsBlock(line, next) {
  if (FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line)) return true
  const item = ITEM.exec(line)
  if (item && (!/\d/.test(item[2]) || /^1[.)]$/.test(item[2]))) return true
  return line.includes('|') && isSeparator(next)
}

function list(lines, start) {
  const first = ITEM.exec(lines[start])
  const indent = first[1].length
  const ordered = /\d/.test(first[2])
  const sameList = (line) => {
    const m = line === undefined ? null : ITEM.exec(line)
    return m && m[1].length === indent && /\d/.test(m[2]) === ordered ? m : null
  }
  const items = []
  let i = start
  for (;;) {
    const m = sameList(lines[i])
    if (!m) break
    const offset = indent + m[2].length + 1
    const body = [m[3]]
    i++
    while (i < lines.length) {
      const line = lines[i]
      if (!line.trim()) {
        // A blank line stays in the item only when what follows is indented under it.
        let j = i + 1
        while (j < lines.length && !lines[j].trim()) j++
        if (j < lines.length && indentOf(lines[j]) > indent) {
          body.push('')
          i++
          continue
        }
        break
      }
      const other = ITEM.exec(line)
      if (other ? other[1].length <= indent : indentOf(line) <= indent && (FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line))) break
      body.push(line.slice(Math.min(offset, indentOf(line))))
      i++
    }
    const task = /^\[([ xX])\]\s+/.exec(body[0])
    if (task) body[0] = body[0].slice(task[0].length)
    items.push({ checked: task ? task[1] !== ' ' : undefined, children: blocks(body) })
    let j = i
    while (j < lines.length && !lines[j].trim()) j++
    if (sameList(lines[j])) i = j
    else break
  }
  return [{ type: 'list', ordered, start: ordered ? parseInt(first[2], 10) : undefined, items }, i]
}

function blocks(lines) {
  const out = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }
    let m = FENCE.exec(line)
    if (m) {
      const mark = m[1][0]
      const body = []
      i++
      // An unclosed block (text still arriving) runs to the end.
      while (i < lines.length && !new RegExp(`^ {0,3}${mark === '`' ? '`' : '~'}{${m[1].length},}\\s*$`).test(lines[i])) body.push(lines[i++])
      i++
      out.push({ type: 'code', lang: m[2], text: body.join('\n') })
      continue
    }
    m = HEADING.exec(line)
    if (m) {
      out.push({ type: 'heading', level: m[1].length, children: inline(m[2]) })
      i++
      continue
    }
    if (RULE.test(line)) {
      out.push({ type: 'rule' })
      i++
      continue
    }
    if (QUOTE.test(line)) {
      const body = []
      while (i < lines.length && QUOTE.test(lines[i])) body.push(lines[i++].replace(/^ {0,3}> ?/, ''))
      out.push({ type: 'quote', children: blocks(body) })
      continue
    }
    if (line.includes('|') && isSeparator(lines[i + 1])) {
      const head = cells(line)
      const align = cells(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : ''))
      const rows = []
      i += 2
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(cells(lines[i++]))
      out.push({ type: 'table', align, head: head.map(inline), rows: rows.map((row) => head.map((_cell, at) => inline(row[at] ?? ''))) })
      continue
    }
    if (ITEM.test(line)) {
      const [node, next] = list(lines, i)
      out.push(node)
      i = next
      continue
    }
    const para = [line.trim()]
    i++
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1])) para.push(lines[i++].trim())
    out.push({ type: 'paragraph', children: inline(para.join('\n')) })
  }
  return out
}

/** Only addresses that are safe to open. Anything else (javascript:, data:, a bare path) is refused. */
export function safeUrl(url) {
  const trimmed = String(url ?? '').trim()
  return /^(https?:\/\/|mailto:)[^\s]+$/i.test(trimmed) ? trimmed : null
}

const count = (text, char) => text.split(char).length - 1

/** Where the emphasis opened with this mark closes, or -1. */
function closing(text, from, mark) {
  let j = from
  for (;;) {
    j = text.indexOf(mark, j)
    if (j < 0) return -1
    if (mark.length === 1 && text[j + 1] === mark) {
      j += 2
      continue
    }
    const before = text[j - 1]
    const after = text[j + mark.length]
    if (j > from && !/\s/.test(before) && before !== '\\' && (mark[0] !== '_' || after === undefined || !/\w/.test(after))) return j
    j += mark.length
  }
}

const LINK = /^!?\[((?:[^[\]\\]|\\.|\[[^[\]]*\])*)\]\(\s*<?([^\s<>()]*(?:\([^\s()]*\)[^\s<>()]*)*)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/

export function inline(text) {
  const out = []
  let plain = ''
  const flush = () => {
    if (plain) out.push({ type: 'text', text: plain })
    plain = ''
  }
  const push = (node) => {
    flush()
    out.push(node)
  }
  let i = 0
  while (i < text.length) {
    const c = text[i]
    const rest = text.slice(i)
    if (c === '\\' && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!|~<>]/.test(text[i + 1])) {
      plain += text[i + 1]
      i += 2
      continue
    }
    if (c === '\n') {
      push({ type: 'br' })
      i++
      continue
    }
    if (c === '`') {
      const m = /^(`+)([\s\S]*?[^`])\1(?!`)/.exec(rest)
      if (m) {
        push({ type: 'code', text: m[2].replace(/\n/g, ' ').replace(/^ (.*\S.*) $/, '$1') })
        i += m[0].length
        continue
      }
    }
    if (c === '[' || (c === '!' && text[i + 1] === '[')) {
      const m = LINK.exec(rest)
      if (m) {
        const href = safeUrl(m[2])
        const label = m[1].replace(/\\(.)/g, '$1')
        if (!href) plain += label
        // A picture is offered as a link, never loaded.
        else push({ type: 'link', href, children: c === '!' ? [{ type: 'text', text: label || href }] : inline(m[1]) })
        i += m[0].length
        continue
      }
    }
    if (c === '<') {
      const m = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(rest)
      if (m && safeUrl(m[1])) {
        push({ type: 'link', href: m[1], children: [{ type: 'text', text: m[1].replace(/^mailto:/i, '') }] })
        i += m[0].length
        continue
      }
    }
    if ((c === 'h' || c === 'H') && /^https?:\/\//i.test(rest) && (i === 0 || !/[\w/]/.test(text[i - 1]))) {
      let url = /^https?:\/\/[^\s<>"'`]+/i.exec(rest)[0]
      while (/[.,;:!?*_~]$/.test(url) || (url.endsWith(')') && count(url, '(') < count(url, ')'))) url = url.slice(0, -1)
      if (safeUrl(url) && url.length > 8) {
        push({ type: 'link', href: url, children: [{ type: 'text', text: url }] })
        i += url.length
        continue
      }
    }
    if (c === '*' || c === '_' || c === '~') {
      const mark = /^(\*\*|__|~~|\*|_)/.exec(rest)?.[1]
      const before = text[i - 1]
      const after = mark ? text[i + mark.length] : undefined
      if (mark && after !== undefined && !/\s/.test(after) && (mark[0] !== '_' || before === undefined || !/\w/.test(before))) {
        const end = closing(text, i + mark.length, mark)
        if (end > 0) {
          push({ type: mark === '~~' ? 'del' : mark.length === 2 ? 'strong' : 'em', children: inline(text.slice(i + mark.length, end)) })
          i = end + mark.length
          continue
        }
      }
    }
    plain += c
    i++
  }
  flush()
  return out
}

/** Text to a tree of blocks. */
export function parse(text) {
  return blocks(String(text ?? '').replace(/\r\n?/g, '\n').split('\n'))
}

// --- to HTML text (for tests, and for anything that needs a string) -----------------------------

export const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

function inlineHtml(nodes) {
  return nodes
    .map((n) => {
      if (n.type === 'text') return escapeHtml(n.text)
      if (n.type === 'br') return '<br>'
      if (n.type === 'code') return `<code>${escapeHtml(n.text)}</code>`
      if (n.type === 'link') return `<a href="${escapeHtml(n.href)}" target="_blank" rel="noopener noreferrer">${inlineHtml(n.children)}</a>`
      return `<${n.type}>${inlineHtml(n.children)}</${n.type}>`
    })
    .join('')
}

export function toHtml(nodes) {
  return nodes
    .map((n) => {
      if (n.type === 'paragraph') return `<p>${inlineHtml(n.children)}</p>`
      if (n.type === 'heading') return `<h${n.level}>${inlineHtml(n.children)}</h${n.level}>`
      if (n.type === 'code') return `<pre><code>${escapeHtml(n.text)}</code></pre>`
      if (n.type === 'rule') return '<hr>'
      if (n.type === 'quote') return `<blockquote>${toHtml(n.children)}</blockquote>`
      if (n.type === 'list') {
        const tag = n.ordered ? 'ol' : 'ul'
        return `<${tag}>${n.items.map((item) => `<li>${item.checked === undefined ? '' : `[${item.checked ? 'x' : ' '}] `}${item.children[0]?.type === 'paragraph' ? inlineHtml(item.children[0].children) + toHtml(item.children.slice(1)) : toHtml(item.children)}</li>`).join('')}</${tag}>`
      }
      if (n.type === 'table') return `<table><thead><tr>${n.head.map((c) => `<th>${inlineHtml(c)}</th>`).join('')}</tr></thead><tbody>${n.rows.map((r) => `<tr>${r.map((c) => `<td>${inlineHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
      return ''
    })
    .join('')
}

// --- to elements (what the page uses) -----------------------------------------------------------

function el(tag, className, children = []) {
  const node = document.createElement(tag)
  if (className) node.className = className
  node.append(...children)
  return node
}

function inlineDom(nodes) {
  return nodes.map((n) => {
    if (n.type === 'text') return document.createTextNode(n.text)
    if (n.type === 'br') return document.createElement('br')
    if (n.type === 'code') return el('code', '', [document.createTextNode(n.text)])
    if (n.type === 'link') {
      const a = el('a', '', inlineDom(n.children))
      a.href = n.href
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      return a
    }
    return el(n.type, '', inlineDom(n.children))
  })
}

function blockDom(n) {
  if (n.type === 'paragraph') return el('p', '', inlineDom(n.children))
  // Headings in a message start at h3: the page's own headings are h1 and h2.
  if (n.type === 'heading') return el(`h${Math.min(6, n.level + 2)}`, `md-h${n.level}`, inlineDom(n.children))
  if (n.type === 'rule') return el('hr')
  if (n.type === 'quote') return el('blockquote', '', n.children.map(blockDom))
  if (n.type === 'code') {
    const copy = el('button', 'btn btn-quiet btn-small copy', [el('span', '', [document.createTextNode('Copy')])])
    copy.type = 'button'
    copy.dataset.copy = ''
    const head = el('div', 'codeblock-head', [el('span', 'codeblock-lang', [document.createTextNode(n.lang || 'text')]), copy])
    const pre = el('pre', '', [el('code', '', [document.createTextNode(n.text)])])
    pre.tabIndex = 0
    return el('div', 'codeblock', [head, pre])
  }
  if (n.type === 'list') {
    const listEl = el(n.ordered ? 'ol' : 'ul')
    if (n.ordered && n.start > 1) listEl.start = n.start
    for (const item of n.items) {
      const [first, ...more] = item.children
      const li = el('li', item.checked === undefined ? '' : 'task')
      if (item.checked !== undefined) {
        const box = el('input')
        box.type = 'checkbox'
        box.checked = item.checked
        box.disabled = true
        li.append(box)
      }
      // A one-line item sits directly in the list, without a paragraph's spacing.
      if (first?.type === 'paragraph') li.append(...inlineDom(first.children))
      else if (first) li.append(blockDom(first))
      li.append(...more.map(blockDom))
      listEl.append(li)
    }
    return listEl
  }
  if (n.type === 'table') {
    const cell = (tag, nodes, at) => {
      const c = el(tag, n.align[at] ? `align-${n.align[at]}` : '', inlineDom(nodes))
      if (tag === 'th') c.scope = 'col'
      return c
    }
    const table = el('table', '', [el('thead', '', [el('tr', '', n.head.map((c, at) => cell('th', c, at)))]), el('tbody', '', n.rows.map((row) => el('tr', '', row.map((c, at) => cell('td', c, at)))))])
    const wrap = el('div', 'table-wrap', [table])
    wrap.tabIndex = 0
    return wrap
  }
  return document.createTextNode('')
}

/** Text to a fragment of elements, ready to append. */
export function toDom(nodes) {
  const fragment = document.createDocumentFragment()
  fragment.append(...nodes.map(blockDom))
  return fragment
}

/** Markdown text straight to a container element. */
export function markdown(text, className = 'md') {
  const box = el('div', className)
  box.append(toDom(parse(text)))
  return box
}
