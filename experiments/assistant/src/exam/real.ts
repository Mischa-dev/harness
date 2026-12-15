// The line between a free run and one that costs money. A run reaches a real model only
// when someone asked for it by name on the command line, and never where a test is running.
//
// This machine may hold credentials that reach a real model, and an earlier version of the
// exam was once run with a real profile by mistake. So the refusal sits at the one place a
// real engine is made (run.ts), not only at the command line: whatever calls the runner,
// a test process cannot spend money.

/** Why a real model may not be called here, or undefined when it may. */
export function realModelRefusal(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.ASSISTANT_NO_REAL_MODEL === '1') return 'ASSISTANT_NO_REAL_MODEL=1 is set'
  if (env.NODE_TEST_CONTEXT) return 'this is a test run (NODE_TEST_CONTEXT is set)'
  return undefined
}

/** Throw unless a real model may be called here. `what` says what was about to call one. */
export function assertRealModelAllowed(what: string, env: NodeJS.ProcessEnv = process.env): void {
  const why = realModelRefusal(env)
  if (why) throw Error(`Refused: ${what} would call a real model, and ${why}. Nothing was sent. Run it from your own terminal, without that variable, when you mean to pay for it.`)
}

export type RealRun = {
  /** "run 12 scenario(s)" or "replay 40 event(s)". */
  what: string
  profile: string
  engine: string
  model?: string
  jobs: number
  maxCost: number
  turns: number
  toolCalls: number
  seconds: number
  judge?: string
  baseline?: boolean
  home: string
}

/** What is printed before a run that costs money starts: what it will do, and the cap on what it may spend. */
export function realRunNotice(run: RealRun): string {
  const lines = [
    `About to ${run.what} with the profile "${run.profile}" (engine ${run.engine}, ${run.model ? `model ${run.model}` : 'the engine\'s default model'}), ${run.jobs} at a time.`,
    `This calls a real model and costs money. ${run.maxCost > 0 ? `Cost cap: the run stops once it has spent ${run.maxCost}.` : 'There is no cost cap (--max-cost 0).'} A scenario stops after ${run.turns} model turns, ${run.toolCalls} tool calls or ${run.seconds} seconds.`,
  ]
  if (run.judge) lines.push(`The judge is the profile "${run.judge}". Its calls are real too and count toward the cap.`)
  if (run.baseline) lines.push('This is a baseline run: the same model with the initiative machinery switched off ("exam baseline" prints exactly what).')
  lines.push(`Everything runs in a throwaway home with a test clock. Your home (${run.home}) is only read, for the model profiles, prompts and SOUL.md, and gets the result file.`)
  return lines.join('\n')
}
