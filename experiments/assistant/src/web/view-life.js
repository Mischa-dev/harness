// "People & projects": the assistant's model of your life. A searchable list of people,
// projects, places, preferences and facts as cards; a page for each with everything it knows,
// where each line came from and how sure it is, the promises both ways and a timeline of
// contact; and a board of promises, with what others owe you grouped by how late it is.
// Every line can be corrected here: edit it, delete it, or mark it wrong (then the assistant
// never learns it again). The same model is in Markdown files you can edit (state/life/).
//
// The thinking (grouping, filtering, words) is in life.js; the server side is src/parts/life.ts.
// The view exists only when that part is loaded. A new section of a page is one more block in
// drawPage().

import { button, empty, h, icon, put, segmented, tabs } from './dom.js'
import { when } from './format.js'
import { board, cardBadges, cardsFor, contactWords, dueWords, earlierFacts, factGroups, KIND_WORDS, sourceLine, STATUS_WORDS, summaryLine, TABS, tabCounts } from './life.js'
import { api, has, now, on, state, tz } from './state.js'
import { act, confirmButton, go, toast } from './ui.js'

const available = () => has('GET', '/api/life')

let root
/** The list (GET /api/life), the open page (GET /api/life/:kind/:id), and what failed. */
let data = null
let page = null
let error = ''
let tab = 'people'
let query = ''
/** The page asked for in the address: [kind, id], or null for the list. */
let wanted = null
/** While a line is being edited in place, a refresh waits, so the text being typed is not lost. */
let editing = false

const stamp = (at) => when(at, now(), tz())
const tabOfKind = (kind) => TABS.find((t) => t.kinds.includes(kind))?.id ?? 'people'

async function load() {
  try {
    data = await api('/api/life')
    error = ''
  } catch (e) {
    error = e.message
  }
  if (wanted) {
    try {
      page = await api(`/api/life/${encodeURIComponent(wanted[0])}/${encodeURIComponent(wanted[1])}`)
    } catch (e) {
      page = { error: e.message }
    }
  }
  if (!editing) draw()
}

async function send(path, body, done) {
  const result = await api(path, { method: 'POST', body })
  if (done) toast(done)
  editing = false
  await load()
  return result
}

// --- small pieces ---------------------------------------------------------------------------------

const tag = (text, kind = 'plain') => h('span', { class: `tag tag-${kind}` }, text)

function promiseRow(row) {
  const late = row.due && row.due < now() && row.status === 'open'
  const who = row.direction === 'mine' ? (row.person ? `To ${row.person}` : 'Your promise') : row.person ? `From ${row.person}` : 'Promised to you'
  const line = h(
    'li',
    { class: 'life-promise', data: { id: row.id } },
    h(
      'div',
      { class: 'life-promise-main' },
      h('p', { class: 'life-promise-what' }, row.what, row.status !== 'open' ? tag(STATUS_WORDS[row.status] ?? row.status) : null),
      h(
        'p',
        { class: 'life-promise-meta' },
        row.personId ? h('button', { type: 'button', class: 'link', onclick: () => go('life', 'person', String(row.personId)) }, who) : h('span', {}, who),
        h('span', { class: late ? 'late' : '' }, ` · ${row.status === 'done' && row.closed ? `kept ${stamp(row.closed)}` : row.status !== 'open' ? STATUS_WORDS[row.status] ?? row.status : dueWords(row.due, now())}`),
        row.followed ? h('span', {}, ` · follow-up prepared ${stamp(row.followed)}`) : null,
      ),
      h('p', { class: 'life-source' }, sourceLine(row, stamp)),
    ),
    h(
      'div',
      { class: 'life-actions' },
      row.status === 'open'
        ? [
            button('Done', (e) => act(e.currentTarget, () => send(`/api/life/commitment/${row.id}`, { action: 'done' }, 'Marked done.')), { small: true, icon: 'check' }),
            button('', () => editPromise(line, row), { small: true, kind: 'quiet', icon: 'edit', title: 'Change it' }),
            confirmButton('Drop', 'Drop it?', () => send(`/api/life/commitment/${row.id}`, { action: 'drop' }, 'Dropped.')),
            confirmButton('Wrong', 'Never true?', () => send(`/api/life/commitment/${row.id}`, { action: 'wrong' }, 'Marked wrong. It will not be learned again.')),
          ]
        : button('Open again', (e) => act(e.currentTarget, () => send(`/api/life/commitment/${row.id}`, { action: 'reopen' }, 'Open again.')), { small: true, kind: 'quiet' }),
    ),
  )
  return line
}

