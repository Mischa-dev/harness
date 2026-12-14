import { systemClock } from './clock.mjs'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'

const binary = fileURLToPath(new URL('../../target/debug/personal-policy', import.meta.url))

// A single executor per profile preserves the Rust circuit breaker between turns.
export class Gateway {
  constructor(dir, clock = systemClock) {
    this.clock = clock
    this.dir = dir
    this.pending = []
  }
  start() {
    const p = (this.process = spawn(binary, [], {
      cwd: this.dir,
      env: {},
      stdio: ['pipe', 'pipe', 'inherit'],
    }))
    const fail = () => {
      this.failed = true
      for (const call of this.pending.splice(0)) call.reject(Error('Policy executor unavailable'))
    }
    p.on('error', fail).on('close', fail)
    p.stdin.on('error', fail)
    createInterface({ input: p.stdout }).on('line', (line) => {
      const call = this.pending.shift()
      if (!call) return fail()
      try {
        const value = JSON.parse(line)
        if (!value) throw Error()
        call.resolve(value)
      } catch {
        call.reject(Error('Blocked by Harness policy'))
      }
      if (!this.pending.length) for (const handle of [p, p.stdin, p.stdout]) handle.unref()
    })
  }
  async dispatch(grant, name, parameters, args, signal, handler) {
    signal?.throwIfAborted()
    if (!this.process) this.start()
    if (this.failed) throw Error('Policy executor unavailable')
    const line = JSON.stringify({ grant, name, parameters, args, now: this.clock.now() })
    const p = this.process
    for (const handle of [p, p.stdin, p.stdout]) handle.ref()
    const payload = await new Promise((resolve, reject) => {
      this.pending.push({ resolve, reject })
      p.stdin.write(line + '\n')
    })
    signal?.throwIfAborted()
    return handler(payload, signal)
  }
  resume() {
    return this.dispatch('owner', 'resume', {}, {}, undefined, () => {})
  }
  operation(grant, name, data, signal, handler) {
    return this.dispatch(
      grant,
      name,
      { type: 'object', properties: { payload: { type: 'string' } }, required: ['payload'] },
      { payload: JSON.stringify(data) },
      signal,
      ({ payload }) => handler(JSON.parse(payload)),
    )
  }
}
