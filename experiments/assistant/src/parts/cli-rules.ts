// "rules": see and change what the assistant may do without asking, and test a call
// against the wall before trusting a rule.
//
//   rules show                          the rules in force
//   rules test <tool> <arguments>       what would happen to this call, and why
//   rules allow | ask | deny <rule>     add a rule
//   rules remove <rule>                 take a rule out, wherever it is
//   rules mode careful | trusted
//   rules edit                          open policy.json in your editor, with a check on save
//
// The rules file is policy.json in the home; its shape is PolicySchema in src/config.ts.
// The verdicts come from src/policy.ts through src/cli/rules.ts.

import { flag, afterDashes, noStrayOptions } from '../cli/args.ts'
import { editChecked } from '../cli/edit.ts'
import { command, fail, json, misuse, needHome, out, paint, prog } from '../cli/io.ts'
import { judge } from '../cli/rules.ts'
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
  careful: 'shell commands and writes outside its own folders ask until a rule allows them',
  trusted: 'shell commands and writes run unless a rule says ask',
}
const HAPPENS = { allow: 'It would run without asking.', ask: 'It would ask you first, on a card.', deny: 'It would be refused.' }

const verdictWord = (verdict: Verdict, width = 0) => (verdict.action === 'allow' ? paint.green : verdict.action === 'ask' ? paint.yellow : paint.red)(verdict.action.padEnd(width))

/** A list in the file starts from the default list: the file replaces a list whole, so adding to an absent one must not drop the defaults. */
const listIn = (file: Record<string, unknown>, key: ListKey): string[] => (Array.isArray(file[key]) ? (file[key] as string[]) : [...defaultPolicy()[key]])

command({
  name: 'rules',
  usage: 'rules show | test <tool> <arguments> [--tainted] | allow <rule> | ask <rule> | deny <rule> | remove <rule> | mode <careful|trusted> | edit',
  summary: 'See the rules, test what a call would do, and change them',
  group: 'Settings and rules',
  details:
    'Every tool call is judged in code before it runs: allow, ask (a card, and it waits for your yes) or deny. "rules test" gives the verdict for a call without running it. ' +
    'For bash, give the command; for read and write, a path; for any other tool, its arguments as JSON. --tainted judges it as if the turn had already read outside content, such as a web page. ' +
    'A rule is a tool name with an optional argument: Bash(git commit) matches commands that start with those words, Bash(npm run *) uses a star, mcp__tasks__* matches every tool of a connected server. ' +
    'When several rules match, deny wins over ask, and ask wins over allow.',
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
    'rules mode trusted',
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
      return out(paint.dim(`\nCredentials and its own rules, settings and database are refused whatever the rules say.\nThe file is ${paths.policy}. Try a call with: ${prog()} rules test bash "git push"`))
    }

    if (verb === 'test') {
      const [tool, ...words] = [...rest, ...literal]
      if (!tool) misuse(`Usage: ${prog()} rules test <tool> <arguments> [--tainted]\nFor example: ${prog()} rules test bash "rm -rf ~/x"`)
      const judged = judge(paths, tool, words)
      const verdict = tainted ? judged.afterOutside : judged.verdict
      if (asJson) return json({ call: { tool: judged.call.tool, kind: judged.call.kind, summary: judged.summary }, tainted, mode: judged.mode, verdict, afterOutsideContent: judged.afterOutside })
      out(`${verdictWord(verdict, 5)}  ${HAPPENS[verdict.action]}`)
      out(`  Call:  ${judged.summary}`)
      out(`  Why:   ${verdict.reason}`)
      if (verdict.action === 'ask' && verdict.promotable) out(`  Rule:  to let it run without asking: ${prog()} rules allow "${verdict.rule}"`)
      else if (verdict.action === 'ask' && !tainted) out('  Rule:  it asks every time. No "allow" rule changes that.')
      if (verdict.outside) out('  Its result counts as outside content: for the rest of that turn, anything with an effect asks first.')
      if (tainted) out(paint.dim('Judged as if the turn had already read outside content (--tainted).'))
      else if (judged.afterOutside.action !== verdict.action) out(`  After the turn has read outside content: ${verdictWord(judged.afterOutside)}. ${judged.afterOutside.reason}`)
      return out(paint.dim(`Rules mode "${judged.mode}". Nothing was run.`))
    }

    if (verb === 'mode') {
      const mode = rest[0]
      if (!mode) return out(`Mode: ${loadPolicy(paths).mode}.`)
      if (mode !== 'careful' && mode !== 'trusted') misuse('The mode is careful or trusted.')
      const found = updatePolicyFile(paths, (file) => void (file.mode = mode))
      if (found.length) fail(`Not saved:\n${found.map((p) => `  ${p}`).join('\n')}`)
      return out(`Mode is now ${mode}: ${MODES[mode]}.`)
    }

    if (verb === 'allow' || verb === 'ask' || verb === 'deny' || verb === 'remove') {
      const rule = rest.join(' ').trim()
      if (!rule) misuse(`Usage: ${prog()} rules ${verb} "<rule>", for example: ${prog()} rules ${verb} "Bash(git commit)"`)
      if (!/^[^()]+(\(.*\))?$/s.test(rule)) misuse(`"${rule}" is not a rule. Write a tool name with an optional argument, such as Bash(git commit) or mcp__tasks__*.`)
      const key: ListKey = verb === 'allow' ? 'allow' : verb === 'ask' ? 'alwaysAsk' : 'deny'
      const touched: string[] = []
      const found = updatePolicyFile(paths, (file) => {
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
      })
      if (found.length) fail(`Not saved:\n${found.map((p) => `  ${p}`).join('\n')}`)
      if (asJson) return json({ rule, changed: touched })
      if (!touched.length) return out(verb === 'remove' ? `No list holds "${rule}". Nothing was changed.` : `"${rule}" was already in ${key}. Nothing was changed.`)
      if (verb === 'remove') return out(`Took "${rule}" out of ${touched.join(' and ')}.`)
      out(`Added "${rule}" to ${key}. It applies from the next tool call.`)
      // Say so when a stronger list would still overrule what was just added.
      const policy: Policy = loadPolicy(paths)
      if (key === 'allow' && (policy.deny.includes(rule) || policy.alwaysAsk.includes(rule))) out(paint.yellow(`The same rule is also in ${policy.deny.includes(rule) ? 'deny' : 'alwaysAsk'}, which wins.`))
      return out(paint.dim(`See what it does: ${prog()} rules test <tool> <arguments>`))
    }

    if (verb === 'edit') return editChecked(paths.policy, checkPolicy)

    misuse(`"rules ${verb}" is not something rules does. Try: show, test, allow, ask, deny, remove, mode, edit.`)
  },
})
