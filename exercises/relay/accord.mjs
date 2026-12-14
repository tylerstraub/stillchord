import { trial } from './driver.mjs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

const pay = ['iris', 'deposit', 1, 'lot', 'alloy', 100, 'terminal-59']
async function ready(run) {
  for (const actor of ['iris', 'desk']) await run(actor, 'discover')
  assert.equal(await run('desk', 'open', 'iris', 15, 'test-unit'), 'opened')
  for (const [id, result] of [
    ['assay', '100'],
    ['route', 'delta'],
  ]) {
    assert.equal(await run('reed', 'claim', id, 1, 0), 'accepted')
    assert.equal(await run('reed', 'complete', id, 1, 1, result), 'accepted')
  }
}
await trial(async (run, race, LAB) => {
  await ready(run)
  const compete = (...args) => Promise.all([race(...args), race(...args), race(...args)])
  assert.deepEqual((await compete('iris', 'accept', 1)).sort(), ['accepted', 'committed', 'committed'])
  assert.throws(
    () =>
      execFileSync(process.execPath, ['--no-warnings', 'exercises/relay/field.mjs', ...pay], {
        env: { LAB, RELAY_TEST_CRASH: 'before-commit' },
      }),
    (e) => e.status === 73,
  )
  const prior = await run('desk', 'status')
  assert.equal(prior.order.held, 15)
  assert.equal(prior.stored, 0)
  await run('control', 'detach')
  await run('control', 'tick', 600000, 'desk')
  assert.deepEqual((await compete(...pay)).sort(), ['paid', 'terminal', 'terminal'])
  const result = await run('reed', 'status')
  assert.equal(result.stored, 100)
  assert.equal(result.balances.iris, 15)
  assert.equal(result.order.held, 0)
})
await trial(async (run, race) => {
  await ready(run)
  await run('control', 'detach')
  await run('control', 'restore')
  assert.equal(await run('iris', 'accept', 1), 'discover-first')
  await run('iris', 'discover')
  assert.equal(await run('iris', 'accept', 1), 'reconfirm')
  await run('desk', 'discover')
  assert.equal(await run('desk', 'revise', 1, 15), 'revised')
  assert.equal(await run('iris', 'accept', 1), 'stale')
  assert.equal(await run('iris', 'accept', 2), 'accepted')
  await run('control', 'tick', 10800000, 'desk')
  const outcomes = await Promise.all([
    race('reed', 'close'),
    race('reed', 'close'),
    race('iris', 'deposit', 2, ...pay.slice(3)),
  ])
  assert.equal(outcomes.filter((r) => r === 'refunded').length, 1)
  assert(outcomes.every((r) => ['overdue', 'terminal', 'refunded'].includes(r)))
  const result = await run('reed', 'status')
  assert.equal(result.stored, 0)
  assert.equal(result.balances.desk, 60)
})
console.log('Accord passed concurrent acceptance, crash rollback, payment, rebind and refund races')
