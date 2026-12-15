// Local-only synthetic probe. Invoked in an isolated Miniflare instance.
// Measure the production SQL and object byte count with workerd's cursors.
import { Operations } from '../relay/operations.js'
import { admit } from '../relay/history.js'
const day = 86400000
const people = Array.from({ length: 16 }, (_, i) => ({
  id: String(i).padStart(36, 'a'),
  identity: String(i).padStart(43, 'b'),
  name: 'Pilot ' + i,
  stage: 'active',
  send: true,
  installed: 1,
}))
const recipients = Object.fromEntries(people.map((p) => [p.identity, p.id]))
const id = 'c'.repeat(36)
const base = Date.UTC(2050, 0, 1)
export class Usage extends Operations {
  async fetch(request) {
    const { op, size, daily, offset, count, after } = await request.json()
    const sql = this.ctx.storage.sql
    const metrics = { read: 0, written: 0 }
    const record = (cursor) => {
      metrics.read += cursor.rowsRead
      metrics.written += cursor.rowsWritten
    }
    this.sql = this.history.sql = {
      exec(statement, ...params) {
        const cursor = sql.exec(statement, ...params)
        if (statement.startsWith('SELECT'))
          return {
            toArray() {
              const data = cursor.toArray()
              record(cursor)
              return data
            },
            *[Symbol.iterator]() {
              try {
                yield* cursor
              } finally {
                record(cursor)
              }
            },
          }
        record(cursor)
        return cursor
      },
    }
    if (op === 'append') {
      const frame = btoa('a'.repeat(size)).replace(/=+$/, '')
      for (let i = offset; i < offset + count; i++) {
        const d = this.read()
        const c = (d.channels[id] ??= { id, epoch: 1, members: people })
        const p = people[i % people.length]
        const stamp =
          base + Math.floor(i / daily) * day + (i < daily ? day - 1 : 0)
        const token = i.toString().padStart(22, 't')
        if (this.history.lookup(id, p.identity, token)) throw Error('Duplicate')
        if (admit(d, p.id, stamp, sql.databaseSize)) throw Error('Capacity')
        this.history.append(
          d,
          c,
          {
            type: 'frame',
            channel: id,
            epoch: c.epoch,
            sender: p.id,
            identity: p.identity,
            name: p.name,
            recipients,
            token,
            frame,
          },
          (d) => this.save(d),
          stamp,
        )
      }
    } else if (op === 'replay') {
      let seq = after
      metrics.pages = 0
      for (let i = 0; i < 16 && seq < daily * 8; i++) {
        this.read()
        const events = this.history.page(id, seq, base + 7 * day)
        if (!events.length || events.some((e, j) => e.seq !== seq + j + 1))
          throw Error('Replay gap')
        seq += events.length
        metrics.pages++
      }
      metrics.after = seq
    } else if (op === 'prune') {
      await this.history.prune(base + 8 * day - 1)
    } else throw Error('Bad operation')
    metrics.bytes = sql.databaseSize
    metrics.rows = sql.exec('SELECT count(*) n FROM history').one().n
    return Response.json(metrics)
  }
}
export default {
  fetch(request, env) {
    return env.TEST.getByName('synthetic').fetch(request)
  },
}
