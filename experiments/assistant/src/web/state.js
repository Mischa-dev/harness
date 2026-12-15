// What the page knows, and how it stays current.
//
// One call to /api/state draws everything; after that the event stream (/api/stream) says what
// changed. Text being written arrives on the stream as it is produced and is kept in `live`.
// Views listen with on('state' | 'message' | 'live' | 'changed' | 'config' | 'online' | 'ready', fn).
//
// The key never reaches this code: the server keeps it in a cookie scripts cannot read, and
// the browser sends it with every same-origin request by itself.

export const state = {
  /** The last /api/state answer. */
  snap: null,
  receivedAt: 0,
  /** connecting, live, reconnecting, or signedout. */
  online: 'connecting',
  /** Turns in progress, by event number: { event, lane, text, tools: [] }. */
  live: new Map(),
  /** Routes the server has, as "GET /api/usage": optional panels look here before they show. */
  routes: new Set(),
  /** The /api/config answer: settings in force, the schema, what is known. */
  config: null,
  commands: [],
  sandbox: null,
}

const listeners = new Map()
export function on(name, fn) {
  if (!listeners.has(name)) listeners.set(name, new Set())
  listeners.get(name).add(fn)
  return () => listeners.get(name).delete(fn)
}
export function emit(name, detail) {
  for (const fn of listeners.get(name) ?? []) {
    try {
      fn(detail)
    } catch (e) {
      console.error(e)
    }
  }
}

/** The server's clock, carried forward by how long ago the last state arrived. */
export const now = () => (state.snap ? state.snap.now + (performance.now() - state.receivedAt) : Date.now())
export const tz = () => state.snap?.timezone

/** True when the server has this route. An optional part's panel is shown only then. */
export const has = (method, pattern) => state.routes.has(`${method} ${pattern}`)

export class ApiError extends Error {
  constructor(status, text) {
    super(text)
    this.status = status
  }
}

/** Call the API. Throws ApiError with words to show; the caller decides where they go. */
export async function api(path, options = {}) {
  const { method = options.body === undefined ? 'GET' : 'POST', body } = options
  let res
  try {
    res = await fetch(path, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin' })
  } catch {
    throw new ApiError(0, 'The assistant cannot be reached. Check that it is still running; this page reconnects by itself.')
  }
  if (res.status === 401) {
    setOnline('signedout')
    throw new ApiError(401, 'Signed out. Open the link printed when the assistant started.')
  }
  let data = null
  try {
    data = await res.json()
  } catch {
    // An empty or non-JSON answer: the status decides.
  }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `The request failed (${res.status}).`)
  return data
}

/**
 * Ask for something only some versions have. Never throws: { data } when it answered,
 * { missing: true } when this version has no such address (404), { error } for anything else.
 * A view built on a part that may not be there draws all three calmly.
 */
export async function optional(path, options) {
  try {
    return { data: await api(path, options) }
  } catch (e) {
    return e.status === 404 ? { missing: true } : { error: e.message || 'It could not be loaded.' }
  }
}

function setOnline(value) {
  if (state.online === value) return
  state.online = value
  emit('online', value)
}

let pending = null
/** Fetch the state again, soon. Many changes close together cost one request. */
export function refresh() {
  pending ??= new Promise((resolve) => setTimeout(resolve, 60))
    .then(() => api('/api/state'))
    .then((snap) => {
      state.snap = snap
      state.receivedAt = performance.now()
      // A turn that is no longer running has nothing left to stream.
      const running = new Set(snap.working.map((w) => w.event))
      for (const id of state.live.keys()) if (!running.has(id)) state.live.delete(id)
      emit('state', snap)
    })
    .catch((e) => {
      if (e.status !== 401) console.warn(e.message)
    })
    .finally(() => {
      pending = null
    })
  return pending
}

function liveTurn(event, lane) {
  let turn = state.live.get(event)
  if (!turn) {
    turn = { event, lane, text: '', tools: [] }
    state.live.set(event, turn)
  }
  return turn
}

let stream = null
let retry = 1000
/** Open the event stream, and keep it open: the browser retries by itself, and a closed one is reopened here. */
export function connect() {
  if (state.online === 'signedout') return
  stream?.close()
  stream = new EventSource('/api/stream')
  stream.onopen = () => {
    retry = 1000
    setOnline('live')
    refresh()
  }
  stream.onmessage = (message) => {
    let ev
    try {
      ev = JSON.parse(message.data)
    } catch {
      return
    }
    if (ev.type === 'delta') {
      liveTurn(ev.event, ev.lane).text += ev.text
      emit('live', ev.event)
    } else if (ev.type === 'tool') {
      liveTurn(ev.event, ev.lane).tools.push(ev.text)
      emit('live', ev.event)
    } else if (ev.type === 'working') {
      if (ev.on) liveTurn(ev.event, ev.lane)
      else state.live.delete(ev.event)
      emit('live', ev.event)
      refresh()
    } else if (ev.type === 'message') {
      // The finished answer replaces what was streamed for it.
      const turn = ev.message.event ? state.live.get(ev.message.event) : null
      if (turn && ev.message.role === 'assistant') turn.text = ''
      emit('message', ev.message)
      refresh()
    } else if (ev.type === 'changed') {
      emit('changed', ev.what)
      refresh()
    }
  }
  stream.onerror = () => {
    if (state.online === 'signedout') return
    setOnline('reconnecting')
    // The browser retries a dropped stream by itself. One it gave up on (closed) is reopened here, a little later each time.
    if (stream.readyState === EventSource.CLOSED) {
      setTimeout(connect, retry)
      retry = Math.min(retry * 2, 15_000)
    }
  }
}

/** Load what the page needs once: the state first (so it can draw), then the settings and the command list. */
export async function boot() {
  connect()
  await refresh()
  const [config, commands] = await Promise.all([api('/api/config').catch(() => null), api('/api/commands').catch(() => null)])
  if (config) {
    state.config = config
    state.routes = new Set((config.known?.routes ?? []).map((r) => `${r.method} ${r.pattern}`))
  }
  state.commands = commands?.commands ?? []
  if (has('GET', '/api/sandbox')) state.sandbox = await api('/api/sandbox').catch(() => null)
  emit('ready')
}

/** Read the settings again (routes, names and limits come with them) and tell the views. */
export async function reloadConfig() {
  const config = await api('/api/config').catch(() => null)
  if (!config) return null
  state.config = config
  state.routes = new Set((config.known?.routes ?? []).map((r) => `${r.method} ${r.pattern}`))
  emit('config')
  return config
}

/** The settings changed: read them again, since routes, names and limits may have too. */
on('changed', (what) => {
  if (what === 'config') reloadConfig()
})
