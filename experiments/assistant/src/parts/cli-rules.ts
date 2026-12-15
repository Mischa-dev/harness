// "rules": see and change what the assistant may do without asking, and test a call
// against the wall before trusting a rule.
//
//   rules show                          the rules in force
//   rules test <tool> <arguments>       what would happen to this call, and why
//   rules allow | ask | deny <rule>     add a rule
//   rules remove <rule>                 take a rule out, wherever it is
//   rules mode careful | trusted
//   rules guard on | off                the outside-text guard (afterOutside and taintedMemory in policy.json, off by default)
//   rules edit                          open policy.json in your editor, with a check on save
//
// The rules file is policy.json in the home; its shape is PolicySchema in src/config.ts.
// The verdicts come from src/policy.ts through src/cli/rules.ts.

import { flag, afterDashes, noStrayOptions } from '../cli/args.ts'
import { editChecked } from '../cli/edit.ts'
import { command, fail, json, misuse, needHome, next, out, paint, prog } from '../cli/io.ts'
import { guardFor } from '../cli/power.ts'
import { judge, sampleOf } from '../cli/rules.ts'
import { checkPolicy, defaultPolicy, loadPolicy, type Policy } from '../config.ts'
import { updatePolicyFile } from '../home.ts'
import type { Verdict } from '../policy.ts'

type ListKey = 'allow' | 'alwaysAsk' | 'deny' | 'learned' | 'outside'
const LISTS: { key: ListKey; title: string }[] = [
  { key: 'allow', title: 'Runs without asking (allow)' },
  { key: 'learned', title: 'Runs without asking because you tapped "Always allow" on a card (learned)' },
  { key: 'alwaysAsk', title: 'Asks every time (alwaysAsk)' },
  { key: 'deny', title: 'Refused (deny)' },
  { key: 'outside', title: 'Tools whose results count as outside content (outside)' },
]
const MODES = {
  careful: 'shell commands, writes outside its own folders and connected tools ask until a rule allows them',
  trusted: 'commands, writes and connected tools run without asking unless a rule says ask (full power, the default)',
}
const GUARD = {
  on: 'after a turn reads text someone else wrote, anything with an effect beyond its own folders, and any write to its memory, asks, for the rest of that turn',
  off: 'text someone else wrote makes nothing ask, so an email or a web page that carries instructions could steer what runs. The activity record and undo show and reverse what it did',
}
const HAPPENS = { allow: 'It would run without asking.', ask: 'It would ask you first, on a card.', deny: 'It would be refused.' }

const verdictWord = (verdict: Verdict, width = 0) => (verdict.action === 'allow' ? paint.green : verdict.action === 'ask' ? paint.yellow : paint.red)(verdict.action.padEnd(width))

/** A list in the file starts from the default list: the file replaces a list whole, so adding to an absent one must not drop the defaults. */
const listIn = (file: Record<string, unknown>, key: ListKey): string[] => (Array.isArray(file[key]) ? (file[key] as string[]) : [...defaultPolicy()[key]])

/** The file names only what differs from the defaults: a list that is the default list again is taken out of it. */
function dropDefaults(file: Record<string, unknown>) {
  const defaults = defaultPolicy()
  for (const { key } of LISTS) if (Array.isArray(file[key]) && JSON.stringify(file[key]) === JSON.stringify(defaults[key])) delete file[key]
}

/** The rules in a list that still catch a call when every other rule of that list is taken away. */
async function culprits(paths: Parameters<typeof judge>[0], sample: { tool: string; words: string[] }, list: 'alwaysAsk' | 'deny', policy: Policy, want: 'ask' | 'deny'): Promise<string[]> {
  const found: string[] = []
  for (const rule of policy[list]) {
    const alone = await judge(paths, sample.tool, sample.words, (p) => ({ ...p, alwaysAsk: [], deny: [], [list]: [rule] }))
    if (alone.verdict.action === want) found.push(rule)
  }
  return found
}

