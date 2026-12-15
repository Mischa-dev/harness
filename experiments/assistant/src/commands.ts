// Chat commands: a message that starts with "/name" is answered by this code, at once, with
// no model call. They work from every channel. To add one: registerCommand({...}).
//
// Every answer is a sentence registered below with registerWords, so a home's or a preset's
// words.json can reword it (src/words.ts). Lists of data (loops, schedules, search hits) are
// shown as they are.

import type { Assistant } from './assistant.ts'
import { localStamp, HOUR, MINUTE, DAY, localDay, nextTimeOfDay, parseHM } from './clock.ts'
import { updateConfigFile, updatePolicyFile } from './home.ts'
import { resume } from './limits.ts'
import { describeJobs, describeLoops } from './prompt.ts'
import { commandList, registerCommand } from './registry.ts'
import type { EventRow } from './store.ts'
import { parseWhen } from './tools.ts'
import { registerWords } from './words.ts'

registerWords('commands', {
  idle: 'Idle.',
  working: 'Working on: {{list}}',
  queued: 'Queued: {{count}}',
  waiting: { text: 'Waiting on you: {{count}} ({{kinds}})', note: '{{kinds}} is a list of card types, such as approval, question.' },
  'nothing-waiting': 'Nothing is waiting on you.',
  'status-rules': { text: 'Initiative {{initiative}}, rules "{{mode}}".', note: '{{mode}} is the rules mode, careful or trusted.' },
  'status-modes': 'Modes on: {{list}}.',
  'quiet-until': 'Quiet until {{until}}.',
  'quiet-now': 'Quiet hours now.',
  paused: 'Routines paused until {{until}} after repeated failures.',
  away: 'Routines are paused because you had not written for a while. "/resume" starts them again.',
  'over-budget': 'Unasked background work is paused: {{why}}.',
  spent: { text: 'Spent today {{today}}{{dayLimit}}, this month {{month}}{{monthLimit}}.', note: '{{dayLimit}} and {{monthLimit}} are empty, or " of " and the limit.' },
  problem: 'Problem: {{problem}}',
  fresh: 'Fresh conversation started.',
  'stopped-count': 'Stopped {{count}}.',
  'nothing-running': 'Nothing was running.',
  'stopped-one': 'Stopped #{{id}}.',
  'not-running': '#{{id}} is not running or queued.',
  stopped: 'Stopped.',
  'nothing-in-chat': 'Nothing was running in chat. "/stop all" stops background work too.',
  'loop-closed': 'Loop #{{id}} closed.',
  'no-loop': 'No open loop #{{id}}.',
  'no-loops': 'No open loops.',
  'schedule-cancelled': 'Schedule #{{id}} cancelled.',
  'no-schedule': 'No active schedule #{{id}}.',
  'nothing-scheduled': 'Nothing scheduled.',
  'no-routine': 'No routine called "{{name}}". Known: {{known}}.',
  'routine-running': 'Running {{name}} now as #{{id}}.',
  'not-changed': 'Not changed: {{why}}',
  'routine-switched': { text: '{{name}} is {{state}}.', note: '{{state}} is on or off.' },
  'no-tasks': 'No tasks in the last day.',
  today: 'Today ({{day}}):',
  'nothing-yet': 'nothing yet',
  month: 'Month so far: cost {{cost}}.',
  initiative: 'Initiative is {{level}}. 1: only answers. 2: proposes work. 3: does the work it is sure you want, then tells you. 4: acts on its own judgement wherever the rules allow.',
  'initiative-number': 'Give a number from 1 to 4.',
  'initiative-set': 'Initiative is now {{level}}.',
  'rules-mode-set': 'Rules mode is now "{{mode}}".',
  'quiet-spell': 'Quiet until {{until}}. "/quiet off" ends it.',
  'not-quiet': 'Not in a quiet spell. "/quiet 2h" starts one.',
  'quiet-ended': 'Quiet spell ended.',
  'quiet-length': 'Give a length such as 90m, 2h or 1d, or off.',
  resumed: 'Routines are running again.',
  'not-paused': 'The routines were not paused for absence. "/routines" shows when each runs next.',
  'model-form': 'Write the model as provider/id. "node main.ts models" lists the ones you can use.',
  'model-set': 'Profile "{{profile}}" now uses {{model}}.',
  'search-words': 'Give some words to search for.',
  'nothing-found': 'Nothing found.',
})

