// Prepared work ("Ready for you"): what the assistant gets ready before the owner asks, kept
// current when a correction arrives, never written over the owner's own edits, and withdrawn
// once the matter is handled. docs/prepared.md is the owner's guide.
//
// This file only registers the pieces. The machinery is in src/prepared/:
//   items.ts     the table and every change an item can go through (the rules live here)
//   tools.ts     the model's tools: prepare, prepared_withdraw, prepared_list
//   prompt.ts    what the model is told (the words are prompts/prepared*.md)
//   owner.ts     the routes, the "/ready" chat command and the "ready" terminal command
//   settings.ts  config.settings.prepared
//
// Another part closes an item by code with withdrawPrepared(assistant, key, reason), and
// looks one up with preparedFor(assistant, key): both are exported here and offered on the
// registry's shelf under the same names. To switch the whole part off, set
// "settings": { "prepared": { "enabled": false } } in config.json.

import { command } from '../cli/io.ts'
import { provide, registerCommand, registerHook, registerRoute, registerSection, registerSettings, registerSnapshot, registerTool, registerWake } from '../registry.ts'
import { expirePrepared, preparedFor, withdrawPrepared } from '../prepared/items.ts'
import { actRoute, editRoute, listRoute, readyCli, readyCommand, snapshot } from '../prepared/owner.ts'
import { afterTurn, doWake, stateSection, systemSection } from '../prepared/prompt.ts'
import { preparedSettingsPart } from '../prepared/settings.ts'
import { preparedTools } from '../prepared/tools.ts'
import { MINUTE } from '../clock.ts'
import type { Assistant } from '../assistant.ts'

export { normalKey, preparedFor, withdrawPrepared } from '../prepared/items.ts'
export type { PreparedRow, PreparedView } from '../prepared/items.ts'

registerSettings('prepared', preparedSettingsPart)

registerTool(preparedTools)

// After the memory files (500) in the system prompt, and after the cards that wait (400) in the state block.
registerSection({ name: 'prepared-how', where: 'system', order: 650, render: systemSection })
registerSection({ name: 'prepared', where: 'state', order: 450, render: stateSection })

registerWake('prepared', doWake)
registerHook('turn:after', afterTurn)

// Stale items are withdrawn on the timer. Looking every ten minutes is plenty for a rule counted in days.
const swept = new WeakMap<Assistant, number>()
registerHook('tick', (assistant, now) => {
  if (now - (swept.get(assistant) ?? -Infinity) < 10 * MINUTE) return
  swept.set(assistant, now)
  expirePrepared(assistant, now)
})

registerRoute('GET', '/api/prepared', listRoute)
registerRoute('PUT', '/api/prepared/:id', editRoute)
registerRoute('POST', '/api/prepared/:id/:action', actRoute)
registerSnapshot('prepared', snapshot)

registerCommand(readyCommand)
command(readyCli)

// For a part or an extension that would rather not import this file by path: use('withdrawPrepared')
// and use('preparedFor') hand out the same two functions, or undefined when this part is not loaded.
provide('withdrawPrepared', withdrawPrepared)
provide('preparedFor', preparedFor)
