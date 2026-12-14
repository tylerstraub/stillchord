import { test } from 'node:test'
import assert from 'node:assert/strict'
import { board, operate, rebind, taskState } from '../src/board.js'

const pin = {
  assembly: 'market',
  network: 'lab',
  tenant: 'a',
  publisher: 'operator',
  service: 'freight.inquiries',
  issued_ms: 0,
  expires_ms: 100,
}
const task = { binding: pin, id: 'a', needs: [], version: 0, lease_ms: 10, deadline: 80 }
const offer = { ...pin, services: [pin.service] }
const req = { authority: 'tribe', epoch: 1, version: 0, task: 'a', op: 'claim' as const }

test('one service binding and ordered dependencies per board', () => {
  for (const binding of [
    { ...pin, tenant: 'elsewhere' },
    { ...pin, publisher: 'other' },
  ])
    assert.throws(() => board('tribe', [task, { ...task, id: 'b', binding }]))
  assert.throws(() => board('tribe', [{ ...task, needs: ['a'] }]))
  assert.throws(() => board('tribe', [task, task]))
})
test('unavailable or superseded authority and bad evidence cannot unlock dispatch', () => {
  const b = board('tribe', [task, { ...task, id: 'b', needs: ['a'] }])
  assert.equal(
    operate(b, 1, 'w', { ...req, task: 'b' }, offer, () => true),
    'blocked',
  )
  for (const fresh of [undefined, { ...offer, publisher: 'other' }])
    assert.equal(
      operate(b, 1, 'w', req, fresh, () => true),
      'unverified',
    )
  assert.equal(
    operate(b, 1, 'w', req, offer, () => true),
    'accepted',
  )
  const proof = { ...req, version: 1, op: 'complete' as const, result: 'wrong' }
  assert.equal(
    operate(b, 2, 'w', proof, offer, () => false),
    'bad-proof',
  )
  assert.equal(b.tasks[0]!.version, 1)
  assert.equal(taskState(b, b.tasks[1]!), 'blocked')
  assert.equal(
    operate(b, 11, 'x', proof, offer, () => true),
    'not-holder',
  )
  assert.equal(
    operate(b, 11, 'x', { ...req, version: 1 }, offer, () => true),
    'accepted',
  )
  assert.equal(
    operate(b, 11, 'w', proof, offer, () => true),
    'stale',
  )
  assert.equal(
    operate(b, 11, 'x', { ...proof, version: 2, result: 'valid' }, offer, () => true),
    'accepted',
  )
  assert.equal(taskState(b, b.tasks[1]!), 'open')
})
test('authority discontinuity cannot renew a lease, roll back time or revive expired work', () => {
  const b = board('tribe', [task])
  operate(b, 1, 'w', req, offer, () => true)
  assert.throws(() => rebind(b, 1, pin))
  rebind(b, 2)
  assert.throws(() => rebind(b, 1, pin))
  assert.throws(() => rebind(b, 2, { ...pin, tenant: 'b' }))
  assert.throws(() => rebind(b, 2, { ...pin, publisher: '' }))
  rebind(b, 3, pin)
  assert.equal(
    operate(b, 4, 'w', { ...req, op: 'renew', version: 1 }, offer, () => true),
    'wrong-epoch',
  )
  assert.equal(
    operate(b, 4, 'w', { ...req, epoch: 3, op: 'renew', version: 3 }, offer, () => true),
    'not-holder',
  )
  rebind(b, 5)
  rebind(b, 80, pin)
  assert.equal(taskState(b, b.tasks[0]!), 'expired')
})
