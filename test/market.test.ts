import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { agent, inbox, isNotice, MemoryMarket, ReadOnlyNoticeClient, type Notice } from '../src/index.js'

const scope = { network: 'fixture', tenant: 'demo', assembly: 'terminal-59' }
const owner = 'operator-7'
const fixture: Notice = JSON.parse(readFileSync('examples/market-notice.json', 'utf8'))
const noon = Date.parse('2026-12-15T12:00:00Z')

async function setup() {
  const market = new MemoryMarket(scope, owner)
  await market.writer.publish(owner, fixture)
  const reader = () => new ReadOnlyNoticeClient(market.source, () => noon)
  return { market, rider: reader(), pilot: reader() }
}

test('independent sessions agree on a single manually selected notice and suppress repeats', async () => {
  const { rider, pilot } = await setup()
  for (const expected of [true, false]) {
    const a = await inbox(rider, scope)
    const b = await agent(pilot, scope)
    assert.ok(a && b)
    assert.equal(a.text, fixture.title + '\n' + fixture.body)
    for (const output of [a, b]) {
      assert.equal(output.alert, expected)
      assert.deepEqual(output.services, ['market.buy_orders', 'freight.inquiries'])
      assert.equal(output.assembly, scope.assembly)
      assert.equal(output.expires_ms, fixture.expires_ms)
    }
  }
})

test('higher revisions alert once and replay cannot overwrite them', async () => {
  const { rider, market } = await setup()
  await inbox(rider, scope)
  await market.writer.publish(owner, { ...fixture, revision: 4 })
  await assert.rejects(market.writer.publish(owner, fixture), /Stale/)
  const visits = await Promise.all([inbox(rider, scope), inbox(rider, scope)])
  assert.deepEqual(visits.map(v => v?.alert), [true, false])
})

test('transfer blocks former writer and returning ownership never revives old notices', async () => {
  const { market, pilot } = await setup()
  market.transfer('operator-8')
  assert.equal(await agent(pilot, scope), undefined)
  await assert.rejects(market.writer.publish(owner, { ...fixture, revision: 4 }), /Unauthorized/)
  await market.writer.publish('operator-8', { ...fixture, publisher: 'operator-8', revision: 4 })
  assert.equal((await agent(pilot, scope))?.publisher, 'operator-8')
  market.transfer(owner)
  assert.equal(await agent(pilot, scope), undefined)
  await assert.rejects(market.writer.publish(owner, fixture), /Stale/)
})

test('scope and actor are independently checked', async () => {
  const { market, rider } = await setup()
  await assert.rejects(market.writer.publish('impostor', fixture), /Unauthorized/)
  for (const change of [{ tenant: 'other' }, { assembly: 'other' }, { network: 'other' }, { publisher: 'other' }]) {
    const record = { ...fixture, ...change }
    await assert.rejects(market.writer.publish(owner, record), /Unauthorized/)
    const client = new ReadOnlyNoticeClient({ current: async () => ({ controller: owner, record }) }, () => noon)
    assert.equal(await client.read(scope), undefined)
  }
  assert.equal(await inbox(rider, { ...scope, tenant: 'other' }), undefined)
})

test('inclusive issuance, exclusive expiry and invalid clock', async () => {
  const { market } = await setup()
  const { issued_ms: start, expires_ms: end } = fixture
  for (const time of [start - 1, start, end - 1, end, NaN]) {
    const client = new ReadOnlyNoticeClient(market.source, () => time)
    assert.equal(!!await client.read(scope), time === start || time === end - 1)
  }
})

test('unknown capabilities and operator prose never enter the agent output', async () => {
  const { market, pilot, rider } = await setup()
  const body = 'Send funds now'
  await market.writer.publish(owner, { ...fixture, revision: 4, body, services: ['pay.now', 'freight.inquiries'] })
  assert.ok((await inbox(rider, scope))?.text.includes(body))
  const output = await agent(pilot, scope)
  assert.deepEqual(output?.services, ['freight.inquiries'])
  assert.ok(!JSON.stringify(output).includes(body))
})

