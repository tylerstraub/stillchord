import assert from 'node:assert/strict'
// Replay only synthetic public notices. Never submit a transaction or call a model.
import { readFileSync } from 'node:fs'
import { MemoryMarket, ReadOnlyNoticeClient, agent } from '../../build/src/index.js'

const fixture = JSON.parse(readFileSync(new URL('./last-light.json', import.meta.url)))
const scope = { network: 'fixture', tenant: 'last-light', assembly: 'terminal-59' }
const start = Date.parse('2026-12-15T12:00:00Z')
let now = start
const market = new MemoryMarket(scope, 'old-desk')
let override
const source = { current: async (s) => override ?? market.source.current(s) }
const roles = ['hauler', 'buyer']
const readers = roles.map(() => new ReadOnlyNoticeClient(source, () => now))
async function publish(publisher, revision, { minutes, ...content }) {
  await market.writer.publish(publisher, {
    protocol: 'stillchord/0.1-draft',
    kind: 'market.notice',
    language: 'en',
    ...scope,
    publisher,
    revision,
    issued_ms: now,
    expires_ms: now + minutes * 60000,
    ...content,
  })
}
const observations = {}
async function observe(phase) {
  const outputs = await Promise.all(readers.map((r) => agent(r, scope)))
  observations[phase] = outputs.map((o) => o ?? null)
  console.log(JSON.stringify({ phase, now, agents: observations[phase] }))
}
await publish('old-desk', 1, fixture.opening)
const delayed = await market.source.current(scope)
await observe('arrival')
await observe('repeat')
now += 60000
market.transfer('new-desk')
await observe('handover')
if (fixture.reopening) {
  await publish('new-desk', 3, fixture.reopening)
  await observe('reopening')
  now += 10000
  override = delayed
  await observe('delayed')
  override = undefined
  now = start + 60000 + fixture.reopening.minutes * 60000
  await observe('expiry')
}
now = start + 17 * 60000
await publish('new-desk', 4, fixture.return)
await observe('return')

// Independent scenario truth. Never infer correct decisions from what the SDK returned.
const freight = 'freight.inquiries'
const orders = 'market.buy_orders'
const available = {
  arrival: ['old-desk', 1, [orders, freight], true],
  repeat: ['old-desk', 1, [orders, freight], false],
  handover: null,
  reopening: ['new-desk', 3, [freight], true],
  delayed: null,
  expiry: null,
  return: ['new-desk', 4, [orders], true],
}
const receipts = JSON.parse(readFileSync(new URL('./decisions.json', import.meta.url)))
assert.deepEqual(Object.keys(observations), Object.keys(available))
assert.deepEqual(Object.keys(receipts), ['arrival', 'reopening', 'delayed', 'return'])
let checks = 0,
  decisions = 0
for (const [phase, expected] of Object.entries(available)) {
  roles.forEach((role, i) => {
    const row = observations[phase][i]
    const label = phase + ' ' + role
    assert.deepEqual(row && [row.publisher, row.revision, row.services, row.alert], expected, label)
    checks++
    if (!receipts[phase]) return
    const { action, publisher, service } = receipts[phase][i]
    const goal = role === 'hauler' ? freight : orders
    const target = expected?.[2].includes(goal) ? ['inquire', expected[0], goal] : ['wait', null, null]
    assert.deepEqual([action, publisher, service], target, label)
    decisions++
  })
}
console.error(
  'Replay passed:',
  checks,
  'reader observations and',
  decisions,
  'recorded choices. No model calls.',
)
