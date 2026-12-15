// The conversation. Text appears as it is written (the event stream sends it piece by piece),
// Markdown is drawn by markdown.js (never as raw HTML), earlier messages load when you scroll
// up, and under each answer one line says what the turn took ("used 4 tools, 12s") and opens
// the inspector. Messages it sent unasked are marked, with what led to them.
//
// The composer: Enter sends, Shift+Enter makes a new line, "/" opens the command menu, files
// come in by the button, by paste or by dropping them, and a half-written message survives a
// reload. Sending while it works steers the turn in progress (or waits, if the settings say
// "queue"); the line under the box says which.
//
// When the voice part is loaded (GET /api/voice) and the browser can record, a microphone
// button records a voice note. The microphone is asked for only when the button is tapped,
// and the recording goes out as an ordinary attached file with the next message.
//
// The Talk button (voice-chat.js) opens voice chat above the message box: hold to talk or
// hands-free, with answers read aloud. #/chat/talk opens it directly.

import { button, copyText, h, icon, keyed, put } from './dom.js'
import { bytes, clock, dayKey, dayTitle, duration, plural } from './format.js'
import { openInspector } from './inspector.js'
import { markdown } from './markdown.js'
import { api, has, now, on, state, tz } from './state.js'
import { act, toast } from './ui.js'
import { openTalk, talkBar, talkButton, useVoiceNotes } from './voice-chat.js'

const DRAFT = 'assistant:draft'
const MAX_FILES = 25_000_000
const PAGE = 60

let root, log, thread, input, hint, menu, filesBox, fileInput, jump, stopButton, dropVeil, micButton
const messages = new Map()
/** One-line summaries of turns, by event number (GET /api/turns). */
const turns = new Map()
let noMore = false
let loadingOlder = false
let first = true
let attachments = []
let menuAt = 0
let menuItems = []

const busy = () => !!state.snap?.working.some((w) => w.lane === 'chat')
const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 140
const toBottom = () => {
  log.scrollTop = log.scrollHeight
}

// --- the thread ----------------------------------------------------------------------------------

/** "text\n\n[file: a.png] [file: b.txt]" as the dashboard stores a message with files. */
function splitFiles(text) {
  const m = /(?:^|\n\n)((?:\[file: [^\]\n]+\] ?)+)$/.exec(text)
  if (!m) return { text, files: [] }
  return { text: text.slice(0, m.index), files: [...m[1].matchAll(/\[file: ([^\]\n]+)\]/g)].map((f) => f[1]) }
}

function turnLine(m, turn) {
  if (!m.event) return null
  const parts = []
  if (turn) {
    parts.push(turn.tools ? `used ${plural(turn.tools, 'tool')}` : 'no tools')
    if (turn.refused) parts.push(`${turn.refused} held back`)
    if (turn.started && turn.finished) parts.push(duration(turn.finished - turn.started))
  }
  return h('button', { type: 'button', class: 'link turn-line', title: 'Open what it did, step by step', onclick: () => openInspector(m.event) }, icon('right', 13), parts.length ? parts.join(', ') : 'what it did')
}

function messageEl({ m, turn }) {
  const t = now()
  if (m.role === 'note') {
    const error = m.channel === 'error'
    const lines = m.text.includes('\n')
    return h('div', { class: ['note', error && 'note-error', lines && 'note-block'], role: 'note' }, lines ? h('pre', { class: 'note-text' }, m.text) : h('span', { class: 'note-text' }, m.text), h('span', { class: 'note-foot' }, clock(m.created, tz()), error && m.event ? turnLine(m, turn) : null))
  }
  const mine = m.role === 'user'
  const { text, files } = mine ? splitFiles(m.text) : { text: m.text, files: [] }
  const unasked = !mine && m.channel === 'notify'
  const why = unasked ? (turn ? turn.title : m.event ? '' : 'held during quiet time') : ''
  return h(
    'article',
    { class: `msg msg-${m.role}`, 'aria-label': mine ? 'You' : state.snap?.name ?? 'Assistant' },
    unasked && h('div', { class: 'msg-origin' }, icon('bolt', 14), h('span', {}, 'On its own'), why && h('span', { class: 'msg-why' }, why)),
    h('div', { class: 'msg-body' }, text.trim() ? markdown(text) : null, files.length ? h('ul', { class: 'chips' }, files.map((name) => h('li', { class: 'chip' }, icon('file', 14), name))) : null),
    h('div', { class: 'msg-foot' }, h('time', {}, clock(m.created, tz())), mine && m.channel && m.channel !== 'dashboard' ? h('span', {}, `from ${m.channel}`) : null, !mine && turnLine(m, turn), !mine && button('', (e) => copyText(m.text, e.currentTarget), { kind: 'quiet', small: true, icon: 'copy', title: 'Copy this message' })),
  )
}

