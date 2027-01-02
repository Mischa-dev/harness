// The voice chat's logic, with no browser in it: what state the conversation is in, and what
// to do when the owner presses the button, when speech is heard, when an answer arrives and
// when it has been read aloud. voice-chat.js connects it to the browser's speech recognition
// and speech synthesis and draws it; test/pwa.test.ts drives it with stand-ins.
//
// The states:
//   idle        nothing happening
//   listening   the microphone is on and words are being turned into text
//   thinking    what was said has been sent; waiting for the answer
//   speaking    the answer is being read aloud
//
// Two ways to talk:
//   push        hold the button while you speak, let go to send (or tap to start, tap to send
//               on a screen reader). Pressing while it speaks cuts it off and listens.
//   hands-free  one tap starts a conversation: it listens, sends after a pause, reads the
//               answer, and listens again, until you tap again or say nothing for a while.
//               While it speaks it keeps listening, and words that are not its own echo
//               cut it off (barge-in).
//
// To change how it behaves, change the functions below; spokenText() decides what is read
// aloud of an answer, and isEcho() what counts as hearing itself.

/** Words that always cut a reply off, even when the reply itself contains them. */
const STOP_WORDS = ['stop', 'wait', 'enough', 'quiet', 'pause', 'hold on', 'never mind']

/** Lowercase words, without punctuation, in any script. */
const words = (text) => (String(text).toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []).map((w) => w.replace(/'/g, ''))

/**
 * True when what was heard is most likely the assistant's own voice coming back through the
 * microphone: nearly every word of it is in what is being read aloud. A stop word is never
 * echo, and neither is speech that is mostly new words.
 */
export function isEcho(heard, speaking) {
  const said = words(heard)
  if (!said.length) return true
  const phrase = said.join(' ')
  if (STOP_WORDS.some((stop) => phrase === stop || phrase.startsWith(`${stop} `))) return false
  const own = new Set(words(speaking))
  const hits = said.filter((w) => own.has(w)).length
  return hits / said.length >= 0.6
}

/**
 * The part of an answer worth reading aloud: Markdown taken out, links read by their names,
 * code and tables left in the chat with a word saying so. Lines become sentences, so the voice
 * pauses between list items.
 */
export function spokenText(markdown) {
  let text = String(markdown ?? '')
  let code = false
  let table = false
  text = text.replace(/```[\s\S]*?(```|$)/g, () => {
    code = true
    return '\n'
  })
  const lines = []
  for (let line of text.split('\n')) {
    if (/^\s*\|.*\|\s*$/.test(line)) {
      table = true
      continue
    }
    line = line
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/<?https?:\/\/[^\s>)]+>?/g, 'a link')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/^\s{0,3}#{1,6}\s+/, '')
      .replace(/^\s*>\s?/, '')
      .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')
      .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
      .replace(/(^|[^\w*])[*_](?!\s)([^*_\n]+?)[*_](?![\w*])/g, '$1$2')
      .replace(/^\s*([-*_])\1{2,}\s*$/, '')
      .trim()
    if (!line) continue
    // A line that ends without a stop gets one, so it is read as a sentence and not run into the next.
    lines.push(/[.!?:;…]$/.test(line) ? line : `${line}.`)
  }
  if (code) lines.push('The code is in the chat.')
  if (table) lines.push('The table is in the chat.')
  return lines.join(' ').replace(/\s+/g, ' ').trim()
}

/**
 * Text cut into pieces of at most `max` characters at sentence ends where it can be. Long
 * utterances stop halfway in some browsers, so an answer is read a few sentences at a time.
 */
