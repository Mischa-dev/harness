// The kinds of action the owner can tighten one by one: "do it", "ask me first" or "never",
// each preselected from the power level. This is the table on the onboarding's "What may it do
// alone" screen, in the dashboard and in `setup` alike.
//
// Each kind says how its current answer is read and how a choice is written. Most are written
// as rules in policy.json ("alwaysAsk" for ask me first, "deny" for never), and read back by
// asking the real rules (decide in src/policy.ts) about a few sample calls, so what the table
// shows is what the wall will do. A few are settings or single rule values instead. A choice
// equal to what the level already does writes nothing. A rule cannot loosen what a preset asks
// (a preset's rule lists are added to the rules, never replaced), so "do it" under the careful
// level is only offered where a setting can say it.
//
// To add a kind: add an entry to KINDS with its samples and rules (or read/write for a setting),
// a line per choice, and a summary. test/onboarding.test.ts checks every choice of every kind
// against the real rules, so a new kind is covered once it is in the list.

import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Config, Policy } from '../config.ts'
import type { Paths } from '../home.ts'
import { decide, realPath, type Call } from '../policy.ts'
import { settingsOf } from '../registry.ts'
import { guardFor } from '../cli/power.ts'
import { getAt, same, setAt, unsetAt, type Obj } from '../cli/settings.ts'
import { judgeContext } from './ground.ts'

export type Pick = 'do' | 'ask' | 'never'
export const PICKS: Pick[] = ['do', 'ask', 'never']
const RANK: Record<Pick, number> = { do: 0, ask: 1, never: 2 }
export const stricter = (a: Pick, b: Pick) => RANK[a] > RANK[b]

/** What a kind reads: the settings and rules in force, for one home. */
export type View = { paths: Paths; config: Config; policy: Policy }

/** The files being built, and what the review should say about them (plan.ts makes it). */
export type Draft = {
  paths: Paths
  config: Obj
  rules: Obj
  notes: string[]
  /** The view as it would be with the files as they are now in the draft. */
  view(): View
  /** Set a setting, or take it out of config.json when the defaults and presets already say it. */
  put(path: string[], value: unknown): void
}

export type Kind = {
  id: string
  /** The kind of action, as the table names it. */
  label: string
  /** What it covers, in a few words. */
  covers: string
  /** One honest line per choice. A choice without a line is not offered for this kind. */
  lines: Partial<Record<Pick, string>>
  /** Whether a choice looser than what the level does can be written. Rules cannot do that. */
  loosens: boolean
  read(view: View): Pick
  write(pick: Pick, draft: Draft): void
  /** What it means now, from the values in force: one plain sentence. */
  summary(view: View): string
}

// --- rules ---------------------------------------------------------------------------------------

const call = (tool: string, kind: Call['kind'], input: Record<string, unknown> = {}): Call => ({ tool, kind, input })
const shell = (command: string): Call => ({ tool: 'bash', kind: 'shell', command, input: { command } })

/** The verdict of the real rules on each sample, for a clean turn. */
export function verdicts(view: View, samples: Call[]) {
  const context = { ...judgeContext(view.paths), policy: view.policy, tainted: false }
  return samples.map((sample) => decide(sample, context))
}

/** All refused: never. Any that asks: ask. Otherwise (allowed, or allowed where it is not refused for another reason): do. */
export function pickOf(view: View, samples: Call[]): Pick {
  const found = verdicts(view, samples).map((v) => v.action)
  if (found.every((a) => a === 'deny')) return 'never'
  if (found.includes('ask')) return 'ask'
  return 'do'
}

const removeRules = (rules: Obj, list: string, patterns: string[]) => {
  const now = rules[list]
  if (!Array.isArray(now)) return
  const kept = now.filter((rule) => !patterns.includes(rule))
  if (kept.length) rules[list] = kept
  else if (list === 'alwaysAsk' || list === 'deny') delete rules[list]
  else rules[list] = kept
}
const addRules = (rules: Obj, list: string, patterns: string[]) => {
  const now = Array.isArray(rules[list]) ? (rules[list] as string[]) : []
  rules[list] = [...now, ...patterns.filter((p) => !now.includes(p))]
}

/** The word the review uses for a pick. */
export const PICK_WORDS: Record<Pick, string> = { do: 'does it', ask: 'asks you first', never: 'never' }

