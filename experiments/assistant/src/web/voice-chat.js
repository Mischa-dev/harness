// Talking with the assistant in the Chat view: push to talk, or hands-free. The browser turns
// speech into text (SpeechRecognition) and reads the answer aloud (speechSynthesis), so this
// costs nothing and needs no key. What is said goes to POST /api/talk and arrives on the
// channel "voice", whose answers are short and written to be heard (src/parts/pocket.ts).
//
// The logic is voice-controller.js; this file connects it to the browser and draws it: the
// Talk button in the composer, the bar with the big button above it, and the panel with the
// settings (language, voice, speed, read answers aloud) and this device's notifications.
// The settings are this browser's own (voices differ per device), kept in localStorage.
//
// Where the browser cannot turn speech into text (Firefox), the bar says so and offers the
// voice note instead: recorded here, turned into text by the assistant when voice notes are
// set up (src/parts/voice.ts, docs/voice.md).
//
// view-chat.js mounts it: talkButton() in the composer row, talkBar() above the composer,
// openTalk() for the address #/chat/talk, useVoiceNotes() to hand over its recorder.

import { button, h, put, s, segmented } from './dom.js'
import { pocketSection } from './pocket.js'
import { api, on } from './state.js'
import { panel, toast } from './ui.js'
import { createVoiceController, speechChunks } from './voice-controller.js'

const SETTINGS = 'assistant:voice'
const DEFAULTS = { lang: '', voice: '', rate: 1, readAloud: true, mode: 'push' }

const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition
const synth = globalThis.speechSynthesis
export const canListen = () => typeof Recognition === 'function'
export const canSpeak = () => !!synth && typeof SpeechSynthesisUtterance === 'function'

function load() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS) ?? '{}') }
  } catch {
    return { ...DEFAULTS }
  }
}
let settings = load()
function save(change) {
  settings = { ...settings, ...change }
  try {
    localStorage.setItem(SETTINGS, JSON.stringify(settings))
  } catch {
    // No storage: the settings last until the page closes.
  }
}
const language = () => settings.lang || document.documentElement.lang || navigator.language || 'en-US'

// --- the browser's ear and voice ----------------------------------------------------------------------

function makeEar() {
  let rec = null
  return {
    start(continuous) {
      rec = new Recognition()
      rec.lang = language()
      rec.continuous = continuous
      rec.interimResults = true
      rec.maxAlternatives = 1
      rec.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++) controller.heard(e.results[i][0]?.transcript ?? '', e.results[i].isFinal)
      }
      rec.onerror = (e) => controller.failed(e.error)
      rec.onend = () => {
        rec = null
        controller.ended()
      }
      try {
        rec.start()
      } catch {
        rec = null
        controller.failed('start')
        controller.ended()
      }
    },
    stop: () => rec?.stop(),
    abort: () => rec?.abort(),
  }
}

/** The voice picked in the settings, if this device has it. */
const pickedVoice = () => (settings.voice ? synth?.getVoices().find((v) => v.voiceURI === settings.voice) : undefined)

function makeVoice() {
  return {
    speak(text, done) {
      synth.cancel()
      const parts = speechChunks(text)
      let left = parts.length
      if (!left) return done()
      for (const part of parts) {
        const u = new SpeechSynthesisUtterance(part)
        u.lang = language()
        u.rate = Number(settings.rate) || 1
        const voice = pickedVoice()
        if (voice) u.voice = voice
        const finished = () => {
          left--
          if (!left) done()
        }
        u.onend = finished
        u.onerror = finished
        synth.speak(u)
      }
    },
    cancel: () => synth.cancel(),
  }
}

/** Some phones only let a page speak after a tap. An empty word on the first tap opens that door. */
let unlocked = false
function unlock() {
  if (unlocked || !canSpeak()) return
  unlocked = true
  const u = new SpeechSynthesisUtterance('')
  u.volume = 0
  synth.speak(u)
}

// --- the controller -----------------------------------------------------------------------------------

/** The bar above the composer, whether it is open, and the parts of it that change (made once by build()). */
let bar = null
let open = false
let parts = null
/** view-chat.js hands over its voice note recorder, for browsers that cannot listen. */
let notes = { record: null, can: () => false }

