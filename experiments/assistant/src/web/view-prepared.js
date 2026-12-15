// "Ready": everything the assistant prepared for you before you asked (prepared.js draws
// each draft). Open drafts first, the one the assistant touched last on top; "Earlier" underneath shows the ones
// that closed and why. The view exists only when the prepared part is loaded.

import { empty, h, put } from './dom.js'
import { plural } from './format.js'
import { available, counts, draftList, earlierRow, leftView, load, loadEarlier, prepared } from './prepared.js'
import { on, state } from './state.js'

let root, listBox, emptyBox, earlierBox, earlierList, lead
let renderList = () => {}
let wanted = ''

function render() {
  if (!root || root.hidden) return
  const name = state.snap?.name ?? 'The assistant'
  const open = prepared.open
  lead.textContent = open?.length ? `${plural(open.length, 'draft')} ${open.length === 1 ? 'is' : 'are'} ready. Each one says what it is about and why now. Nothing is sent until you press Do it.` : ''
  lead.hidden = !open?.length
  renderList()
  const nothing = !!open && !listBox.childElementCount
  emptyBox.hidden = !nothing
  if (nothing && !emptyBox.childElementCount) put(emptyBox, prepared.error ? empty('The drafts could not be loaded.', prepared.error) : empty('Nothing is prepared right now.', `When ${name} sees something coming that you will have to answer or write (a message waiting for a reply, a meeting that needs a document, a form with a deadline), it prepares a draft and puts it here, with why it thinks you need it. You edit, copy or hand it back; nothing is ever sent from this page.`))
  if (earlierBox.open && prepared.earlier) put(earlierList, prepared.earlier.length ? h('ul', { class: 'rows' }, prepared.earlier.slice(0, 40).map(earlierRow)) : h('p', { class: 'hint' }, 'Nothing has closed yet. Drafts you finished, put aside, or that it withdrew show here with the reason.'))
  // Asked for by its number (from the palette): bring that draft into sight once.
  if (wanted) {
    const el = [...listBox.children].find((child) => child.dataset.key === wanted)
    if (el) {
      wanted = ''
      el.scrollIntoView({ block: 'start', behavior: 'smooth' })
      el.classList.add('is-wanted')
      setTimeout(() => el.classList.remove('is-wanted'), 2200)
    }
  }
}

export default {
  id: 'ready',
  label: 'Ready',
  icon: 'ready',
  when: available,
  /** How many drafts wait. Shown quietly: a draft is an offer, not something that blocks work. */
  badge: () => counts().open,
  quietBadge: true,
  init(el) {
    root = el
    lead = h('p', { class: 'lead', hidden: true })
    listBox = h('div', { class: 'preps' })
    emptyBox = h('div', { class: 'block', hidden: true })
    earlierList = h('div', { class: 'prep-earlier-list' }, h('p', { class: 'hint' }, 'Loading'))
    earlierBox = h('details', { class: 'earlier' }, h('summary', {}, 'Earlier'), h('p', { class: 'hint' }, 'Drafts that closed, and why. None of them was sent from here.'), earlierList)
    earlierBox.addEventListener('toggle', () => earlierBox.open && loadEarlier())
    renderList = draftList(listBox, { roomy: true })
    put(el, h('h1', { class: 'view-title' }, 'Ready for you'), lead, listBox, emptyBox, earlierBox)
    on('prepared', render)
    on('state', render)
  },
  show([id]) {
    if (id) wanted = id
    render()
    load()
  },
  /** Leaving: an "Updated" note that was on screen has been seen, and is gone next time. */
  hide: leftView,
  /** Each open draft is a place the palette can jump to. */
  places: () => (prepared.open ?? []).map((item) => ({ kind: 'Draft', label: item.title, hint: item.why, path: ['ready', String(item.id)] })),
}
