import { readFileSync } from 'node:fs'
import { ReadOnlyNoticeClient } from '../../build/src/clients.js'
import { board, operate, taskState, rebind, advance } from '../../build/src/board.js'
import { accord, ledger, phase } from '../../build/src/accord.js'
import { tx, people, settlementAsset } from './mail.mjs'

const record = {
  ...JSON.parse(readFileSync(new URL('../../examples/market-notice.json', import.meta.url))),
  issued_ms: 0,
  expires_ms: 86400000,
  publisher: 'desk',
}
const binding = { ...record, service: 'freight.inquiries' }
const expected = { assay: '100', route: 'delta' }
function initial() {
  const jobs = Object.keys(expected).map((id) => ({
    id,
    needs: id === 'route' ? ['assay'] : [],
    version: 0,
    deadline: 600000,
    lease_ms: 30000,
    binding,
  }))
  return { ledger: ledger(settlementAsset), work: board('market', jobs), openedAt: 0, seen: {} }
}
const order = 'haul'
export async function freight(role, op, args) {
  const snapshot = tx((s) => {
    s.relay ??= initial()
    return { clock: s.clock, epoch: s.relay.work.epoch, active: s.relay.work.active }
  })
  const client = new ReadOnlyNoticeClient(
    { current: async () => (snapshot.active ? { controller: 'desk', record } : undefined) },
    () => snapshot.clock,
  )
  const current = await client.read(record)
  const offer = current?.services.includes('freight.inquiries') ? current.notice : undefined
  return tx((s) => {
    const { work, ledger: l, seen } = s.relay
    const now = s.clock
    if (now !== snapshot.clock || snapshot.epoch !== work.epoch) return 'retry'
    advance(work, now)
    if (role === 'control') {
      if (op === 'detach') rebind(work, now)
      else if (op === 'restore') rebind(work, now, binding)
      else throw Error('Invalid control')
      return work.epoch
    }
    if (!people.includes(role)) throw Error('Unknown role')
    if (s.cut.includes(role)) return 'offline'
    if (op === 'discover') {
      if (!offer) return 'unavailable'
      seen[role] = work.epoch
      return {
        assembly: offer.assembly,
        operator: offer.publisher,
        services: current.services,
        body: offer.body,
        epoch: work.epoch,
      }
    }
    const job = l.orders[0]
    const recovery =
      job && phase(job, now) === 'recoverable'
        ? {
            command: 'close',
            caller: 'any participant',
            refundTo: job.issuer,
            settlementAsset: job.settlementAsset,
            amount: job.held,
          }
        : undefined
    if (op === 'status')
      return {
        now,
        epoch: work.epoch,
        service: !!offer,
        order: job,
        recovery,
        phase: job && phase(job, now),
        settlementAsset: l.settlementAsset,
        balances: l.balances,
        stored: l.stored,
        tasks: work.tasks.map((t) => ({
          id: t.id,
          version: t.version,
          state: taskState(work, t),
          receipt: t.receipt,
          brief:
            t.id === 'assay'
              ? 'Total 38 + 63 minus one reject, digits'
              : 'Least cost open route. delta 2 open, phi 1 closed, chi 4 open.',
        })),
      }
    const [first, second, third, fourth] = args
    if (['claim', 'complete', 'renew'].includes(op))
      return operate(
        work,
        now,
        role,
        { authority: 'market', task: first, epoch: +second, version: +third, op, result: fourth },
        offer,
        (id, value) => expected[id] === value,
      )
    if (['open', 'accept', 'counter', 'revise'].includes(op)) {
      if (!offer || seen[role] !== work.epoch) return 'discover-first'
      if (['counter', 'accept'].includes(op) && s.relay.openedAt !== work.epoch) return 'reconfirm'
    }
    if (op === 'deposit' && job && phase(job, now) === 'active' && role === job.worker) {
      if (+first !== job.version) return 'stale'
      if (!work.tasks.every((t) => t.receipt)) return 'missing-manifest'
    }
    const action =
      op === 'open'
        ? { op, worker: first, fee: +second, settlementAsset: third }
        : op === 'deposit'
          ? {
              op,
              version: +first,
              proof: {
                id: second,
                order,
                worker: role,
                item: third,
                quantity: +fourth,
                destination: args[4],
              },
            }
          : { op, version: +first, fee: +second }
    const result = accord(l, now, role, order, action)
    if (['opened', 'revised'].includes(result)) s.relay.openedAt = work.epoch
    if (process.env.RELAY_TEST_CRASH === 'before-commit') process.exit(73)
    return result
  })
}
