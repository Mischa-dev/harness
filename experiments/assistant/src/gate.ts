// The gate sits between an engine and every tool call. It asks the policy, and when the
// policy says "ask" it puts a card in front of the owner and waits for the answer.
//
// What a yes is worth: exactly one call, by the kind of turn that asked (same lane, same
// trust), soon. If the owner answers after the turn has moved on, the yes becomes a one-time
// grant and the assistant is woken to run that same call; a grant nobody uses lapses
// (Assistant.expireApprovals). What a no is worth: the same call is not put to the owner
// again until they next write.
//
// To change how long things wait, see `limits` in the settings. To change what asks, see
// src/policy.ts; a tool can also bring its own reason to ask (ToolSpec.outsideAsks).
//
// The outside-text guard is honoured here and nowhere else: policy.afterOutside "allow" (the
// default) lets through whatever a clean turn would be let through; "ask" keeps every ask that
// reading outside content brings, a tool's own outsideAsks included. A refusal is never lifted.

import { EventEmitter } from 'node:events'
import type { Policy } from './config.ts'
import type { GateAnswer } from './engine.ts'
import { callHash, decide, describeCall, detailOf, type Call, type PolicyContext, type Verdict } from './policy.ts'
import type { ApprovalRow, Store } from './store.ts'

// --- waiting for the owner ---------------------------------------------------------------------
// A turn that needs an answer (a yes on a card, a reply to a question) holds here for a while.
// Whoever records the answer calls answered(key, scope). Keys are "approval:<id>" and
// "question:<id>". Ids start at 1 in every home, so holds are kept per scope (the home's
// store): two assistants in one process must never hear each other's answers.

type Holds = { waiting: Set<string>; answers: EventEmitter }
const scopes = new Map<object, Holds>()
/** The scope used when a caller names none. Kept so older callers still work; new code passes the store. */
const SHARED = {}

function holdsOf(scope: object): Holds {
  let holds = scopes.get(scope)
  if (!holds) {
    const answers = new EventEmitter()
    answers.setMaxListeners(0)
    holds = { waiting: new Set(), answers }
    scopes.set(scope, holds)
  }
  return holds
}
/** With no scope given, every scope is looked at: right for a process with one assistant, and for callers written before scopes. */
const among = (scope?: object): Holds[] => (scope ? (scopes.has(scope) ? [scopes.get(scope)!] : []) : [...scopes.values()])

/** True while a live turn is holding for this answer. Otherwise the answer wakes the assistant. */
export const isHeld = (key: string, scope?: object) => among(scope).some((h) => h.waiting.has(key))
export const answered = (key: string, scope?: object) => {
  for (const holds of among(scope)) holds.answers.emit(key)
}

