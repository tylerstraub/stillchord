import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seal, inspect, identity, admit, type Inbox } from '../src/whisper.js'
const [alice, bob, desk] = (await Promise.all(['alice', 'bob', 'desk'].map((id) => identity(id, 1)))) as [
  Awaited<ReturnType<typeof identity>>,
  Awaited<ReturnType<typeof identity>>,
  Awaited<ReturnType<typeof identity>>,
]
const m = {
  network: 'lab',
  tenant: 'one',
  thread: 'job',
  id: 'i',
  kind: 'note' as const,
  body: 'offer',
  issued: 1,
  expires: 50,
}
const inbox = (): Inbox => ({
  network: 'lab',
  tenant: 'one',
  members: { alice: 1, bob: 1, desk: 1 },
  last: 0,
  seen: {},
})
test('each sender can write only as itself and cannot decrypt the other thread', async () => {
  const db = inbox()
  for (const [sender, other] of [
    [alice, bob],
    [bob, alice],
  ] as const) {
    const wire = await seal(m, sender, desk)
    await assert.rejects(inspect(wire, other, desk))
    await assert.rejects(inspect(wire, sender, other))
    await assert.rejects(inspect(wire, { ...sender, id: other.id }, desk))
    await assert.rejects(inspect(wire.slice(0, 60) + '!' + wire.slice(61), sender, desk))
    const packet = await inspect(wire, sender, desk)
    assert.equal(admit(db, 2, packet, 'wrong'), 'untrusted')
    assert.equal(admit(db, 2, packet, 'job'), 'received')
    assert.equal(admit(JSON.parse(JSON.stringify(db)), 3, packet, 'job'), 'duplicate')
  }
})
test('offline expiry, directory rotation and revocation after verification', async () => {
  const wire = await seal(m, alice, desk)
  const packet = await inspect(wire, alice, desk)
  await assert.rejects(inspect(wire, await identity('alice', 2), desk))
  const db = inbox()
  assert.equal(admit(db, 0, packet, 'job'), 'inactive')
  assert.equal(admit({ ...db, network: 'other' }, 1, packet, 'job'), 'untrusted')
  assert.equal(admit({ ...db, tenant: 'two' }, 1, packet, 'job'), 'untrusted')
  for (const members of [
    { alice: 0, desk: 1 },
    { alice: 1, desk: 2 },
  ])
    assert.equal(admit({ ...db, members }, 1, packet, 'job'), 'untrusted')
  assert.equal(admit(db, 50, packet, 'job'), 'inactive')
  assert.throws(() => admit(db, 49, packet, 'job'))
  assert.deepEqual(db.seen, {})
})
test('acknowledgments require a prior reverse-direction message on that thread', async () => {
  const db = inbox()
  const ack = await inspect(
    await seal({ ...m, kind: 'ack', body: '', parent: 'i' }, desk, alice),
    desk,
    alice,
  )
  assert.equal(admit(db, 3, ack, 'job'), 'missing-parent')
  assert.equal(admit(db, 3, await inspect(await seal(m, alice, desk), alice, desk), 'job'), 'received')
  assert.equal(admit(db, 3, ack, 'job'), 'received')
  await assert.rejects(seal({ ...m, body: '🔥'.repeat(257) }, desk, alice))
})
test('same identifier with altered terms cannot become visible as delivered history', async () => {
  const db = inbox()
  for (const body of ['price 15', 'price 51']) {
    const packet = await inspect(await seal({ ...m, body }, alice, desk), alice, desk)
    assert.equal(admit(db, 2, packet, 'job'), body === 'price 15' ? 'received' : 'conflict')
  }
})

test('rotated recipient admits fresh mail and rejects an old packet at the new key', async () => {
  const next = await identity('desk', 2)
  const old = await seal(m, alice, desk)
  await assert.rejects(inspect(old, alice, next))
  const packet = await inspect(await seal(m, alice, next), alice, next)
  const state = inbox()
  state.members.desk = 2
  assert.equal(admit(state, 1, packet, 'job'), 'received')
  assert(Object.isFrozen(packet))
})

test('a structured quote requires an authenticated settlement asset', async () => {
  const quote = { ...m, kind: 'quote' as const, body: '15' }
  await assert.rejects(seal(quote, alice, desk))
  const wire = await seal({ ...quote, settlementAsset: 'fixture-a' }, alice, desk)
  assert.equal((await inspect(wire, alice, desk)).settlementAsset, 'fixture-a')
})
