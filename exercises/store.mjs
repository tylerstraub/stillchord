// Test-only single-writer coordinator. Role labels are synthetic, never credentials.
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { statSync } from 'node:fs'
import { createHash } from 'node:crypto'

export const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function transact(directory, name, initial, apply) {
  const info = statSync(directory)
  if (!info.isDirectory() || info.mode & 0o077 || info.uid !== process.getuid())
    throw Error('Private scratch directory required')
  if (!/^[a-z]+$/.test(name)) throw Error('Unknown store')
  const db = new DatabaseSync(join(directory, name + '.sqlite'))
  try {
    db.exec(
      'PRAGMA busy_timeout=4000; BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS current(id INTEGER PRIMARY KEY, value TEXT NOT NULL)',
    )
    const row = db.prepare('SELECT value FROM current WHERE id=1').get()
    const state = row ? JSON.parse(row.value) : initial()
    const result = apply(state)
    if (result instanceof Promise) throw Error('State transitions must be synchronous')
    db.prepare('INSERT OR REPLACE INTO current VALUES (1,?)').run(JSON.stringify(state))
    db.exec('COMMIT')
    return result
  } finally {
    db.close()
  }
}
