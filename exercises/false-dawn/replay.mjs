import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const run = promisify(execFile)
const program = fileURLToPath(new URL('./field.mjs', import.meta.url))
const scratch = mkdtempSync(join(tmpdir(), 'false-dawn-'))
async function call(...args) {
  const { stdout } = await run(process.execPath, ['--no-warnings', program, ...args.map(String)], {
    env: { FD: scratch },
    timeout: 10000,
  })
  return JSON.parse(stdout)
}
const advance = (phase, time) => call('control', 'advance', phase, time)
const reset = () => rmSync(join(scratch, 'field.sqlite'))
function summarize(op, reply) {
  if (!reply || typeof reply !== 'object') return reply
  if (op === 'list') {
    assert.equal(reply.length, 2)
    assert.deepEqual(
      reply.map((r) => r.rider.text.split('\n')[0]),
      ['Terminal 59', 'Terminal 59'],
    )
    return 'two listings'
  }
  if (op === 'inspect') return 'listing'
  if (op === 'binding') return 'binding'
  return reply.result ?? reply.state ?? 'brief'
}
try {
  const events = readFileSync(new URL('./actions.jsonl', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  let phase = 'cold'
  for (const event of events) {
    if (phase !== event.phase) {
      phase = event.phase
      await advance(phase, event.time)
    }
    const reply = await call(event.role, event.op, ...event.args)
    // Cold attempt used a publisher where the fixture slug was required.
    const expected = event.observed === 'unknown' ? 'unknown fixture identifier' : event.observed
    assert.equal(summarize(event.op, reply), expected, JSON.stringify(event))
    if (event.receipt) assert.deepEqual(reply.receipt, event.receipt)
  }
  const saved = await call('control', 'log')
  const commits = saved.filter((e) => e.op === 'complete' && e.result.result === 'accepted')
  assert.equal(commits.length, 1)
  assert.equal(commits[0].role, 'moth')
  const final = await call('control', 'status')
  assert.deepEqual(final.receipt, {
    job: 'dispatch-59',
    by: 'moth',
    consumed_version: 2,
    at_ms: 1797336063000,
  })
  assert.equal(final.holder, null)
  assert.equal((await call('moth', 'complete', 'cobalt', 2)).result, 'already-completed')
  console.log(events.length, 'recorded calls replayed. One committed receipt, confirmed after response loss.')

  reset()
  await advance('bound', 10)
  assert.equal((await call('kite', 'claim', 'ember', 0)).result, 'unverified')
  const contenders = ['ash', 'kite', 'moth']
  const race = await Promise.all(contenders.map((id) => call(id, 'claim', 'cobalt', 0)))
  assert.deepEqual(race.map((r) => r.result).sort(), ['accepted', 'stale', 'stale'])
  const winner = contenders[race.findIndex((r) => r.result === 'accepted')]
  await advance('crash', 20)
  await assert.rejects(call(winner, 'complete', 'cobalt', 1), (e) => e.code === 73)
  assert.equal((await call('control', 'status')).state, 'leased')
  assert.equal((await call('control', 'log')).filter((e) => e.op === 'complete').length, 0)
  await advance('recovery', 40)
  assert.equal((await call('control', 'status')).state, 'open')
  await advance('outage', 41)
  assert.equal(await call(winner, 'renew', 'cobalt', 1), 'unavailable')
  await advance('recovery', 120)
  assert.equal((await call('control', 'status')).state, 'expired')
  assert.equal((await call(winner, 'claim', 'cobalt', 1)).result, 'expired')
  await advance('recovery', 180)
  assert.equal(await call('control', 'binding'), null)
  await assert.rejects(advance('recovery', 10), /Time reversal/)
  console.log('Three-process race, crash rollback, lease release, hard deadline and binding expiry passed.')
} finally {
  rmSync(scratch, { recursive: true })
}