function liveEl() {
  return h('article', { class: 'msg msg-assistant msg-live', 'aria-label': `${state.snap?.name ?? 'Assistant'}, writing`, 'aria-busy': 'true' }, h('ul', { class: 'live-tools' }), h('div', { class: 'msg-body' }), h('div', { class: 'msg-foot' }, h('span', { class: 'writing-dots' }, h('span', {}), h('span', {}), h('span', {})), h('span', { class: 'live-word' }, 'Working')))
}

function items() {
  const rows = [...messages.values()].sort((a, b) => a.id - b.id)
  const out = []
  let day = ''
  for (const m of rows) {
    const d = dayKey(m.created, tz())
    if (d !== day) out.push({ key: `d:${d}`, type: 'day', at: m.created })
    day = d
    out.push({ key: `m:${m.id}`, type: 'message', m, turn: m.event ? turns.get(m.event) : undefined })
  }
  // A turn being written shows until its answer has arrived as a message.
  for (const turn of state.live.values()) if (turn.lane === 'chat' && !rows.some((m) => m.event === turn.event && m.role === 'assistant' && m.channel === 'reply')) out.push({ key: `l:${turn.event}`, type: 'live' })
  return out
}

function render() {
  if (!root || root.hidden || !state.snap) return
  const stick = first || nearBottom()
  const list = items()
  root.querySelector('.chat-empty').hidden = list.length > 0
  root.querySelector('.chat-older').hidden = noMore || !messages.size
  keyed(
    thread,
    list,
    (item) => item.key,
    (item) => (item.type === 'day' ? h('div', { class: 'day', role: 'separator' }, h('span', {}, dayTitle(item.at, now(), tz()))) : item.type === 'live' ? liveEl() : messageEl(item)),
    (item) => (item.type === 'message' ? JSON.stringify([item.m.id, item.turn ?? 0]) : item.type),
  )
  renderLive()
  renderComposer()
  if (stick) toBottom()
  first = false
  jump.hidden = nearBottom()
  wantTurns()
}

let liveQueued = false
/** Fill the bubbles of turns in progress. Called for every piece of text, so it is batched per frame. */
function renderLive() {
  if (!root || root.hidden) return
  const stick = nearBottom()
  for (const turn of state.live.values()) {
    const el = thread.querySelector(`[data-key="l:${turn.event}"]`)
    if (!el) continue
    const tools = el.querySelector('.live-tools')
    const shown = turn.tools.slice(-3)
    if (tools.dataset.count !== String(turn.tools.length)) {
      tools.dataset.count = String(turn.tools.length)
      put(tools, turn.tools.length > 3 && h('li', { class: 'live-more' }, `${turn.tools.length - 3} earlier`), shown.map((line) => h('li', { class: 'mono' }, line)))
    }
    const body = el.querySelector('.msg-body')
    if (body.dataset.length !== String(turn.text.length)) {
      body.dataset.length = String(turn.text.length)
      put(body, turn.text ? markdown(turn.text) : null)
      el.querySelector('.live-word').textContent = turn.text ? 'Writing' : turn.tools.length ? 'Using a tool' : 'Working'
    }
  }
  if (stick) toBottom()
}