/** Resolves true when the answer arrives, false when the wait runs out or the turn is stopped. */
export function holdFor(key: string, ms: number, signal?: AbortSignal, scope: object = SHARED): Promise<boolean> {
  return new Promise((resolve) => {
    if (ms <= 0 || signal?.aborted) return resolve(false)
    const holds = holdsOf(scope)
    const done = (got: boolean) => {
      clearTimeout(timer)
      holds.answers.off(key, onAnswer)
      signal?.removeEventListener('abort', onAbort)
      holds.waiting.delete(key)
      // An idle scope is dropped, so a closed home's store is not kept alive by this map.
      if (!holds.waiting.size && scopes.get(scope) === holds) scopes.delete(scope)
      resolve(got)
    }
    const onAnswer = () => done(true)
    const onAbort = () => done(false)
    const timer = setTimeout(() => done(false), ms)
    timer.unref()
    holds.waiting.add(key)
    holds.answers.once(key, onAnswer)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

// --- the gate ----------------------------------------------------------------------------------

export type GateDeps = {
  store: Store
  policy: () => Policy
  context: () => Omit<PolicyContext, 'policy' | 'tainted'>
  lane: string
  event: number | null
  session: () => string | undefined
  /** How long to hold the turn for an answer before moving on. */
  waitMs: number
  /** How long a yes stays good when nothing has used it. */
  grantMs: number
  /** Show the owner a new approval card. */
  announce: (approval: ApprovalRow) => void
  /**
   * A reason to ask that only the tool itself can know, for a call the policy would let
   * through in a turn that has read outside content (closing a loop the owner opened, say).
   */
  asks?: (call: Call) => string | undefined
  signal?: AbortSignal
  /** After this many noes in a row in one turn, the turn stops being allowed to ask (limits.noesInARow). */
  noes?: number
}

/** Without a setting: after this many noes in a row in one turn, the turn stops being allowed to ask. */
const NOES_IN_A_ROW = 3
/** Small numbers as words, so the model reads the sentence it always read when the setting is left alone. */
const COUNT_WORDS = ['no', 'once', 'twice', 'three times', 'four times', 'five times', 'six times', 'seven times', 'eight times', 'nine times', 'ten times']

export class Gate {
  /** Set once this turn has read content from outside. */
  tainted = false
  /** How many calls with a possible effect have been let through. Zero means the turn can be retried safely. */
  passed = 0
  /** How many times in a row the owner's answer to this turn was no. */
  private noes = 0
  deps: GateDeps
  constructor(deps: GateDeps) {
    this.deps = deps
  }

  judge(call: Call): Verdict {
    const { policy, context, asks } = this.deps
    const rules = policy()
    const ctx = { ...context(), policy: rules }
    const verdict = decide(call, { ...ctx, tainted: this.tainted })
    if (this.tainted && rules.afterOutside === 'allow') {
      // The owner switched the guard off: outside content makes nothing ask. What a clean turn would be asked still asks.
      if (verdict.action !== 'ask') return verdict
      const clean = decide(call, { ...ctx, tainted: false })
      return clean.action === 'allow' ? { ...clean, outside: verdict.outside || clean.outside } : verdict
    }
    if (verdict.action !== 'allow' || !this.tainted || call.kind !== 'host') return verdict
    const reason = asks?.(call)
    return reason ? { ...verdict, action: 'ask', reason, rule: call.tool, promotable: false } : verdict
  }

  async check(call: Call): Promise<GateAnswer> {
    const { store, event, lane } = this.deps
    const verdict = this.judge(call)
    if (call.kind !== 'read') store.log(verdict.action === 'allow' ? 'tool' : verdict.action, describeCall(call).slice(0, 500), event)
    // A change to its own setup or code is recorded under a kind of its own, so "what did you change about yourself" has an answer.
    if (verdict.action === 'allow' && verdict.self) store.log('self', `Changed my own setup or code: ${describeCall(call).slice(0, 480)}`, event)
    if (verdict.action === 'deny') return { allow: false, message: `${verdict.reason} This is a hard rule, so don't look for another way to do it.` }
    if (verdict.action === 'allow') return this.pass(call, verdict)
    const most = this.deps.noes ?? NOES_IN_A_ROW
    if (this.noes >= most)
      return { allow: false, message: `The owner has said no ${COUNT_WORDS[most] ?? `${most} times`} in a row in this turn, so nothing more is put to them now. Stop asking. Finish what needs no approval, and tell them plainly what you did not do.` }

    const hash = callHash(call)
    const taint = this.tainted ? 1 : 0
    // A yes given after the asking turn moved on. It is good for a turn in the same lane with the
    // same trust as the one that asked: a turn fed by outside content cannot spend a yes the chat earned.
    const grant = store.get<ApprovalRow>(
      "SELECT * FROM approvals WHERE hash=? AND status='approved' AND lane=? AND tainted=? AND decided>=? ORDER BY id DESC LIMIT 1",
      hash,
      lane,
      taint,
      store.clock.now() - this.deps.grantMs,
    )
    if (grant && this.spend(grant.id)) return this.pass(call, verdict)

    // A no stands until the owner next writes: asking the same thing again would only wear them down.
    const no = store.get<ApprovalRow>("SELECT * FROM approvals WHERE hash=? AND status='declined' ORDER BY id DESC LIMIT 1", hash)
    if (no && !store.get("SELECT id FROM messages WHERE role='user' AND id>? LIMIT 1", no.owner_msg ?? 0)) {
      this.noes++
      return { allow: false, message: `The owner already said no to exactly this${reasonGiven(no.note)} Do not ask again unless they bring it up. Carry on without it, or stop and say what you couldn't do.` }
    }

    // The same question from the same kind of turn shares one card. A turn with different trust gets its own,
    // so the card always says truthfully whether outside content was read first.
    let row = store.get<ApprovalRow>("SELECT * FROM approvals WHERE hash=? AND status='pending' AND lane=? AND tainted=?", hash, lane, taint)
    if (!row) {
      const id = Number(
        store.run(
          'INSERT INTO approvals(event,lane,session,tool,input,hash,kind,summary,reason,tainted,promotable,created,detail) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
          event,
          lane,
          this.deps.session() ?? null,
          call.tool,
          JSON.stringify(call.input ?? null),
          hash,
          verdict.rule,
          describeCall(call),
          verdict.reason,
          taint,
          verdict.promotable ? 1 : 0,
          store.clock.now(),
          detailOf(call),
        ).lastInsertRowid,
      )
      row = store.get<ApprovalRow>('SELECT * FROM approvals WHERE id=?', id)!
      this.deps.announce(row)
    }
    const read = () => store.get<ApprovalRow>('SELECT * FROM approvals WHERE id=?', row.id)
    if (read()?.status === 'pending') await holdFor(`approval:${row.id}`, this.deps.waitMs, this.deps.signal, store)
    const decided = read()
    if (decided?.status === 'approved' && this.spend(row.id)) return this.pass(call, verdict)
    if (decided?.status === 'declined') {
      this.noes++
      return { allow: false, message: `The owner said no${reasonGiven(decided.note)} Don't retry it. Carry on without it, or stop and say what you couldn't do.` }
    }
    return {
      allow: false,
      message: `This needs the owner's yes and they haven't answered yet (approval #${row.id}). Don't retry it now. Finish what you can and say what is waiting on them. If they approve, you'll be woken to run exactly this call.`,
    }
  }

  /** Use a yes. It is good once: whoever marks it used first has it. */
  private spend(id: number): boolean {
    const used = this.deps.store.run("UPDATE approvals SET status='used' WHERE id=? AND status='approved'", id).changes > 0
    if (used) this.noes = 0
    return used
  }

  private pass(call: Call, verdict: Verdict): GateAnswer {
    if (verdict.outside) this.tainted = true
    if (call.kind !== 'read') this.passed++
    return { allow: true }
  }
}

/** ": Keep it." after "The owner said no", with exactly one full stop however the note ends. */
const reasonGiven = (note: string | null) => {
  const text = note?.trim()
  if (!text) return '.'
  return `: ${/[.!?]$/.test(text) ? text : `${text}.`}`
}
