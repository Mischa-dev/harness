// A real browser for the assistant, driven through Playwright when it is installed. One browser
// per home, with a profile folder of its own that is kept between runs, so a site the owner
// signed in to stays signed in. The browser part (src/parts/browser.ts) turns this into tools.
//
// Playwright is not a dependency of the assistant: it is looked for where Node would find it
// (this checkout, NODE_PATH, the global folder of this Node) or where the settings point, and
// imported only when the browser is first used. Without it the tools are not offered.
//
// To change it: which sites are let through is siteProblem(); what a page reads as is
// readPage() and fieldsOf(); how the browser is started is open(). Tests point
// `browserDeps.locate` somewhere else to see what happens without Playwright.

import { existsSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'

// --- settings ------------------------------------------------------------------------------------------

export type BrowserSettings = {
  enabled: boolean
  /** Where Playwright is: a package name or a path. Empty: look in the usual places. */
  playwright: string
  /** A Chrome or Chromium to use instead of Playwright's own. Empty: Playwright's own. */
  executable: string
  headless: boolean
  /** The profile folder, kept between runs. Empty: private/browser in the home. Relative: from the home folder. */
  profile: string
  /** Sites the browser may open. Empty: any. "example.com" covers its subdomains. */
  allow: string[]
  /** Sites it never opens, whatever allow says. */
  block: string[]
  timeoutSeconds: number
  /** Most characters a read gives back in one call. */
  readChars: number
  /** Where screenshots are saved. Empty: screenshots/ in the workspace. Relative: from the home folder. */
  screenshots: string
  /** Close the browser after this long unused. 0: keep it open until the assistant stops. */
  closeAfterMinutes: number
  /** After a turn read outside content (and anything the browser shows is), what asks first: "secrets" only typing a secret into a site its settings do not name, "actions" also every click, typing and form. */
  afterOutside: 'secrets' | 'actions'
}

export const browserDefaults: BrowserSettings = {
  enabled: true,
  playwright: '',
  executable: '',
  headless: true,
  profile: '',
  allow: [],
  block: [],
  timeoutSeconds: 30,
  readChars: 20_000,
  screenshots: '',
  closeAfterMinutes: 15,
  afterOutside: 'secrets',
}

// --- finding Playwright -----------------------------------------------------------------------------------

/** The places Node itself would not look for an ESM import, but where a global install lives. */
function globalFolders(): string[] {
  const out = (process.env.NODE_PATH ?? '').split(delimiter).filter(Boolean)
  // <prefix>/bin/node keeps global packages in <prefix>/lib/node_modules (on Windows, <prefix>/node_modules).
  const prefix = dirname(dirname(process.execPath))
  out.push(join(prefix, 'lib', 'node_modules'), join(dirname(process.execPath), 'node_modules'))
  return out
}

/** The file to import Playwright from, or undefined when it is not on this machine. Looks only, imports nothing. */
export function locatePlaywright(setting: string): string | undefined {
  const require = createRequire(import.meta.url)
  const names = setting.trim() ? [setting.trim()] : ['playwright', 'playwright-core']
  for (const name of names) {
    if (isAbsolute(name) && !existsSync(name)) continue
    try {
      return require.resolve(name)
    } catch {
      // Not here; try the global folders.
    }
    try {
      return require.resolve(name, { paths: globalFolders() })
    } catch {
      // Not there either.
    }
  }
  return undefined
}

export const HOW_TO_INSTALL =
  'Playwright is not installed where the assistant can find it. Install it in the assistant\'s folder with "npm install playwright" and then "npx playwright install chromium", or globally with "npm install -g playwright", or set settings.browser.playwright to where it is.'

/** What the part uses to find and load Playwright. Tests replace `locate`. */
export const browserDeps = {
  locate: locatePlaywright,
  load: async (file: string): Promise<Playwright> => {
    const mod = (await import(pathToFileURL(file).href)) as { default?: Playwright } & Playwright
    return mod.chromium ? mod : (mod.default as Playwright)
  },
}

// --- the few parts of Playwright used here ------------------------------------------------------------------
// Written out by hand, so the assistant typechecks without Playwright installed.

export type Locator = {
  first(): Locator
  click(options?: { timeout?: number }): Promise<void>
  fill(value: string, options?: { timeout?: number }): Promise<void>
  innerText(options?: { timeout?: number }): Promise<string>
  waitFor(options?: { state?: 'visible' | 'attached'; timeout?: number }): Promise<void>
  evaluate<R>(fn: (el: Element) => R): Promise<R>
  count(): Promise<number>
}
export type Page = {
  goto(url: string, options?: { waitUntil?: 'load' | 'domcontentloaded'; timeout?: number }): Promise<unknown>
  url(): string
  title(): Promise<string>
  locator(selector: string): Locator
  getByText(text: string, options?: { exact?: boolean }): Locator
  waitForLoadState(state?: 'load' | 'domcontentloaded' | 'networkidle', options?: { timeout?: number }): Promise<void>
  waitForTimeout(ms: number): Promise<void>
  screenshot(options: { path: string; fullPage?: boolean }): Promise<unknown>
  evaluate<R>(fn: () => R): Promise<R>
  setDefaultTimeout(ms: number): void
  setDefaultNavigationTimeout(ms: number): void
  keyboard: { press(key: string): Promise<void> }
}
type Route = { request(): { isNavigationRequest(): boolean; url(): string; frame(): { parentFrame(): unknown } }; abort(code?: string): Promise<void>; continue(): Promise<void> }
export type Context = {
  pages(): Page[]
  newPage(): Promise<Page>
  close(): Promise<void>
  route(pattern: string, handler: (route: Route) => unknown): Promise<void>
}
export type Playwright = { chromium: { launchPersistentContext(dir: string, options: Record<string, unknown>): Promise<Context> } }

// --- which sites -----------------------------------------------------------------------------------------

const hostIn = (host: string, list: string[]) =>
  list.some((item) => {
    const entry = item.trim().toLowerCase().replace(/^\*\./, '')
    return !!entry && (host === entry || host.endsWith(`.${entry}`))
  })

/** Why the browser may not go to an address, or undefined when it may. */
export function siteProblem(address: string, settings: Pick<BrowserSettings, 'allow' | 'block'>): string | undefined {
  if (address === 'about:blank') return undefined
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return `"${address.slice(0, 200)}" is not a web address.`
  }
  // file: and the like would let a page read this machine's files, which the file rules guard.
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return `The browser opens only http and https addresses, not ${url.protocol}`
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (hostIn(host, settings.block)) return `${host} is on the list of sites the browser never opens (settings.browser.block).`
  if (settings.allow.length && !hostIn(host, settings.allow)) return `${host} is not on the list of sites the browser may open (settings.browser.allow).`
  return undefined
}

