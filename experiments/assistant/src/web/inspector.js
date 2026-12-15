// The turn inspector: everything about one piece of work (GET /api/events/:id), in the order
// it happened. What woke it, what the model was told, each tool call with its arguments and
// what the rules said about it, what it answered, how long each step took, tokens and cost.
// Long text is cut and can be opened. While the work is still running the panel keeps up.
//
// A new step kind (store.step(event, '<kind>', text)) shows by its name; give it a label and
// a body in STEP below to make it read well.

import { classify, diffView } from './diff.js'
import { button, h, icon, put } from './dom.js'
import { compact, duration, money, when } from './format.js'
import { markdown } from './markdown.js'
import { api, now, on, tz } from './state.js'
import { act, fact, longText, panel, statusTag, toast } from './ui.js'

/** "web_fetch {"url":"…"}" becomes a name and its arguments; a shell command stays a command. */
export function parseCall(text) {
  const m = /^([\w.-]+) (\{[\s\S]*)$/.exec(text)
  if (m) {
    try {
      const args = JSON.parse(m[2])
      if (args && typeof args === 'object') return { tool: m[1], args }
    } catch {
      // Cut short when it was recorded: show it as it is.
    }
    return { tool: m[1], raw: m[2] }
  }
  const file = /^(Read|Write) (\S.*)$/.exec(text)
  if (file) return { tool: file[1], args: { path: file[2] } }
  return { tool: 'shell', command: text }
}

function callBody(text) {
  const call = parseCall(text)
  if (call.command !== undefined) return h('pre', { class: 'pre pre-call', tabindex: 0 }, call.command)
  if (call.raw !== undefined) return longText(call.raw, 600)
  const entries = Object.entries(call.args)
  if (!entries.length) return h('p', { class: 'hint' }, 'No arguments.')
  return h('dl', { class: 'args' }, entries.map(([key, value]) => [h('dt', {}, key), h('dd', {}, typeof value === 'string' ? (value.length > 300 || value.includes('\n') ? longText(value, 600) : value) : longText(JSON.stringify(value, null, 2), 600))]))
}

const callName = (text) => {
  const call = parseCall(text)
  return call.command !== undefined ? call.command.split('\n')[0] : `${call.tool}${call.args?.path ? ` ${call.args.path}` : ''}`
}

/** The answer step ends with "(model, N tokens, cost X)". Split that off so it can be shown as facts. */
function splitAnswer(text) {
  const m = /\n\n\(([^()\n]*), (\d+) tokens(?:, cost ([\d.]+))?\)\s*$/.exec(text)
  return m ? { text: text.slice(0, m.index), model: m[1], tokens: +m[2], cost: m[3] ? +m[3] : 0 } : { text }
}

const STEP = {
  prompt: { label: 'What it was told', open: false, line: (s) => `${s.text.length.toLocaleString('en-US')} characters`, body: (s) => longText(s.text, 1500) },
  tool: { label: 'Tool call', open: true, verdict: ['ok', 'allowed'], line: (s) => callName(s.text), body: (s) => callBody(s.text) },
  refused: { label: 'Tool call', open: true, verdict: ['warn', 'held back'], line: (s) => callName(s.text), body: (s) => callBody(s.text) },
  answer: { label: 'Answer', open: true, line: (s) => splitAnswer(s.text).text.trim().split('\n')[0].slice(0, 120), body: (s) => { const a = splitAnswer(s.text); return [a.text.trim() ? markdown(a.text) : h('p', { class: 'hint' }, 'It said nothing.'), a.model && h('div', { class: 'chips-row' }, h('span', { class: 'chip' }, a.model), h('span', { class: 'chip' }, `${compact(a.tokens)} tokens`), a.cost ? h('span', { class: 'chip' }, money(a.cost)) : null)] } },
  steer: { label: 'You added, while it worked', open: true, line: (s) => s.text.split('\n')[0].slice(0, 120), body: (s) => longText(s.text, 1200) },
  triage: { label: 'Worth a turn?', open: true, line: (s) => s.text.split('\n')[0].slice(0, 120), body: (s) => longText(s.text, 800) },
  fallback: { label: 'Model not reachable, trying the next', open: true, line: (s) => s.text.split('\n')[0].slice(0, 120), body: (s) => longText(s.text, 800) },
  error: { label: 'Error', open: true, verdict: ['danger', 'failed'], line: (s) => s.text.split('\n')[0].slice(0, 120), body: (s) => longText(s.text, 1200) },
  progress: { label: 'Checklist', open: false, line: (s) => s.text.split('\n').find((l) => l.startsWith('▸'))?.slice(2) ?? `${s.text.split('\n').length} steps`, body: (s) => h('pre', { class: 'pre' }, s.text) },
}
const other = (kind) => ({ label: kind.charAt(0).toUpperCase() + kind.slice(1), open: true, line: (s) => s.text.split('\n')[0].slice(0, 120), body: (s) => longText(s.text, 1200) })

function stepRow(step, previous, data) {
  const spec = STEP[step.kind] ?? other(step.kind)
  const gap = previous ? step.at - previous.at : data.event.started ? step.at - data.event.started : 0
  // What the rules said about a held-back call: the card it raised, and how that ended.
  const approval = step.kind === 'refused' ? data.approvals.find((a) => a.summary === step.text || step.text.startsWith(a.summary.replace(/…$/, '').slice(0, 200))) : null
  const verdict = approval ? ['warn', `asked you: ${approval.status}`] : spec.verdict
  return h(
    'li',
    { class: `step step-kind-${step.kind}` },
    h(
      'details',
      { open: spec.open },
      h('summary', { class: 'step-head' }, h('span', { class: 'step-caret' }, icon('right', 14)), h('span', { class: 'step-label' }, spec.label), verdict && h('span', { class: `tag tag-${verdict[0]}` }, verdict[1]), h('span', { class: 'step-line' }, spec.line(step)), h('span', { class: 'step-time', title: when(step.at, now(), tz()) }, gap > 0 ? `+${duration(gap)}` : '')),
      h('div', { class: 'step-body' }, spec.body(step), approval && h('div', { class: 'step-verdict' }, h('p', {}, h('strong', {}, 'Why it asked: '), approval.reason), approval.detail ? diffView(classify(approval.detail), 'The change it asked about') : null, approval.note && h('p', {}, h('strong', {}, 'Your note: '), approval.note))),
    ),
  )
}

function render(view, data) {
  const { event, steps } = data
  const t = now()
  const answer = steps.findLast?.((s) => s.kind === 'answer') ?? [...steps].reverse().find((s) => s.kind === 'answer')
  const totals = answer ? splitAnswer(answer.text) : {}
  const live = event.status === 'running' || event.status === 'queued'
  const took = event.started ? (event.finished ?? t) - event.started : null
  view.heading.textContent = `${event.title} · #${event.id}`
  put(view.tools, live ? button('Stop', (e) => act(e.currentTarget, async () => toast((await api(`/api/events/${event.id}/cancel`, { method: 'POST' })).cancelled ? 'Stopped.' : 'It had already finished.')), { small: true, icon: 'stop' }) : null)
  let body = {}
  try {
    body = JSON.parse(event.body)
  } catch {
    // Shown raw below.
  }
  const tools = steps.filter((s) => s.kind === 'tool' || s.kind === 'refused').length
  put(
    view.body,
    h('dl', { class: 'facts' }, fact('State', statusTag(event.status)), fact('Lane', event.lane), fact('Kind', event.kind), fact(event.started ? 'Started' : 'Queued', when(event.started ?? event.created, t, tz())), took !== null && fact(live ? 'Running for' : 'Took', duration(took)), fact('Tool calls', String(tools)), totals.model && fact('Model', totals.model), totals.tokens !== undefined && fact('Tokens', compact(totals.tokens)), totals.cost ? fact('Cost', money(totals.cost)) : null, event.attempts > 1 && fact('Attempts', String(event.attempts))),
    event.error && h('div', { class: 'banner banner-danger' }, icon('warn', 18), h('div', { class: 'banner-main' }, h('p', { class: 'banner-title' }, event.status === 'cancelled' ? 'Stopped' : 'It failed'), h('p', { class: 'banner-text' }, event.error))),
    data.progress?.length ? h('section', { class: 'insp-block' }, h('h3', {}, 'Checklist'), h('ul', { class: 'checklist' }, data.progress.map((p) => h('li', { class: `check check-${p.state}` }, h('span', { class: 'check-mark', 'aria-hidden': 'true' }, p.state === 'done' ? icon('check', 14) : null), h('span', {}, p.text), h('span', { class: 'offscreen' }, ` (${p.state})`))))) : null,
    h('section', { class: 'insp-block' }, h('h3', {}, 'What woke it'), h('details', { class: 'woke' }, h('summary', {}, body.text ? String(body.text).split('\n')[0].slice(0, 140) : body.title ?? body.name ?? event.kind), longText(JSON.stringify(body, null, 2), 1500))),
    h('section', { class: 'insp-block' }, h('h3', {}, 'Steps'), steps.length ? h('ol', { class: 'steps' }, steps.map((s, at) => stepRow(s, steps[at - 1], data))) : h('p', { class: 'hint' }, live ? 'Nothing yet. Steps appear as it works.' : 'No steps were recorded.')),
    data.messages.length ? h('section', { class: 'insp-block' }, h('h3', {}, 'Messages it sent'), data.messages.map((m) => h('div', { class: 'insp-message' }, h('p', { class: 'hint' }, `${when(m.created, t, tz())} · ${m.channel === 'notify' ? 'on its own' : m.channel ?? m.role}`), markdown(m.text)))) : null,
    data.approvals.length || data.questions.length
      ? h('section', { class: 'insp-block' }, h('h3', {}, 'What it asked you'), h('ul', { class: 'rows' }, data.approvals.map((a) => h('li', { class: 'row' }, h('span', { class: 'row-main mono' }, a.summary), statusTag(a.status))), data.questions.map((q) => h('li', { class: 'row' }, h('span', { class: 'row-main' }, q.question, q.answer ? h('span', { class: 'row-kind' }, `→ ${q.answer}`) : null), statusTag(q.status)))))
      : null,
    data.activity.length ? h('section', { class: 'insp-block' }, h('details', {}, h('summary', {}, `Log (${data.activity.length})`), h('ul', { class: 'log' }, data.activity.map((a) => h('li', {}, h('span', { class: 'log-kind' }, a.kind), h('span', { class: 'log-text' }, a.text)))))) : null,
  )
}

let current = null

/** Open the inspector for one piece of work. */
export async function openInspector(id) {
  current?.view.close()
  const view = panel(`#${id}`, { onclose: () => {
    stop()
    current = null
  } })
  put(view.body, h('p', { class: 'hint' }, 'Loading'))
  let latest = null
  let busy = false
  const load = async () => {
    if (busy) return
    busy = true
    try {
      // Keep whatever is opened or scrolled as it is when only more steps arrived.
      const data = await api(`/api/events/${id}`)
      const signature = JSON.stringify([data.event.status, data.steps.length, data.progress, data.approvals.map((a) => a.status), data.messages.length])
      if (signature !== latest) render(view, data)
      latest = signature
    } catch (e) {
      put(view.body, h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, e.status === 404 ? 'There is no such piece of work.' : 'This could not be loaded.'), h('p', { class: 'empty-hint' }, e.message)))
    } finally {
      busy = false
    }
  }
  const offs = [on('changed', load), on('state', load)]
  const stop = () => offs.forEach((off) => off())
  current = { id, view }
  await load()
}
