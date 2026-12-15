// "Ready for you": drafts the assistant prepared before being asked (GET /api/prepared).
// This file loads them and draws one draft; the Now view shows the first few and
// view-prepared.js shows them all.
//
// Each draft shows, in this order: what it is about, why it is worth your time, what the
// assistant suggests and why that, then the text, which is edited in place and saved as you
// type. Two rules this file keeps:
//   - Your text is never replaced without a tap. When the assistant has a newer version of a
//     draft you edited, both are shown and you choose.
//   - Nothing on this page sends anything by itself. "Do it" asks the assistant to carry the
//     draft out, sending included, and what it then does shows under What it did on Now.
//
// A new button is one more entry in the actions row of draw(); a new kind of draft needs a
// word in KINDS.

import { diffView, lineDiff, withContext } from './diff.js'
import { button, copyText, h, icon, keyed, put } from './dom.js'
import { relative, when } from './format.js'
import { api, emit, has, now, on, state, tz } from './state.js'
import { holder, tip, toast } from './ui.js'

const KINDS = { reply: 'Reply', document: 'Document', action: 'Action', note: 'Note' }
const SEEN = 'assistant:prepared-seen'

export const available = () => has('GET', '/api/prepared')

/** What is known: the open drafts, the closed ones (once asked for), and why loading failed. */
export const prepared = { open: null, earlier: null, error: '' }

/** What you typed and the server has not confirmed yet, by draft id. It survives a redraw and a change of view. */
const typed = new Map()
/**
 * The server's text each drawn draft was last brought in step with, and a number that goes up
 * when the server's text moved on. A draft is drawn again for a new text from the assistant,
 * never for your own typing or your own save: that would take the cursor away mid-word.
 */
const synced = new Map()
const version = new Map()
function textVersion(item) {
  if (!synced.has(item.id)) synced.set(item.id, item.draft)
  if (!typed.has(item.id) && synced.get(item.id) !== item.draft) {
    synced.set(item.id, item.draft)
    version.set(item.id, (version.get(item.id) ?? 0) + 1)
  }
  return version.get(item.id) ?? 0
}
/** "Updated" notes that are on screen in this visit: they stay until you leave, even once counted as seen. */
const showing = new Set()

const stamp = (value) => (typeof value === 'number' ? value : value ? Date.parse(value) : 0)

function seen() {
  try {
    return JSON.parse(localStorage.getItem(SEEN) ?? '{}') ?? {}
  } catch {
    return {}
  }
}
function markSeen(item) {
  // The server keeps "seen" itself when it can, so the note is gone on every screen, not only this one.
  if (typeof item.seen === 'boolean') {
    if (!item.seen) api(`/api/prepared/${encodeURIComponent(item.id)}/seen`, { body: {} }).catch(() => {})
    return
  }
  try {
    const all = seen()
    all[item.id] = item.revision
    // Only drafts that still exist are remembered, so this never grows.
    const known = new Set([...(prepared.open ?? []), ...(prepared.earlier ?? [])].map((i) => String(i.id)))
    for (const id of Object.keys(all)) if (!known.has(id)) delete all[id]
    localStorage.setItem(SEEN, JSON.stringify(all))
  } catch {
    // No storage (a private window): the note shows again next visit.
  }
}
/** True while "Updated: …" should show on a draft: it was refreshed, you have not edited it, and you have not seen the note. */
const isFresh = (item) => !!item.changeNote && !item.edited && !item.update && ((typeof item.seen === 'boolean' ? !item.seen : seen()[item.id] !== item.revision) || showing.has(`${item.id}:${item.revision}`))

/**
 * Where each draft stands in the list. A draft moves to the top when the assistant wrote a new
 * version of it, and never because you typed in it: the list must not shuffle under your cursor.
 */
const ranks = new Map()
function rank(item) {
  const key = `${item.revision}:${item.update ? 1 : 0}`
  const had = ranks.get(item.id)
  if (!had || had.key !== key) ranks.set(item.id, { key, at: stamp(item.update?.at) || stamp(item.updated) || stamp(item.created) })
  return ranks.get(item.id).at
}