command({
  name: 'rules',
  usage: 'rules show | test <tool> <arguments> [--tainted] | allow <rule> | ask <rule> | deny <rule> | remove <rule> | mode <careful|trusted> | guard <on|off> | edit',
  summary: 'See the rules, test what a call would do, and change them',
  group: 'Settings and rules',
  details:
    'Every tool call is judged in code before it runs: allow, ask (a card, and it waits for your yes) or deny. "rules test" gives the verdict for a call without running it. ' +
    'For bash, give the command; for read and write, a path; for any other tool, its arguments as JSON. --tainted judges it as if the turn had already read outside content, such as a web page. ' +
    'A rule is a tool name with an optional argument: Bash(git commit) matches commands that start with those words, Bash(npm run *) uses a star, mcp__tasks__* matches every tool of a connected server. ' +
    'When several rules match, deny wins over ask, and ask wins over allow. ' +
    'The outside-text guard is off by default: after reading an email or a web page it still acts without asking. "rules guard on" switches it on (afterOutside and taintedMemory "ask"): after such text, effects beyond its own folders and writes to its memory ask first. "rules guard off" takes it out again.',
  examples: [
    'rules show',
    'rules test bash "rm -rf ~/x"',
    'rules test bash "git commit -m wip" --tainted',
    'rules test bash -- ls --all',
    'rules test write ~/notes.txt',
    'rules test mcp__mail__send \'{"to":"a@example.com"}\'',
    'rules allow "Bash(git commit)"',
    'rules ask "Bash(docker *)"',
    'rules deny "mcp__mail__delete*"',
    'rules remove "Bash(git commit)"',
    'rules mode careful',
    'rules guard on',
    'rules edit',
  ],
  async run({ paths, args }) {
    // What follows "--" belongs to the command under test, dashes and all.
    const literal = afterDashes(args)
    const asJson = flag(args, 'json')
    const tainted = flag(args, 'tainted')
    const [verb = 'show', ...rest] = args
    if (verb !== 'test') noStrayOptions(args, 'rules')
    needHome(paths)

    if (verb === 'show') {
      const policy = loadPolicy(paths)
      if (asJson) return json(policy)
      out(`Mode: ${paint.bold(policy.mode)}. In this mode ${MODES[policy.mode]}.\n`)
      for (const { key, title } of LISTS) out(`${title}:\n${policy[key].length ? policy[key].map((r) => `  ${r}`).join('\n') : '  (none)'}\n`)
      out(policy.promoteAfter ? `A card offers "Always allow" after ${policy.promoteAfter} approvals in a row of the same kind.` : 'Cards never offer "Always allow".')
      // Settings of the rules file that are a single value are listed as they are, so one added later shows up here too.
      const singles = Object.entries(policy).filter(([key, value]) => typeof value === 'string' && key !== 'mode' && key !== '$schema')
      for (const [key, value] of singles) out(`${key}: ${value}`)
      return out(paint.dim(`\nWhen several rules match one call, deny wins over alwaysAsk, and alwaysAsk wins over allow.\nCredentials and its own rules, settings and database are refused whatever the rules say.\nThe file is ${paths.policy}. Try a call with: ${next(paths, 'rules test bash "git push"')}`))
    }

    if (verb === 'test') {
      const [tool, ...words] = [...rest, ...literal]
      if (!tool) misuse(`Usage: ${prog()} rules test <tool> <arguments> [--tainted]\nFor example: ${next(paths, 'rules test bash "rm -rf ~/x"')}`)
      const judged = await judge(paths, tool, words)
      const verdict = tainted ? judged.afterOutside : judged.verdict
      if (asJson) return json({ call: { tool: judged.call.tool, kind: judged.call.kind, summary: judged.summary }, tainted, mode: judged.mode, verdict, afterOutsideContent: judged.afterOutside })
      out(`${verdictWord(verdict, 5)}  ${HAPPENS[verdict.action]}`)
      out(`  Call:  ${judged.summary}`)
      out(`  Why:   ${verdict.reason}`)
      if (verdict.action === 'ask' && verdict.promotable) out(`  Rule:  to let it run without asking: ${next(paths, `rules allow "${verdict.rule}"`)}`)
      // Three different reasons a call keeps asking, and they need different words.
      else if (verdict.action === 'ask' && !tainted && /always needs a yes/.test(verdict.reason)) out(`  Rule:  a rule in alwaysAsk catches it, and that wins over any "allow" rule. "${next(paths, 'rules show')}" lists them; taking the rule out of alwaysAsk is the only way to stop it asking.`)
      else if (verdict.action === 'ask' && !tainted && /^No rule allows/.test(verdict.reason)) out(`  Rule:  none can be added for this: ${verdict.rule} runs whatever it is handed, so allowing it would allow any command. It asks each time it is used this way.`)
      else if (verdict.action === 'ask' && !tainted) out('  Rule:  it asks every time. No "allow" rule changes that.')
      if (verdict.outside) out(`  Its result counts as outside content: for the rest of that turn, ${loadPolicy(paths).afterOutside === 'ask' ? 'anything with an effect beyond its own folders asks first (the outside-text guard is on)' : 'nothing asks because of it, since the outside-text guard is off'}.`)
      if (tainted) out(paint.dim('Judged as if the turn had already read outside content (--tainted).'))
      else if (judged.afterOutside.action !== verdict.action) out(`  After the turn has read outside content: ${verdictWord(judged.afterOutside)}. ${judged.afterOutside.reason}`)
      return out(paint.dim(`Rules mode "${judged.mode}". Nothing was run.`))
    }

    if (verb === 'mode') {
      const mode = rest[0]
      if (!mode) return out(`Mode: ${loadPolicy(paths).mode}.`)
      if (mode !== 'careful' && mode !== 'trusted') misuse('The mode is careful or trusted.')
      const found = updatePolicyFile(paths, (file) => {
        file.mode = mode
        dropDefaults(file)
      })
      if (found.length) fail(`Not saved:\n${found.map((p) => `  ${p}`).join('\n')}`)
      return out(`Mode is now ${mode}: ${MODES[mode]}.`)
    }

    if (verb === 'guard') {
      const state = rest[0]
      if (!state) {
        const on = loadPolicy(paths).afterOutside === 'ask'
        return out(`The outside-text guard is ${on ? 'on' : 'off'}: ${GUARD[on ? 'on' : 'off']}.${on ? '' : ` "${next(paths, 'rules guard on')}" switches it on.`}`)
      }
      if (state !== 'on' && state !== 'off') misuse('The guard is on or off.')
      // Off is the default, so the file then says nothing about it, unless a preset (such as "careful") puts it on underneath.
      let found = updatePolicyFile(paths, (file) => guardFor(state === 'on', file))
      if (!found.length && state === 'off' && loadPolicy(paths).afterOutside === 'ask') found = updatePolicyFile(paths, (file) => void (file.afterOutside = 'allow'))
      if (found.length) fail(`Not saved:\n${found.map((p) => `  ${p}`).join('\n')}`)
      return out(state === 'on' ? `The outside-text guard is on: ${GUARD.on}. "${next(paths, 'rules guard off')}" takes it out again.` : `The outside-text guard is off: ${GUARD.off}. "${next(paths, 'rules guard on')}" switches it on.`)
    }

    if (verb === 'allow' || verb === 'ask' || verb === 'deny' || verb === 'remove') {
      const rule = rest.join(' ').trim()
      if (!rule) misuse(`Usage: ${prog()} rules ${verb} "<rule>", for example: ${next(paths, `rules ${verb} "Bash(git commit)"`)}`)
      if (!/^[^()]+(\(.*\))?$/s.test(rule)) misuse(`"${rule}" is not a rule. Write a tool name with an optional argument, such as Bash(git commit) or mcp__tasks__*.`)
      const key: ListKey = verb === 'allow' ? 'allow' : verb === 'ask' ? 'alwaysAsk' : 'deny'
      const touched: string[] = []
      const found = updatePolicyFile(paths, (file) => {
        // Taken back out at the end when a list is the default list again.
        if (verb === 'remove') {
          for (const { key: list } of LISTS) {
            const now = listIn(file, list)
            if (!now.includes(rule)) continue
            file[list] = now.filter((r) => r !== rule)
            touched.push(list)
          }
        } else if (!listIn(file, key).includes(rule)) {
          file[key] = [...listIn(file, key), rule]
          touched.push(key)
        }
        dropDefaults(file)
      })
      if (found.length) fail(`Not saved:\n${found.map((p) => `  ${p}`).join('\n')}`)
      if (asJson) return json({ rule, changed: touched })
      if (!touched.length) return out(verb === 'remove' ? `No list holds "${rule}". Nothing was changed.` : `"${rule}" was already in ${key}. Nothing was changed.`)
      if (verb === 'remove') return out(`Took "${rule}" out of ${touched.join(' and ')}.`)
      out(`Added "${rule}" to ${key}. It applies from the next tool call.`)
      // An allow rule is overruled by alwaysAsk and deny. Try the call the rule is for, and say so when it still does not run.
      const sample = key === 'allow' ? sampleOf(rule) : undefined
      if (sample) {
        const policy: Policy = loadPolicy(paths)
        const judged = await judge(paths, sample.tool, sample.words)
        if (judged.verdict.action !== 'allow') {
          const list = judged.verdict.action === 'deny' ? 'deny' : 'alwaysAsk'
          const stronger = await culprits(paths, sample, list, policy, judged.verdict.action)
          const what = judged.verdict.action === 'deny' ? 'is still refused' : 'still asks every time'
          if (stronger.length) out(paint.yellow(`"${judged.summary}" ${what}, because ${list} has ${stronger.map((r) => `"${r}"`).join(' and ')}, and ${list} wins over allow.\nTo let it run, take that out as well: ${next(paths, `rules remove "${stronger[0]}"`)}`))
          else out(paint.yellow(`"${judged.summary}" ${what}: ${judged.verdict.reason}`))
        }
      }
      return out(paint.dim(`See what it does: ${next(paths, sample ? `rules test ${sample.tool} ${sample.words.map((w) => `"${w}"`).join(' ')}`.trim() : 'rules test <tool> <arguments>')}`))
    }

    if (verb === 'edit') return editChecked(paths.policy, checkPolicy)

    misuse(`"rules ${verb}" is not something rules does. Try: show, test, allow, ask, deny, remove, mode, edit.`)
  },
})
