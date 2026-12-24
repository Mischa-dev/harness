/// <reference path="./harness.d.ts" />
// The types of harness-part.mjs. They are the ones of harness.d.ts, with `serve` and `Failed`.
export const part: typeof globalThis.part;
export const tool: typeof globalThis.tool;
export const command: typeof globalThis.command;
export const every: typeof globalThis.every;
export const on: typeof globalThis.on;
export const section: typeof globalThis.section;
export const recall: typeof globalThis.recall;
export const loop: typeof globalThis.loop;
export const host: Host;
/** The harness said no, or what you asked for went wrong. You can catch it and go on. */
export class Failed extends Error {}
/** Answers the harness until it has no more use of this program. Call it last. */
export function serve(): Promise<never>;