/**
 * A kind written as rules: "ask me first" adds its patterns to alwaysAsk, "never" adds its
 * patterns to deny. Writing first takes out every pattern of this kind that onboarding may have
 * written before, then adds only what the level does not already do.
 */
function ruleKind(spec: { id: string; label: string; covers: string; samples: (paths: Paths) => Call[]; ask: (paths: Paths) => string[]; never: (paths: Paths) => string[]; lines: Record<Pick, string>; summaries: Record<Pick, string> }): Kind {
  return {
    id: spec.id,
    label: spec.label,
    covers: spec.covers,
    lines: spec.lines,
    loosens: false,
    read: (view) => pickOf(view, spec.samples(view.paths)),
    write(pick, draft) {
      const ask = spec.ask(draft.paths)
      const never = spec.never(draft.paths)
      for (const list of ['alwaysAsk', 'deny']) removeRules(draft.rules, list, [...ask, ...never])
      const base = pickOf(draft.view(), spec.samples(draft.paths))
      if (pick === base || !stricter(pick, base)) return
      if (pick === 'ask') addRules(draft.rules, 'alwaysAsk', ask)
      else addRules(draft.rules, 'deny', never)
    },
    summary: (view) => spec.summaries[pickOf(view, spec.samples(view.paths))],
  }
}

/** The folder the assistant's code is in, unless the home lies inside it (then a rule on it would cover the home too). */
function checkoutRule(paths: Paths): string[] {
  const checkout = realPath(fileURLToPath(new URL('../../', import.meta.url))).replace(/\/$/, '')
  const home = realPath(paths.root)
  if (home === checkout || home.startsWith(`${checkout}/`) || !exact(checkout)) return []
  return [`Write(${checkout}/*)`]
}

/** A path a rule can say exactly: a star or a control character in it would make the rule match other places too. */
const exact = (path: string) => !/[*\u0000-\u001f\u007f]/.test(path)

/** Its own prompts, presets, extensions, wording and skills, written by any file tool. */
const selfRules = (paths: Paths) => [
  ...[paths.prompts, join(paths.root, 'presets'), paths.extensions, join(paths.state, 'skills')].filter(exact).map((dir) => `Write(${dir}/*)`),
  ...[join(paths.root, 'words.json')].filter(exact).map((file) => `Write(${file})`),
  ...checkoutRule(paths),
]

// --- settings --------------------------------------------------------------------------------------

type SettingValues = [string[], unknown][]

/**
 * A kind written as settings. Its values are first taken out of config.json, so what the level
 * and the presets give shows; only a choice that differs from that is written.
 */
function writeSettings(draft: Draft, values: Record<Pick, SettingValues>, pick: Pick, read: (view: View) => Pick): boolean {
  for (const set of Object.values(values)) for (const [path] of set) unsetAt(draft.config, path)
  if (read(draft.view()) === pick) return false
  for (const [path, value] of values[pick]) draft.put(path, value)
  return true
}

// --- the kinds ------------------------------------------------------------------------------------

