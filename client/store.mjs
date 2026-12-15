import {
  randomBytes,
  createCipheriv,
  createDecipheriv,
  createHash,
} from 'node:crypto'
import {
  mkdirSync,
  lstatSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
  readdirSync,
  openSync,
  closeSync,
  fsyncSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, isAbsolute } from 'node:path'
import { deserialize, serialize } from 'node:v8'
// Attaching clients never open SQLite. Load it only for owner operations.
function database(file) {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  return new DatabaseSync(file)
}

export const fail = (code, message) => {
  throw Object.assign(new Error(message), { code })
}
export const random = (length = 32) => randomBytes(length).toString('base64url')
export const hash = (text) => createHash('sha256').update(text).digest('hex')

export function check(path, dir = false) {
  const st = lstatSync(path)
  if (
    !(dir ? st.isDirectory() : st.isFile()) ||
    (process.platform !== 'win32' &&
      (st.uid !== process.getuid() || st.mode & 0o077))
  )
    fail('private_path', 'Use a private, owner-only state directory')
}
export function root(custom = process.env.STILLCHORD_HOME) {
  const base =
    process.platform === 'win32'
      ? process.env.LOCALAPPDATA
      : process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support')
        : process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state')
  const path = custom || join(base, 'stillchord-radio')
  if (!isAbsolute(path)) fail('private_path', 'Use an absolute state path')
  mkdirSync(path, { mode: 0o700, recursive: true })
  check(path, true)
  return resolve(path)
}
export function read(path) {
  check(path)
  return JSON.parse(readFileSync(path, 'utf8'))
}
export function write(path, data) {
  const temp = path + '.' + random(10)
  const fd = openSync(temp, 'wx', 0o600)
  try {
    writeFileSync(fd, JSON.stringify(data))
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(temp, path)
  if (process.platform !== 'win32') {
    const dir = openSync(join(path, '..'), 'r')
    try {
      fsyncSync(dir)
    } finally {
      closeSync(dir)
    }
  }
}
export function registry(home) {
  return readdirSync(home)
    .filter((n) => /^[a-f0-9]{64}$/.test(n))
    .flatMap((n) => {
      const path = join(home, n)
      check(path, true)
      try {
        const { origin, id, name } = read(join(path, 'paired.json'))
        if (hash(origin + '|' + id) !== n)
          fail('invalid_binding', 'Invalid pairing')
        return [{ id, name, gateway: origin, path }]
      } catch (e) {
        if (e.code === 'ENOENT') return []
        throw e
      }
    })
}
export function choose(values, key, { character = false } = {}) {
  const found = values.filter(
    (v) => !key || v.id === key || v.name?.toLowerCase() === key.toLowerCase(),
  )
  if (character && !found.length)
    fail(
      'unknown_character',
      'No matching character. Use list for paired names and IDs.',
    )
  if (found.length !== 1)
    fail('ambiguous_selection', 'Choose one exact name or stable ID')
  return found[0]
}
export function lock(path) {
  check(path, true)
  const name = join(path, 'owner.sqlite')
  try {
    check(name)
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
    closeSync(openSync(name, 'wx', 0o600))
  }
  const db = database(name)
  try {
    db.exec('BEGIN EXCLUSIVE')
  } catch {
    db.close()
    fail('busy', 'An owner already holds this character')
  }
  return () => db.close()
}

export function journal(path, config) {
  const { origin, id, name } = config
  const file = join(path, 'radio.sqlite')
  const keyFile = join(path, 'journal.key')
  let key
  try {
    key = Buffer.from(read(keyFile), 'base64url')
  } catch (e) {
    if (e.code !== 'ENOENT' || lstatSync(file, { throwIfNoEntry: false }))
      throw e
    key = randomBytes(32)
    write(keyFile, key.toString('base64url'))
  }
  if (!lstatSync(file, { throwIfNoEntry: false }))
    closeSync(openSync(file, 'wx', 0o600))
  check(file)
  const db = database(file)
  try {
    db.exec(
      'PRAGMA synchronous=FULL; PRAGMA journal_mode=DELETE; CREATE TABLE IF NOT EXISTS records (id INTEGER PRIMARY KEY, data BLOB NOT NULL) STRICT',
    )
    const update = db.prepare('INSERT OR REPLACE INTO records VALUES(?,?)')
    const aad = (i) => Buffer.from(JSON.stringify([origin, id, i]))
    function put(i, value) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(aad(i))
      const bytes = cipher.update(serialize(value))
      update.run(
        i,
        Buffer.concat([iv, bytes, cipher.final(), cipher.getAuthTag()]),
      )
    }
    function get(i, data) {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        key,
        data.subarray(0, 12),
      )
      decipher.setAuthTag(data.subarray(-16))
      decipher.setAAD(aad(i))
      return deserialize(
        Buffer.concat([
          decipher.update(data.subarray(12, -16)),
          decipher.final(),
        ]),
      )
    }
    const row = db.prepare('SELECT data FROM records WHERE id=0').get()
    if (!row && db.prepare('SELECT count(*) AS n FROM records').get().n)
      fail('storage', 'Missing journal metadata')
    const s = row
      ? get(0, row.data)
      : {
          id,
          name,
          origin,
          network: {},
          channels: {},
          gateway: {},
          progress: {},
          receipts: {},
          cursors: {},
          eventKey: random(),
          next: 1,
        }
    const records = new Map()
    s.messages = []
    for (const { id: i, data } of db
      .prepare('SELECT * FROM records WHERE id>0 ORDER BY id')
      .iterate()) {
      const msg = get(i, data)
      records.set(msg, i)
      s.messages.push(msg)
    }
    if (s.messages.length !== (s.count ?? 0))
      fail('storage', 'Incomplete archive')
    s.gateway.state = 'disconnected'
    s.running = false
    for (const c of Object.values(s.channels)) {
      if (c.state !== 'gap' && c.state !== 'blocked') c.state = 'stale'
      for (const m of c.members || []) {
        m.online = false
        m.status = null
      }
    }
    let failed = false
    function commit(fn) {
      if (failed) fail('storage', 'Journal is unavailable')
      try {
        fn(s)
        db.exec('BEGIN IMMEDIATE')
        // Store authenticated immutable messages separately from advancing state.
        const keep = new Set(s.messages)
        for (const [msg, i] of records)
          if (!keep.has(msg)) {
            db.prepare('DELETE FROM records WHERE id=?').run(i)
            records.delete(msg)
          }
        for (const msg of s.messages)
          if (!records.has(msg)) {
            put(s.next, msg)
            records.set(msg, s.next++)
          }
        const { messages, ...state } = s
        put(0, { ...state, count: messages.length })
        db.exec('COMMIT')
      } catch (e) {
        failed = true
        try {
          db.exec('ROLLBACK')
        } catch {}
        throw Object.assign(
          new Error('Journal failure. Stop and reopen before continuing.'),
          { code: 'storage', cause: e },
        )
      }
    }
    return {
      state: () => s,
      commit,
      close: () => {
        db.close()
        key.fill(0)
      },
    }
  } catch (e) {
    db.close()
    key.fill(0)
    throw e
  }
}

export function forget(path) {
  rmSync(path, { force: true })
}
