// Talking to calendars: an ICS address read with GET, and a CalDAV collection read with a
// REPORT calendar-query and written with PUT and DELETE. Every request goes through `net.fetch`,
// so a test puts a fake there and nothing reaches the network.
//
// Changes are safe against someone else changing the same event: a change sends the ETag it
// read (If-Match), a new event says it must not exist yet (If-None-Match: *), and a 412 answer
// becomes a Conflict that says to read the calendar again.
//
// Addresses, user names and passwords may hold secret placeholders ({{secret:NAME}}); the caller
// fills them just before the request (src/parts/calendar.ts). Errors here name the calendar,
// never its address, because an address can carry a private token.

export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>

/** What the calendar part reaches the network with. Tests put a stand-in here. */
export const net: { fetch: Fetch } = {
  fetch: (url, init) => fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(20_000) }),
}

/** A calendar ready to be asked: its address and its credentials already filled in. */
export type Endpoint = { name: string; url: string; headers: Record<string, string> }
export type Resource = { href: string; etag: string; ics: string }

export class Conflict extends Error {}

const why = (name: string, status: number, doing: string) => {
  if (status === 401 || status === 403) return `The calendar "${name}" refused ${doing}: the user name or password (or token) is not accepted (HTTP ${status}).`
  if (status === 404) return `The calendar "${name}" has nothing at that address (HTTP 404) while ${doing}. Check its url.`
  return `The calendar "${name}" answered HTTP ${status} while ${doing}.`
}

/** Basic or bearer, from what the settings give. */
export function authHeaders(user: string | undefined, password: string | undefined): Record<string, string> {
  if (!password) return {}
  if (user) return { Authorization: `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}` }
  return { Authorization: `Bearer ${password}` }
}

const decode = (text: string) =>
  text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_all, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_all, dec: string) => String.fromCodePoint(+dec))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')

/** The first element of this local name, whatever namespace prefix the server gave it. */
const element = (xml: string, name: string) => new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>)`, 'i').exec(xml)?.[1]

/** The responses of a multistatus answer that carry calendar data. */
export function parseMultistatus(xml: string): Resource[] {
  const out: Resource[] = []
  for (const m of xml.matchAll(/<(?:[\w-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?response>/gi)) {
    const body = m[1]!
    const href = decode(element(body, 'href')?.trim() ?? '')
    const data = element(body, 'calendar-data')
    if (!href || data === undefined) continue
    out.push({ href, etag: decode(element(body, 'getetag')?.trim() ?? ''), ics: decode(data).trim() })
  }
  return out
}

const pad = (n: number) => String(n).padStart(2, '0')
const stamp = (t: number) => {
  const d = new Date(t)
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
}

/** The REPORT body that asks for every event touching a range, with its ETag and its data. */
export function queryBody(from: number, to: number): string {
  return [
    '<?xml version="1.0" encoding="utf-8" ?>',
    '<C:calendar-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">',
    '  <D:prop><D:getetag/><C:calendar-data/></D:prop>',
    '  <C:filter><C:comp-filter name="VCALENDAR"><C:comp-filter name="VEVENT">',
    `    <C:time-range start="${stamp(from)}" end="${stamp(to)}"/>`,
    '  </C:comp-filter></C:comp-filter></C:filter>',
    '</C:calendar-query>',
  ].join('\n')
}

/** Every event of a CalDAV collection that touches [from, to). */
export async function caldavQuery(end: Endpoint, from: number, to: number, signal?: AbortSignal): Promise<Resource[]> {
  const res = await net.fetch(end.url, { method: 'REPORT', headers: { ...end.headers, Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' }, body: queryBody(from, to), signal })
  if (res.status !== 207 && res.status !== 200) throw Error(why(end.name, res.status, 'the list of events'))
  return parseMultistatus(await res.text())
}

/** A whole ICS file, as one resource. */
export async function icsGet(end: Endpoint, signal?: AbortSignal): Promise<Resource> {
  const res = await net.fetch(end.url, { method: 'GET', headers: { ...end.headers, Accept: 'text/calendar' }, signal })
  if (res.status !== 200) throw Error(why(end.name, res.status, 'the calendar file'))
  const ics = await res.text()
  if (!/BEGIN:VCALENDAR/i.test(ics)) throw Error(`The calendar "${end.name}" did not answer with a calendar file (no BEGIN:VCALENDAR).`)
  return { href: '', etag: res.headers.get('etag') ?? '', ics }
}

/** A resource's own address, from the href the server gave (often a path only). */
export const resourceUrl = (collection: string, href: string) => new URL(href, collection.endsWith('/') ? collection : collection + '/').toString()

/** The href a new event is stored at: the collection's path plus the uid. */
export function newHref(collection: string, uid: string): string {
  const base = new URL(collection.endsWith('/') ? collection : collection + '/')
  return `${base.pathname}${encodeURIComponent(uid.replace(/[^\w.@-]/g, '-'))}.ics`
}

/**
 * Write a resource. `etag` set: only if it is still that version. `create`: only if nothing is
 * there yet. Gives back the new ETag when the server says it.
 */
export async function caldavPut(end: Endpoint, href: string, ics: string, guard: { etag?: string; create?: boolean }, signal?: AbortSignal): Promise<{ etag: string }> {
  const headers: Record<string, string> = { ...end.headers, 'Content-Type': 'text/calendar; charset=utf-8' }
  if (guard.create) headers['If-None-Match'] = '*'
  else if (guard.etag) headers['If-Match'] = guard.etag
  const res = await net.fetch(resourceUrl(end.url, href), { method: 'PUT', headers, body: ics, signal })
  if (res.status === 412) throw new Conflict(guard.create ? `The calendar "${end.name}" already has an event at that place.` : `The event changed in the calendar "${end.name}" since it was last read. The calendar was read again; look at the event as it is now and try once more.`)
  if (res.status < 200 || res.status >= 300) throw Error(why(end.name, res.status, 'saving the event'))
  return { etag: res.headers.get('etag') ?? '' }
}

export async function caldavDelete(end: Endpoint, href: string, etag: string | undefined, signal?: AbortSignal): Promise<void> {
  const headers: Record<string, string> = { ...end.headers }
  if (etag) headers['If-Match'] = etag
  const res = await net.fetch(resourceUrl(end.url, href), { method: 'DELETE', headers, signal })
  if (res.status === 412) throw new Conflict(`The event changed in the calendar "${end.name}" since it was last read. The calendar was read again; look at the event as it is now and try once more.`)
  if (res.status === 404) return
  if (res.status < 200 || res.status >= 300) throw Error(why(end.name, res.status, 'removing the event'))
}