/** How many drafts wait, and how many of them changed since you last looked: for the badge. */
export const counts = () => ({ open: state.snap?.parts?.prepared?.open ?? prepared.open?.length ?? 0, updated: state.snap?.parts?.prepared?.updated ?? 0 })

let loading = null
export function load() {
  if (!available()) return Promise.resolve()
  loading ??= api('/api/prepared?status=open')
    .then((data) => {
      prepared.open = (data.items ?? []).filter((item) => item.status === 'ready')
      prepared.error = ''
    })
    .catch((e) => {
      prepared.error = e.message
      prepared.open ??= []
    })
    .finally(() => {
      loading = null
      emit('prepared')
    })
  return loading
}

export async function loadEarlier() {
  try {
    prepared.earlier = ((await api('/api/prepared?status=all')).items ?? []).filter((item) => item.status !== 'ready').sort((a, b) => stamp(b.updated) - stamp(a.updated))
  } catch (e) {
    prepared.earlier = []
    toast(e.message, 'error', 'prepared')
  }
  emit('prepared')
}

on('changed', (what) => {
  if (what !== 'prepared') return
  load()
  if (prepared.earlier) loadEarlier()
})
on('ready', load)
// The count in the state is cheap to compare: a change there means the list is stale, even if the stream missed it.
let lastCount = ''
on('state', (snap) => {
  const sig = JSON.stringify(snap.parts?.prepared ?? null)
  if (sig !== lastCount && lastCount) load()
  lastCount = sig
})

/** Put a draft the server just answered with in place of the one we had. */
function take(item) {
  if (!item || !prepared.open) return
  const at = prepared.open.findIndex((i) => i.id === item.id)
  if (item.status !== 'ready') {
    if (at >= 0) prepared.open.splice(at, 1)
  } else if (at >= 0) prepared.open[at] = item
  else prepared.open.push(item)
}

/** A file's last two folders and its name: enough to know which one is meant. The whole path is in the tooltip. */
const shortPath = (path) => {
  const parts = String(path).split('/').filter(Boolean)
  return parts.length > 3 ? `…/${parts.slice(-3).join('/')}` : String(path)
}

// --- one draft ------------------------------------------------------------------------------------

function grow(area, max) {
  area.style.height = 'auto'
  area.style.height = `${Math.min(area.scrollHeight + 2, max)}px`
}

