import test from 'node:test'
import assert from 'node:assert/strict'
import { status, transition, type Assignment } from '../src/assignment.js'

const binding = {
  network: 'local',
  tenant: 's',
  assembly: 'cobalt',
  publisher: 'desk-83',
  service: 'freight.inquiries',
  issued_ms: 10,
  expires_ms: 200,
}
const offer = { ...binding, services: [binding.service], expires_ms: 300 }
const job = (): Assignment => ({ id: 'dispatch', version: 0, deadline: 120, lease_ms: 30, binding })

test('neither a title nor a self-issued service suffices for a claim', () => {
  const j = job()
  for (const change of [
    { network: 'other' },
    { tenant: 'other' },
    { assembly: 'ember' },
    { publisher: 'other' },
    { services: [] },
    { expires_ms: 10 },
  ]) {
    assert.equal(transition(j, 10, 'a', 'claim', 0, { ...offer, ...change }), 'unverified')
    assert.deepEqual(j, job())
  }
  assert.equal(transition(j, 10, 'a', 'claim', 0), 'unverified')
  assert.equal(transition(j, 9, 'a', 'claim', 0, offer), 'pending')
})

test('an idle lease expires exactly at its boundary and a successor fences retries', () => {
  const j = job()
  assert.equal(transition(j, 10, 'a', 'claim', 0, offer), 'accepted')
  assert.equal(status(j, 39), 'leased')
  assert.equal(transition(j, 39, 'b', 'claim', 1, offer), 'busy')
  assert.equal(transition(j, 39, 'b', 'complete', 1, offer), 'not-holder')
  assert.equal(status(j, 40), 'open')
  assert.equal(transition(j, 40, 'a', 'renew', 1, offer), 'not-holder')
  assert.equal(transition(j, 40, 'a', 'complete', 1, offer), 'not-holder')
  assert.equal(transition(j, 40, 'b', 'claim', 1, offer), 'accepted')
  assert.equal(transition(j, 40, 'a', 'complete', 1, offer), 'stale')
  assert.equal(transition(j, 40, 'b', 'complete', 2, offer), 'accepted')
  const final = structuredClone(j)
  for (const op of ['renew', 'claim', 'complete'] as const)
    assert.equal(transition(j, 200, 'a', op, 3, offer), 'already-completed')
  assert.deepEqual(j, final)
})

test('heartbeats never outlive the job and a lost heartbeat cannot be applied twice', () => {
  const j = job()
  assert.equal(transition(j, 70, 'a', 'claim', 0, offer), 'accepted')
  assert.equal(transition(j, 70, 'a', 'renew', 1, offer), 'unchanged')
  assert.equal(transition(j, 99, 'a', 'renew', 1, offer), 'accepted')
  assert.equal(transition(j, 100, 'a', 'renew', 1, offer), 'stale')
  assert.equal(j.until, 120)
  for (const op of ['claim', 'renew', 'complete'] as const)
    assert.equal(transition(j, 120, 'a', op, 2, offer), 'expired')
  assert.equal(status(j, 1000), 'expired')
})

test('check binding and notice at every mutation and cap the granted term', () => {
  const j = { ...job(), binding: { ...binding, expires_ms: 32 } }
  assert.equal(transition(j, 10, 'a', 'claim', 0, { ...offer, expires_ms: 25 }), 'accepted')
  assert.equal(j.until, 25)
  assert.equal(transition(j, 20, 'a', 'complete', 1, { ...offer, publisher: 'other' }), 'unverified')
  assert.equal(transition(j, 20, 'a', 'renew', 1, offer), 'accepted')
  assert.equal(j.until, 32)
  assert.equal(status(j, 32), 'expired')
  assert.throws(() => status(j, NaN))
})