let view = { state: 'idle', mode: settings.mode, heard: '', problem: '', speaking: '', sent: '' }
const controller = createVoiceController({
  ear: canListen() ? makeEar() : { start() {}, stop() {}, abort() {} },
  voice: canSpeak() ? makeVoice() : null,
  send: (text) => api('/api/talk', { body: { text } }),
  readAloud: () => settings.readAloud,
  onChange: (next) => {
    view = next
    draw()
  },
})
controller.setMode(settings.mode)

// An answer to what was said is read aloud; a failure note for that turn too, so silence never hides one.
on('message', (m) => {
  if (!m.event) return
  if (m.role === 'assistant' || (m.role === 'note' && m.channel === 'error')) controller.reply(m.event, m.text)
})
// Leaving the page or the view ends the conversation: the microphone is never left on unseen.
window.addEventListener('pagehide', () => controller.stop())
document.addEventListener('visibilitychange', () => document.hidden && controller.stop())

// --- drawing ------------------------------------------------------------------------------------------

export function useVoiceNotes(record, can) {
  notes = { record, can }
}

/** A sound wave, drawn like the other icons. */
const waveIcon = (size = 18) =>
  s('svg', { class: 'icon', viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.75, 'stroke-linecap': 'round', 'aria-hidden': 'true', focusable: 'false' }, s('path', { d: 'M4 10v4 M8 7v10 M12 4v16 M16 7v10 M20 10v4' }))
