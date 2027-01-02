// What Web Push keeps in the assistant's database: the devices that turned notifications on,
// and the notices sent to them.
//
//   webpush_devices   one row per browser that subscribed: its push address and its two keys,
//                     a name the owner can recognise ("Phone, Chrome"), and how the last send went.
//                     A device whose push service says it is gone (404 or 410) is deleted.
//   webpush_notices   what each notification was about. The push itself carries only a short
//                     title and the id of this row; the notification asks the dashboard for the
//                     rest, with the owner's key, so the text never passes through the push service.
//                     Kept for NOTICE_DAYS days.
//
// A push address is a capability (whoever has it and the keys can notify that browser), so it
// is kept here, in the private database, and never written to a log or an error.

import { randomBytes } from 'node:crypto'
import type { Store } from '../store.ts'

export type Device = { id: string; endpoint: string; p256dh: string; auth: string; label: string; created: number; last_sent: number | null; last_error: string | null; sent: number }
export type NoticeAction = { id: string; label: string }
/** What a notification stands for: a message, or a card that can be answered from the notification. */
export type NoticeRef = { type: 'message'; id: number } | { type: 'approval' | 'question' | 'pitch'; id: number; options?: string[] } | { type: 'part'; part: string; id: string }
export type NoticeRow = { id: string; created: number; channel: string; kind: string; title: string; text: string; url: string; ref: string; actions: string; acted: string | null }

export const NOTICE_DAYS = 14

const made = new WeakSet<Store>()
export function tables(store: Store): Store {
  if (!made.has(store)) {
    store.db.exec(`
CREATE TABLE IF NOT EXISTS webpush_devices(id TEXT PRIMARY KEY, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, label TEXT NOT NULL, created INTEGER NOT NULL, last_sent INTEGER, last_error TEXT, sent INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS webpush_notices(id TEXT PRIMARY KEY, created INTEGER NOT NULL, channel TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, url TEXT NOT NULL, ref TEXT NOT NULL, actions TEXT NOT NULL, acted TEXT);
CREATE INDEX IF NOT EXISTS webpush_notices_created ON webpush_notices(created);`)
    made.add(store)
  }
  return store
}

const newId = () => randomBytes(9).toString('base64url')

/** Add a device, or refresh the keys of one already known by its address. Answers its id. */
export function saveDevice(store: Store, device: { endpoint: string; p256dh: string; auth: string; label: string }, now: number): { id: string; added: boolean } {
  tables(store)
  const known = store.get<{ id: string }>('SELECT id FROM webpush_devices WHERE endpoint=?', device.endpoint)
  if (known) {
    // A renewal without a name keeps the name the device had.
    store.run("UPDATE webpush_devices SET p256dh=?, auth=?, label=CASE WHEN ?='' THEN label ELSE ? END, last_error=NULL WHERE id=?", device.p256dh, device.auth, device.label, device.label, known.id)
    return { id: known.id, added: false }
  }
  const id = newId()
  store.run('INSERT INTO webpush_devices(id, endpoint, p256dh, auth, label, created) VALUES(?,?,?,?,?,?)', id, device.endpoint, device.p256dh, device.auth, device.label || 'A browser', now)
  return { id, added: true }
}

export const devices = (store: Store): Device[] => tables(store).all<Device>('SELECT * FROM webpush_devices ORDER BY created')
export const removeDevice = (store: Store, id: string): boolean => Number(tables(store).run('DELETE FROM webpush_devices WHERE id=?', id).changes) > 0
export function deviceSent(store: Store, id: string, now: number, error: string | null) {
  if (error === null) tables(store).run('UPDATE webpush_devices SET last_sent=?, last_error=NULL, sent=sent+1 WHERE id=?', now, id)
  else tables(store).run('UPDATE webpush_devices SET last_error=? WHERE id=?', error, id)
}

/** Keep what a notification was about, and drop the ones too old to matter. */
export function addNotice(store: Store, notice: { channel: string; kind: string; title: string; text: string; url: string; ref: NoticeRef; actions: NoticeAction[] }, now: number): string {
  tables(store)
  store.run('DELETE FROM webpush_notices WHERE created < ?', now - NOTICE_DAYS * 86_400_000)
  const id = newId()
  store.run('INSERT INTO webpush_notices(id, created, channel, kind, title, text, url, ref, actions) VALUES(?,?,?,?,?,?,?,?,?)', id, now, notice.channel, notice.kind, notice.title, notice.text, notice.url, JSON.stringify(notice.ref), JSON.stringify(notice.actions))
  return id
}

export const notice = (store: Store, id: string): NoticeRow | undefined => tables(store).get<NoticeRow>('SELECT * FROM webpush_notices WHERE id=?', id)
export const markActed = (store: Store, id: string, action: string) => tables(store).run('UPDATE webpush_notices SET acted=? WHERE id=?', action, id)
