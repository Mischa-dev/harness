// Reuse the host, not the Pi engine. Keep the build local and reproducible:
// never copy another installation's profiles, databases, dependency tree or .env.
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'

const here = new URL('.', import.meta.url)
const dir = new URL('.runtime/', here)
const baseline = new URL('../personal-agent/', here)
mkdirSync(new URL('sdk/', dir), { recursive: true })
for (const file of [
  'activity.html',
  'assistant.mjs',
  'check.mjs',
  'clock.mjs',
  'connections.mjs',
  'google.mjs',
  'main.mjs',
  'store.mjs',
  'sdk/index.ts',
  'sdk/channel.ts',
  'sdk/LICENSE',
])
  copyFileSync(new URL(file, baseline), new URL(file, dir))
copyFileSync(new URL('profiles.example.json', here), new URL('profiles.example.json', dir))
// Leave the policy module in place: it resolves the Rust executable relative to itself.
writeFileSync(
  new URL('policy.mjs', dir),
  "export { Gateway } from '../../personal-agent/policy.mjs'\n",
)
writeFileSync(new URL('harness.mjs', dir), "export * from '../harness.mjs'\n")