const gearIcon = (size = 18) =>
  s('svg', { class: 'icon', viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' }, s('path', { d: 'M4 7h9 M17 7h3 M4 17h3 M11 17h9 M15 4.5v5 M9 14.5v5' }))

const WORDS = {
  idle: (mode) => (mode === 'push' ? 'Hold the button and speak. Let go to send.' : 'Tap the button to start talking.'),
  listening: (mode) => (mode === 'push' ? 'Listening. Let go to send.' : 'Listening. It sends when you pause.'),
  thinking: () => 'Thinking about it.',
  speaking: (mode) => (mode === 'push' ? 'Speaking. Press to cut in.' : 'Speaking. Just talk, or tap, to cut in.'),
}
const PROBLEMS = {
  'not-allowed': 'The microphone is blocked for this page. Allow it in the site settings of the browser, then try again.',
  'no-microphone': 'No microphone was found.',
  network: 'The browser could not reach its speech service. Check the connection, or type instead.',
  send: 'What you said could not be sent. It is not lost: try again, or type it.',
  silence: 'Stopped listening after a while of silence. Tap to start again.',
  start: 'The microphone could not start. Try again in a moment.',
  'language-not-supported': 'The browser cannot recognise speech in this language. Pick another one in the voice settings.',
}

/** The Talk button in the composer. Hidden when this browser can neither listen nor record a voice note. */
export function talkButton() {
  const control = h('button', { type: 'button', class: 'btn btn-quiet btn-icon talk-toggle', title: 'Talk by voice', 'aria-label': 'Talk by voice', 'aria-pressed': 'false', onclick: () => (open ? closeTalk() : openTalk()) }, waveIcon(17))
  const update = () => {
    control.hidden = !canListen() && !notes.can()
    control.setAttribute('aria-pressed', String(open))
  }
  update()
  on('ready', update)
  talkButton.update = update
  return control
}

/** The bar above the composer. Hidden until talk is opened. */
export function talkBar() {
  bar = h('section', { class: 'talk', hidden: true, 'aria-label': 'Voice chat' })
  draw()
  return bar
}

export function openTalk() {
  if (!bar) return
  open = true
  bar.hidden = false
  bar.closest('.composer-wrap')?.classList.add('is-talking')
  talkButton.update?.()
  draw()
  // A keyboard can hold Space at once. On a touch screen focus would only draw a ring around the button.
  if (matchMedia('(pointer: fine)').matches) bar.querySelector('.talk-button')?.focus({ focusVisible: false })
}

export function closeTalk() {
  controller.stop()
  open = false
  if (bar) {
    bar.hidden = true
    bar.closest('.composer-wrap')?.classList.remove('is-talking')
  }
  talkButton.update?.()
}

/** What the big button says in each state. */
function buttonWord() {
  const push = view.mode === 'push'
  const state = view.state
  return state === 'speaking' ? 'Cut in' : state === 'listening' ? (push ? 'Release to send' : 'Stop talking') : state === 'thinking' ? (push ? 'Speak again' : 'Stop') : push ? 'Hold to talk' : 'Start talking'
}

/**
 * The big button. It is made once and only its words and look change: while it is held down
 * the state changes under the finger, and a new element there would never hear the release.
 */
function bigButton() {
  const control = h('button', { type: 'button', class: 'talk-button' }, waveIcon(30), h('span', { class: 'talk-button-word' }))
  const push = () => view.mode === 'push'
  // Held down to talk: by pointer, or by holding Space. A click that no press came before (Enter, a screen
  // reader) starts listening, and the next one sends.
  let held = false
  let spaceUp = false
  const down = (e) => {
    if (!push() || held) return
    e.preventDefault()
    held = true
    unlock()
    if (e.pointerId !== undefined) control.setPointerCapture?.(e.pointerId)
    controller.press()
  }
  const up = () => {
    if (!push() || !held) return
    held = false
    controller.release()
  }
  control.addEventListener('pointerdown', down)
  control.addEventListener('pointerup', up)
  control.addEventListener('pointercancel', up)
  control.addEventListener('keydown', (e) => e.key === ' ' && !e.repeat && down(e))
  control.addEventListener('keyup', (e) => {
    if (e.key !== ' ') return
    // Letting go of Space also clicks the button; that click is not a second press.
    spaceUp = true
    setTimeout(() => (spaceUp = false), 0)
    up()
  })
  control.addEventListener('contextmenu', (e) => e.preventDefault())
  control.addEventListener('click', (e) => {
    if (spaceUp) {
      spaceUp = false
      return
    }
    unlock()
    if (!push()) return controller.press()
    if (e.detail === 0 && !held) return view.state === 'listening' ? controller.release() : controller.press()
  })
  return control
}


function build() {
  const word = h('p', { class: 'talk-word', role: 'status', 'aria-live': 'polite' })
  const dot = h('span', { class: 'talk-dot', 'aria-hidden': 'true' })
  const heard = h('p', { class: 'talk-heard' })
  const big = bigButton()
  const modes = h('div', { class: 'talk-modes' })
  const note = h('p', { class: 'hint talk-note' }, 'Answers are shown, not read aloud. The voice settings change that.')
  put(
    bar,
    h('div', { class: 'talk-head' }, dot, word, h('button', { type: 'button', class: 'btn btn-quiet btn-icon', title: 'Voice settings', 'aria-label': 'Voice settings', onclick: openVoiceSettings }, gearIcon(17)), button('', closeTalk, { kind: 'quiet', icon: 'close', title: 'Close voice chat' })),
    heard,
    h('div', { class: 'talk-row' }, modes, big, h('span', { class: 'talk-spacer', 'aria-hidden': 'true' })),
    note,
  )
  parts = { word, dot, heard, big, modes, note, mode: '' }
}

function draw() {
  if (!bar || bar.hidden) return
  if (!canListen()) {
    parts = null
    put(
      bar,
      h('div', { class: 'talk-head' }, h('p', { class: 'talk-word' }, 'This browser cannot turn speech into text by itself.'), button('', closeTalk, { kind: 'quiet', icon: 'close', title: 'Close voice chat' })),
      h('p', { class: 'hint' }, notes.can() ? 'Record a voice note instead: the microphone button in the message box. It goes with your next message, and is turned into text when voice notes are set up. Chrome, Edge and Safari can do live voice chat.' : 'Chrome, Edge and Safari can do live voice chat. Here you can type, or set up voice notes.'),
      notes.can() && notes.record ? h('div', { class: 'talk-row talk-row-fallback' }, button('Record a voice note', () => notes.record(), { kind: 'primary', icon: 'mic' }), button('Voice settings', openVoiceSettings, { kind: 'quiet', small: true })) : null,
    )
    return
  }
  if (!parts) build()
  const words = view.problem ? PROBLEMS[view.problem] ?? `Voice chat stopped: ${view.problem}.` : WORDS[view.state](view.mode)
  const heard = view.state === 'listening' ? view.heard : view.state === 'thinking' ? view.sent : ''
  if (parts.word.textContent !== words) parts.word.textContent = words
  parts.word.classList.toggle('talk-problem', !!view.problem)
  parts.dot.className = `talk-dot talk-dot-${view.state}`
  parts.heard.textContent = heard ? `“${heard}”` : ''
  parts.heard.classList.toggle('is-empty', !heard)
  const label = buttonWord()
  parts.big.className = `talk-button talk-${view.state}`
  parts.big.setAttribute('aria-label', label)
  parts.big.title = label
  parts.big.querySelector('.talk-button-word').textContent = label
  parts.note.hidden = !!settings.readAloud || !canSpeak()
  // The mode switch is drawn again only when the mode changed, so it is never swapped mid-tap.
  if (parts.mode !== view.mode) {
    parts.mode = view.mode
    put(parts.modes, segmented([{ value: 'push', label: 'Hold to talk' }, { value: 'hands-free', label: 'Hands-free' }], view.mode, (mode) => {
      save({ mode })
      controller.setMode(mode)
    }, 'How to talk'))
  }
}

// --- the settings panel -------------------------------------------------------------------------------

const LANGUAGES = ['en-US', 'en-GB', 'es-ES', 'de-DE', 'fr-FR', 'nl-NL', 'it-IT', 'pt-BR', 'ja-JP', 'zh-CN']

/** Voice, language, speed and reading aloud for this browser, and notifications on this device. */
export function openVoiceSettings() {
  const sheet = panel('Voice and notifications')
  const languages = [...new Set([...(navigator.languages ?? []), ...LANGUAGES])]
  const langSelect = h('select', { class: 'input', 'aria-label': 'Language' }, h('option', { value: '' }, `The page's language (${document.documentElement.lang || navigator.language})`), languages.map((code) => h('option', { value: code, selected: code === settings.lang }, code)))
  const voiceSelect = h('select', { class: 'input', 'aria-label': 'Voice' })
  const fillVoices = () => {
    const lang = language().toLowerCase().split('-')[0]
    const voices = (synth?.getVoices() ?? []).filter((v) => v.lang.toLowerCase().startsWith(lang))
    put(voiceSelect, h('option', { value: '' }, 'The browser picks one'), voices.map((v) => h('option', { value: v.voiceURI, selected: v.voiceURI === settings.voice }, `${v.name}${v.localService ? '' : ' (online)'}`)))
  }
  fillVoices()
  synth?.addEventListener?.('voiceschanged', fillVoices)
  langSelect.addEventListener('change', () => {
    save({ lang: langSelect.value, voice: '' })
    fillVoices()
  })
  voiceSelect.addEventListener('change', () => save({ voice: voiceSelect.value }))
  const rateValue = h('span', { class: 'talk-rate-value' }, `${Number(settings.rate).toFixed(1)}×`)
  const rate = h('input', { type: 'range', class: 'talk-rate', min: '0.6', max: '1.8', step: '0.1', value: String(settings.rate), 'aria-label': 'Speed' })
  rate.addEventListener('input', () => {
    save({ rate: Number(rate.value) })
    rateValue.textContent = `${Number(rate.value).toFixed(1)}×`
  })
  const aloud = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(!!settings.readAloud), 'aria-label': 'Read answers aloud', onclick: () => {
    save({ readAloud: !settings.readAloud })
    aloud.setAttribute('aria-checked', String(settings.readAloud))
    draw()
  } }, h('span', { class: 'switch-knob' }))
  const tryIt = () => {
    if (!canSpeak()) return toast('This browser cannot read text aloud.', 'error')
    unlock()
    makeVoice().speak('This is how answers will sound.', () => {})
  }
  const row = (label, control, hint) => h('label', { class: 'talk-field' }, h('span', { class: 'talk-field-label' }, label), control, hint ? h('span', { class: 'hint' }, hint) : null)
  put(
    sheet.body,
    h('h3', { class: 'talk-section-title' }, 'Voice'),
    !canListen() ? h('p', { class: 'hint' }, 'This browser cannot turn speech into text, so voice chat is off here. Reading answers aloud still works where the browser can speak.') : null,
    row('Language', langSelect, 'What you speak, and what it reads aloud in.'),
    canSpeak() ? row('Voice', voiceSelect, 'The voices this device has for that language.') : h('p', { class: 'hint' }, 'This browser cannot read text aloud.'),
    canSpeak() ? row('Speed', h('span', { class: 'talk-rate-row' }, rate, rateValue)) : null,
    canSpeak() ? h('div', { class: 'talk-field talk-field-switch' }, h('span', { class: 'talk-field-label' }, 'Read answers aloud'), aloud) : null,
    canSpeak() ? button('Try the voice', tryIt, { small: true, icon: 'play' }) : null,
    h('p', { class: 'hint talk-privacy' }, 'Your browser turns speech into text, and may send the sound to its maker to do so. The assistant gets only the words. These settings are kept in this browser only.'),
    h('h3', { class: 'talk-section-title' }, 'Notifications on this device'),
    pocketSection(),
  )
}
