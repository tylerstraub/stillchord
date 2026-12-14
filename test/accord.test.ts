import { test } from 'node:test'
import assert from 'node:assert/strict'
import { acceptance, delivery, ledger, accord, phase, type Ledger, type Order } from '../src/accord.js'

const open = { op: 'open', settlementAsset: 'test-unit', worker: 'iris', fee: 15 } as const
const accept = { op: 'accept', version: 1 } as const
const proof = {
  id: 'd',
  order: 'a',
  worker: 'iris',
  item: 'alloy',
  quantity: 100,
  destination: 'terminal-59',
} as const
const deposit = { op: 'deposit', version: 1, proof } as const
const close = { op: 'close' } as const
function balanced(s: Ledger) {
  assert.equal(s.balances.desk + s.balances.iris + s.balances.reed + s.orders.reduce((n, o) => n + o.held, 0), 60)
  assert.equal(s.cargo.iris + s.cargo.reed + s.stored, 400)
  assert.equal(s.stored, s.receipts.length * 100)
  assert.equal(new Set(s.receipts.map((p) => p.id)).size, s.receipts.length)
  assert.equal(s.receipts.length, s.orders.filter((o) => o.state === 'paid').length)
  for (const o of s.orders) assert.equal(o.held, ['open', 'active'].includes(o.state) ? o.fee : 0)
  for (const n of [...Object.values(s.balances), ...Object.values(s.cargo)]) assert(n >= 0)
}
test('counter freezes acceptance, repricing requires funding and fresh assent without deadline extension', () => {
  const s = ledger('test-unit')
  assert.equal(accord(s, 0, 'desk', 'a', open), 'opened')
  assert.equal(accord(s, 1, 'reed', 'a', accept), 'unauthorized')
  assert.equal(accord(s, 2, 'iris', 'a', { op: 'counter', version: 1, fee: 19 }), 'countered')
  assert.equal(accord(s, 3, 'iris', 'a', accept), 'stale')
  assert.equal(accord(s, 4, 'iris', 'a', { ...accept, version: 2 }), 'unauthorized')
  assert.equal(accord(s, 5, 'desk', 'a', { op: 'revise', version: 2, fee: 61 }), 'unfunded')
  assert.equal(accord(s, 6, 'desk', 'a', { op: 'revise', version: 2, fee: 17 }), 'revised')
  assert.equal(s.orders[0]!.due, acceptance)
  assert.equal(accord(s, 7, 'iris', 'a', { ...accept, version: 3 }), 'accepted')
  assert.equal(accord(s, 8, 'desk', 'a', { op: 'cancel', version: 3 }), 'committed')
  assert.equal(accord(s, acceptance, 'iris', 'a', { ...deposit, version: 3 }), 'paid')
  assert.equal(s.balances.iris, 17)
  balanced(s)
})
test('strict acceptance and delivery cutoffs, lost delegations and permissionless recovery', () => {
  for (const active of [true, false]) {
    const s = ledger('test-unit')
    accord(s, 0, 'desk', 'a', open)
    s.until.iris = 2
    if (active) assert.equal(accord(s, 1, 'iris', 'a', accept), 'accepted')
    else assert.equal(accord(s, 2, 'iris', 'a', accept), 'unauthorized')
    const due = active ? delivery + 1 : acceptance
    assert.equal(accord(s, due - 1, 'reed', 'a', close), 'early')
    assert.equal(phase(s.orders[0]!, due), 'recoverable')
    assert.equal(accord(s, due, 'iris', 'a', active ? deposit : accept), 'overdue')
    assert.equal(accord(s, due + 300000, 'reed', 'a', close), active ? 'refunded' : 'expired')
    assert.equal(accord(s, s.last, 'desk', 'a', close), 'terminal')
    assert.throws(() => accord(s, 0, 'desk', 'a', open))
    balanced(s)
  }
})
test('atomic receipt binds all fields, cannot be spent twice even on a new job', () => {
  const s = ledger('test-unit')
  for (const id of ['a', 'b', 'c']) {
    accord(s, 0, 'desk', id, open)
    accord(s, 0, 'iris', id, accept)
  }
  for (const change of [
    { id: '' },
    { order: 'b' },
    { worker: 'reed' as const },
    { quantity: 99 },
    { item: 'gas' },
    { destination: 'elsewhere' },
  ]) {
    assert.equal(accord(s, 1, 'iris', 'a', { ...deposit, proof: { ...proof, ...change } }), 'mismatch')
    assert.equal(s.stored, 0)
  }
  assert.equal(accord(s, 2, 'reed', 'a', deposit), 'unauthorized')
  assert.equal(accord(s, 2, 'iris', 'a', deposit), 'paid')
  assert.equal(accord(s, 2, 'iris', 'a', deposit), 'terminal')
  assert.equal(accord(s, 2, 'iris', 'b', { ...deposit, proof: { ...proof, order: 'b' } }), 'spent')
  for (const order of ['b', 'c'])
    assert.equal(
      accord(s, delivery - 1, 'iris', order, { ...deposit, proof: { ...proof, order, id: order } }),
      order === 'b' ? 'paid' : 'empty',
    )
  balanced(s)
})
test('seeded schedules conserve inventory, escrow, and terminal records', () => {
  let seed = 59
  const draw = (n: number) => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) >>> 8) % n
  const tally = new Set<string>()
  for (let trial = 0; trial < 200; trial++) {
    const s = ledger('test-unit')
    const terminal = new Map<string, Order>()
    for (let step = 0; step < 100; step++) {
      const id = 'o' + draw(4)
      const o = s.orders.find((o) => o.id === id)
      const version = (o?.version ?? 1) - Number(draw(5) === 0)
      const worker = draw(5) === 0 ? 'reed' : 'iris'
      const actions = [
        open,
        { op: 'cancel', version },
        { op: 'revise', version, fee: draw(65) },
        { op: 'counter', version, fee: draw(25) },
        { ...accept, version },
        { ...deposit, version, proof: { ...proof, id: 'd' + draw(3), order: id } },
        close,
      ] as const
      const a = actions[!o ? 0 : o.state === 'active' ? 5 + draw(2) : draw(actions.length)]!
      const actor = ['open', 'cancel', 'revise'].includes(a.op) ? 'desk' : worker
      tally.add(accord(s, s.last + (draw(25) === 0 ? acceptance : draw(12000)), actor, id, a))
      balanced(s)
      for (const entry of s.orders) {
        if (terminal.has(entry.id)) assert.deepEqual(entry, terminal.get(entry.id))
        if (!entry.held) terminal.set(entry.id, structuredClone(entry))
      }
    }
    for (const o of s.orders) tally.add(accord(s, s.last + delivery, 'reed', o.id, close))
    balanced(s)
    assert(s.orders.every((o) => !o.held))
  }
  for (const result of ['paid', 'cancelled', 'countered', 'revised', 'stale', 'expired', 'refunded'])
    assert(tally.has(result), result)
})

test('the ledger rejects a different settlement asset before reserving funds', () => {
  assert.throws(() => ledger(''))
  for (const settlementAsset of ['fixture-a', 'fixture-b']) {
    const s = ledger(settlementAsset)
    assert.equal(accord(s, 0, 'desk', 'a', open), 'wrong-asset')
    assert.equal(s.balances.desk, 60)
    assert.equal(s.orders.length, 0)
    assert.equal(accord(s, 0, 'desk', 'a', { ...open, settlementAsset }), 'opened')
    assert.equal(accord(s, 1, 'iris', 'a', accept), 'accepted')
    assert.equal(accord(s, 2, 'iris', 'a', deposit), 'paid')
    assert.equal(s.orders[0]!.settlementAsset, settlementAsset)
    assert.equal(s.balances.iris, 15)
    balanced(s)
  }
})
