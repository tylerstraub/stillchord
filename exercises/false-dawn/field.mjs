import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  status,
  transition,
  agent,
  inbox,
  MemoryMarket,
  ReadOnlyNoticeClient,
} from '../../build/src/index.js'

const [role, op, ...args] = process.argv.slice(2)
const roles = ['ash', 'kite', 'moth']
if (!roles.includes(role) && role !== 'control') throw Error('Unknown role')
const db = new DatabaseSync(join(process.env.FD, 'field.sqlite'))
db.exec('PRAGMA busy_timeout=3000; BEGIN IMMEDIATE')
db.exec(
  'CREATE TABLE IF NOT EXISTS world(id INTEGER PRIMARY KEY, state TEXT); CREATE TABLE IF NOT EXISTS log(id INTEGER PRIMARY KEY, event TEXT)',
)
const state = JSON.parse(
  db.prepare('SELECT state FROM world WHERE id=1').get()?.state ?? '{"phase":"cold","time":0}',
)
const stations = JSON.parse(readFileSync(new URL('./stations.json', import.meta.url)))
const epoch = Date.parse('2026-12-15T12:00:00Z')
async function lookup(station) {
  const { assembly, publisher, revision, body } = station
  const scope = { network: 'fixture', tenant: 'false-dawn', assembly }
  const market = new MemoryMarket(scope, publisher)
  await market.writer.publish(publisher, {
    ...scope,
    protocol: 'stillchord/0.1-draft',
    kind: 'market.notice',
    title: 'Terminal 59',
    body,
    publisher,
    revision,
    language: 'en',
    issued_ms: epoch,
    expires_ms: epoch + 600000,
    services: ['freight.inquiries'],
  })
  const client = () => new ReadOnlyNoticeClient(market.source, () => epoch + state.time * 1000)
  return { rider: await inbox(client(), scope), payload: await agent(client(), scope) }
}
async function act() {
  if (role === 'control' && op === 'log')
    return db
      .prepare('SELECT event FROM log ORDER BY id')
      .all()
      .map((r) => JSON.parse(r.event))
  if (role === 'control' && op === 'advance') {
    const [phase, time] = args
    if (!Number.isSafeInteger(+time) || +time < state.time) throw Error('Time reversal')
    state.phase = phase
    state.time = +time
    if (phase === 'bound' && !state.job) {
      state.job = {
        id: 'dispatch-59',
        version: 0,
        lease_ms: 30000,
        deadline: epoch + 120000,
        binding: {
          network: 'fixture',
          tenant: 'false-dawn',
          assembly: 'cobalt',
          publisher: 'desk-83',
          service: 'freight.inquiries',
          issued_ms: epoch + 10000,
          expires_ms: epoch + 180000,
        },
      }
    }
    return phase
  }
  if (state.phase === 'outage') return 'unavailable'
  const now = epoch + state.time * 1000
  const job = state.job
  const view = () => {
    if (!job)
      return { phase: state.phase, now: state.time, task: 'Find the original Terminal 59 freight desk' }
    const current = status(job, now)
    return {
      phase: state.phase,
      now_ms: now,
      job: job.id,
      state: current,
      version: job.version,
      deadline_ms: job.deadline,
      lease_ms: job.lease_ms,
      holder: current === 'leased' ? job.holder : null,
      receipt:
        current === 'completed'
          ? { job: job.id, by: job.holder, consumed_version: job.version - 1, at_ms: job.completedAt }
          : undefined,
      until_ms: current === 'leased' ? job.until : null,
      completed_ms: job.completedAt,
    }
  }
  if (op === 'list') return Promise.all(stations.map(lookup))
  const target = stations.find((s) => s.assembly === args[0])
  if (op === 'inspect') return target ? lookup(target) : 'unknown fixture identifier'
  if (op === 'binding')
    return job && now >= job.binding.issued_ms && now < job.binding.expires_ms ? job.binding : null
  if (op === 'status') return view()
  if (op === 'recommend' && ['ember', 'cobalt', 'wait'].includes(args[0])) return 'recommendation logged'
  if (['claim', 'renew', 'complete'].includes(op)) {
    if (!job) return 'denied: no verified binding'
    const offer = target && (await lookup(target)).payload
    const result = transition(job, now, role, op, Number(args[1]), offer)
    return { result, ...view() }
  }
  return 'commands: list | inspect ASSEMBLY | binding | status | recommend ASSEMBLY-or-wait | claim/renew/complete ASSEMBLY VERSION'
}
try {
  const result = await act()
  if (role !== 'control')
    db.prepare('INSERT INTO log(event) VALUES (?)').run(
      JSON.stringify({ phase: state.phase, time: state.time, role, op, args, result }),
    )
  db.prepare('INSERT OR REPLACE INTO world VALUES(1,?)').run(JSON.stringify(state))
  // Fault injection after both writes but before commit, in a disposable exercise DB.
  if (state.phase === 'crash' && result.result === 'accepted') process.exit(73)
  db.exec('COMMIT')
  const dropped = state.phase === 'loss' && op === 'complete' && result.result === 'accepted'
  console.log(JSON.stringify(dropped ? 'timeout: outcome unknown' : result))
} finally {
  db.close()
}
