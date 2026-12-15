// Run the relay's real SQL against disposable SQLite with a controlled clock.
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { History, admit } from '../relay/history.js'

const db = new DatabaseSync(':memory:')
const storage = {
  sql: {
    exec(sql, ...args) {
      const stmt = db.prepare(sql)
      const rows = stmt.all(
        ...args.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v)),
      )
      return { toArray: () => rows, [Symbol.iterator]: () => rows.values() }
    },
  },
  transactionSync(fn) {
    db.exec('BEGIN')
    try {
      fn()
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  },
  getAlarm() {
    return this.alarm ?? null
  },
  setAlarm(time) {
    this.alarm = time
  },
}
const log = new History(storage)
const day = 86400000,
  start = 10 * day
const d = {},
  c = { id: 'sample' },
  save = () => {}
const frame = (i, n = 300) => ({
  channel: c.id,
  identity: 'one',
  type: 'frame',
  epoch: 1,
  token: String(i),
  frame: Buffer.alloc(n, i).toString('base64url'),
})
assert.throws(
  () =>
    log.append(
      {},
      { id: c.id },
      frame(1),
      () => {
        throw Error('disk full')
      },
      start,
    ),
  /disk full/,
)
assert.equal(log.lookup(c.id, 'one', '1'), undefined)
for (let i = 1; i <= 140; i++) {
  const entry = log.append(d, c, frame(i), save, start)
  assert.equal(entry.seq, i)
  assert.deepEqual(log.lookup(c.id, 'one', String(i)), entry)
}
assert.equal(storage.alarm, start + 7 * day)
storage.alarm = null
await new History(storage).recoverAlarm(start + day)
assert.equal(storage.alarm, start + 7 * day)
storage.alarm = null
await new History(storage).recoverAlarm(start + 8 * day)
assert.equal(storage.alarm, start + 8 * day + 1000)
assert.throws(() => log.append(d, c, frame(1), save, start), /UNIQUE/)
assert.equal(c.head, 140)
assert.equal(log.page(c.id, 0, start).length, 32)
assert.equal(log.page(c.id, 32, start)[0].seq, 33)
assert.equal(log.page(c.id, 0, start + 7 * day).length, 0)
for (let i = 141; i <= 160; i++)
  log.append(d, c, frame(i, 16384), save, start + day)
const big = log.page(c.id, 140, start + day)
assert.ok(
  big.length > 0 && big.length < 20 && JSON.stringify(big).length <= 256000,
)
await log.prune(start + 7 * day)
assert.equal(db.prepare('SELECT count(*) n FROM history').get().n, 32)
await log.prune(start + 7 * day)
assert.equal(log.page(c.id, 139, start + 7 * day).length, 0)
assert.equal(log.page(c.id, 140, start + 7 * day)[0].seq, 141)
assert.equal(storage.alarm, start + 8 * day)
await log.prune(start + 8 * day)
assert.equal(log.oldest(), undefined)
assert.equal(log.append(d, c, frame(161), save, start + 9 * day).seq, 161)
for (let i = 0; i < 2000; i++)
  assert.equal(admit(d, String(i % 4), start, 0), undefined)
assert.match(admit(d, 'new', start, 0), /Community/)
assert.equal(admit(d, 'new', start + day, 0), undefined)
assert.match(admit(d, 'new', start, 0), /Clock/)
assert.match(admit(d, 'new', start + day, 500000000), /Storage/)
for (let i = 1; i < 500; i++)
  assert.equal(admit(d, 'new', start + day, 0), undefined)
assert.match(admit(d, 'new', start + day, 0), /Character/)
db.close()
console.log(
  'PASS rollback, token uniqueness, bounded pages, expiry, pruning, high water and daily budgets',
)
