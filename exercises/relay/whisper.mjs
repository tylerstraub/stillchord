import { trial } from './driver.mjs'
import { transact } from '../store.mjs'
import assert from 'node:assert/strict'

await trial(async (run, race, dir) => {
  await run('control', 'tick', 0, 'desk')
  for (const who of ['iris', 'reed']) assert.equal(await run(who, 'note', 'desk', 'quote', '16'), 'queued')
  assert.equal(await run('iris', 'note', 'desk', 'quote', '51'), 'id-in-use')
  assert.equal(await run('desk', 'inbox'), 'offline')
  await run('control', 'tick', 30000)
  const reads = await Promise.all([race('desk', 'inbox'), race('desk', 'inbox')])
  for (const who of ['iris', 'reed']) {
    assert.deepEqual(
      reads
        .flat()
        .filter((e) => e.from === who)
        .map((e) => e.status)
        .sort(),
      ['duplicate', 'received'],
    )
    await run('desk', 'ack', who, 'ok', 'quote')
  }
  await run('desk', 'note', 'iris', 'rate', '15', 'quote')
  assert.deepEqual(
    (await run('reed', 'inbox')).map((e) => e.kind),
    ['ack'],
  )
  assert.deepEqual(
    (await run('iris', 'inbox')).map((e) => e.kind),
    ['ack', 'note'],
  )
  await run('iris', 'note', 'desk', 'answer', '15', 'rate')
  transact(dir, 'mail', null, (s) => s.queue.unshift({ ...s.queue[0], wire: 'broken' }))
  assert.deepEqual(
    (await run('desk', 'inbox')).map((e) => e.status),
    ['invalid', 'duplicate', 'duplicate', 'received'],
  )
  await run('control', 'tick', 90000)
  assert.deepEqual(
    (await run('iris', 'inbox')).map((e) => e.status),
    ['inactive', 'inactive'],
  )
})
console.log('Whisper passed offline negotiation, concurrent reads, damaged packet and expiry')
