// The engines that ship with the assistant. Each is loaded only when a lane uses it, so an
// engine you don't use costs nothing and needs none of its packages.
// To add one: write an adapter (see engine.ts) and add a line here, or call registerEngine
// from a file in the home's extensions folder.

import { registerEngine } from './registry.ts'

registerEngine('pi', async (ctx) => new (await import('./engine-pi.ts')).PiEngine(ctx))