registerWords('modes', {
  'list-rules': 'Rules mode is "{{mode}}" ("trusted" is full power; "/mode careful" or "/mode trusted" changes it).',
  'list-head': 'Modes:',
  'list-on': { text: '- {{name}}: on{{until}}{{why}}.{{about}}', note: '{{until}} is empty or ", until" and a time. {{why}} is empty or ", by its schedule". {{about}} is empty or a space and the description.' },
  'list-off': { text: '- {{name}}: off{{next}}.{{about}}', note: '{{next}} is empty or ", on by itself at" and a time.' },
  'list-until': ', until {{until}}',
  'list-by-schedule': ', by its schedule',
  'list-next': ', on by itself at {{next}}',
  'list-how': '"/mode focus" switches one on, "/mode focus 2h" or "/mode focus until 17:00" for a while, "/mode focus off" ends it, "/mode off" ends them all.',
  'bad-length': 'Give a length such as 90m or 2h, "until 17:00", or off.',
})

const money = (n: number) => (n ? n.toFixed(n < 1 ? 4 : 2) : '0')

/** The words the rules mode is set with. "/mode" with one of them sets the rules, and no mode may be called by them (config.ts RESERVED_MODE_NAMES). */
const RULES_MODES = ['careful', 'trusted']

/** "90m", "2h", "1d", or a bare number of minutes. */
export function parseDuration(text: string): number | undefined {
  const m = /^(\d+(?:\.\d+)?)\s*(m|min|minutes?|h|hours?|d|days?)?$/i.exec(text.trim())
  if (!m) return undefined
  const unit = (m[2] ?? 'm')[0]!.toLowerCase()
  return +m[1]! * (unit === 'd' ? DAY : unit === 'h' ? HOUR : MINUTE)
}

registerCommand({
  name: 'help',
  description: 'List the commands.',
  run: () => commandList().map((c) => `/${c.usage ?? c.name}: ${c.description}`).join('\n'),
})

registerCommand({
  name: 'status',
  description: 'What it is doing, what is waiting on you, and anything wrong.',
  run: (a) => {
    const s = a.snapshot()
    const tz = s.timezone
    const lines = [
      s.working.length ? a.say('commands.working', { list: s.working.map((w) => `${w.title} (${w.lane}, #${w.event})`).join('; ') }) : a.say('commands.idle'),
      s.queue.length ? a.say('commands.queued', { count: s.queue.length }) : '',
      s.cards.length ? a.say('commands.waiting', { count: s.cards.length, kinds: s.cards.map((c) => c.type).join(', ') }) : a.say('commands.nothing-waiting'),
      a.say('commands.status-rules', { initiative: s.initiative, mode: s.mode }),
      s.modes.length ? a.say('commands.status-modes', { list: s.modes.map((m) => `${m.name}${m.until ? ` (until ${localStamp(m.until, tz)})` : ''}`).join(', ') }) : '',
      s.quietUntil ? a.say('commands.quiet-until', { until: localStamp(s.quietUntil, tz) }) : s.quiet ? a.say('commands.quiet-now') : '',
      s.paused ? a.say('commands.paused', { until: localStamp(s.paused, tz) }) : '',
      s.away ? a.say('commands.away') : '',
      s.overBudget ? a.say('commands.over-budget', { why: s.overBudget }) : '',
      a.say('commands.spent', { today: money(s.spent.today), dayLimit: s.spent.dailyLimit ? ` of ${s.spent.dailyLimit}` : '', month: money(s.spent.month), monthLimit: s.spent.monthlyLimit ? ` of ${s.spent.monthlyLimit}` : '' }),
      ...s.problems.map((p) => a.say('commands.problem', { problem: p })),
    ]
    return lines.filter(Boolean).join('\n')
  },
})

