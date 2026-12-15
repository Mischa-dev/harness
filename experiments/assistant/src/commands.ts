// Chat commands: a message that starts with "/name" is answered by this code, at once, with
// no model call. They work from every channel. To add one: registerCommand({...}).

import { localStamp, HOUR, MINUTE, DAY, localDay } from './clock.ts'
import { updateConfigFile, updatePolicyFile } from './home.ts'
import { resume } from './limits.ts'
import { describeJobs, describeLoops } from './prompt.ts'
import { commandList, registerCommand } from './registry.ts'
import type { EventRow } from './store.ts'

const money = (n: number) => (n ? n.toFixed(n < 1 ? 4 : 2) : '0')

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
      s.working.length ? `Working on: ${s.working.map((w) => `${w.title} (${w.lane}, #${w.event})`).join('; ')}` : 'Idle.',
      s.queue.length ? `Queued: ${s.queue.length}` : '',
      s.cards.length ? `Waiting on you: ${s.cards.length} (${s.cards.map((c) => c.type).join(', ')})` : 'Nothing is waiting on you.',
      `Initiative ${s.initiative}, rules "${s.mode}".`,
      s.quietUntil ? `Quiet until ${localStamp(s.quietUntil, tz)}.` : s.quiet ? 'Quiet hours now.' : '',
      s.paused ? `Routines paused until ${localStamp(s.paused, tz)} after repeated failures.` : '',
      s.away ? 'Routines are paused because you had not written for a while. "/resume" starts them again.' : '',
      s.overBudget ? `Unasked background work is paused: ${s.overBudget}.` : '',
      `Spent today ${money(s.spent.today)}${s.spent.dailyLimit ? ` of ${s.spent.dailyLimit}` : ''}, this month ${money(s.spent.month)}${s.spent.monthlyLimit ? ` of ${s.spent.monthlyLimit}` : ''}.`,
      ...s.problems.map((p) => `Problem: ${p}`),
    ]
    return lines.filter(Boolean).join('\n')
  },
})

registerCommand({
  name: 'new',
  description: 'Start a fresh conversation. Memory and open loops carry over; the transcript does not.',
  run: (a) => {
    a.newConversation('chat')
    return 'Fresh conversation started.'
  },
})

registerCommand({
  name: 'stop',
  usage: 'stop [#number | all]',
  description: 'Stop the answer in progress, one piece of work by number, or everything.',
  run: (a, args) => {
    if (args === 'all') {
      const n = a.working().filter((w) => a.cancelEvent(w.event)).length
      return n ? `Stopped ${n}.` : 'Nothing was running.'
    }
    const id = /^#?(\d+)$/.exec(args)?.[1]
    if (id) return a.cancelEvent(+id) ? `Stopped #${id}.` : `#${id} is not running or queued.`
    return a.cancel('chat') ? 'Stopped.' : 'Nothing was running in chat. "/stop all" stops background work too.'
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
      return done.changes ? `Loop #${close[1]} closed.` : `No open loop #${close[1]}.`
    }
    const loops = a.store.openLoops()
    return loops.length ? describeLoops(loops, a.config.timezone) : 'No open loops.'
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
      return done.changes ? `Schedule #${cancel[1]} cancelled.` : `No active schedule #${cancel[1]}.`
    }
    const jobs = a.store.jobs()
    return jobs.length ? describeJobs(jobs, a.config.timezone) : 'Nothing scheduled.'
  },
})

registerCommand({
  name: 'routines',
  usage: 'routines [run <name> | on <name> | off <name>]',
  description: 'Show the routines and when each runs next, run one now, or switch one on or off.',
  run: (a, args) => {
    const [verb, name] = args.split(/\s+/)
    if (verb && name) {
      if (!a.config.routines[name]) return `No routine called "${name}". Known: ${Object.keys(a.config.routines).join(', ')}.`
      if (verb === 'run') return `Running ${name} now as #${a.runRoutine(name)}.`
      if (verb === 'on' || verb === 'off') {
        const found = updateConfigFile(a.paths, (file) => {
          const routines = ((file.routines as Record<string, Record<string, unknown>> | undefined) ??= {})
          ;(routines[name] ??= {}).enabled = verb === 'on'
        })
        if (found.length) return `Not changed: ${found.join(' ')}`
        a.reload()
        return `${name} is ${verb}.`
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
    if (!rows.length) return 'No tasks in the last day.'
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
    return [`Today (${day}):`, ...(lines.length ? lines : ['nothing yet']), `Month so far: cost ${money(a.store.spent(day.slice(0, 7)))}.`].join('\n')
  },
})

registerCommand({
  name: 'initiative',
  usage: 'initiative [1-4]',
  description: 'Show or set how much it does unasked.',
  run: (a, args) => {
    if (!args) return `Initiative is ${a.config.initiative}. 1: only answers. 2: proposes work. 3: also does small things in its own folders. 4: acts wherever the rules allow.`
    if (!/^[1-4]$/.test(args)) return 'Give a number from 1 to 4.'
    const found = updateConfigFile(a.paths, (file) => void (file.initiative = +args))
    if (found.length) return `Not changed: ${found.join(' ')}`
    a.reload()
    return `Initiative is now ${args}.`
  },
})

registerCommand({
  name: 'mode',
  usage: 'mode [careful | trusted]',
  description: 'Show or set the rules mode. careful: commands and outside writes ask until a rule allows them. trusted: they run unless a rule says ask.',
  run: (a, args) => {
    if (!args) return `Rules mode is "${a.policy().mode}".`
    if (args !== 'careful' && args !== 'trusted') return 'Give careful or trusted.'
    const found = updatePolicyFile(a.paths, (file) => void (file.mode = args))
    return found.length ? `Not changed: ${found.join(' ')}` : `Rules mode is now "${args}".`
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
      return until > now ? `Quiet until ${localStamp(until, a.config.timezone)}. "/quiet off" ends it.` : 'Not in a quiet spell. "/quiet 2h" starts one.'
    }
    if (args === 'off') {
      a.store.delKv('quiet-until')
      a.changed('state')
      return 'Quiet spell ended.'
    }
    const ms = parseDuration(args)
    if (!ms) return 'Give a length such as 90m, 2h or 1d, or off.'
    a.store.setKv('quiet-until', String(now + ms))
    a.changed('state')
    return `Quiet until ${localStamp(now + ms, a.config.timezone)}.`
  },
})

registerCommand({
  name: 'resume',
  description: 'Start the routines again after they were paused because you had not written for a while.',
  run: (a) => {
    const was = resume(a)
    a.changed('state')
    return was ? 'Routines are running again.' : 'The routines were not paused for absence. "/routines" shows when each runs next.'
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
    if (!model.includes('/')) return 'Write the model as provider/id. "node main.ts models" lists the ones you can use.'
    const found = updateConfigFile(a.paths, (file) => {
      const all = ((file.profiles as Record<string, Record<string, unknown>> | undefined) ??= {})
      all[profile] = { ...(all[profile] ?? (profiles[profile] ? {} : { use: 'pi' })), model }
    })
    if (found.length) return `Not changed: ${found.join(' ')}`
    a.reload()
    return `Profile "${profile}" now uses ${model}.`
  },
})

registerCommand({
  name: 'search',
  usage: 'search <words>',
  description: 'Search everything said in past conversations.',
  run: (a, args) => {
    if (!args) return 'Give some words to search for.'
    const hits = a.store.search(args, 8)
    return hits.length ? hits.map((m) => `[${localStamp(m.created, a.config.timezone)}] ${m.role}: ${m.text.slice(0, 300)}`).join('\n\n') : 'Nothing found.'
  },
})
