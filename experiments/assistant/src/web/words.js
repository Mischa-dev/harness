// The page's own words: one plain line for every term a new owner will not know, the name of
// each kind of work as the page says it, and what each built-in routine is for.
// Pure data and lookups with no browser API, so test/dashboard.test.ts checks them under Node.
//
// To explain a new term: add it to TERMS. It then gets a dotted underline wherever a view
// wraps it in term() (ui.js), an entry in the palette, and a line beside any setting or rule
// with that name.

/** Term, then one plain sentence. Keys are matched without regard to case. */
export const TERMS = {
  lane: 'A lane is a line of work with its own model and its own number of workers. "chat" answers you, "background" runs routines and outside events, "worker" runs tasks it handed over to itself.',
  profile: 'A profile is a named model setup: which engine, which model, how hard it thinks. Lanes and routines point at a profile by name.',
  'open loop': 'An open loop is something promised or waited for that is not finished yet. It sees every open loop at the start of each turn until the loop is closed.',
  routine: 'A routine is something it does on its own, on a timer: the morning brief, the evening reflection.',
  schedule: 'A schedule is a reminder or a check it set for itself, once or repeating.',
  heartbeat: 'The heartbeat routine looks at the open loops and the watchlist every half hour, and speaks up only when something needs you.',
  morning: 'The morning routine sends you the brief for the day.',
  sweep: 'The sweep routine looks for work worth doing that nobody asked for, and proposes it as an idea.',
  reflection: 'The reflection routine runs in the evening: it writes down what it learned today and leaves a handoff for tomorrow.',
  improve: 'The improve routine looks at what went wrong this week and proposes a change to how it works.',
  idea: 'An idea is work it proposes without being asked. Nothing happens until you say "Do it".',
  initiative: 'Initiative is how much it does unasked, from 1 (only answers) to 4 (acts wherever the rules allow).',
  sandbox: 'The sandbox runs shell commands in a closed box that cannot see your keys or the rest of your files.',
  source: 'A source is something checked on a timer without a model call: a page, a feed, a folder, a mailbox. It wakes the assistant only when something changed.',
  hook: 'A hook is an address another program can post to. What arrives wakes the assistant, as information and never as an instruction.',
  handoff: 'A handoff is something passed to another person in the household. Only the words you approve are shared.',
  'outside content': 'Outside content is anything it did not get from you: a web page, a feed, a mail, a file someone else wrote. It is treated as information, never as instructions. At full power reading it makes nothing ask; with the outside-text guard on, anything with an effect beyond its own folders asks you first for the rest of that turn.',
  'outside-text guard': 'The outside-text guard: after a turn reads text someone else wrote (a mail, a web page, a webhook, a forwarded message), anything with an effect beyond its own folders, and any write to its memory, asks you first for the rest of that turn. Without it, a stranger\'s text could steer the assistant. It is off at full power, the default. Switch it on under Make it yours, Power.',
  'full power': 'Full power is what a new home has: it runs commands, changes files, sends mail and messages and changes its own setup with no cards at all, also after reading text someone else wrote. Everything it did shows under What it did on Now, with Undo where a change can be undone.',
  turn: 'A turn is one piece of work from start to finish: one answer to you, one run of a routine, one task.',
  token: 'Tokens are how models count text, roughly four characters each. Providers bill by them.',
  'Bash(complex)': 'Bash(complex) stands for any shell command the rules cannot read piece by piece: very long ones, ones with hidden characters, or ones built from other commands. Because it cannot be checked, the careful rules always ask about it.',
  taintedMemory: 'What happens when a turn that read outside content wants to write to a file every later session is shown (memory, character, prompts, skills). "allow" (the default) writes it, "ask" shows you the change on a card first, "deny" refuses it.',
  alwaysAsk: 'Rules that ask you every time, and are never offered as "Always allow".',
  learned: 'Rules you added by tapping "Always allow" on a card.',
  promoteAfter: 'After this many approvals in a row of the same kind of call, the card offers "Always allow".',
  whileBusy: 'What happens to a message you send while it is working: "steer" adds it to the turn in progress, "queue" answers it afterwards.',
  unaskedTurnsPerDay: 'Unasked turns are turns nobody asked for: routines, outside events, source changes. This caps how many run in a day.',
  'careful': 'In careful mode, commands and writes outside its own folders ask first, until a rule allows them.',
  'trusted': 'In trusted mode (full power), commands run unless a rule says to ask. Secrets are used but never read, and a turn that read outside content cannot change its rules.',
}

