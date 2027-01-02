// After a change to its own code is merged (or undone), the running assistant still runs the
// old code. Node reads the code at start, so the change takes effect with a restart.
//
// Under the service manager (systemd or launchd, as "node main.ts service install" sets it up)
// a clean restart is: wait until nothing is running, stop the assistant the normal way, and
// exit with a code that is not 0, which both service files answer by starting it again. In a
// terminal, or under a deployment whose controller restarts it (Agent OS), nothing is stopped:
// the owner is told to restart it. Tests replace all of this with setRestart.

import type { Assistant } from '../assistant.ts'
import { registerWords, say } from '../words.ts'
import { selfSettings } from './settings.ts'

registerWords('self', {
  'restart-service': 'I restart through the service manager as soon as nothing is running, to load it.',
  'restart-terminal': 'It takes effect when I next start. I run in a terminal, so restart me there to load it.',
  'restart-off': 'It takes effect when I next start (restarting by myself is off: settings.self.restart).',
})

/** The exit code the service files restart on: any that is not 0. 75 is "try again later". */
const RESTART_CODE = 75

export type Restart = (a: Assistant) => { restarting: boolean; text: string }
let instead: Restart | undefined
/** For tests: what happens instead of a real restart. undefined puts the real one back. */
export function setRestart(restart: Restart | undefined) {
  instead = restart
}

/** Which service manager runs this process, if any. */
export function serviceManager(env: Record<string, string | undefined> = process.env): 'systemd' | 'launchd' | undefined {
  // A deployment restarts the assistant itself; this process must not exit on its own there.
  if (env.AGENTOS_CONTRACT === '1') return undefined
  if (env.INVOCATION_ID) return 'systemd'
  if (env.XPC_SERVICE_NAME && env.XPC_SERVICE_NAME !== '0') return 'launchd'
  return undefined
}

const pending = new WeakSet<Assistant>()

/** Restart to load changed code, or say how. The answer is one sentence for the owner. */
export function restartForCode(a: Assistant): { restarting: boolean; text: string } {
  if (instead) return instead(a)
  if (!selfSettings(a.config).restart) return { restarting: false, text: say(a.paths, 'self.restart-off') }
  if (!serviceManager()) return { restarting: false, text: say(a.paths, 'self.restart-terminal') }
  if (!pending.has(a)) {
    pending.add(a)
    a.store.log('self', 'Restarting through the service manager to load a change to the code, once nothing is running.')
    const timer = setInterval(() => {
      if (a.working().length) return
      clearInterval(timer)
      void a.stop().finally(() => process.exit(RESTART_CODE))
    }, 1000)
  }
  return { restarting: true, text: say(a.paths, 'self.restart-service') }
}