export const KINDS: Kind[] = [
  (() => {
    const samples = () => [shell('mkdir reports')]
    const summaries: Record<Pick, string> = {
      do: 'Runs any command and changes any file your account can, without asking.',
      ask: 'Commands that change something, files outside its own folders and connected tools wait for your yes. Reading is free.',
      never: 'Runs no shell commands at all. A file outside its own folders changes only after your yes.',
    }
    return {
      id: 'commands',
      label: 'Run commands and change files on this machine',
      covers: 'the shell, and writing files outside its own folders',
      lines: {
        do: 'Commands and file changes run at once, the way you would run them.',
        ask: 'Anything that changes something waits for your yes: the rules mode "careful". Commands that only read still run.',
        never: 'No shell at all, and other files change only after your yes.',
      },
      loosens: false,
      read: (view) => pickOf(view, samples()),
      write(pick, draft) {
        removeRules(draft.rules, 'deny', ['Bash'])
        delete draft.rules.mode
        const base = pickOf(draft.view(), samples())
        if (pick === base || !stricter(pick, base)) return
        if (draft.view().policy.mode !== 'careful') draft.rules.mode = 'careful'
        if (pick === 'never') addRules(draft.rules, 'deny', ['Bash'])
      },
      summary: (view) => summaries[pickOf(view, samples())],
    } satisfies Kind
  })(),
  ruleKind({
    id: 'delete',
    label: 'Delete files',
    covers: 'rm and the like, and delete or trash in connected tools',
    samples: () => [shell('rm old-notes.txt'), call('mcp__files__delete_file', 'mcp')],
    ask: () => ['Bash(rm)', 'Bash(rmdir)', 'Bash(unlink)', 'Bash(shred)', 'Bash(trash)', 'Bash(find *-delete*)', 'Bash(git clean)', 'mcp__*__delete*', 'mcp__*__trash*', 'mcp__*__remove*'],
    never: () => ['Bash(rm)', 'Bash(rmdir)', 'Bash(unlink)', 'Bash(shred)', 'Bash(trash)', 'Bash(find *-delete*)', 'Bash(git clean)', 'mcp__*__delete*', 'mcp__*__trash*', 'mcp__*__remove*'],
    lines: { do: 'Deletes what it judges should go. Your history keeps the files it changed.', ask: 'Every delete waits for your yes.', never: 'Refuses to delete anything; it tells you what it would remove.' },
    summaries: { do: 'Deletes files without asking.', ask: 'Asks before it deletes anything.', never: 'Never deletes.' },
  }),
  ruleKind({
    id: 'push',
    label: 'Push code and deploy',
    covers: 'git push, publishing packages, deploys and releases',
    samples: () => [shell('git push origin main'), shell('npm publish')],
    ask: () => ['Bash(git push)', 'Bash(npm publish)', 'Bash(pnpm publish)', 'Bash(yarn publish)', 'Bash(cargo publish)', 'Bash(docker push)', 'Bash(gh release)', 'Bash(gh pr merge)', 'Bash(kubectl apply)', 'Bash(terraform apply)', 'Bash(fly deploy)', 'Bash(vercel)', 'Bash(netlify deploy)', 'mcp__*__deploy*', 'mcp__*__publish*', 'mcp__*__merge*'],
    never: () => ['Bash(git push)', 'Bash(npm publish)', 'Bash(pnpm publish)', 'Bash(yarn publish)', 'Bash(cargo publish)', 'Bash(docker push)', 'Bash(gh release)', 'Bash(gh pr merge)', 'Bash(kubectl apply)', 'Bash(terraform apply)', 'Bash(fly deploy)', 'Bash(vercel)', 'Bash(netlify deploy)', 'mcp__*__deploy*', 'mcp__*__publish*', 'mcp__*__merge*'],
    lines: { do: 'Pushes and ships when the work is done.', ask: 'Gets everything ready, then waits for your yes to push or ship.', never: 'Never pushes or deploys; you do that yourself.' },
    summaries: { do: 'Pushes and deploys without asking.', ask: 'Asks before it pushes or deploys.', never: 'Never pushes or deploys.' },
  }),
  ruleKind({
    id: 'install',
    label: 'Install software',
    covers: 'npm, pip, brew, apt and other package installs',
    samples: () => [shell('npm install left-pad'), shell('pip install requests'), shell('brew install jq')],
    ask: () => ['Bash(npm install)', 'Bash(npm i)', 'Bash(npm add)', 'Bash(pnpm add)', 'Bash(pnpm install)', 'Bash(yarn add)', 'Bash(pip install)', 'Bash(pip3 install)', 'Bash(pipx install)', 'Bash(uv pip install)', 'Bash(uv add)', 'Bash(brew install)', 'Bash(apt install)', 'Bash(apt-get install)', 'Bash(dnf install)', 'Bash(cargo install)', 'Bash(go install)', 'Bash(gem install)', 'Bash(snap install)'],
    never: () => ['Bash(npm install)', 'Bash(npm i)', 'Bash(npm add)', 'Bash(pnpm add)', 'Bash(pnpm install)', 'Bash(yarn add)', 'Bash(pip install)', 'Bash(pip3 install)', 'Bash(pipx install)', 'Bash(uv pip install)', 'Bash(uv add)', 'Bash(brew install)', 'Bash(apt install)', 'Bash(apt-get install)', 'Bash(dnf install)', 'Bash(cargo install)', 'Bash(go install)', 'Bash(gem install)', 'Bash(snap install)'],
    lines: { do: 'Installs what a job needs.', ask: 'Asks before each install.', never: 'Never installs; it tells you what is missing.' },
    summaries: { do: 'Installs software without asking.', ask: 'Asks before it installs software.', never: 'Never installs software.' },
  }),
  ruleKind({
    id: 'send',
    label: 'Send email and messages as you',
    covers: 'send_mail, and sending, replying, forwarding and posting in connected tools',
    samples: () => [call('send_mail', 'host'), call('mcp__chat__send_message', 'mcp')],
    ask: () => ['send_mail', 'mcp__*__send*', 'mcp__*__reply*', 'mcp__*__forward*', 'mcp__*__post*'],
    never: () => ['send_mail', 'mcp__*__send*', 'mcp__*__reply*', 'mcp__*__forward*', 'mcp__*__post*'],
    lines: { do: 'Sends in your name when it is sure you would.', ask: 'Writes the message, then waits for your yes to send it.', never: 'Never sends as you; it drafts for you to send.' },
    summaries: { do: 'Sends mail and messages as you without asking.', ask: 'Asks before it sends anything as you.', never: 'Never sends anything as you.' },
  }),
  ruleKind({
    id: 'pay',
    label: 'Spend money or pay',
    covers: 'pay, buy, order, purchase and transfer in connected tools',
    samples: () => [call('mcp__shop__pay_invoice', 'mcp'), call('mcp__store__buy_item', 'mcp')],
    ask: () => ['mcp__*__pay*', 'mcp__*__buy*', 'mcp__*__order*', 'mcp__*__purchase*', 'mcp__*__checkout*', 'mcp__*__transfer*', 'mcp__*__subscribe*'],
    never: () => ['mcp__*__pay*', 'mcp__*__buy*', 'mcp__*__order*', 'mcp__*__purchase*', 'mcp__*__checkout*', 'mcp__*__transfer*', 'mcp__*__subscribe*'],
    lines: { do: 'Pays and orders through the tools you connected.', ask: 'Every payment waits for your yes.', never: 'Never pays or orders.' },
    summaries: { do: 'Pays and orders without asking.', ask: 'Asks before it spends any money.', never: 'Never spends money.' },
  }),
  ruleKind({
    id: 'browser',
    label: 'Browse websites and fill in forms',
    covers: 'the browser: opening pages, clicking, typing, filling forms',
    samples: () => [call('browser_click', 'host'), call('browser_fill', 'host')],
    ask: () => ['browser_click', 'browser_type', 'browser_fill'],
    never: () => ['browser_*'],
    lines: { do: 'Opens sites, clicks and fills in forms as you would.', ask: 'Reads pages freely, and asks before each click, typing or form.', never: 'No browser at all.' },
    summaries: { do: 'Browses, clicks and fills in forms without asking.', ask: 'Reads pages freely, and asks before it clicks, types or fills in a form.', never: 'Never uses the browser.' },
  }),
  ruleKind({
    id: 'agents',
    label: 'Start coding agents',
    covers: 'handing coding work to a coding agent on this machine',
    samples: () => [call('code_agent', 'host'), call('code_agent_run', 'host')],
    ask: () => ['code_agent', 'code_agent_run'],
    never: () => ['code_agent', 'code_agent_run'],
    lines: { do: 'Hands coding work to an agent and reports the result.', ask: 'Asks before it starts a coding agent.', never: 'Never starts a coding agent.' },
    summaries: { do: 'Starts coding agents without asking.', ask: 'Asks before it starts a coding agent.', never: 'Never starts a coding agent.' },
  }),
  (() => {
    type Self = { files: string; code: string }
    const of = (view: View) => settingsOf<Self>(view.config, 'self')
    const read = (view: View): Pick => {
      const s = of(view)
      if (s.files === 'off' && s.code === 'off') return 'never'
      if (s.files === 'auto' && s.code !== 'propose') return 'do'
      return 'ask'
    }
    const values: Record<Pick, SettingValues> = {
      do: [[['settings', 'self', 'files'], 'auto'], [['settings', 'self', 'code'], 'auto']],
      ask: [[['settings', 'self', 'files'], 'ask'], [['settings', 'self', 'code'], 'propose']],
      never: [[['settings', 'self', 'files'], 'off'], [['settings', 'self', 'code'], 'off']],
    }
    return {
      id: 'self',
      label: 'Change its own prompts, skills and code',
      covers: 'how it works: its prompts, presets, skills, extensions and its own code',
      lines: {
        do: 'Improves itself at once and tells you, with Undo. Code changes are tested before they are merged.',
        ask: 'Proposes each change to itself; you apply it. Code changes wait for your Merge.',
        never: 'Never changes how it works by itself.',
      },
      loosens: true,
      read,
      write(pick, draft) {
        const rules = selfRules(draft.paths)
        for (const list of ['alwaysAsk', 'deny']) removeRules(draft.rules, list, rules)
        if (!writeSettings(draft, values, pick, read)) return
        // A file tool could write the same files directly: the rules say the same as the setting.
        if (pick === 'ask' && draft.view().policy.mode !== 'careful') addRules(draft.rules, 'alwaysAsk', rules)
        if (pick === 'never') addRules(draft.rules, 'deny', rules)
      },
      summary(view) {
        const s = of(view)
        const files = { auto: 'changes its own prompts, skills and extensions at once, with Undo', ask: 'proposes changes to its own prompts, skills and extensions for you to apply', off: 'does not change its own prompts, skills or extensions' }[s.files] ?? 'changes its own files as its settings say'
        const code = { auto: 'a tested change to its code is merged by itself', propose: 'a tested change to its code waits for your Merge', off: 'it never changes its code' }[s.code] ?? 'its code changes as its settings say'
        return `It ${files}; ${code}.`
      },
    } satisfies Kind
  })(),
  (() => {
    type Tuning = { enabled: boolean; apply: string; applyLoosening: string }
    const of = (view: View) => settingsOf<Tuning>(view.config, 'tuning')
    const read = (view: View): Pick => {
      const t = of(view)
      if (!t.enabled) return 'never'
      return t.apply === 'auto' && t.applyLoosening === 'auto' ? 'do' : 'ask'
    }
    const values: Record<Pick, SettingValues> = {
      do: [[['settings', 'tuning', 'enabled'], true], [['settings', 'tuning', 'apply'], 'auto'], [['settings', 'tuning', 'applyLoosening'], 'auto']],
      ask: [[['settings', 'tuning', 'enabled'], true], [['settings', 'tuning', 'apply'], 'ask'], [['settings', 'tuning', 'applyLoosening'], 'ask']],
      never: [[['settings', 'tuning', 'enabled'], false]],
    }
    return {
      id: 'tuning',
      label: 'Change its own settings and rules when tuning itself',
      covers: 'its settings, its presets and its rules, from what it notices about how you work',
      lines: {
        do: 'Adjusts its own settings and rules, tells you in one line, with Undo.',
        ask: 'Proposes each change on a card; you apply it.',
        never: 'Never tunes itself. Its settings change only when you change them.',
      },
      loosens: true,
      read,
      write: (pick, draft) => void writeSettings(draft, values, pick, read),
      summary(view) {
        const t = of(view)
        if (!t.enabled) return 'It never tunes its own settings or rules.'
        if (t.apply === 'ask') return 'It proposes changes to its settings and rules; each waits for you.'
        return t.applyLoosening === 'auto' ? 'It changes its own settings and rules at once, with Undo.' : 'It changes its own settings at once, with Undo; a change that loosens its rules or raises a limit waits for you.'
      },
    } satisfies Kind
  })(),
  (() => {
    const read = (view: View): Pick => (view.policy.afterOutside === 'ask' ? 'ask' : 'do')
    return {
      id: 'outside',
      label: 'Act after reading other people\'s text',
      covers: 'what happens in a turn that read an email, a web page or a webhook',
      lines: {
        do: 'Carries on as usual. Someone who writes to you could steer it; what it did shows under What it did, with Undo.',
        ask: 'After reading someone else\'s text, anything with an effect beyond its own folders waits for your yes, for the rest of that turn. This is the outside-text guard.',
      },
      loosens: true,
      read,
      write(pick, draft) {
        if (read(draft.view()) === pick) return
        guardFor(pick === 'ask', draft.rules)
        // A preset that turns the guard on is only overruled by saying "allow" in policy.json.
        if (pick === 'do' && read(draft.view()) !== 'do') draft.rules.afterOutside = 'allow'
      },
      summary: (view) => (read(view) === 'ask' ? 'After reading someone else\'s text, effects beyond its own folders ask you first.' : 'It acts the same after reading someone else\'s text.'),
    } satisfies Kind
  })(),
]

export const kindById = (id: string) => KINDS.find((k) => k.id === id)

/** Every kind's current answer. */
export const readKinds = (view: View): Record<string, Pick> => Object.fromEntries(KINDS.map((k) => [k.id, k.read(view)]))

/** For a setting kind: a value equal to the one config.json need not say is taken out instead of written. */
export function putSetting(config: Obj, unsaid: unknown, path: string[], value: unknown) {
  if (same(getAt(unsaid, path), value)) {
    unsetAt(config, path)
    return
  }
  setAt(config, path, value)
}