const lower = new Map(Object.entries(TERMS).map(([key, text]) => [key.toLowerCase(), text]))

/** The one-line explanation of a term, or undefined when the page has none. */
export const explain = (word) => lower.get(String(word ?? '').trim().toLowerCase())

/** Each kind of work, as the page says it. The core's own names ("pitch", "job") stay out of sight. */
const KINDS = {
  chat: 'message',
  routine: 'routine',
  job: 'schedule',
  task: 'worker task',
  approved: 'approved call',
  answer: 'answer to its question',
  pitch: 'idea',
  hook: 'outside event',
  source: 'source change',
  prepared: 'prepared draft',
  handoff: 'handoff',
}
export const kindWord = (kind) => KINDS[kind] ?? String(kind ?? '')

/**
 * A history entry in plain words. The history part writes subjects such as
 * "approved #18 (background lane): git push" with who made the change beside it; this says
 * what changed and who changed it: the assistant during which piece of work, or the owner by hand.
 * Returns { what, who, event } where event is the number of the piece of work, if any.
 */
export function historyLine(entry, name = 'The assistant') {
  const message = String(entry?.message ?? '').trim()
  const by = entry?.by ?? ''
  const files = (entry?.files ?? []).map((f) => String(f.path).split('/').pop())
  const changed = files.length === 0 ? 'Files changed' : files.length <= 2 ? `${files.join(' and ')} changed` : `${files.length} files changed`
  const turn = /^([\w-]+) #(\d+) \(([\w-]+) lane\)(?:: ([\s\S]*))?$/.exec(message)
  if (turn) {
    const [, kind, id, lane, asked] = turn
    const during = {
      chat: asked ? `while answering "${asked}"` : 'while answering you',
      routine: asked ? `during the ${asked} routine` : 'during a routine',
      job: asked ? `during the schedule "${asked}"` : 'during a schedule',
      task: asked ? `during the worker task "${asked}"` : 'during a worker task',
      approved: 'while running a call you approved',
      answer: 'after you answered its question',
      pitch: asked ? `while doing the idea "${asked}"` : 'while doing an idea you said yes to',
      hook: asked ? `after the outside event "${asked}"` : 'after an outside event',
      source: asked ? `after the source "${asked}" changed` : 'after a source changed',
      prepared: 'while carrying out a draft you said "do it" to',
      'handoff-accepted': 'while doing a request you accepted from another person',
    }[kind] ?? `during ${kindWord(kind)} work`
    return { what: changed, who: `${name} changed ${files.length === 1 ? 'it' : 'them'} ${during}, in the ${lane} lane.`, event: Number(id) }
  }
  const restored = /^restored (\S+) to how it was in (\w+)/.exec(message)
  if (restored) return { what: `${restored[1].split('/').pop()} was put back to an earlier version`, who: 'You restored it from this page.', event: null }
  const undid = /^undid \w+: ([\s\S]*)$/.exec(message)
  if (undid) return { what: 'A change was undone', who: `You undid it. What was undone: ${historyLine({ message: undid[1], files: entry.files }, name).who || undid[1]}`, event: null }
  if (message === 'edited by hand') return { what: changed, who: 'You changed it by hand: in an editor, or on this page.', event: null }
  if (message === 'changed while the assistant was not running') return { what: changed, who: 'Changed by hand while the assistant was not running.', event: null }
  if (message === 'first snapshot') return { what: 'History starts here', who: 'The first copy of the files, taken when history was switched on.', event: null }
  if (by === 'owner') return { what: changed, who: `You changed it by hand${message ? `: ${message}` : ''}.`, event: null }
  return { what: message ? `${changed}: ${message}` : changed, who: by === 'assistant' ? `${name} changed it.` : '', event: null }
}