export function speechChunks(text, max = 220) {
  const sentences = String(text).match(/[^.!?…]+[.!?…]+["')\]]*\s*|[^.!?…]+$/g) ?? []
  const out = []
  let current = ''
  for (const sentence of sentences) {
    let piece = sentence.trim()
    if (!piece) continue
    // A single sentence longer than the limit is cut at a comma or a space.
    while (piece.length > max) {
      const at = Math.max(piece.lastIndexOf(', ', max), piece.lastIndexOf(' ', max))
      const cut = at > max / 3 ? at + 1 : max
      if (current) {
        out.push(current)
        current = ''
      }
      out.push(piece.slice(0, cut).trim())
      piece = piece.slice(cut).trim()
    }
    if (current && current.length + 1 + piece.length > max) {
      out.push(current)
      current = piece
    } else current = current ? `${current} ${piece}` : piece
  }
  if (current) out.push(current)
  return out
}

/**
 * The controller. `io` is how it reaches the world:
 *   ear      { start(continuous), stop(), abort() }   the browser's speech recognition. It must
 *            call heard(text, final), failed(error) and ended() on this controller.
 *   voice    { speak(text, done), cancel() }          speech synthesis; done() once it finished.
 *            Null when the browser cannot speak: answers are then only shown.
 *   send     (text) => Promise<{ event }>             hands what was said to the assistant
 *   readAloud() => boolean                            the owner's setting
 *   now      () => milliseconds                       for the limit on restarts
 *   onChange (view) => void                           called after every change, to redraw
 */
export function createVoiceController(io) {
  const { ear, voice = null, send, readAloud = () => true, now = () => Date.now(), onChange = () => {} } = io
  const s = { state: 'idle', mode: 'push', finals: [], interim: '', problem: '', speaking: '', waitingFor: null, early: new Map(), bargeIns: 0, sent: '' }
  /** Whether the microphone should be on, and whether it is. They differ while the browser catches up. */
  let wantEar = false
  let earOn = false
  let earContinuous = false
  /** Each answer read aloud has a number, so a "done" from one that was cut off is ignored. */
  let utterance = 0
  /** When the microphone last restarted by itself, to stop a loop that hears nothing. */
  let restarts = []

  const view = () => ({ state: s.state, mode: s.mode, heard: [...s.finals, s.interim].filter(Boolean).join(' '), problem: s.problem, speaking: s.speaking, sent: s.sent, bargeIns: s.bargeIns, listening: earOn })
  const changed = () => onChange(view())
  const set = (state) => {
    s.state = state
    changed()
  }

  /** Bring the microphone in line with what is wanted. */
  function sync(continuous = s.mode === 'push') {
    if (wantEar && !earOn) {
      earOn = true
      earContinuous = continuous
      ear.start(continuous)
    } else if (!wantEar && earOn) ear.abort()
  }

  function quiet() {
    utterance++
    s.speaking = ''
    voice?.cancel()
  }

  /** After an answer, or when there was nothing to answer: listen again in hands-free, rest otherwise. */
  function after() {
    s.finals = []
    s.interim = ''
    if (s.mode === 'hands-free') {
      wantEar = true
      set('listening')
    } else {
      wantEar = false
      set('idle')
    }
    sync()
  }

  /** What was said so far goes to the assistant. */
  function flush() {
    const text = [...s.finals, s.interim].join(' ').replace(/\s+/g, ' ').trim()
    s.finals = []
    s.interim = ''
    if (!text) return after()
    wantEar = false
    s.waitingFor = 'pending'
    s.sent = text
    set('thinking')
    sync()
    Promise.resolve()
      .then(() => send(text))
      .then((result) => {
        if (s.state !== 'thinking' || s.waitingFor !== 'pending') return
        // A command is answered at once and starts no turn: nothing to wait for.
        if (!result || result.event === null || result.event === undefined) return after()
        s.waitingFor = result.event
        const early = s.early.get(result.event)
        s.early.clear()
        if (early !== undefined) speakOut(early)
      })
      .catch(() => {
        if (s.state !== 'thinking') return
        stop()
        s.problem = 'send'
        changed()
      })
  }

  function speakOut(text) {
    s.waitingFor = null
    const spoken = spokenText(text)
    if (!voice || !readAloud() || !spoken) return after()
    s.speaking = spoken
    const mine = ++utterance
    set('speaking')
    voice.speak(spoken, () => {
      if (mine === utterance && s.state === 'speaking') {
        s.speaking = ''
        after()
      }
    })
    // Hands-free keeps an ear open while it speaks, so the owner can cut in.
    if (s.mode === 'hands-free') {
      wantEar = true
      sync(false)
    }
  }

  function startListening() {
    s.problem = ''
    s.finals = []
    s.interim = ''
    s.waitingFor = null
    restarts = []
    wantEar = true
    set('listening')
    sync()
  }

  function stop() {
    quiet()
    wantEar = false
    s.finals = []
    s.interim = ''
    s.waitingFor = null
    s.early.clear()
    set('idle')
    sync()
  }

  /** The microphone ended by itself while still wanted: start it again, unless that keeps happening with nothing heard. */
  function restart() {
    const t = now()
    restarts = restarts.filter((at) => t - at < 30_000)
    restarts.push(t)
    if (restarts.length > 6) {
      stop()
      s.problem = 'silence'
      changed()
      return
    }
    sync(s.state === 'speaking' ? false : undefined)
  }

  return {
    view,
    /** Push to talk: the button went down. Also cuts off an answer being read. */
    press() {
      if (s.state === 'speaking') {
        quiet()
        s.bargeIns++
      }
      if (s.mode === 'hands-free') {
        // In hands-free a tap starts the conversation, cuts in while it speaks, and otherwise ends it.
        if (s.state === 'idle' || s.state === 'speaking') return startListening()
        return stop()
      }
      startListening()
    },
    /** Push to talk: the button came up. What was heard is sent once the browser has the last words. */
    release() {
      if (s.mode !== 'push' || s.state !== 'listening') return
      wantEar = false
      if (earOn) ear.stop()
      else flush()
    },
    /** Words from the recognizer. `final` once the browser is sure of them. */
    heard(text, final) {
      const said = String(text ?? '').trim()
      if (said) restarts = []
      if (s.state === 'speaking') {
        if (s.mode !== 'hands-free' || isEcho(said, s.speaking)) return
        // Barge-in: the owner spoke over the answer.
        quiet()
        s.bargeIns++
        s.finals = []
        s.interim = ''
        s.state = 'listening'
      }
      if (s.state !== 'listening') return
      if (final) {
        if (said) s.finals.push(said)
        s.interim = ''
        if (s.mode === 'hands-free') return flush()
      } else s.interim = said
      changed()
    },
    /** The recognizer stopped, by itself or because it was asked to. */
    ended() {
      earOn = false
      if (s.state === 'listening') {
        if (s.mode === 'push' && !wantEar) return flush()
        if (s.mode === 'hands-free' && (s.finals.length || s.interim)) return flush()
        if (wantEar) return restart()
      }
      if (s.state === 'speaking' && wantEar) return restart()
      sync()
    },
    /** The recognizer reported a problem. Silence and a stop asked for are not problems. */
    failed(error) {
      if (error === 'no-speech' || error === 'aborted') return
      stop()
      s.problem = error === 'service-not-allowed' ? 'not-allowed' : error === 'audio-capture' ? 'no-microphone' : String(error || 'unknown')
      changed()
    },
    /** A message arrived in the conversation. Read aloud when it is the answer being waited for. */
    reply(event, text) {
      if (s.state !== 'thinking') return false
      if (s.waitingFor === 'pending') {
        // The answer came before the send said which turn it is: keep it for a moment.
        s.early.set(event, text)
        return false
      }
      if (event !== s.waitingFor) return false
      speakOut(text)
      return true
    },
    /** Switch between push to talk and hands-free. Whatever was going on stops. */
    setMode(mode) {
      if (mode !== 'push' && mode !== 'hands-free') return
      if (s.state !== 'idle') stop()
      s.mode = mode
      changed()
    },
    stop,
  }
}
