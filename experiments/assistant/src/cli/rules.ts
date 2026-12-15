// Asking the wall what it would do with a tool call, without running anything. This is what
// "rules test" prints, so the owner can see what a rule does before trusting it.
//
// The answer comes from the same function the running assistant uses (decide in
// src/policy.ts), with the same folders and the rules file as it is on disk right now.
// This file is the only place the terminal calls it.

import { Assistant } from '../assistant.ts'
import { classify } from '../engine.ts'
import type { Paths } from '../home.ts'
import { decide, describeCall, type Call, type Verdict } from '../policy.ts'
import { buildTools } from '../registry.ts'
import { misuse, prog } from './io.ts'

export type Judged = { call: Call; summary: string; verdict: Verdict; afterOutside: Verdict; mode: string }

/** Tools that take a file path as their one plain argument. */
const FILE_TOOLS = new Set(['read', 'grep', 'find', 'ls', 'glob', 'write', 'edit', 'notebookedit'])

/** What was typed after the tool's name, as the tool's arguments: a JSON object, a shell command, a path or a web address. */
export function inputFor(tool: string, words: string[]): unknown {
  const text = words.join(' ').trim()
  if (text.startsWith('{')) {
    try {
      return JSON.parse(text) as unknown
    } catch (e) {
      misuse(`The arguments start like JSON but do not parse: ${e instanceof Error ? e.message : e}`)
    }
  }
  const name = tool.toLowerCase()
  if (name === 'bash' || name === 'shell') return { command: text }
  if (FILE_TOOLS.has(name)) return { path: words[0] ?? '' }
  if (!text) return {}
  if (/^https?:\/\//.test(text)) return { url: text }
  misuse(`Give the arguments of "${tool}" as JSON, for example: ${prog()} rules test ${tool} '{"key":"value"}'`)
}

/** The verdict for one call as things stand, and what it would be after the turn has read outside content. */
export function judge(paths: Paths, tool: string, words: string[]): Judged {
  const assistant = new Assistant({ paths })
  try {
    const { store, clock, config } = assistant
    // The assistant's own tools are judged differently from an engine's, so their names are needed.
    const own = new Set(buildTools({ assistant, store, clock, config, paths, lane: 'chat', event: null, session: () => undefined, tainted: () => false, deliver: () => '', changed() {} }).map((t) => t.name))
    const call = classify(tool, inputFor(tool, words), own)
    const context = assistant.policyContext()
    const policy = assistant.policy()
    return {
      call,
      summary: describeCall(call),
      verdict: decide(call, { ...context, policy, tainted: false }),
      afterOutside: decide(call, { ...context, policy, tainted: true }),
      mode: policy.mode,
    }
  } finally {
    assistant.store.close()
  }
}
