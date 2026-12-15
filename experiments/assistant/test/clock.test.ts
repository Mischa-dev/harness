import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fromZoned, HOUR, inWindow, localDay, localStamp, MINUTE, nextCron, parseCron, zoned } from '../src/clock.ts'

const TZ = 'America/Denver'
const at = (y: number, mo: number, d: number, h: number, mi: number) => fromZoned({ y, mo, d, h, mi }, TZ)

test('wall-clock time round-trips through a timezone', () => {
  const ts = at(2026, 12, 14, 17, 28)
  assert.deepEqual({ ...zoned(ts, TZ) }, { y: 2026, mo: 12, d: 14, h: 17, mi: 28, dow: 1 })
  assert.equal(localStamp(ts, TZ), 'Mon 2026-12-14 17:28')
  assert.equal(localDay(ts, TZ), '2026-12-14')
  assert.equal(new Date(ts).toISOString(), '2026-12-15T00:28:00.000Z')
})

test('quiet hours cross midnight', () => {
  const quiet: [string, string] = ['23:00', '08:00']
  assert.equal(inWindow(at(2026, 12, 14, 23, 30), TZ, quiet), true)
  assert.equal(inWindow(at(2026, 12, 15, 2, 0), TZ, quiet), true)
  assert.equal(inWindow(at(2026, 12, 15, 8, 0), TZ, quiet), false)
  assert.equal(inWindow(at(2026, 12, 15, 12, 0), TZ, quiet), false)
  assert.equal(inWindow(at(2026, 12, 15, 2, 0), TZ, null), false)
})

test('cron: next run in local time', () => {
  assert.equal(nextCron('15 8 * * *', TZ, at(2026, 12, 14, 9, 0)), at(2026, 12, 15, 8, 15))
  assert.equal(nextCron('15 8 * * *', TZ, at(2026, 12, 14, 8, 0)), at(2026, 12, 14, 8, 15))
  assert.equal(nextCron('*/20 * * * *', TZ, at(2026, 12, 14, 9, 5)), at(2026, 12, 14, 9, 20))
  // Weekdays only: Friday evening goes to Monday.
  assert.equal(nextCron('0 9 * * 1-5', TZ, at(2026, 12, 18, 18, 0)), at(2026, 12, 21, 9, 0))
  // Sunday may be written 7.
  assert.equal(nextCron('0 9 * * 7', TZ, at(2026, 12, 14, 9, 0)), at(2026, 12, 20, 9, 0))
})

test('cron: the day a clock change skips an hour still runs once', () => {
  // 2027-03-14 02:30 does not exist in Denver.
  const next = nextCron('30 2 * * *', TZ, at(2027, 3, 13, 12, 0))
  assert.ok(next > at(2027, 3, 13, 12, 0))
  assert.ok(next - at(2027, 3, 13, 12, 0) < 40 * HOUR)
  const after = nextCron('30 2 * * *', TZ, next + MINUTE)
  assert.ok(after > next)
})

test('cron: bad expressions are refused', () => {
  assert.throws(() => parseCron('61 * * * *'))
  assert.throws(() => parseCron('* * *'))
  assert.throws(() => parseCron('a b c d e'))
})