/** The due time as a datetime-local input wants it, in the owner's timezone. */
function localInput(at) {
  if (!at) return ''
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz() || undefined, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((p) => [p.type, p.value]))
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}

function editPromise(line, row) {
  editing = true
  const what = h('input', { class: 'input', value: row.what, 'aria-label': 'What was promised' })
  const person = h('input', { class: 'input', value: row.person, 'aria-label': row.direction === 'mine' ? 'To whom' : 'From whom' })
  const due = h('input', { class: 'input', type: 'datetime-local', value: localInput(row.due), 'aria-label': 'Due' })
  const save = (e) => {
    e.preventDefault()
    act(e.submitter, () => send(`/api/life/commitment/${row.id}`, { action: 'edit', what: what.value, person: person.value, due: due.value.replace('T', ' ') }, 'Changed.'))
  }
  put(line, h('form', { class: 'life-edit', onsubmit: save }, what, person, due, h('div', { class: 'control-row' }, h('button', { type: 'submit', class: 'btn btn-primary btn-small' }, h('span', {}, 'Save')), button('Cancel', () => ((editing = false), draw()), { small: true, kind: 'quiet' }))))
  what.focus()
}

function promiseForm() {
  let direction = 'theirs'
  const person = h('input', { class: 'input', placeholder: 'Who', 'aria-label': 'Who' })
  const what = h('input', { class: 'input', placeholder: 'What was promised', 'aria-label': 'What was promised' })
  const due = h('input', { class: 'input', type: 'datetime-local', 'aria-label': 'Due' })
  const pick = segmented([{ value: 'theirs', label: 'They owe me' }, { value: 'mine', label: 'I owe them' }], direction, (value) => {
    direction = value
    for (const b of pick.querySelectorAll('.seg-item')) b.setAttribute('aria-pressed', String(b.textContent === (value === 'mine' ? 'I owe them' : 'They owe me')))
  }, 'Who promised')
  const add = (e) => {
    e.preventDefault()
    if (!what.value.trim()) return what.focus()
    act(e.submitter, () => send('/api/life/commitment', { direction, person: person.value, what: what.value, due: due.value.replace('T', ' ') }, 'Added.'))
  }
  return h('form', { class: 'life-add life-add-promise', onsubmit: add }, pick, person, what, due, h('button', { type: 'submit', class: 'btn btn-primary' }, icon('plus', 16), h('span', {}, 'Add')))
}

function card(c) {
  const badges = cardBadges(c)
  return h(
    'button',
    { type: 'button', class: 'life-card', onclick: () => go('life', c.kind, String(c.id)) },
    h('span', { class: 'life-card-head' }, h('span', { class: 'life-card-name' }, c.name), c.kind !== 'person' && c.kind !== 'project' ? tag(KIND_WORDS[c.kind] ?? c.kind) : null),
    c.summary.length ? h('span', { class: 'life-card-summary' }, c.summary.map((line) => h('span', {}, line))) : h('span', { class: 'life-card-summary hint' }, 'Nothing noted yet'),
    h('span', { class: 'life-card-meta' }, c.kind === 'person' ? h('span', {}, contactWords(c.lastContact, now())) : null, badges.map((b) => tag(b.text, b.kind))),
  )
}

// --- the list --------------------------------------------------------------------------------------

function drawList() {
  if (error && !data) return put(root, h('h1', { class: 'view-title' }, 'People & projects'), empty('It could not be loaded.', error))
  if (!data) return put(root, h('h1', { class: 'view-title' }, 'People & projects'), h('p', { class: 'hint' }, 'Loading'))
  const counts = tabCounts(data)
  const name = state.snap?.name ?? 'The assistant'
  const lead = h('p', { class: 'lead' }, `${summaryLine(data)}. What ${name} knows about the people and work in your life, and the promises both ways. It is also in files you can edit: ${data.folder}.`)
  const tabRow = tabs(TABS.map((t) => ({ id: t.id, label: t.label, count: counts[t.id] ? String(counts[t.id]) : '' })), tab, (id) => go('life', id), 'People & projects')
  put(root, h('h1', { class: 'view-title' }, 'People & projects'), lead, tabRow, tab === 'promises' ? drawBoard() : drawCards())
}