// --- one browser per home -----------------------------------------------------------------------------------

export type Session = { context: Context; page: Page; lastUsed: number; settings: BrowserSettings; blocked: string[] }
const sessions = new Map<string, Promise<Session>>()
/** One step at a time per home: two tools never drive the same page at once. */
const turns = new Map<string, Promise<unknown>>()

export function inTurn<T>(root: string, work: () => Promise<T>): Promise<T> {
  const next = (turns.get(root) ?? Promise.resolve()).then(work, work)
  const settled = next.catch(() => {})
  turns.set(root, settled)
  void settled.then(() => {
    if (turns.get(root) === settled) turns.delete(root)
  })
  return next
}

/** The browser of this home, started when first needed. */
export async function sessionFor(root: string, settings: BrowserSettings, profile: string, now: number): Promise<Session> {
  let made = sessions.get(root)
  if (!made) {
    made = open(settings, profile, now)
    sessions.set(root, made)
    // A browser that failed to start is forgotten, so the next call tries again.
    made.catch(() => sessions.delete(root))
  }
  const session = await made
  session.lastUsed = now
  // The lists in force are the ones of this call: a reload that changed them counts at once.
  session.settings = settings
  return session
}

async function open(settings: BrowserSettings, profile: string, now: number): Promise<Session> {
  const file = browserDeps.locate(settings.playwright)
  if (!file) throw Error(HOW_TO_INSTALL)
  const playwright = await browserDeps.load(file)
  mkdirSync(profile, { recursive: true })
  const context = await playwright.chromium.launchPersistentContext(profile, {
    headless: settings.headless,
    ...(settings.executable ? { executablePath: settings.executable } : {}),
    timeout: settings.timeoutSeconds * 1000,
    acceptDownloads: false,
  })
  const page = context.pages()[0] ?? (await context.newPage())
  const session: Session = { context, page, lastUsed: now, settings, blocked: [] }
  page.setDefaultTimeout(settings.timeoutSeconds * 1000)
  page.setDefaultNavigationTimeout(settings.timeoutSeconds * 1000)
  // A link or a script that leads the page to a site it may not open is stopped on the way, not after.
  await context.route('**/*', async (route) => {
    const request = route.request()
    const problem = request.isNavigationRequest() && !request.frame().parentFrame() ? siteProblem(request.url(), session.settings) : undefined
    if (problem) {
      session.blocked.push(problem)
      await route.abort('blockedbyclient')
    } else await route.continue()
  })
  return session
}