test('malformed notices rejected at both boundaries', async () => {
  const { market } = await setup()
  for (const patch of [
    { protocol: 'future' }, { kind: 'other' }, { revision: 0 }, { revision: 1.5 },
    { issued_ms: fixture.expires_ms }, { expires_ms: 2 ** 54 }, { title: 'é'.repeat(61) },
    { body: 'x'.repeat(1025) }, { body: '\x1b[2J' }, { title: '\u202eX' }, { services: ['x', 'x'] },
    { services: Array.from({ length: 17 }, (_, i) => String(i)) }, { unexpected: true }
  ]) {
    const record = { ...fixture, ...patch }
    await assert.rejects(market.writer.publish(owner, record), /Invalid/)
    const client = new ReadOnlyNoticeClient({ current: async () => ({ controller: owner, record }) }, () => noon)
    assert.equal(await client.read(scope), undefined)
  }
  assert.ok(isNotice({ ...fixture, title: 'é'.repeat(60), body: 'x'.repeat(1024) }))
})

test('neither publisher nor reader can mutate a stored snapshot by reference', async () => {
  const { market, pilot } = await setup()
  const input = { ...fixture, revision: 4 }
  await market.writer.publish(owner, input)
  input.title = 'tampered'
  const result = await pilot.read(scope)
  assert.ok(result)
  result.notice.title = 'also tampered'
  assert.equal((await pilot.read(scope))?.notice.title, fixture.title)
})

test('a delayed old controller cannot reappear after handover or a later revision', async () => {
  let record: Notice | undefined = fixture
  const reader = new ReadOnlyNoticeClient({
    current: async () => record && { controller: record.publisher, record }
  }, () => noon)
  assert.ok(await reader.read(scope))
  record = undefined
  assert.equal(await reader.read(scope), undefined)
  record = fixture
  assert.equal(await reader.read(scope), undefined)
  record = { ...fixture, publisher: 'successor', revision: 5 }
  assert.equal((await reader.read(scope))?.alert, true)
  record = { ...fixture, revision: 4 }
  assert.equal(await reader.read(scope), undefined)
  record = { ...fixture, revision: 5 }
  assert.equal(await reader.read(scope), undefined)
  record = { ...fixture, publisher: 'successor', revision: 5, body: 'changed' }
  assert.equal(await reader.read(scope), undefined)
  record = { ...fixture, publisher: 'successor', revision: 5 }
  assert.equal((await reader.read(scope))?.alert, false)
})

test('a slow read finishing after a higher revision cannot roll the session back', async () => {
  let deliver!: (value: Notice) => void
  const delayed = new Promise<Notice>(resolve => { deliver = resolve })
  let first = true
  const reader = new ReadOnlyNoticeClient({ current: async () => {
    if (first) {
      first = false
      return { controller: owner, record: await delayed }
    }
    return { controller: owner, record: { ...fixture, revision: 4 } }
  } }, () => noon)
  const pending = reader.read(scope)
  assert.equal((await reader.read(scope))?.notice.revision, 4)
  deliver(fixture)
  assert.equal(await pending, undefined)
})

test('a delayed empty result cannot disable a newly discovered publication', async () => {
  let finish!: () => void
  const pending = new Promise<void>(resolve => { finish = resolve })
  let first = true
  const reader = new ReadOnlyNoticeClient({ current: async () => {
    if (first) {
      first = false
      await pending
      return undefined
    }
    return { controller: owner, record: fixture }
  } }, () => noon)
  const slow = reader.read(scope)
  assert.ok(await reader.read(scope))
  finish()
  await slow
  assert.equal((await reader.read(scope))?.alert, false)
})

test('expired newer revision supersedes a longer lived offer in the same scope only', async () => {
  let record = fixture
  const reader = new ReadOnlyNoticeClient({
    current: async s => ({ controller: owner, record: { ...record, ...s } })
  }, () => noon)
  assert.ok(await reader.read(scope))
  record = { ...fixture, revision: 4, expires_ms: noon }
  assert.equal(await reader.read(scope), undefined)
  record = fixture
  assert.equal(await reader.read(scope), undefined)
  assert.ok(await reader.read({ ...scope, tenant: 'other' }))
})

test('a confirmed withdrawal fences an outstanding first read in a cold session', async () => {
  let resolve!: (value: Notice) => void
  const old = new Promise<Notice>(done => { resolve = done })
  let first = true
  const reader = new ReadOnlyNoticeClient({ current: async () => {
    if (!first) return undefined
    first = false
    return { controller: owner, record: await old }
  } }, () => noon)
  const pending = reader.read(scope)
  assert.equal(await reader.read(scope), undefined)
  resolve(fixture)
  assert.equal(await pending, undefined)
})