registerCommand({
  name: 'new',
  description: 'Start a fresh conversation. Memory and open loops carry over; the transcript does not.',
  run: (a) => {
    a.newConversation('chat')
    return a.say('commands.fresh')
  },
})

registerCommand({
  name: 'stop',
  usage: 'stop [#number | all]',
  description: 'Stop the answer in progress, one piece of work by number, or everything.',
  run: (a, args) => {
    if (args === 'all') {
      const n = a.working().filter((w) => a.cancelEvent(w.event)).length
      return n ? a.say('commands.stopped-count', { count: n }) : a.say('commands.nothing-running')
    }
    const id = /^#?(\d+)$/.exec(args)?.[1]
    if (id) return a.cancelEvent(+id) ? a.say('commands.stopped-one', { id }) : a.say('commands.not-running', { id })
    return a.cancel('chat') ? a.say('commands.stopped') : a.say('commands.nothing-in-chat')
  },
})

registerCommand({
  name: 'loops',
  usage: 'loops [close <number> [how it ended]]',
  description: 'Show open loops, or close one.',
  run: (a, args) => {
    const close = /^close\s+#?(\d+)\s*([\s\S]*)$/.exec(args)
    if (close) {
      const done = a.store.run("UPDATE loops SET status='done', outcome=?, closed=? WHERE id=? AND status='open'", close[2] || 'closed by the owner', a.clock.now(), +close[1]!)
      a.changed('loops')
      return a.say(done.changes ? 'commands.loop-closed' : 'commands.no-loop', { id: close[1]! })
    }
    const loops = a.store.openLoops()
    return loops.length ? describeLoops(loops, a.config.timezone) : a.say('commands.no-loops')
  },
})

registerCommand({
  name: 'schedules',
  usage: 'schedules [cancel <number>]',
  description: 'Show what it has scheduled for itself, or cancel one.',
  run: (a, args) => {
    const cancel = /^cancel\s+#?(\d+)$/.exec(args)
    if (cancel) {
      const done = a.store.run('UPDATE jobs SET enabled=0 WHERE id=? AND enabled=1', +cancel[1]!)
      a.changed('schedules')
      return a.say(done.changes ? 'commands.schedule-cancelled' : 'commands.no-schedule', { id: cancel[1]! })
    }
    const jobs = a.store.jobs()
    return jobs.length ? describeJobs(jobs, a.config.timezone) : a.say('commands.nothing-scheduled')
  },
})

registerCommand({
  name: 'routines',
  usage: 'routines [run <name> | on <name> | off <name>]',
  description: 'Show the routines and when each runs next, run one now, or switch one on or off.',
  run: (a, args) => {
    const [verb, name] = args.split(/\s+/)
    if (verb && name) {
      if (!a.config.routines[name]) return a.say('commands.no-routine', { name, known: Object.keys(a.config.routines).join(', ') })
      if (verb === 'run') return a.say('commands.routine-running', { name, id: String(a.runRoutine(name)) })
      if (verb === 'on' || verb === 'off') {
        const found = updateConfigFile(a.paths, (file) => {
          const routines = ((file.routines as Record<string, Record<string, unknown>> | undefined) ??= {})
          ;(routines[name] ??= {}).enabled = verb === 'on'
        })
        if (found.length) return a.say('commands.not-changed', { why: found.join(' ') })
        a.reload()
        return a.say('commands.routine-switched', { name, state: verb })
      }
    }
    const tz = a.config.timezone
    return Object.entries(a.config.routines)
      .map(([n, r]) => `${n}: ${r.enabled ? `${r.cron ?? `every ${r.everyMinutes} min`}, next ${localStamp(+(a.store.kv(`routine:${n}:next`) ?? 0) || a.clock.now(), tz)}` : 'off'}`)
      .join('\n')
  },
})

