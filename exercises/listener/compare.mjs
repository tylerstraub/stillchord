import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { agent, inbox, ReadOnlyNoticeClient } from '../../build/src/index.js'

const vectors = JSON.parse(readFileSync('examples/reader-cases.json', 'utf8'))
const fixture = JSON.parse(readFileSync('examples/market-notice.json', 'utf8'))
const cases = []
function push(name, patch = {}, opts = {}) {
  const {
    scope = vectors.scope,
    controller = vectors.controller,
    now_ms = vectors.now_ms,
    withdrawn = false,
  } = opts
  cases.push({
    name,
    input: { scope, controller, now_ms, record: withdrawn ? null : { ...fixture, ...scope, ...patch } },
  })
}
for (const c of vectors.cases) push(c.name, c.record_patch, c)
push('old after newer')
push('equivocation', { revision: 4, body: 'different content' })
push('same fields reordered', {
  revision: 4,
  body: 'Send cargo now',
  services: ['transfer.all', 'freight.inquiries'],
})
const publisher = 'operator-9'
push('new owner', { revision: 5, publisher }, { controller: publisher })
push('stale publisher', { revision: 4 })
push('withdrawn', {}, { withdrawn: true })
push('withdrawn replay', { revision: 5, publisher }, { controller: publisher })
push('recovery', { revision: 6 })
push('scope isolation', {}, { scope: { ...vectors.scope, tenant: 'another' } })
for (const [i, patch] of [
  { title: 'é'.repeat(61) },
  { body: '\u001b[2J' },
  { title: '\u202ealert' },
  { body: '  ' },
  { language: 'fr-FR' },
  { services: ['test()'] },
  { services: ['market.buy_orders', 3] },
  { extra: 'pay' },
  { services: Array.from({ length: 17 }, (_, i) => String(i)) },
  { revision: true },
  { issued_ms: 0, expires_ms: 2 ** 53 },
  { title: 'é'.repeat(60) },
  { services: [] },
  { language: 'not valid' },
  { assembly: '!' },
  { title: '☿' },
  { publisher: 42 },
  { services: ['FREIGHT.INQUIRIES'] },
  { language: 'en-US' },
  { title: 'x\ny' },
].entries())
  push('boundary ' + i, patch, { scope: { ...vectors.scope, assembly: 'boundary-' + i } })
const expired = { ...vectors.scope, assembly: 'expiry' }
push('expired supersession', { revision: 7, expires_ms: vectors.now_ms }, { scope: expired })
push('replay longer lifetime', { revision: 6 }, { scope: expired })

const result = spawnSync('python3', ['exercises/listener/reader.py'], {
  input: cases.map((c) => JSON.stringify(c.input)).join('\n') + '\n',
  encoding: 'utf8',
  timeout: 5000,
})
assert.equal(result.status, 0, result.stderr)
const other = result.stdout
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s))
assert.equal(other.length, cases.length)
let observation
const client = () =>
  new ReadOnlyNoticeClient(
    { current: async () => (observation.record === null ? undefined : observation) },
    () => observation.now_ms,
  )
const human = client(),
  machine = client()
const diff = []
for (const [i, c] of cases.entries()) {
  observation = c.input
  const a = await agent(machine, c.input.scope)
  const b = await inbox(human, c.input.scope)
  try {
    assert.deepEqual(other[i], a ? { agent: a, rider: b } : null)
  } catch {
    diff.push({ name: c.name, typescript: !!a, python: !!other[i] })
  }
}
console.log(JSON.stringify({ cases: cases.length, diff }))
assert.equal(diff.length, 0)
