// The gate sits between an engine and every tool call. It asks the policy, and when the
// policy says "ask" it puts a card in front of the owner and waits for the answer.
//
// An approval is for exactly one call. If the owner answers after the turn has moved on,
// the approval becomes a one-time grant and the assistant is woken to run that same call.

import { EventEmitter } from 'node:events'
import type { GateAnswer } from './engine.ts'
import type { Lane, Policy } from './home.ts'
import { callHash, decide, describeCall, type Call, type PolicyContext, type Verdict } from './policy.ts'
import type { ApprovalRow, Store } from './store.ts'

/** Fires "decided:<id>" when the owner answers an approval. */
export const approvals = new EventEmitter()
approvals.setMaxListeners(0)

export type GateDeps = {
  store: Store
  policy: () => Policy
  context: () => Omit<PolicyContext, 'policy' | 'tainted'>
  lane: Lane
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
    if (verdict.action === 'allow') return this.pass(verdict)

    const hash = callHash(call)
    const grant = store.get<ApprovalRow>("SELECT * FROM approvals WHERE hash=? AND status='approved' ORDER BY id DESC LIMIT 1", hash)
    if (grant) {
      store.run("UPDATE approvals SET status='used' WHERE id=?", grant.id)
      return this.pass(verdict)
    }
    let row = store.get<ApprovalRow>("SELECT * FROM approvals WHERE hash=? AND status='pending'", hash)
    if (!row) {
      const id = Number(
        store.run(
          'INSERT INTO approvals(event,lane,session,tool,input,hash,kind,summary,reason,tainted,promotable,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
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
        ).lastInsertRowid,
      )
      row = store.get<ApprovalRow>('SELECT * FROM approvals WHERE id=?', id)!
      this.deps.announce(row)
    }
    const decided = await this.wait(row.id)
    if (decided?.status === 'approved') {
      store.run("UPDATE approvals SET status='used' WHERE id=?", row.id)
      return this.pass(verdict)
    }
    if (decided?.status === 'declined')
      return { allow: false, message: `The owner said no${decided.note ? `: ${decided.note}` : ''}. Don't retry it. Carry on without it, or stop and say what you couldn't do.` }
    return {
      allow: false,
      message: `This needs the owner's yes and they haven't answered yet (approval #${row.id}). Don't retry it now. Finish what you can and say what is waiting on them. If they approve, you'll be woken to run exactly this call.`,
    }
  }

  private pass(verdict: Verdict): GateAnswer {
    if (verdict.outside) this.tainted = true
    return { allow: true }
  }

  private wait(id: number): Promise<ApprovalRow | undefined> {
    const { store, waitMs, signal } = this.deps
    const read = () => store.get<ApprovalRow>('SELECT * FROM approvals WHERE id=?', id)
    return new Promise((resolve) => {
      const current = read()
      if (current && current.status !== 'pending') return resolve(current)
      if (waitMs <= 0) return resolve(undefined)
      const done = (row?: ApprovalRow) => {
        clearTimeout(timer)
        approvals.off(`decided:${id}`, onDecided)
        signal?.removeEventListener('abort', onAbort)
        waiting.delete(id)
        resolve(row)
      }
      const onDecided = () => done(read())
      const onAbort = () => done(undefined)
      const timer = setTimeout(() => done(undefined), waitMs)
      timer.unref()
      waiting.add(id)
      approvals.once(`decided:${id}`, onDecided)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }
}

/** Approvals a live turn is waiting on right now. Others are answered by waking the assistant. */
export const waiting = new Set<number>()