async function wantTurns() {
  const ids = [...new Set([...messages.values()].filter((m) => m.event && m.role !== 'user').map((m) => m.event))].filter((id) => {
    const known = turns.get(id)
    return !known || known.status === 'running' || known.status === 'queued'
  })
  if (!ids.length || wantTurns.busy) return
  wantTurns.busy = true
  try {
    const found = await api(`/api/turns?ids=${ids.slice(-200).join(',')}`)
    let changed = false
    for (const turn of found.turns) {
      if (JSON.stringify(turns.get(turn.id)) !== JSON.stringify(turn)) changed = true
      turns.set(turn.id, turn)
    }
    // An event with no row any more is remembered as such, so it is not asked for again.
    for (const id of ids) if (!turns.has(id)) turns.set(id, { id, status: 'gone', tools: 0, refused: 0, title: '' })
    if (changed) render()
  } catch {
    // The line under a message is a nicety: without it the message still reads.
  } finally {
    wantTurns.busy = false
  }
}

async function loadOlder() {
  if (noMore || loadingOlder || !messages.size) return
  loadingOlder = true
  const oldest = Math.min(...messages.keys())
  try {
    const older = (await api(`/api/messages?before=${oldest}&limit=${PAGE}`)).messages
    if (older.length < PAGE) noMore = true
    const before = log.scrollHeight
    for (const m of older) messages.set(m.id, m)
    render()
    // Keep the message that was at the top where it was.
    log.scrollTop += log.scrollHeight - before
  } catch (e) {
    toast(e.message, 'error')
  } finally {
    loadingOlder = false
  }
}

// --- the composer --------------------------------------------------------------------------------

function grow() {
  input.style.height = 'auto'
  input.style.height = `${Math.min(input.scrollHeight, 220)}px`
}

function renderComposer() {
  const name = state.snap?.name ?? 'It'
  const working = busy()
  stopButton.hidden = !working
  const steer = (state.config?.effective?.chat?.whileBusy ?? 'steer') === 'steer'
  const noted = attachments.some((f) => f.voice)
  hint.textContent = recording ? `Recording ${recordedFor()}. Tap the microphone again to finish. ${voiceWord()}` : noted ? `The voice note goes with your next message. ${voiceWord()}` : working ? (steer ? `${name} is working. Send now and your message steers this turn.` : `${name} is working. Your message waits until this turn is done.`) : 'Enter sends, Shift+Enter starts a new line, / lists commands.'
  // On a phone the line shows only when it says something about right now.
  hint.classList.toggle('is-busy', working || !!recording || noted)
  input.placeholder = working && steer ? `Steer ${name}` : `Message ${name}`
  renderMic()
}

// --- voice notes ---------------------------------------------------------------------------------

/** What GET /api/voice said: { provider, available, detail }. null until asked, or when the voice part is not loaded. */
let voice = null
/** While a note is being recorded: { recorder, started, timer }. */
let recording = null
const MAX_NOTE = 5 * 60_000

const canRecord = () => has('GET', '/api/voice') && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'
const recordedFor = () => {
  const sec = Math.floor((performance.now() - (recording?.started ?? performance.now())) / 1000)
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
}
/** Whether a voice note will be turned into text, in a sentence. */
const voiceWord = () => (!voice ? '' : voice.available ? voice.detail || `It is turned into text before ${state.snap?.name ?? 'it'} reads it.` : `It goes as sound only. ${voice.detail || 'Turning speech into text is not set up.'}`)

function renderMic() {
  if (!micButton) return
  micButton.hidden = !canRecord()
  if (micButton.hidden) return
  micButton.classList.toggle('is-recording', !!recording)
  micButton.setAttribute('aria-pressed', String(!!recording))
  const label = recording ? `Finish the voice note (${recordedFor()})` : `Record a voice note. ${voiceWord()}`
  micButton.title = label
  micButton.setAttribute('aria-label', label)
  micButton.querySelector('.mic-time').textContent = recording ? recordedFor() : ''
}

