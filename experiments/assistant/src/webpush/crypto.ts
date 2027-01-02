// The cryptography of Web Push, with Node's own crypto and nothing else.
//
//   encryptPayload   RFC 8291: the message is encrypted for one browser, so the push service
//                    that carries it (Google's, Mozilla's, Apple's) cannot read it. ECDH on
//                    P-256 with a fresh key per message, HKDF-SHA-256, AES-128-GCM, one record.
//   vapidJwt         RFC 8292: a short signed token (ES256) that tells the push service which
//                    server is sending, so only this assistant can push to its subscriptions.
//   vapidKeys        the server's key pair, made once and kept in the home's private/ folder.
//
// The functions are pure apart from the random salt and key, which a test can hand in, so the
// RFC's own example can be checked byte for byte (test/webpush.test.ts). Nothing here sends
// anything: src/parts/webpush.ts does that.

import { createCipheriv, createDecipheriv, createECDH, createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify, type KeyObject } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeAtomic, type Paths } from '../home.ts'

export const b64u = {
  encode: (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url'),
  /** Accepts base64url and plain base64, with or without padding, as browsers hand out both. */
  decode: (text: string) => Buffer.from(text.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), 'base64url'),
}

const hmac = (key: Uint8Array, data: Uint8Array) => createHmac('sha256', key).update(data).digest()
/** HKDF (RFC 5869) with SHA-256, for one block of output or less: all Web Push needs. */
function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Buffer {
  const prk = hmac(salt, ikm)
  return hmac(prk, Buffer.concat([info, Buffer.from([1])])).subarray(0, length)
}

/** What an encryption used, so a test can compare each step with the RFC's example. */
export type Steps = { sharedSecret: Buffer; prkKey: Buffer; ikm: Buffer; prk: Buffer; cek: Buffer; nonce: Buffer; serverPublic: Buffer; salt: Buffer }

export type EncryptOptions = {
  /** 16 random bytes; a test gives the RFC's. */
  salt?: Uint8Array
  /** The sender's one-time private key (32 bytes); a test gives the RFC's. Left out: a fresh one. */
  serverPrivate?: Uint8Array
  /** The record size written in the header. 4096 is what everyone uses. */
  recordSize?: number
  /** Zero bytes added after the text, so the length says less about what was said. */
  padding?: number
}

/**
 * Encrypt a message for one subscription (RFC 8291 with RFC 8188's "aes128gcm" coding). The
 * result is the whole body of the POST: salt, record size, the sender's public key, then the
 * one encrypted record.
 */
export function encryptPayload(plaintext: Uint8Array, uaPublic: Uint8Array, authSecret: Uint8Array, options: EncryptOptions = {}): { body: Buffer; steps: Steps } {
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw Error("The browser's key (p256dh) is not a P-256 public key.")
  if (authSecret.length !== 16) throw Error("The browser's auth secret is not 16 bytes.")
  const recordSize = options.recordSize ?? 4096
  const padding = options.padding ?? 0
  // One record holds everything: the text, the delimiter byte, the padding and the 16-byte tag.
  if (plaintext.length + 1 + padding + 16 > recordSize) throw Error('The message is too long for one push.')
  const ecdh = createECDH('prime256v1')
  if (options.serverPrivate) ecdh.setPrivateKey(Buffer.from(options.serverPrivate))
  else ecdh.generateKeys()
  const serverPublic = ecdh.getPublicKey()
  const salt = Buffer.from(options.salt ?? randomBytes(16))
  const sharedSecret = ecdh.computeSecret(Buffer.from(uaPublic))

  // The browser's secret and both public keys go into the key, so it is this browser's alone.
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, serverPublic])
  const prkKey = hmac(authSecret, sharedSecret)
  const ikm = hkdf(authSecret, sharedSecret, keyInfo, 32)
  const prk = hmac(salt, ikm)
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12)

  // 0x02 marks the last (and only) record.
  const record = Buffer.concat([plaintext, Buffer.from([2]), Buffer.alloc(padding)])
  const aes = createCipheriv('aes-128-gcm', cek, nonce)
  const sealed = Buffer.concat([aes.update(record), aes.final(), aes.getAuthTag()])

  const header = Buffer.alloc(21)
  salt.copy(header, 0)
  header.writeUInt32BE(recordSize, 16)
  header.writeUInt8(serverPublic.length, 20)
  return { body: Buffer.concat([header, serverPublic, sealed]), steps: { sharedSecret, prkKey, ikm, prk, cek, nonce, serverPublic, salt } }
}
/** Undo encryptPayload with the browser's private key: what a browser does. For tests, and to check a stored subscription. */
export function decryptPayload(body: Uint8Array, uaPrivate: Uint8Array, authSecret: Uint8Array): Buffer {
  const data = Buffer.from(body)
  const salt = data.subarray(0, 16)
  const idLength = data.readUInt8(20)
  const serverPublic = data.subarray(21, 21 + idLength)
  const sealed = data.subarray(21 + idLength)
  const ecdh = createECDH('prime256v1')
  ecdh.setPrivateKey(Buffer.from(uaPrivate))
  const uaPublic = ecdh.getPublicKey()
  const sharedSecret = ecdh.computeSecret(serverPublic)
  const ikm = hkdf(authSecret, sharedSecret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, serverPublic]), 32)
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12)
  const aes = createDecipheriv('aes-128-gcm', cek, nonce)
  aes.setAuthTag(sealed.subarray(sealed.length - 16))
  const record = Buffer.concat([aes.update(sealed.subarray(0, sealed.length - 16)), aes.final()])
  // Strip the padding and the delimiter byte.
  let end = record.length - 1
  while (end >= 0 && record[end] === 0) end--
  if (record[end] !== 2) throw Error('The record has no end mark.')
  return record.subarray(0, end)
}