registerCommand({
  name: 'tasks',
  description: 'Show work handed to workers.',
  run: (a) => {
    const rows = a.store.all<EventRow>("SELECT * FROM events WHERE kind IN ('task','pitch') AND (status IN ('queued','running') OR finished>=?) ORDER BY id DESC LIMIT 15", a.clock.now() - DAY)
    if (!rows.length) return a.say('commands.no-tasks')
    return rows.map((t) => `#${t.id} ${(JSON.parse(t.body) as { title?: string }).title ?? t.kind}: ${t.status}`).join('\n')
  },
})

registerCommand({
  name: 'usage',
  description: 'Turns, tokens and cost: today by lane and model, and the month so far.',
  run: (a) => {
    const day = localDay(a.clock.now(), a.config.timezone)
    const today = a.store.usageRows(day).filter((r) => r.day === day)
    const lines = today.map((r) => `${r.lane} · ${r.model || 'unknown model'}: ${r.turns} turns, ${r.tokens.toLocaleString('en-US')} tokens, cost ${money(r.cost)}`)
    return [a.say('commands.today', { day }), ...(lines.length ? lines : [a.say('commands.nothing-yet')]), a.say('commands.month', { cost: money(a.store.spent(day.slice(0, 7))) })].join('\n')
  },
})

registerCommand({
  name: 'initiative',
  usage: 'initiative [1-4]',
  description: 'Show or set how much it does unasked.',
  run: (a, args) => {
    if (!args) return a.say('commands.initiative', { level: a.config.initiative })
    if (!/^[1-4]$/.test(args)) return a.say('commands.initiative-number')
    const found = updateConfigFile(a.paths, (file) => void (file.initiative = +args))
    if (found.length) return a.say('commands.not-changed', { why: found.join(' ') })
    a.reload()
    return a.say('commands.initiative-set', { level: args })
  },
})

/** "/mode": the modes there are, which are on and until when, and the rules mode. */
function listModes(a: Assistant): string {
  const tz = a.config.timezone
  const modes = a.modeList()
  const lines = [a.say('modes.list-rules', { mode: a.policy().mode })]
  if (!modes.length) return [...lines, a.say('modes.none')].join('\n')
  lines.push(a.say('modes.list-head'))
  for (const m of modes) {
    const about = m.description ? ` ${m.description}` : ''
    if (m.on) lines.push(a.say('modes.list-on', { name: m.name, until: m.until ? a.say('modes.list-until', { until: localStamp(m.until, tz) }) : '', why: m.why === 'schedule' ? a.say('modes.list-by-schedule') : '', about }))
    else lines.push(a.say('modes.list-off', { name: m.name, next: m.next ? a.say('modes.list-next', { next: localStamp(m.next, tz) }) : '', about }))
  }
  return [...lines, a.say('modes.list-how')].join('\n')
}

/** When "until 17:00" or "until 2026-12-16 09:00" ends, or undefined when it cannot be read. A bare time is its next coming. */
function untilTime(a: Assistant, text: string): number | undefined {
  const tz = a.config.timezone
  try {
    if (/^\d{1,2}:\d{2}$/.test(text)) {
      parseHM(text)
      return nextTimeOfDay([text], tz, a.clock.now())
    }
    return parseWhen(text, tz)
  } catch {
    return undefined
  }
}

