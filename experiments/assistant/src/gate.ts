// The gate sits between an engine and every tool call. It asks the policy, and when the
// policy says "ask" it puts a card in front of the owner and waits for the answer.
//
// An approval is for exactly one call. If the owner answers after the turn has moved on,
// the approval becomes a one-time grant and the assistant is woken to run that same call.

import { EventEmitter } from 'node:events'
import type { Policy } from './config.ts'
import type { GateAnswer } from './engine.ts'
import { callHash, decide, describeCall, detailOf, type Call, type PolicyContext, type Verdict } from './policy.ts'
import type { ApprovalRow, Store } from './store.ts'

// --- waiting for the owner ---------------------------------------------------------------------
// A turn that needs an answer (a yes on a card, a reply to a question) holds here for a while.
// Whoever records the answer calls answered(key). Keys are "approval:<id>" and "question:<id>".

const answers = new EventEmitter()
answers.setMaxListeners(0)
const held = new Set<string>()

/** True while a live turn is holding for this answer. Otherwise the answer wakes the assistant. */
export const isHeld = (key: string) => held.has(key)
export const answered = (key: string) => void answers.emit(key)

/** Resolves true when the answer arrives, false when the wait runs out or the turn is stopped. */
export function holdFor(key: string, ms: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (ms <= 0 || signal?.aborted) return resolve(false)
    const done = (got: boolean) => {
      clearTimeout(timer)
      answers.off(key, onAnswer)
      signal?.removeEventListener('abort', onAbort)
      held.delete(key)
      resolve(got)
    }
    const onAnswer = () => done(true)
    const onAbort = () => done(false)
    const timer = setTimeout(() => done(false), ms)
    timer.unref()
    held.add(key)
    answers.once(key, onAnswer)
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
  /** Show the owner a new approval card. */
  announce: (approval: ApprovalRow) => void
  signal?: AbortSignal
}

export class Gate {
  /** Set once this turn has read content from outside. */
  tainted = false
  /** How many calls with a possible effect have been let through. Zero means the turn can be retried safely. */
  passed = 0
  deps: GateDeps
  constructor(deps: GateDeps) {
    this.deps = deps
  }

  judge(call: Call): Verdict {
    const { policy, context } = this.deps
    return decide(call, { ...context(), policy: policy(), tainted: this.tainted })
  }

  async check(call: Call): Promise<GateAnswer> {
    const { store, event } = this.deps
    const verdict = this.judge(call)
    if (call.kind !== 'read') store.log(verdict.action === 'allow' ? 'tool' : verdict.action, describeCall(call).slice(0, 500), event)
    if (verdict.action === 'deny') return { allow: false, message: `${verdict.reason} This is a hard rule, so don't look for another way to do it.` }
    if (verdict.action === 'allow') return this.pass(call, verdict)

    const hash = callHash(call)
    const grant = store.get<ApprovalRow>("SELECT * FROM approvals WHERE hash=? AND status='approved' ORDER BY id DESC LIMIT 1", hash)
    if (grant) {
      store.run("UPDATE approvals SET status='used' WHERE id=?", grant.id)
      return this.pass(call, verdict)
    }
    let row = store.get<ApprovalRow>("SELECT * FROM approvals WHERE hash=? AND status='pending'", hash)
    if (!row) {
      const id = Number(
        store.run(
          'INSERT INTO approvals(event,lane,session,tool,input,hash,kind,summary,reason,tainted,promotable,created,detail) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
          event,
          this.deps.lane,
          this.deps.session() ?? null,
          call.tool,
          JSON.stringify(call.input ?? null),
          hash,
          verdict.rule,
          describeCall(call),
          verdict.reason,
          this.tainted ? 1 : 0,
          verdict.promotable ? 1 : 0,
          store.clock.now(),
          detailOf(call),
        ).lastInsertRowid,
      )
      row = store.get<ApprovalRow>('SELECT * FROM approvals WHERE id=?', id)!
      this.deps.announce(row)
    }
    const read = () => store.get<ApprovalRow>('SELECT * FROM approvals WHERE id=?', row.id)
    if (read()?.status === 'pending') await holdFor(`approval:${row.id}`, this.deps.waitMs, this.deps.signal)
    const decided = read()
    if (decided?.status === 'approved') {
      store.run("UPDATE approvals SET status='used' WHERE id=?", row.id)
      return this.pass(call, verdict)
    }
    if (decided?.status === 'declined')
      return { allow: false, message: `The owner said no${decided.note ? `: ${decided.note}` : ''}. Don't retry it. Carry on without it, or stop and say what you couldn't do.` }
    return {
      allow: false,
      message: `This needs the owner's yes and they haven't answered yet (approval #${row.id}). Don't retry it now. Finish what you can and say what is waiting on them. If they approve, you'll be woken to run exactly this call.`,
    }
  }

  private pass(call: Call, verdict: Verdict): GateAnswer {
    if (verdict.outside) this.tainted = true
    if (call.kind !== 'read') this.passed++
    return { allow: true }
  }
}