// --- VAPID: who is sending -----------------------------------------------------------------------

export type VapidKeys = { publicKey: string; privateKey: KeyObject }

/** The server's public key as browsers want it: the 65-byte uncompressed point, base64url. */
function rawPublic(jwk: { x?: string; y?: string }): string {
  return b64u.encode(Buffer.concat([Buffer.from([4]), b64u.decode(jwk.x ?? ''), b64u.decode(jwk.y ?? '')]))
}

/** A public key object from the 65-byte form, to check a signature with. */
export function publicKeyObject(publicKey: string): KeyObject {
  const raw = b64u.decode(publicKey)
  if (raw.length !== 65 || raw[0] !== 4) throw Error('Not a P-256 public key.')
  return createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u.encode(raw.subarray(1, 33)), y: b64u.encode(raw.subarray(33)) }, format: 'jwk' })
}

/** A new key pair. Kept as a JWK, which Node reads back without any parsing of our own. */
export function newVapidKeys(): { publicKey: string; jwk: Record<string, unknown> } {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const jwk = privateKey.export({ format: 'jwk' }) as Record<string, string>
  return { publicKey: rawPublic(jwk), jwk }
}

export const vapidFile = (paths: Paths) => join(paths.private, 'webpush-vapid.json')

/**
 * This home's VAPID keys, made on first use. They live in private/ (which the assistant's
 * own tools cannot read) with owner-only permissions, and are never written anywhere else.
 * Losing them only means every device has to turn notifications on again.
 */
export function vapidKeys(paths: Paths): VapidKeys {
  const file = vapidFile(paths)
  if (!existsSync(file)) {
    const made = newVapidKeys()
    writeAtomic(file, JSON.stringify({ made: 'webpush', publicKey: made.publicKey, privateKey: made.jwk }, null, 2) + '\n')
  }
  const stored = JSON.parse(readFileSync(file, 'utf8')) as { privateKey: Record<string, string> }
  const privateKey = createPrivateKey({ key: stored.privateKey, format: 'jwk' })
  return { privateKey, publicKey: rawPublic(stored.privateKey) }
}

/**
 * The token for one push (RFC 8292). `audience` is the push service's origin, `subject` a
 * "mailto:" or "https:" address the service can contact, `expires` in seconds since 1970
 * (at most 24 hours ahead). The signature is ES256 in the JOSE form: r and s, 32 bytes each.
 */
export function vapidJwt(audience: string, subject: string, expires: number, privateKey: KeyObject): string {
  const head = b64u.encode(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const claims = b64u.encode(Buffer.from(JSON.stringify({ aud: audience, exp: Math.floor(expires), sub: subject })))
  const signature = sign('sha256', Buffer.from(`${head}.${claims}`), { key: privateKey, dsaEncoding: 'ieee-p1363' })
  return `${head}.${claims}.${b64u.encode(signature)}`
}

/** Check a token against a public key: what a push service does. For tests. */
export function verifyVapidJwt(token: string, publicKey: string): { aud: string; exp: number; sub: string } | undefined {
  const [head, claims, signature] = token.split('.')
  if (!head || !claims || !signature) return undefined
  const ok = verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKeyObject(publicKey), dsaEncoding: 'ieee-p1363' }, b64u.decode(signature))
  return ok ? (JSON.parse(b64u.decode(claims).toString('utf8')) as { aud: string; exp: number; sub: string }) : undefined
}

/** The Authorization header for a push to `endpoint`. */
export function vapidHeader(endpoint: string, subject: string, keys: VapidKeys, nowMs: number): string {
  // 12 hours: well inside the 24 the RFC allows, and a token is made for every push anyway.
  return `vapid t=${vapidJwt(new URL(endpoint).origin, subject, nowMs / 1000 + 12 * 3600, keys.privateKey)}, k=${keys.publicKey}`
}