function draw(item, { held, name, roomy }) {
  const mine = typed.get(item.id)
  /** The newest copy of this draft: its revision moves on with every save. */
  const current = () => (prepared.open ?? []).find((i) => i.id === item.id) ?? item
  const area = h('textarea', { class: 'prep-text', spellcheck: 'true', 'aria-label': `The draft: ${item.title}`, value: mine?.text ?? item.draft ?? '' })
  const status = h('span', { class: 'prep-status', 'aria-live': 'polite' })
  const max = () => (roomy ? Math.max(260, Math.round(window.innerHeight * 0.6)) : 240)
  const note = h('input', { class: 'input', type: 'text', placeholder: 'A note for it (optional)', 'aria-label': 'A note for it' })
  const less = h('button', { type: 'button', class: 'prep-less', 'aria-pressed': 'false', title: 'When this is on, "Not useful" also tells it to prepare fewer drafts like this one.', onclick: () => less.setAttribute('aria-pressed', String(less.getAttribute('aria-pressed') !== 'true')) }, h('span', { class: 'prep-less-box', 'aria-hidden': 'true' }), 'and fewer like this')
  const el = h('article', { class: `prep prep-kind-${item.kind}`, 'aria-label': `Prepared ${KINDS[item.kind]?.toLowerCase() ?? 'draft'}: ${item.title}`, data: { id: item.id } })

  const say = () => {
    const pending = typed.get(item.id)
    status.textContent = pending?.failed ? `Not saved: ${pending.failed}` : pending?.saving ? 'Saving' : pending ? 'Not saved yet' : current().edited ? 'Edited by you. Saved.' : ''
    status.classList.toggle('late', !!pending?.failed)
  }

  // Saved a moment after the typing stops, and when the box is left. The revision says which version the edit was made on.
  let timer
  const save = async () => {
    clearTimeout(timer)
    const pending = typed.get(item.id)
    if (!pending || pending.saving) return
    pending.saving = true
    pending.failed = ''
    say()
    const sent = pending.text
    try {
      const result = await api(`/api/prepared/${encodeURIComponent(item.id)}`, { method: 'PUT', body: { draft: sent, revision: current().revision } })
      if (result?.ok === false) throw Error(result.text || 'the assistant changed this draft meanwhile')
      synced.set(item.id, sent)
      if (result?.item) take(result.item)
      else Object.assign(current(), { edited: true, draft: sent })
      if (typed.get(item.id)?.text === sent) typed.delete(item.id)
      else typed.get(item.id).saving = false
      // Once you have changed it, "Updated" is no longer news.
      el.querySelector('.prep-notice-updated')?.remove()
    } catch (e) {
      pending.saving = false
      pending.failed = e.message
      // The list is read again: if the assistant has a newer version, it is offered beside your text, which stays.
      load()
    }
    say()
    if (typed.has(item.id) && !typed.get(item.id).failed) timer = setTimeout(save, 900)
  }
  area.addEventListener('input', () => {
    typed.set(item.id, { ...typed.get(item.id), text: area.value, failed: '' })
    grow(area, max())
    say()
    clearTimeout(timer)
    timer = setTimeout(save, 900)
  })
  area.addEventListener('blur', async () => {
    if (typed.has(item.id)) await save()
    // Anything that changed on the server while you typed was held back; show it now.
    emit('prepared')
  })

  /** One tap on a button: send it, say what happened in place of the draft, and let the draft leave the list. */
  const press = (action, body, said, next) => async (e) => {
    const controls = [...el.querySelectorAll('button, input, textarea')]
    const control = e.currentTarget
    for (const c of controls) c.disabled = true
    try {
      if (typed.has(item.id)) await save()
      // "Do it" and "take the update" name the version on screen, so a press on a stale copy is refused, not carried out.
      const pinned = action === 'do' || action === 'take-update' ? { revision: current().revision } : {}
      const result = await api(`/api/prepared/${encodeURIComponent(item.id)}/${action}`, { body: { ...body(), ...pinned } })
      if (result?.ok === false) throw Error(result.text || 'That did not work.')
      typed.delete(item.id)
      if (action === 'take-update' || action === 'keep-mine') synced.delete(item.id)
      if (result?.item?.status === 'ready') {
        // Still open (an update was taken or turned down): show it as it is now.
        take(result.item)
        toast(result.text || said, 'ok', 'prepared')
        for (const c of controls) c.disabled = false
        emit('prepared')
      } else {
        held.hold(el, String(item.id), result?.text || said, next)
        if (prepared.open) prepared.open = prepared.open.filter((i) => i.id !== item.id)
      }
      load()
    } catch (err) {
      toast(err.message, 'error', 'prepared')
      for (const c of controls) c.disabled = false
      control.focus()
    }
  }
  const noteOf = () => (note.value.trim() ? { note: note.value.trim() } : {})

  // --- the notes above the text: "updated" for an untouched draft, "a newer version" for an edited one ---
  let notice = null
  if (item.update) {
    const diffBox = h('div', { class: 'prep-diff', hidden: true })
    const see = button('See and take the update', () => {
      if (!diffBox.hidden) {
        diffBox.hidden = true
        keep.hidden = false
        see.querySelector('span').textContent = 'See and take the update'
        return
      }
      const lines = withContext(lineDiff(area.value, item.update.draft ?? ''))
      put(
        diffBox,
        h('p', { class: 'prep-diff-lead' }, 'What taking the update would change in your text: lines marked − are yours and would go, lines marked + are new.'),
        lines.length ? diffView(lines, 'Your text against the newer version') : h('p', { class: 'hint' }, 'No difference: the newer version says the same as your text.'),
        item.update.suggestion?.label && item.update.suggestion.label !== item.suggestion?.label ? h('p', { class: 'prep-diff-lead' }, `The suggestion would become: ${item.update.suggestion.label}`) : null,
        h('div', { class: 'prep-diff-actions' }, button('Take the update', press('take-update', () => ({}), 'Took the update.', ''), { kind: 'primary', small: true, title: 'Replace your text with the newer version' }), button('Keep mine', press('keep-mine', () => ({}), 'Kept your text.', ''), { small: true, title: 'Keep your text and drop the newer version' })),
      )
      diffBox.hidden = false
      // The same choice now stands under the difference, so it is not offered twice.
      keep.hidden = true
      see.querySelector('span').textContent = 'Hide the difference'
    }, { small: true, kind: 'primary' })
    const keep = button('Keep mine', press('keep-mine', () => ({}), 'Kept your text.', ''), { small: true, title: 'Keep your text and drop the newer version' })
    notice = h(
      'div',
      { class: 'prep-notice prep-notice-newer', role: 'note' },
      icon('refresh', 17),
      h('div', { class: 'prep-notice-main' }, h('p', { class: 'prep-notice-title' }, 'A newer version is available', item.update.note ? `: ${item.update.note}` : '.'), h('p', { class: 'prep-notice-text' }, `Your text below is untouched. ${name} wrote the newer one ${relative(stamp(item.update.at), now())}; nothing replaces yours unless you take it.`), diffBox),
      h('div', { class: 'prep-notice-actions' }, see, keep),
    )
  } else if (isFresh(item)) {
    showing.add(`${item.id}:${item.revision}`)
    notice = h('div', { class: 'prep-notice prep-notice-updated', role: 'note' }, icon('refresh', 17), h('div', { class: 'prep-notice-main' }, h('p', { class: 'prep-notice-title' }, `Updated: ${item.changeNote}`), h('p', { class: 'prep-notice-text' }, `${name} refreshed this draft ${relative(stamp(item.updated), now())}. You had not changed it.`)), h('div', { class: 'prep-notice-actions' }, button('Got it', () => {
      markSeen(item)
      showing.delete(`${item.id}:${item.revision}`)
      notice.remove()
    }, { small: true, kind: 'soft' })))
    // Counted as seen once it has been in sight for a moment. It stays where it is until you leave the view.
    if (globalThis.IntersectionObserver) {
      let sight
      const watcher = new IntersectionObserver((entries) => {
        clearTimeout(sight)
        if (entries.some((entry) => entry.isIntersecting)) sight = setTimeout(() => {
          markSeen(item)
          watcher.disconnect()
        }, 2500)
      }, { threshold: 0.6 })
      watcher.observe(notice)
    }
  }

  const suggestion = item.suggestion
  put(
    el,
    h('header', { class: 'prep-head' }, h('span', { class: 'tag tag-accent' }, KINDS[item.kind] ?? 'Draft'), item.outside && tip(h('button', { type: 'button', class: 'tag tag-warn prep-outside' }, 'from outside content'), 'This draft was made from something it read from outside: a mail, a page, a file someone else wrote. Read it as you would read that source, and check that it says what you want.'), h('span', { class: 'prep-about' }, item.about), h('span', { class: 'prep-when' }, `prepared ${relative(stamp(item.created), now())}`)),
    h('h3', { class: 'prep-title' }, item.title),
    item.why && h('p', { class: 'prep-why' }, h('span', { class: 'prep-label' }, 'Why now'), item.why),
    suggestion && h('div', { class: 'prep-suggest' }, icon(suggestion.path ? 'file' : 'bolt', 16), h('div', { class: 'prep-suggest-main' }, h('p', { class: 'prep-suggest-what' }, h('span', { class: 'prep-label' }, 'Suggestion'), suggestion.label, suggestion.path && h('code', { class: 'prep-path', title: suggestion.path }, shortPath(suggestion.path))), suggestion.reason && h('p', { class: 'prep-suggest-why' }, suggestion.reason))),
    notice,
    h('div', { class: 'prep-draft' }, area, h('div', { class: 'prep-foot' }, h('span', { class: 'prep-foot-hint' }, 'Edit it here. It saves as you type.'), status)),
    h(
      'div',
      { class: 'prep-actions' },
      button('Done', press('done', noteOf, 'Marked as handled by you.', 'It leaves the list. Nothing was sent from here.'), { kind: 'primary', icon: 'check', title: 'You handled it yourself: it leaves the list' }),
      button('Copy', (e) => copyText(area.value, e.currentTarget), { icon: 'copy', title: 'Copy the draft as it is now' }),
      button('Do it', press('do', noteOf, `Asked ${name} to do it.`, 'You can watch it under Work, and what it did shows under Now.'), { icon: 'play', title: `Ask ${name} to carry it out, sending included.` }),
      h('span', { class: 'prep-pair' }, button('Not useful', (e) => press('dismiss', () => ({ ...noteOf(), ...(less.getAttribute('aria-pressed') === 'true' ? { less: true } : {}) }), 'Put aside.', less.getAttribute('aria-pressed') === 'true' ? 'This one leaves the list, and fewer like it will be prepared.' : 'This one leaves the list. Others like it still come.')(e), { kind: 'soft', title: 'Put this draft aside' }), less),
    ),
    h('p', { class: 'card-hint' }, `Done: you handled it yourself. Do it: ${name} carries it out, sending included. Not useful: puts it aside. Nothing is sent until you press Do it.`),
    h('details', { class: 'card-note' }, h('summary', {}, 'Add a note'), note),
  )
  // The box is as tall as its text, up to a limit; sizes are known once it is on the page.
  requestAnimationFrame(() => {
    grow(area, max())
    say()
  })
  return el
}

