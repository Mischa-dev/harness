// Line differences, for showing what a change does: an approval's edit, a file that changed
// underneath the editor, a prompt against its built-in version, a memory file's history.
//
// lineDiff(a, b) compares two texts. classify(text) reads a diff someone else already made
// (lines that start with + or -). readPatch(text) reads a whole patch as git writes it and
// gives back one clean list of lines per file, without git's own headers. diffView() draws
// any of them as coloured lines.

/** Compare two texts line by line. Returns [{ type: 'same' | 'add' | 'del', text }]. */
export function lineDiff(before, after) {
  const a = before.split('\n')
  const b = after.split('\n')
  // What both share at the start and the end needs no comparing.
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const x = a.slice(head, a.length - tail)
  const y = b.slice(head, b.length - tail)
  const middle = []
  if (x.length * y.length > 4_000_000) {
    // Too large to line up cheaply: show it as all removed, then all added.
    middle.push(...x.map((text) => ({ type: 'del', text })), ...y.map((text) => ({ type: 'add', text })))
  } else {
    // Longest common subsequence, filled from the end so the walk forward reads it off.
    const width = y.length + 1
    const table = new Uint32Array((x.length + 1) * width)
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) table[i * width + j] = x[i] === y[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
    let i = 0
    let j = 0
    while (i < x.length && j < y.length) {
      if (x[i] === y[j]) {
        middle.push({ type: 'same', text: x[i] })
        i++
        j++
      } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) middle.push({ type: 'del', text: x[i++] })
      else middle.push({ type: 'add', text: y[j++] })
    }
    while (i < x.length) middle.push({ type: 'del', text: x[i++] })
    while (j < y.length) middle.push({ type: 'add', text: y[j++] })
  }
  return [...a.slice(0, head).map((text) => ({ type: 'same', text })), ...middle, ...a.slice(a.length - tail).map((text) => ({ type: 'same', text }))]
}

/** Keep the changed lines and a few around them; long unchanged stretches become one "skip" line. */
export function withContext(lines, around = 3) {
  const keep = new Uint8Array(lines.length)
  lines.forEach((line, at) => {
    if (line.type === 'same') return
    for (let k = Math.max(0, at - around); k <= Math.min(lines.length - 1, at + around); k++) keep[k] = 1
  })
  const out = []
  let skipped = 0
  lines.forEach((line, at) => {
    if (keep[at]) {
      if (skipped) out.push({ type: 'skip', text: `${skipped} unchanged ${skipped === 1 ? 'line' : 'lines'}` })
      skipped = 0
      out.push(line)
    } else skipped++
  })
  if (skipped && out.length) out.push({ type: 'skip', text: `${skipped} unchanged ${skipped === 1 ? 'line' : 'lines'}` })
  return out
}

/** Read a ready-made diff: "+" lines are added, "-" lines removed, "@@" and "⋯" mark a jump. */
export function classify(text) {
  return text.split('\n').map((line) => {
    if (/^(@@|⋯|diff --git|index [0-9a-f]+\.\.|--- |\+\+\+ )/.test(line)) return { type: 'skip', text: line }
    if (line.startsWith('+')) return { type: 'add', text: line.slice(1).replace(/^ /, '') }
    if (line.startsWith('-')) return { type: 'del', text: line.slice(1).replace(/^ /, '') }
    return { type: 'same', text: line.replace(/^ /, '') }
  })
}

/**
 * Read a patch as git writes it: "diff --git", "index 7b17fbd..", "---", "+++" and "@@" lines
 * are plumbing, so they are not shown. What comes back is one entry per file:
 * [{ path, lines }], where a jump between two places in a file is one "skip" line that says
 * where the next lines are ("from line 12").
 */
export function readPatch(text) {
  const files = []
  let file = null
  // Inside a hunk a line that starts with "---" is a removed line, not a header.
  let inHunk = false
  const start = (path) => {
    file = { path, lines: [] }
    files.push(file)
    inHunk = false
  }
  for (const line of String(text ?? '').split('\n')) {
    const head = /^diff --git a\/(.*) b\/(.*)$/.exec(line)
    if (head) {
      start(head[2])
      continue
    }
    if (/^\\ No newline/.test(line) || (!inHunk && /^(index [0-9a-f]+\.\.|new file mode|deleted file mode|old mode|new mode|similarity index|rename from|rename to|Binary files )/.test(line))) continue
    const name = /^(?:---|\+\+\+) (?:[ab]\/)?(.*)$/.exec(line)
    if (name && !inHunk && (!file || !file.lines.length)) {
      // A patch without a "diff --git" line still names its file here. /dev/null is "no file": a new or a deleted one.
      if (name[1] !== '/dev/null') {
        if (!file) start(name[1])
        else file.path = name[1]
      }
      continue
    }
    const jump = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (jump) {
      if (!file) start('')
      inHunk = true
      // The first lines of a file need no "from line 1".
      if (file.lines.length || +jump[1] > 1) file.lines.push({ type: 'skip', text: `from line ${jump[1]}` })
      continue
    }
    if (!file) {
      if (!line.trim()) continue
      start('')
    }
    if (line.startsWith('+')) file.lines.push({ type: 'add', text: line.slice(1) })
    else if (line.startsWith('-')) file.lines.push({ type: 'del', text: line.slice(1) })
    else if (line.startsWith('⋯')) file.lines.push({ type: 'skip', text: line.replace(/^⋯\s*/, '') || 'unchanged lines' })
    else file.lines.push({ type: 'same', text: line.replace(/^ /, '') })
  }
  // The split leaves one empty line after the last real one.
  for (const f of files) while (f.lines.length && f.lines.at(-1).type === 'same' && !f.lines.at(-1).text) f.lines.pop()
  return files.filter((f) => f.lines.length || f.path)
}

/** How many lines a diff adds and removes. */
export function tally(lines) {
  return { added: lines.filter((l) => l.type === 'add').length, removed: lines.filter((l) => l.type === 'del').length }
}

const SIGN = { add: '+', del: '−', same: ' ', skip: '⋯' }

/** Draw diff lines. Every line carries its sign as text, so the colours are never the only cue. */
export function diffView(lines, label = 'Changes') {
  const box = document.createElement('div')
  box.className = 'diff'
  box.setAttribute('role', 'group')
  box.setAttribute('aria-label', label)
  box.tabIndex = 0
  for (const line of lines) {
    const row = document.createElement('div')
    row.className = `diff-line diff-${line.type}`
    const sign = document.createElement('span')
    sign.className = 'diff-sign'
    sign.textContent = SIGN[line.type]
    const text = document.createElement('span')
    text.className = 'diff-text'
    text.textContent = line.text || ' '
    row.append(sign, text)
    box.append(row)
  }
  return box
}