function drawCards() {
  const list = h('div', { class: 'life-cards' })
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search by name or anything noted', value: query, 'aria-label': 'Search', autocomplete: 'off' })
  const fill = () => {
    const cards = cardsFor(data, tab, query)
    if (cards.length) return put(list, cards.map(card))
    const what = tab === 'people' ? 'Nobody here yet.' : tab === 'projects' ? 'No projects yet.' : 'Nothing here yet.'
    put(list, empty(query ? 'Nothing matches.' : what, query ? 'Try part of a name, or a word from a note.' : `They are added as they come up in conversation, and by the evening reflection. You can add one yourself below.`))
  }
  search.addEventListener('input', () => {
    query = search.value
    fill()
  })
  fill()
  const kinds = TABS.find((t) => t.id === tab).kinds
  const kind = h('select', { class: 'input input-select', 'aria-label': 'Kind' }, kinds.map((k) => h('option', { value: k }, KIND_WORDS[k])))
  const name = h('input', { class: 'input', placeholder: tab === 'people' ? 'Name' : 'Name', 'aria-label': 'Name', autocomplete: 'off' })
  const add = async (e) => {
    e.preventDefault()
    if (!name.value.trim()) return name.focus()
    const made = await act(e.submitter, () => api(`/api/life/${kind.value}`, { method: 'POST', body: { name: name.value } }))
    if (made?.id) go('life', kind.value, String(made.id))
  }
  return [
    h('div', { class: 'settings-bar life-bar' }, h('div', { class: 'search-row' }, icon('search', 16), search)),
    list,
    h('form', { class: 'life-add', onsubmit: add }, kinds.length > 1 ? kind : null, name, h('button', { type: 'submit', class: 'btn' }, icon('plus', 16), h('span', {}, tab === 'people' ? 'Add a person' : tab === 'projects' ? 'Add a project' : 'Add'))),
  ]
}

function drawBoard() {
  const t = now()
  const column = (title, rows, hint) => h('section', { class: 'life-column' }, h('h3', { class: 'life-column-title' }, title, rows.length ? h('span', { class: 'count count-quiet' }, String(rows.length)) : null), rows.length ? h('ul', { class: 'life-promises' }, rows.map(promiseRow)) : h('p', { class: 'hint' }, hint))
  const waiting = board(data.waiting, t)
  const mine = board(data.promised, t)
  return [
    h(
      'section',
      { class: 'block life-board' },
      h('div', { class: 'block-head' }, h('h2', {}, 'Waiting on')),
      h('p', { class: 'hint' }, 'What other people promised you. When one is a day late, a follow-up message is prepared for you to send, under Ready.'),
      h('div', { class: 'life-columns' }, column('Late', waiting.late, 'Nobody is late.'), column('This week', waiting.soon, 'Nothing due this week.'), column('Later', [...waiting.later, ...waiting.undated], 'Nothing else.')),
    ),
    h(
      'section',
      { class: 'block life-board' },
      h('div', { class: 'block-head' }, h('h2', {}, 'You promised')),
      h('p', { class: 'hint' }, 'What you promised others. It reminds you the day before one is due.'),
      h('div', { class: 'life-columns' }, column('Late', mine.late, 'Nothing late.'), column('This week', mine.soon, 'Nothing due this week.'), column('Later', [...mine.later, ...mine.undated], 'Nothing else.')),
    ),
    h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', {}, 'Add a promise')), promiseForm()),
  ]
}

// --- one page ----------------------------------------------------------------------------------------

