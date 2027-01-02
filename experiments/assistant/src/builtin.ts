// Loads every part that ships with the assistant. Each module registers itself when it is
// imported (see registry.ts), so adding a built-in part is one file:
//   - a core part: add a file under src/ and an import line here
//   - an add-on part: drop a file in src/parts/ and it is loaded by name order, no list to edit
// A home's extensions/ folder works the same way for code that should not live in this repo.

import { readdirSync } from 'node:fs'
import './cli.ts'
import './commands.ts'
import './engines.ts'
import './prompt.ts'
import './routes.ts'
import './telegram.ts'
import './tools.ts'
import './wakes.ts'

const loaded = new Set<string>()

/** Import every file in src/parts/, once. `without` names (file name without .ts) are skipped. */
export async function loadParts(without: string[] = []): Promise<string[]> {
  const dir = new URL('./parts/', import.meta.url)
  let files: string[] = []
  try {
    files = readdirSync(dir).filter((f) => /\.ts$/.test(f) && !f.endsWith('.d.ts')).sort()
  } catch {
    return []
  }
  for (const file of files) {
    const name = file.slice(0, -3)
    if (loaded.has(name) || without.includes(name)) continue
    await import(new URL(file, dir).href)
    loaded.add(name)
  }
  return [...loaded]
}