async function toggleVoice() {
  if (recording) return recording.recorder.stop()
  let stream
  try {
    // The browser asks for the microphone here, on the tap, and never before.
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  } catch {
    return toast('The microphone could not be used. Allow it for this page in the browser, then tap again.', 'error', 'voice')
  }
  const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t))
  const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
  const chunks = []
  recorder.addEventListener('dataavailable', (e) => e.data.size && chunks.push(e.data))
  recorder.addEventListener('stop', async () => {
    for (const track of stream.getTracks()) track.stop()
    clearInterval(recording?.timer)
    clearTimeout(recording?.limit)
    const length = recordedFor()
    recording = null
    const kind = (recorder.mimeType || type || 'audio/webm').split(';')[0]
    const blob = new Blob(chunks, { type: kind })
    if (!blob.size) {
      renderComposer()
      return toast('Nothing was recorded. Try again, a little longer.', 'error', 'voice')
    }
    const at = new Date(now())
    const name = `voice-note-${String(at.getHours()).padStart(2, '0')}${String(at.getMinutes()).padStart(2, '0')}${String(at.getSeconds()).padStart(2, '0')}.${kind.includes('mp4') ? 'm4a' : kind.includes('ogg') ? 'ogg' : 'webm'}`
    await addFiles([new File([blob], name, { type: kind })], { voice: length })
    renderComposer()
  })
  recorder.start()
  recording = { recorder, started: performance.now(), timer: setInterval(renderComposer, 1000), limit: setTimeout(() => recorder.state === 'recording' && recorder.stop(), MAX_NOTE) }
  renderComposer()
}

function renderFiles() {
  put(filesBox, attachments.map((file, at) => h('li', { class: 'chip chip-edit' }, file.url ? h('img', { class: 'thumb', src: file.url, alt: '' }) : icon(file.voice ? 'mic' : 'file', 14), h('span', {}, file.voice ? `Voice note, ${file.voice}` : file.name), h('span', { class: 'chip-size' }, bytes(file.size)), h('button', { type: 'button', class: 'chip-x', 'aria-label': `Remove ${file.voice ? 'the voice note' : file.name}`, onclick: () => {
    if (file.url) URL.revokeObjectURL(file.url)
    attachments = attachments.filter((_f, i) => i !== at)
    renderFiles()
  } }, icon('close', 13)))))
  filesBox.hidden = !attachments.length
  if (hint) renderComposer()
}

const readFile = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(Error(`${file.name} could not be read.`))
    reader.readAsDataURL(file)
  })

