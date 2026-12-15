import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Policy } from '../src/config.ts'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { callHash, decide, detailOf, parseShell, realPath, shellKind, type Call, type PolicyContext } from '../src/policy.ts'
import { carefulRules } from './support.ts'

// These tests are of the wall that asks, so they run under the rules of the preset "careful" (the defaults before full power).
const ctx = (over: Partial<PolicyContext> = {}, policy: Partial<Policy> = {}): PolicyContext => ({
  policy: { ...carefulRules(), ...policy },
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

// --- how a command line is read ---------------------------------------------------------------

const parsed = (command: string, env: Record<string, string> = {}) => parseShell(command, env)!
const shape = (command: string, env: Record<string, string> = {}) => parsed(command, env).map((s) => [s.words, s.writes, s.assigns])

test('the parser: words, quotes and separators', () => {
  assert.deepEqual(shape('ls -la'), [[['ls', '-la'], [], false]])
  assert.deepEqual(shape(`echo "a b" 'c d' e\\ f "g\\"h" 'i"j'`), [[['echo', 'a b', 'c d', 'e f', 'g"h', 'i"j'], [], false]])
  assert.deepEqual(shape('a; b && c || d | e |& f'), [['a'], ['b'], ['c'], ['d'], ['e'], ['f']].map((w) => [w, [], false]))
  assert.deepEqual(shape("echo 'a; b && c | d > e'"), [[['echo', 'a; b && c | d > e'], [], false]])
  // Inside double quotes a backslash only escapes what the shell says it escapes.
  assert.deepEqual(parsed('echo "a\\nb" "c\\\\d"')[0]!.words, ['echo', 'a\\nb', 'c\\d'])
  assert.deepEqual(parsed('echo ""')[0]!.words, ['echo', ''])
  for (const command of ['echo "open', "echo 'open", 'a &', 'a & b', '(a)', '{ a; }', 'a `b`', 'a $(b)', 'a <<EOF', 'a <<< b', 'a\nb', "a $'b'", 'a $"b"', 'a ${b}', 'a "${b}"', 'a $[1+1]', 'a >', 'a > > b', 'a <(b)'])
    assert.equal(parseShell(command), null, command)
})

test('the parser: redirects', () => {
  assert.deepEqual(shape('echo hi > out.txt'), [[['echo', 'hi'], ['out.txt'], false]])
  assert.deepEqual(shape('echo hi>out.txt'), [[['echo', 'hi'], ['out.txt'], false]])
  assert.deepEqual(shape('echo hi >> a 2> b &> c >| d >& e 1<> f'), [[['echo', 'hi'], ['a', 'b', 'c', 'd', 'e', 'f'], false]])
  // Copies of a descriptor are not files, and an input is not a write.
  assert.deepEqual(shape('cmd 2>&1 >&2 <&0 2>&- < in.txt'), [[['cmd'], [], false]])
  assert.deepEqual(parsed('cmd < in.txt')[0]!.redirects.map((r) => [r.write, r.target.text]), [[false, 'in.txt']])
  // A number is a descriptor only when it touches the operator.
  assert.deepEqual(shape('echo 2 > out'), [[['echo', '2'], ['out'], false]])
  assert.deepEqual(shape('> out'), [[[], ['out'], false]])
  assert.deepEqual(shape('> out cmd arg'), [[['cmd', 'arg'], ['out'], false]])
  assert.deepEqual(shape('echo "a > b"'), [[['echo', 'a > b'], [], false]])
})

test('the parser: variables are filled in only when their value is known and harmless', () => {
  const env = { HOME: '/home/a', EMPTY: '', SPACED: 'a b', STAR: '*', MY_TOKEN: 'x', PWD: '/somewhere' }
  const words = (command: string) => parsed(command, env)[0]!.args.map((w) => (w.opaque ? `?${w.text}` : w.text))
  assert.deepEqual(words('ls $HOME/x "$HOME" \'$HOME\''), ['ls', '/home/a/x', '/home/a', '$HOME'])
  // An empty variable without quotes leaves no word, so the next word is the command.
  assert.deepEqual(words('$EMPTY rm x'), ['rm', 'x'])
  assert.deepEqual(words('"$EMPTY" rm x'), ['', 'rm', 'x'])
  // A value with a space or a pattern would be split or expanded again: unknown unless quoted.
  assert.deepEqual(words('ls $SPACED "$SPACED" $STAR'), ['ls', '?$SPACED', 'a b', '?$STAR'])
  // Unset, secret-named, shell-managed and positional ones are unknown.
  assert.deepEqual(words('ls $NOPE $MY_TOKEN $PWD $1 $? $@ "$#"'), ['ls', '?$NOPE', '?$MY_TOKEN', '?$PWD', '?$1', '?$?', '?$@', '?$#'])
  assert.deepEqual(words('echo $ a$'), ['echo', '$', 'a$'])
  // A plain assignment is followed. One in front of a command, or after a command that can set variables, is not.
  assert.deepEqual(parsed('A=x; ls $A', env)[1]!.words, ['ls', 'x'])
  assert.deepEqual(parsed('A=x B=y; ls $A$B', env)[1]!.words, ['ls', 'xy'])
  assert.equal(parsed('A=x true; ls $A', env)[1]!.args[1]!.opaque, true)
  assert.equal(parsed('A=x ls $A', env)[0]!.args[1]!.opaque, true)
  assert.equal(parsed('A=$NOPE; ls $A', env)[1]!.args[1]!.opaque, true)
  assert.equal(parsed('read HOME; ls $HOME', env)[1]!.args[1]!.opaque, true)
  assert.equal(parsed('export HOME=/x; ls $HOME', env)[1]!.args[1]!.opaque, true)
  assert.deepEqual(parsed('ls . && ls $HOME', env)[1]!.words, ['ls', '/home/a'])
  assert.deepEqual(shape('FOO=1 BAR=2 cmd x'), [[['cmd', 'x'], [], true]])
  assert.deepEqual(shape('FOO=1'), [[[], [], true]])
})

test('the parser: patterns and ~ count only when the shell would expand them', () => {
  const flags = (command: string) => parsed(command)[0]!.args.slice(1).map((w) => [w.text, w.glob, w.home])
  assert.deepEqual(flags('ls *.md "*.md" \\*.md a?c [ab]c'), [['*.md', true, false], ['*.md', false, false], ['*.md', false, false], ['a?c', true, false], ['[ab]c', true, false]])
  assert.deepEqual(flags('ls ~ ~/x "~/x" a~b'), [['~', false, true], ['~/x', false, true], ['~/x', false, false], ['a~b', false, false]])
})

test('the short name of a command', () => {
  const kind = (command: string) => shellKind(parsed(command)[0]!)
  assert.equal(kind('git push origin main'), 'git push')
  assert.equal(kind('git -C repo --no-pager status'), 'git status')
  assert.equal(kind('git -c a=b status'), 'git') // an option that can run a program: not a known subcommand
  assert.equal(kind('/usr/bin/git log'), 'git log')
  assert.equal(kind('./git log'), './git')
  assert.equal(kind('npm --silent publish'), 'npm')
  assert.equal(kind('mkdir -p x'), 'mkdir')
  assert.equal(kind('X=1'), 'empty')
})

test('real paths: links are followed, and a path that does not exist yet goes through its nearest parent', () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'assistant-policy-')))
  mkdirSync(join(base, 'real', 'deep'), { recursive: true })
  symlinkSync(join(base, 'real'), join(base, 'link'))
  symlinkSync(join(base, 'nowhere', 'file'), join(base, 'dangling'))
  symlinkSync('loop-b', join(base, 'loop-a'))
  symlinkSync('loop-a', join(base, 'loop-b'))
  assert.equal(realPath(join(base, 'link', 'deep')), join(base, 'real', 'deep'))
  assert.equal(realPath(join(base, 'link', 'new', 'file.txt')), join(base, 'real', 'new', 'file.txt'))
  assert.equal(realPath(join(base, 'link', '..', 'link', 'deep', 'x')), join(base, 'real', 'deep', 'x'))
  assert.equal(realPath(join(base, 'dangling')), join(base, 'nowhere', 'file'))
  assert.equal(realPath(join(base, 'plain', 'a', 'b')), join(base, 'plain', 'a', 'b'))
  assert.equal(typeof realPath(join(base, 'loop-a', 'x')), 'string') // a loop of links ends, it does not hang
})

test('the card detail survives odd arguments', () => {
  assert.equal(detailOf({ tool: 'Write', kind: 'write', path: 'a', input: { edits: [null, 5, { oldText: 'a', newText: 'b' }] } }), '- a\n+ b')
  assert.equal(detailOf({ tool: 'Write', kind: 'write', path: 'a', input: null }), '')
  assert.equal(detailOf({ tool: 'Write', kind: 'write', path: 'a', input: { content: 'x\ny' } }), '+ x\n+ y')
  assert.equal(detailOf({ tool: 'Bash', kind: 'shell', command: 'ls', input: { command: 'ls' } }), '')
})