registerCommand({
  name: 'mode',
  usage: 'mode [<name> [2h | until 17:00 | off] | off | careful | trusted]',
  description:
    'Modes: show them, switch one on (for a while, or until a time) or off, or "/mode off" for all. "careful" and "trusted" set the rules mode instead. trusted (full power, the default): commands, writes and connected tools run unless a rule says ask. careful: they ask until a rule allows them. Either way credentials, other people\'s homes and its own rules stay off limits, and after outside content effects ask.',
  run: (a, args) => {
    if (!args) return listModes(a)
    if (RULES_MODES.includes(args)) {
      const found = updatePolicyFile(a.paths, (file) => void (file.mode = args))
      return found.length ? a.say('commands.not-changed', { why: found.join(' ') }) : a.say('commands.rules-mode-set', { mode: args })
    }
    if (args === 'off') {
      const on = a.modesOn().map((m) => m.name)
      if (!on.length) return a.say('modes.none-on')
      for (const name of on) a.setMode(name, false)
      return a.say('modes.all-off', { names: on.join(', ') })
    }
    const [name, ...rest] = args.split(/\s+/)
    const how = rest.join(' ')
    if (!how || how === 'on') return a.setMode(name!, true).text
    if (how === 'off') return a.setMode(name!, false).text
    const until = /^until\s+(.+)$/i.exec(how)
    if (until) {
      const at = untilTime(a, until[1]!.trim())
      return at === undefined ? a.say('modes.bad-length') : a.setMode(name!, true, { until: at }).text
    }
    const ms = parseDuration(how)
    return ms ? a.setMode(name!, true, { minutes: ms / MINUTE }).text : a.say('modes.bad-length')
  },
})

registerCommand({
  name: 'quiet',
  usage: 'quiet [2h | 90m | 1d | off]',
  description: 'Hold unprompted messages and routines for a while. Urgent messages still come through.',
  run: (a, args) => {
    const now = a.clock.now()
    if (!args) {
      const until = +(a.store.kv('quiet-until') ?? 0)
      return until > now ? a.say('commands.quiet-spell', { until: localStamp(until, a.config.timezone) }) : a.say('commands.not-quiet')
    }
    if (args === 'off') {
      a.store.delKv('quiet-until')
      a.changed('state')
      return a.say('commands.quiet-ended')
    }
    const ms = parseDuration(args)
    if (!ms) return a.say('commands.quiet-length')
    a.store.setKv('quiet-until', String(now + ms))
    a.changed('state')
    return a.say('commands.quiet-until', { until: localStamp(now + ms, a.config.timezone) })
  },
})

registerCommand({
  name: 'resume',
  description: 'Start the routines again after they were paused because you had not written for a while.',
  run: (a) => {
    const was = resume(a)
    a.changed('state')
    return a.say(was ? 'commands.resumed' : 'commands.not-paused')
  },
})

registerCommand({
  name: 'model',
  usage: 'model [<profile>] [<provider/id>]',
  description: 'Show which model each lane uses, or set a profile\'s model (the "main" profile when none is named).',
  run: (a, args) => {
    const { profiles, lanes } = a.config
    if (!args) {
      const lines = Object.entries(lanes).map(([lane, l]) => `${lane}: profile "${l.profile}" → ${profiles[l.profile]?.model ?? 'the engine\'s default'}`)
      return [...lines, `Profiles: ${Object.keys(profiles).join(', ')}`].join('\n')
    }
    const words = args.split(/\s+/)
    const model = words.pop()!
    const profile = words[0] ?? 'main'
    if (!model.includes('/')) return a.say('commands.model-form')
    const found = updateConfigFile(a.paths, (file) => {
      const all = ((file.profiles as Record<string, Record<string, unknown>> | undefined) ??= {})
      all[profile] = { ...(all[profile] ?? (profiles[profile] ? {} : { use: 'pi' })), model }
    })
    if (found.length) return a.say('commands.not-changed', { why: found.join(' ') })
    a.reload()
    return a.say('commands.model-set', { profile, model })
  },
})

registerCommand({
  name: 'search',
  usage: 'search <words>',
  description: 'Search everything said in past conversations.',
  run: (a, args) => {
    if (!args) return a.say('commands.search-words')
    const hits = a.store.search(args, 8)
    return hits.length ? hits.map((m) => `[${localStamp(m.created, a.config.timezone)}] ${m.role}: ${m.text.slice(0, 300)}`).join('\n\n') : a.say('commands.nothing-found')
  },
})
