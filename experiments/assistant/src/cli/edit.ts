// Editing a settings file in the person's own editor, with a check before it is saved.
// The editor works on a draft beside the file, so the real file only ever changes to
// something that passed its check, and a running assistant never reads a half-typed file.
//
// Used by "config edit" and "rules edit". The editor is $VISUAL, then $EDITOR, then vi.

import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { writeAtomic } from '../home.ts'
import { EXIT, fail, io, out } from './io.ts'

export async function editChecked(file: string, check: (value: unknown) => string[], whenMissing = '{}\n'): Promise<void> {
  // An editor setting may carry arguments ("code --wait"). They are split on spaces, never handed to a shell.
  const [editor, ...editorArgs] = (process.env.VISUAL || process.env.EDITOR || 'vi').split(/\s+/).filter(Boolean)
  const before = existsSync(file) ? readFileSync(file, 'utf8') : whenMissing
  const draft = join(dirname(file), `.${basename(file, '.json')}.edit.json`)
  writeFileSync(draft, before, { mode: 0o600 })
  try {
    for (;;) {
      const ran = await io().run(editor!, [...editorArgs, draft], { inherit: true })
      if (ran.code === 127) fail(`Could not start the editor "${editor}". Set EDITOR to the one you use, for example: EDITOR=nano`)
      if (ran.code !== 0) fail(`The editor ended with an error, so ${basename(file)} was left as it was.`)
      const text = readFileSync(draft, 'utf8')
      if (text === before) return out(`Nothing changed in ${basename(file)}.`)
      let found: string[]
      try {
        found = check(JSON.parse(text) as unknown)
      } catch (e) {
        found = [`not valid JSON: ${e instanceof Error ? e.message : e}`]
      }
      if (!found.length) {
        writeAtomic(file, text)
        return out(`Saved ${file}. A running assistant picks it up within seconds.`)
      }
      out(`Not saved. ${found.length === 1 ? 'There is a problem' : `There are ${found.length} problems`}:\n${found.map((p) => `  ${p}`).join('\n')}`)
      const again = io().interactive ? ((await io().ask('Open it again to fix this? [Y/n] ')) ?? 'n').trim().toLowerCase() : 'n'
      if (again !== '' && again !== 'y' && again !== 'yes') fail(`${basename(file)} was left as it was.`, EXIT.failed)
    }
  } finally {
    rmSync(draft, { force: true })
  }
}