/** Close the browser of a home, if it has one. The profile folder stays. */
export async function closeSession(root: string): Promise<boolean> {
  const made = sessions.get(root)
  if (!made) return false
  sessions.delete(root)
  try {
    await (await made).context.close()
  } catch {
    // It was gone already.
  }
  return true
}

/** Close the browsers nobody used for a while. */
export async function closeIdle(root: string, now: number, minutes: number) {
  const made = sessions.get(root)
  if (!made || minutes <= 0) return
  const session = await made.catch(() => undefined)
  if (session && now - session.lastUsed > minutes * 60_000) await closeSession(root)
}

export const hasSession = (root: string) => sessions.has(root)

// --- reading a page -------------------------------------------------------------------------------------------

export type Field = { selector: string; kind: string; label: string }

/**
 * The fields and buttons on the page, each with a selector the tools take. Never a field's
 * value: what was typed into a form stays out of what the model reads.
 */
export async function fieldsOf(page: Page): Promise<Field[]> {
  return page.evaluate(() => {
    const out: { selector: string; kind: string; label: string }[] = []
    const css = (window as unknown as { CSS: { escape(s: string): string } }).CSS
    const nodes = Array.from(document.querySelectorAll('input, textarea, select, button, [role="button"], a[href]')).slice(0, 400)
    for (const node of nodes) {
      const el = node as HTMLInputElement
      const rect = el.getBoundingClientRect()
      if (el.type === 'hidden' || (rect.width === 0 && rect.height === 0)) continue
      const tag = el.tagName.toLowerCase()
      if (tag === 'a' && out.filter((f) => f.kind === 'link').length >= 20) continue
      const selector = el.id ? `#${css.escape(el.id)}` : el.getAttribute('name') ? `${tag}[name="${el.getAttribute('name')}"]` : ''
      const labelled = el.id ? document.querySelector(`label[for="${css.escape(el.id)}"]`)?.textContent : ''
      const label = (labelled || el.getAttribute('aria-label') || el.getAttribute('placeholder') || (tag === 'input' ? '' : el.textContent) || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 80)
      const kind = tag === 'input' ? `${el.type || 'text'} field` : tag === 'a' ? 'link' : tag === 'select' ? 'choice' : tag === 'textarea' ? 'text box' : 'button'
      if (!selector && !label) continue
      out.push({ selector, kind, label })
      if (out.length >= 60) break
    }
    return out
  })
}

/** The page's visible text, or a part of it, from `offset`, at most `most` characters. */
export async function readPage(page: Page, selector: string | undefined, offset: number, most: number): Promise<{ text: string; total: number; from: number; to: number }> {
  const whole = (selector ? await page.locator(selector).first().innerText() : await page.locator('body').innerText().catch(() => '')).replace(/\n{3,}/g, '\n\n').trim()
  const from = Math.max(0, Math.min(offset, whole.length))
  const to = Math.min(whole.length, from + most)
  return { text: whole.slice(from, to), total: whole.length, from, to }
}

/** Whether the field a selector names is a password field. Unknown counts as one: a secret is never typed by guess. */
export async function isPasswordField(page: Page, selector: string): Promise<boolean> {
  try {
    return await page
      .locator(selector)
      .first()
      .evaluate((el) => {
        const input = el as HTMLInputElement
        return input.tagName.toLowerCase() === 'input' && input.type.toLowerCase() === 'password'
      })
  } catch {
    return true
  }
}