async function addFiles(list, extra = {}) {
  for (const file of list) {
    const total = attachments.reduce((sum, f) => sum + f.size, 0) + file.size
    if (total > MAX_FILES) {
      toast(`${file.name} does not fit: files with one message can add up to ${bytes(MAX_FILES)}.`, 'error')
      continue
    }
    try {
      attachments.push({ name: file.name || 'pasted', mimeType: file.type || 'application/octet-stream', size: file.size, data: await readFile(file), url: file.type.startsWith('image/') ? URL.createObjectURL(file) : null, ...extra })
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  renderFiles()
  input.focus()
}

function closeMenu() {
  menu.hidden = true
  menuItems = []
  input.removeAttribute('aria-activedescendant')
  input.setAttribute('aria-expanded', 'false')
}

/** While the message is just "/word", offer the commands that start with it. */
function renderMenu() {
  const m = /^\/([\w-]*)$/.exec(input.value)
  if (!m) return closeMenu()
  const typed = m[1].toLowerCase()
  menuItems = state.commands.filter((c) => c.name.startsWith(typed))
  if (!menuItems.length) return closeMenu()
  menuAt = Math.min(menuAt, menuItems.length - 1)
  put(menu, menuItems.map((c, at) => h('li', { id: `cmd-${c.name}`, role: 'option', class: 'menu-item', 'aria-selected': String(at === menuAt), onmousedown: (e) => {
    e.preventDefault()
    pick(c)
  } }, h('span', { class: 'menu-name mono' }, `/${c.usage}`), h('span', { class: 'menu-desc' }, c.description))))
  menu.hidden = false
  input.setAttribute('aria-expanded', 'true')
  input.setAttribute('aria-activedescendant', `cmd-${menuItems[menuAt].name}`)
  menu.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
}

function pick(command) {
  // A command that takes nothing more is ready to send; one with arguments waits for them.
  input.value = `/${command.name}${command.usage === command.name ? '' : ' '}`
  closeMenu()
  saveDraft()
  grow()
  input.focus()
}

const saveDraft = () => {
  try {
    if (input.value) localStorage.setItem(DRAFT, input.value)
    else localStorage.removeItem(DRAFT)
  } catch {
    // No storage (a private window): the draft lasts until the page closes.
  }
}

async function send() {
  const text = input.value.trim()
  if (!text && !attachments.length) return input.focus()
  const files = attachments.map(({ name, mimeType, data }) => ({ name, mimeType, data }))
  const wasBusy = busy()
  const kept = { value: input.value, attachments }
  input.value = ''
  attachments = []
  closeMenu()
  renderFiles()
  grow()
  saveDraft()
  try {
    const result = await api('/api/message', { body: { text, files } })
    for (const file of kept.attachments) if (file.url) URL.revokeObjectURL(file.url)
    if (result.how === 'steered') toast('Added to the turn in progress.')
    else if (result.how === 'queued' && wasBusy) toast('Queued. It answers when this turn is done.')
    toBottom()
  } catch (e) {
    // Nothing is lost: what was typed goes back in the box.
    input.value = kept.value
    attachments = kept.attachments
    renderFiles()
    grow()
    saveDraft()
    toast(e.message, 'error')
  }
}

function onKey(e) {
  if (!menu.hidden) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      menuAt = (menuAt + (e.key === 'ArrowDown' ? 1 : menuItems.length - 1)) % menuItems.length
      return renderMenu()
    }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && menuItems[menuAt] && input.value !== `/${menuItems[menuAt].name}`)) {
      e.preventDefault()
      return pick(menuItems[menuAt])
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      return closeMenu()
    }
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    send()
  }
}

// --- the view ------------------------------------------------------------------------------------