function factLine(f, thingId) {
  const line = h(
    'li',
    { class: 'life-fact' },
    h('div', { class: 'life-fact-main' }, h('p', { class: 'life-fact-value' }, f.value, f.source === 'outside' ? tag('from outside text', 'warn') : null), h('p', { class: 'life-source' }, sourceLine(f, stamp))),
    h(
      'div',
      { class: 'life-actions' },
      button('', () => editFact(line, f), { small: true, kind: 'quiet', icon: 'edit', title: 'Change it' }),
      button('', (e) => act(e.currentTarget, () => send(`/api/life/fact/${f.id}`, { action: 'delete' }, 'Deleted.')), { small: true, kind: 'quiet', icon: 'trash', title: 'Delete it: it no longer holds' }),
      confirmButton('Wrong', 'Never true?', () => send(`/api/life/fact/${f.id}`, { action: 'wrong' }, 'Marked wrong. It will not be learned again.')),
    ),
  )
  line.dataset.thing = String(thingId)
  return line
}

function editFact(line, f) {
  editing = true
  const input = h('input', { class: 'input', value: f.value, 'aria-label': f.label })
  const save = (e) => {
    e.preventDefault()
    act(e.submitter, () => send(`/api/life/fact/${f.id}`, { action: 'edit', value: input.value }, 'Changed.'))
  }
  put(line, h('form', { class: 'life-edit', onsubmit: save }, input, h('div', { class: 'control-row' }, h('button', { type: 'submit', class: 'btn btn-primary btn-small' }, h('span', {}, 'Save')), button('Cancel', () => ((editing = false), draw()), { small: true, kind: 'quiet' }))))
  input.focus()
  input.select()
}

