// Managed channels share the community's serialization and transaction boundary.
// A channel sequence counts membership commits as well as application frames.
const day = 86400000
const retention = 7 * day
const batch = 128
// Readers enforce expiry immediately. Group physical deletion into hourly
// batches to avoid setting an alarm and scanning a prefix per message.
const hour = 3600000
const sweep = (ts) => Math.ceil((ts + retention) / hour) * hour

export class History {
  constructor(storage) {
    this.storage = storage
    this.sql = storage.sql
    this.sql.exec(`CREATE TABLE IF NOT EXISTS history(
      channel TEXT NOT NULL, seq INTEGER NOT NULL, ts INTEGER NOT NULL,
      identity TEXT NOT NULL, token TEXT, meta TEXT NOT NULL, frame BLOB NOT NULL,
      UNIQUE(channel,seq), UNIQUE(channel,identity,token)
    )`)
  }
  unpack({ seq, ts, meta, frame }) {
    return {
      ...JSON.parse(meta),
      seq,
      ts,
      frame: btoa(String.fromCharCode(...new Uint8Array(frame)))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/, ''),
    }
  }
  lookup(channel, identity, token) {
    const [row] = this.sql
      .exec(
        'SELECT seq,ts,meta,frame FROM history WHERE channel=? AND identity=? AND token=?',
        channel,
        identity,
        token,
      )
      .toArray()
    return row && this.unpack(row)
  }
  page(channel, after, now) {
    const rows = this.sql.exec(
      'SELECT seq,ts,meta,frame FROM history WHERE channel=? AND seq>? ORDER BY seq LIMIT 32',
      channel,
      after,
    )
    const events = []
    let bytes = 0
    for (const row of rows) {
      if (row.ts <= now - retention || row.seq !== after + events.length + 1)
        break
      bytes += row.frame.byteLength * 1.4 + row.meta.length * 3 + 256
      if (bytes > 256000) break
      events.push(this.unpack(row))
    }
    return events
  }
  append(d, c, event, save, now) {
    const { frame, ...meta } = event
    const bytes = Uint8Array.from(
      atob(frame.replaceAll('-', '+').replaceAll('_', '/')),
      (ch) => ch.charCodeAt(0),
    )
    if (bytes.length > 16384) throw Error('Oversized frame')
    const empty = !this.oldest()
    const ts = Math.max(now, d.lastTimestamp || 0)
    const seq = (c.head || 0) + 1
    this.storage.transactionSync(() => {
      this.sql.exec(
        'INSERT INTO history VALUES(?,?,?,?,?,?,?)',
        c.id,
        seq,
        ts,
        event.identity,
        event.token ?? null,
        JSON.stringify(meta),
        bytes.buffer,
      )
      d.lastTimestamp = ts
      c.head = seq
      save(d)
    })
    if (empty) this.storage.setAlarm(sweep(ts))
    return { ...event, seq, ts }
  }
  oldest() {
    return this.sql
      .exec('SELECT ts FROM history ORDER BY rowid LIMIT 1')
      .toArray()[0]
  }
  async recoverAlarm(now) {
    if ((await this.storage.getAlarm()) !== null) return
    const first = this.oldest()
    if (first)
      await this.storage.setAlarm(Math.max(now + 1000, sweep(first.ts)))
  }
  async prune(now) {
    // Timestamps never decrease. Inspect a bounded prefix, including when idle.
    this.sql.exec(
      `DELETE FROM history WHERE rowid IN (
      SELECT rowid FROM (SELECT rowid,ts FROM history ORDER BY rowid LIMIT ?) WHERE ts<=?
    )`,
      batch,
      now - retention,
    )
    const first = this.oldest()
    if (first)
      await this.storage.setAlarm(
        first.ts + retention <= now ? now + 1000 : sweep(first.ts),
      )
  }
}

export function admit(d, id, now, size) {
  const today = Math.floor(now / day)
  if (d.traffic?.day > today) return 'Clock changed'
  if (d.traffic?.day !== today)
    d.traffic = { day: today, total: 0, senders: {} }
  const budget = d.traffic
  if (size >= 500000000) return 'Storage limit reached'
  if (budget.total >= 2000) return 'Community daily message limit reached'
  const count = budget.senders[id] || 0
  if (count >= 500) return 'Character daily message limit reached'
  budget.senders[id] = count + 1
  budget.total++
}