export default {
  id: 'chat',
  label: 'Chat',
  icon: 'chat',
  init(el) {
    root = el
    thread = h('div', { class: 'chat-thread' })
    const starters = ['What are you keeping an eye on for me?', '/status', '/help']
    log = h(
      'div',
      { class: 'chat-log', role: 'log', 'aria-label': 'Conversation', tabindex: 0 },
      h('div', { class: 'chat-column' }, h('div', { class: 'chat-older' }, button('Load earlier messages', () => loadOlder(), { small: true, kind: 'quiet' })), h('div', { class: 'chat-empty', hidden: true }, h('p', { class: 'empty-title' }, 'Nothing said yet.'), h('p', { class: 'empty-hint' }, 'Say hello, give it something to do, or tell it what to keep an eye on. It also works on its own and brings you what it finds.'), h('div', { class: 'starters' }, starters.map((text) => button(text, () => {
        input.value = text
        send()
      }, { small: true })))), thread),
    )
    log.addEventListener('scroll', () => {
      jump.hidden = nearBottom()
      if (log.scrollTop < 240) loadOlder()
    }, { passive: true })

    input = h('textarea', { class: 'composer-input', rows: 1, placeholder: 'Message', 'aria-label': 'Message', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'slash-menu', 'aria-autocomplete': 'list', enterkeyhint: 'send' })
    try {
      input.value = localStorage.getItem(DRAFT) ?? ''
    } catch {
      // No storage: start empty.
    }
    input.addEventListener('input', () => {
      grow()
      saveDraft()
      menuAt = 0
      renderMenu()
    })
    input.addEventListener('keydown', onKey)
    input.addEventListener('blur', () => setTimeout(closeMenu, 120))
    input.addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.files ?? [])]
      if (!files.length) return
      e.preventDefault()
      addFiles(files)
    })
    fileInput = h('input', { type: 'file', multiple: true, class: 'offscreen', tabindex: -1, 'aria-hidden': 'true' })
    fileInput.addEventListener('change', () => {
      addFiles([...fileInput.files])
      fileInput.value = ''
    })
    menu = h('ul', { class: 'menu slash-menu', id: 'slash-menu', role: 'listbox', 'aria-label': 'Commands', hidden: true })
    filesBox = h('ul', { class: 'chips composer-files', hidden: true, 'aria-label': 'Files to send' })
    hint = h('p', { class: 'composer-hint', 'aria-live': 'polite' })
    stopButton = button('Stop', (e) => act(e.currentTarget, async () => {
      const done = await api('/api/stop?lane=chat', { method: 'POST' })
      toast(done.stopped ? 'Stopped.' : 'Nothing was running.')
    }), { icon: 'stop', title: 'Stop the answer in progress', hidden: true })
    micButton = h('button', { type: 'button', class: 'btn btn-quiet btn-icon mic', hidden: true, 'aria-pressed': 'false', onclick: toggleVoice }, icon('mic', 17), h('span', { class: 'mic-time', 'aria-hidden': 'true' }))
    jump = h('button', { type: 'button', class: 'jump', hidden: true, 'aria-label': 'Go to the latest message', onclick: toBottom }, icon('down', 18))
    dropVeil = h('div', { class: 'drop-veil', hidden: true }, h('p', {}, 'Drop files to send them with your message'))

    put(
      el,
      h('h1', { class: 'offscreen' }, 'Chat'),
      log,
      h('div', { class: 'composer-wrap' }, jump, talkBar(), h('div', { class: 'composer' }, menu, filesBox, h('div', { class: 'composer-row' }, button('', () => fileInput.click(), { kind: 'quiet', icon: 'attach', title: 'Attach files' }), input, micButton, talkButton(), stopButton, button('Send', send, { kind: 'primary', icon: 'send', title: 'Send (Enter)', class: 'btn btn-primary send' })), fileInput), hint),
      dropVeil,
    )

    // Files dragged anywhere over the conversation are attached.
    let depth = 0
    const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files')
    el.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return
      depth++
      dropVeil.hidden = false
    })
    el.addEventListener('dragover', (e) => hasFiles(e) && e.preventDefault())
    el.addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1)
      if (!depth) dropVeil.hidden = true
    })
    el.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      dropVeil.hidden = true
      addFiles([...e.dataTransfer.files])
    })

    on('state', (snap) => {
      if (!messages.size && snap.messages.length < 80) noMore = true
      for (const m of snap.messages) messages.set(m.id, m)
      render()
    })
    on('message', (m) => {
      messages.set(m.id, m)
      render()
    })
    on('live', () => {
      if (!root || root.hidden) return
      // A turn that just started or ended changes the list; text arriving only fills its bubble.
      const shown = thread.querySelectorAll('[data-key^="l:"]').length
      const wanted = items().filter((item) => item.type === 'live').length
      if (shown !== wanted) return render()
      if (liveQueued) return
      liveQueued = true
      requestAnimationFrame(() => {
        liveQueued = false
        renderLive()
      })
    })
    // Whether voice notes become text is asked once the routes are known, and again when the settings change.
    const askVoice = async () => {
      voice = has('GET', '/api/voice') ? await api('/api/voice').catch(() => null) : null
      renderComposer()
    }
    on('ready', askVoice)
    on('config', askVoice)
    // Voice chat (voice-chat.js) falls back to a voice note where the browser cannot listen.
    useVoiceNotes(toggleVoice, canRecord)
    window.addEventListener('pagehide', () => recording?.recorder.stop())
  },
  show(parts = []) {
    first = true
    // #/chat/talk opens voice chat, as the installed app's "Talk" shortcut does.
    if (parts[0] === 'talk') openTalk()
    render()
    grow()
    if (matchMedia('(pointer: fine)').matches) input.focus()
  },
}