function drawPage() {
  const back = button(`All ${(TABS.find((t) => t.id === tabOfKind(wanted[0]))?.label ?? 'people').toLowerCase()}`, () => go('life', tabOfKind(wanted[0])), { small: true, kind: 'quiet', icon: 'undo' })
  if (!page) return put(root, back, h('p', { class: 'hint' }, 'Loading'))
  if (page.error) return put(root, back, empty('This entry could not be loaded.', page.error))
  if (page.commitment) {
    const c = page.commitment
    return put(root, back, h('h1', { class: 'view-title' }, c.what), h('ul', { class: 'life-promises' }, promiseRow(c)))
  }
  const t = page.thing
  const groups = factGroups(page.facts, page.fields, page.labels)
  const field = h('select', { class: 'input input-select', 'aria-label': 'What it is' }, groups.map((g) => h('option', { value: g.field }, g.label)))
  const value = h('input', { class: 'input', placeholder: 'Add a line', 'aria-label': 'The line', autocomplete: 'off' })
  const addLine = (e) => {
    e.preventDefault()
    if (!value.value.trim()) return value.focus()
    act(e.submitter, () => send(`/api/life/thing/${t.id}`, { action: 'add', field: field.value, value: value.value }, 'Added.'))
  }
  const rename = () => {
    editing = true
    const input = h('input', { class: 'input', value: t.name, 'aria-label': 'Name' })
    const save = (e) => {
      e.preventDefault()
      act(e.submitter, () => send(`/api/life/thing/${t.id}`, { action: 'rename', value: input.value }, 'Renamed.'))
    }
    put(title, h('form', { class: 'life-edit', onsubmit: save }, input, h('div', { class: 'control-row' }, h('button', { type: 'submit', class: 'btn btn-primary btn-small' }, h('span', {}, 'Save')), button('Cancel', () => ((editing = false), draw()), { small: true, kind: 'quiet' }))))
    input.focus()
  }
  const title = h('div', { class: 'life-title' }, h('h1', { class: 'view-title' }, t.name), tag(KIND_WORDS[t.kind] ?? t.kind, 'accent'), t.status !== 'active' ? tag('forgotten', 'warn') : null)
  const meta = h('p', { class: 'lead' }, [t.kind === 'person' ? contactWords(t.lastContact, now()) : `Changed ${stamp(t.updated)}`, `known since ${stamp(t.created)}`, t.file ? `file ${t.file}` : null].filter(Boolean).join(' · '))
  const tools = h(
    'div',
    { class: 'life-tools' },
    t.kind === 'person' ? button('In touch today', (e) => act(e.currentTarget, () => send(`/api/life/thing/${t.id}`, { action: 'contact' }, 'Noted.')), { small: true, icon: 'check' }) : null,
    button('Rename', rename, { small: true, kind: 'quiet', icon: 'edit' }),
    confirmButton('Forget', `Forget ${t.name}?`, async () => {
      await send(`/api/life/thing/${t.id}`, { action: 'forget' }, `Forgot ${t.name}.`)
      go('life', tabOfKind(t.kind))
    }),
  )
  const knows = h(
    'section',
    { class: 'block' },
    h('div', { class: 'block-head' }, h('h2', {}, 'What it knows')),
    h('p', { class: 'hint' }, 'Each line says where it came from. Change or delete what is out of date; mark wrong what was never true, so it is not learned again.'),
    h(
      'dl',
      { class: 'life-fields' },
      // An empty list field other than contact is left out; the line under the list adds to any field.
      groups.filter((g) => g.lines.length || g.single || g.field === 'contact').map((g) => [h('dt', {}, g.label), h('dd', {}, g.lines.length ? h('ul', { class: 'life-facts' }, g.lines.map((f) => factLine(f, t.id))) : h('p', { class: 'hint' }, 'Nothing yet.'))]),
    ),
    h('form', { class: 'life-add', onsubmit: addLine }, field, value, h('button', { type: 'submit', class: 'btn' }, icon('plus', 16), h('span', {}, 'Add'))),
  )
  const promises = page.promised.length || page.waiting.length
    ? h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', {}, 'Promises')), page.waiting.length ? [h('h3', { class: 'sub-title' }, `${t.name} promised you`), h('ul', { class: 'life-promises' }, page.waiting.map(promiseRow))] : null, page.promised.length ? [h('h3', { class: 'sub-title' }, `You promised ${t.name}`), h('ul', { class: 'life-promises' }, page.promised.map(promiseRow))] : null)
    : null
  const KIND = { contact: 'In touch', learned: 'Learned', promise: 'Promise', kept: 'Kept' }
  const timeline = h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', {}, 'Timeline')), page.timeline.length ? h('ol', { class: 'life-timeline' }, page.timeline.map((m) => h('li', {}, h('span', { class: 'life-when' }, stamp(m.at)), h('span', { class: 'life-moment' }, h('span', { class: 'row-kind' }, KIND[m.kind] ?? m.kind), ' ', m.text)))) : h('p', { class: 'hint' }, 'Nothing yet.'))
  const old = earlierFacts(page.facts)
  const earlier = old.length ? h('details', { class: 'earlier' }, h('summary', {}, `Earlier lines (${old.length})`), h('ul', { class: 'rows' }, old.map((f) => h('li', { class: 'row' }, h('span', { class: 'row-main' }, `${f.label}: ${f.value}`), h('span', { class: 'row-side' }, `${STATUS_WORDS[f.status] ?? f.status} ${stamp(f.updated)}`))))) : null
  const related = page.related.length ? h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', {}, t.kind === 'person' ? 'Projects' : 'People')), h('div', { class: 'life-cards' }, page.related.map(card))) : null
  put(root, back, title, meta, tools, knows, promises, timeline, related, earlier)
}

function draw() {
  if (!root || root.hidden) return
  if (wanted) drawPage()
  else drawList()
}

export default {
  id: 'life',
  label: 'People',
  icon: 'people',
  when: available,
  /** How many people are late with a promise to you. Quiet: it is something to know, not something blocking. */
  badge: () => state.snap?.parts?.life?.late ?? 0,
  quietBadge: true,
  init(el) {
    root = el
    root.classList.add('life-view')
    on('changed', (what) => (what === 'life' || what === 'loops') && !root.hidden && load())
  },
  show(parts) {
    const [first, second] = parts
    if (first && second) {
      if (!wanted || wanted[0] !== first || wanted[1] !== second) page = null
      wanted = [first, second]
    } else {
      wanted = null
      page = null
      if (first && TABS.some((t) => t.id === first)) tab = first
    }
    editing = false
    draw()
    load()
  },
  hide() {
    editing = false
  },
  /** Each person and project is a place the palette can jump to. */
  places: () =>
    ['person', 'project'].flatMap((kind) => (data?.things?.[kind] ?? []).map((c) => ({ kind: KIND_WORDS[kind], label: c.name, hint: c.summary[0] ?? '', path: ['life', kind, String(c.id)] }))),
}