/**
 * Keep a box in step with the open drafts. Returns render(), to call when 'prepared' fires.
 * limit: show only the first few (the Now view). roomy: let the text box grow tall (the Ready view).
 */
export function draftList(box, { limit = Infinity, roomy = false } = {}) {
  const render = () => {
    const name = state.snap?.name ?? 'The assistant'
    const open = (prepared.open ?? []).slice().sort((a, b) => rank(b) - rank(a) || stamp(b.created) - stamp(a.created))
    const items = held.place(open.slice(0, limit), (item) => String(item.id))
    keyed(
      box,
      items,
      (item) => (item.held ? item.key : String(item.id)),
      (item) => (item.held ? h('article', { class: 'prep is-answered' }) : draw(item, { held, name, roomy })),
      // What you are typing is not part of the signature: a draft is drawn again only when the server's copy changed,
      // and never while the cursor is in its text.
      (item) => {
        if (item.held || held.has(String(item.id))) return 'held'
        const drawn = [...box.children].find((el) => el.dataset.key === String(item.id))
        if (drawn && document.activeElement?.matches?.('.prep-text') && drawn.contains(document.activeElement)) return drawn.dataset.sig
        return JSON.stringify([item.id, item.status, item.update, item.changeNote, item.title, item.why, item.about, item.suggestion, item.outside, item.kind, textVersion(item), isFresh(item), name])
      },
    )
  }
  const held = holder(box, () => render())
  return render
}

/** Leaving a view: the "Updated" notes that were on screen count as seen and are gone next time. */
export function leftView() {
  showing.clear()
}

/** One closed draft, for the "Earlier" list: what it was and why it closed. Never "sent": nothing here sends. */
export function earlierRow(item) {
  const how = { done: 'Done', withdrawn: 'Withdrawn', dismissed: 'Put aside' }[item.status] ?? String(item.status)
  const fallback = { done: 'you handled it', withdrawn: 'it no longer applied', dismissed: 'you marked it not useful' }[item.status]
  const reason = String(item.closedReason || fallback || '').replace(/\.$/, '')
  return h('li', { class: 'row prep-earlier' }, h('span', { class: 'row-main' }, h('span', { class: 'prep-earlier-title' }, item.title), h('span', { class: 'prep-earlier-why' }, ` ${how}${reason ? `: ${reason}` : ''}.`)), h('span', { class: 'row-side' }, when(stamp(item.updated), now(), tz())))
}
