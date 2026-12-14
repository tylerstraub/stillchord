import assert from 'node:assert/strict'
import { trial } from './driver.mjs'

// Synthetic reconstruction of the consequential choices. No private transcripts.
await trial(async (run) => {
  for (const who of ['reed', 'iris', 'desk']) assert.equal((await run(who, 'discover')).operator, 'desk')
  await run('iris', 'note', 'desk', 'bid', 'ambiguous range')
  await run('iris', 'note', 'desk', 'bid2', '18')
  assert.equal(await run('reed', 'claim', 'assay', 1, 0), 'accepted')
  await run('control', 'tick', 12000, 'reed')
  assert.equal(await run('reed', 'complete', 'assay', 1, 1, 100), 'offline')
  assert.deepEqual(
    (await run('desk', 'inbox')).map((m) => m.kind),
    ['note', 'note'],
  )
  assert.equal((await run('desk', 'status')).order, undefined)
  assert.equal(await run('desk', 'open', 'iris', 15, 'test-unit'), 'opened')
  await run('control', 'tick', 31000, 'reed')
  assert.equal(await run('iris', 'counter', 1, 17), 'countered')
  assert.equal(await run('desk', 'revise', 2, 17), 'revised')
  assert.equal(await run('desk', 'claim', 'assay', 1, 1), 'accepted')
  assert.equal(await run('desk', 'complete', 'assay', 1, 2, 100), 'accepted')
  assert.equal(await run('iris', 'accept', 3), 'accepted')
  const lot = ['iris-haul-1', 'alloy', 100, 'terminal-59']
  assert.equal(await run('iris', 'deposit', 4, ...lot), 'stale')
  assert.equal(await run('iris', 'deposit', 3, ...lot), 'missing-manifest')
  await run('control', 'tick', 33000)
  assert.equal(await run('reed', 'complete', 'assay', 1, 1, 100), 'already-completed')
  assert.equal(await run('reed', 'claim', 'route', 1, 0), 'accepted')
  assert.equal(await run('reed', 'complete', 'route', 1, 1, 'delta'), 'accepted')
  assert.equal(await run('iris', 'deposit', 3, ...lot), 'paid')
  const result = await run('desk', 'status')
  assert.equal(result.order.receipt, lot[0])
  assert.deepEqual(result.balances, { desk: 43, iris: 17, reed: 0 })
  assert.equal(result.stored, 100)
  assert.deepEqual(
    result.tasks.map((t) => t.receipt.by),
    ['desk', 'reed'],
  )
})

await trial(async (run) => {
  for (const who of ['reed', 'iris', 'desk']) await run(who, 'discover')
  assert.match(await run('reed', 'quote', 'desk', 'freight', '15-18'), /expected/)
  assert.equal(await run('reed', 'quote', 'desk', 'freight', 15), 'queued')
  const [msg] = await run('desk', 'inbox')
  assert.deepEqual(msg.quote, {
    settlementAsset: 'test-unit',
    fee: 15,
    quantity: 100,
    item: 'alloy',
    destination: 'terminal-59',
  })
  assert.equal((await run('desk', 'assess')).status, 'unknown command')
  assert.equal(await run('desk', 'ack', 'reed', 'desk-ack', msg.id), 'queued')
  assert.equal((await run('desk', 'status')).order, undefined)
  assert.equal(await run('desk', 'open', 'reed', msg.quote.fee), 'wrong-asset')
  assert.equal(await run('desk', 'open', 'reed', msg.quote.fee, 'other'), 'wrong-asset')
  assert.equal(await run('desk', 'open', 'reed', msg.quote.fee, msg.quote.settlementAsset), 'opened')
  for (const [id, result] of [
    ['assay', '100'],
    ['route', 'delta'],
  ]) {
    assert.equal(await run('iris', 'claim', id, 1, 0), 'accepted')
    assert.equal(await run('iris', 'complete', id, 1, 1, result), 'accepted')
  }
  assert.equal((await run('reed', 'inbox'))[0].kind, 'ack')
  assert.equal(await run('reed', 'accept', 1), 'accepted')
  await run('control', 'tick', 10800000, 'desk')
  assert.equal(await run('reed', 'deposit', 1, 'lot', 'alloy', 100, 'terminal-59'), 'overdue')
  const stalled = await run('iris', 'status')
  assert.equal(stalled.phase, 'recoverable')
  assert.equal(stalled.order.settlementAsset, msg.quote.settlementAsset)
  assert.equal(stalled.order.held, 15)
  assert.equal(await run('iris', 'cancel', 1), 'overdue')
  assert.deepEqual(stalled.recovery, {
    command: 'close',
    caller: 'any participant',
    refundTo: 'desk',
    settlementAsset: 'test-unit',
    amount: 15,
  })
  assert.equal(await run('iris', stalled.recovery.command), 'refunded')
  const final = await run('iris', 'status')
  assert.deepEqual(final.balances, { desk: 60, iris: 0, reed: 0 })
  assert.equal(final.stored, 0)
  assert.equal(final.order.held, 0)
})
console.log('Voyage and Reprise passed payment and offline recovery paths')
