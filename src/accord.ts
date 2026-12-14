// One simulated warehouse and ledger per deployment. Every call runs inside
// the coordinator transaction. The caller must supply trusted principals and time.
export const minute = 60_000
export const acceptance = 10 * minute
export const delivery = 180 * minute
export type Party = 'desk' | 'iris' | 'reed'
type Courier = Exclude<Party, 'desk'>
type State = 'open' | 'active' | 'paid' | 'cancelled' | 'expired' | 'refunded'
export interface Order {
  readonly settlementAsset: string
  id: string
  issuer: 'desk'
  worker: Courier
  item: 'alloy'
  quantity: 100
  destination: 'terminal-59'
  version: number
  fee: number
  counter?: number
  held: number
  state: State
  due: number
  receipt?: string
}
export interface Deposit {
  id: string
  order: string
  worker: Courier
  item: string
  quantity: number
  destination: string
}
export interface Ledger {
  readonly settlementAsset: string
  last: number
  balances: Record<Party, number>
  until: Record<Party, number>
  cargo: Record<Courier, number>
  stored: number
  orders: Order[]
  receipts: Deposit[]
}
// Each simulated ledger has one denomination. No conversion or native currency.
export function ledger(settlementAsset: string): Ledger {
  if (!token(settlementAsset)) throw Error('Invalid settlement asset')
  return {
    settlementAsset,
    last: 0,
    balances: { desk: 60, iris: 0, reed: 0 },
    until: { desk: acceptance, iris: acceptance, reed: acceptance },
    cargo: { iris: 200, reed: 200 },
    stored: 0,
    orders: [],
    receipts: [],
  }
}
type Action =
  | { op: 'open'; settlementAsset: string; worker: Courier; fee: number }
  | { op: 'counter' | 'revise'; version: number; fee: number }
  | { op: 'accept' | 'cancel'; version: number }
  | { op: 'close' }
  | { op: 'deposit'; version: number; proof: Deposit }
const token = (s: string) => typeof s === 'string' && /^[a-z0-9-]{1,48}$/.test(s)
const price = (fee: number) => Number.isSafeInteger(fee) && fee > 0

export function phase(o: Order, now: number) {
  if (now >= o.due && (o.state === 'open' || o.state === 'active')) return 'recoverable'
  return o.state
}
export function accord(s: Ledger, now: number, actor: Party, id: string, a: Action) {
  if (!Number.isSafeInteger(now) || now < s.last || now > Number.MAX_SAFE_INTEGER - delivery)
    throw Error('Invalid clock')
  s.last = now
  if (!token(id) || !Object.hasOwn(s.balances, actor)) return 'invalid'
  const o = s.orders.find((entry) => entry.id === id)
  if (a.op === 'open') {
    if (o) return 'exists'
    if (a.settlementAsset !== s.settlementAsset) return 'wrong-asset'
    if (actor !== 'desk' || !['iris', 'reed'].includes(a.worker) || now >= s.until.desk) return 'unauthorized'
    if (!price(a.fee) || s.balances.desk < a.fee) return 'unfunded'
    s.balances.desk -= a.fee
    s.orders.push({
      id,
      issuer: 'desk',
      settlementAsset: s.settlementAsset,
      worker: a.worker,
      version: 1,
      fee: a.fee,
      held: a.fee,
      item: 'alloy',
      quantity: 100,
      destination: 'terminal-59',
      state: 'open',
      due: now + acceptance,
    })
    return 'opened'
  }
  if (!o) return 'unknown'
  if (o.state !== 'open' && o.state !== 'active') return 'terminal'
  if (a.op === 'close') {
    if (now < o.due) return 'early'
    o.state = o.state === 'open' ? 'expired' : 'refunded'
    s.balances.desk += o.held
    o.held = 0
    return o.state
  }
  if (now >= o.due) return 'overdue'
  if (a.version !== o.version) return 'stale'
  if (a.op === 'deposit') {
    if (o.state !== 'active' || actor !== o.worker) return 'unauthorized'
    const p = a.proof
    if (
      !token(p.id) ||
      p.order !== id ||
      p.worker !== actor ||
      p.item !== o.item ||
      p.destination !== o.destination ||
      p.quantity !== o.quantity
    )
      return 'mismatch'
    if (s.receipts.some((r) => r.id === p.id)) return 'spent'
    if (s.cargo[actor] < o.quantity) return 'empty'
    // This fixture actually moves inventory. Never take a caller's report
    // of a past delivery as evidence of a new deposit.
    s.receipts.push({
      id: p.id,
      order: id,
      worker: actor,
      item: o.item,
      quantity: o.quantity,
      destination: o.destination,
    })
    s.cargo[actor] -= o.quantity
    s.stored += o.quantity
    s.balances[actor] += o.held
    o.held = 0
    o.receipt = p.id
    o.state = 'paid'
    return 'paid'
  }
  if (o.state !== 'open') return 'committed'
  if (a.op === 'cancel') {
    if (actor !== 'desk') return 'unauthorized'
    o.state = 'cancelled'
    s.balances.desk += o.held
    o.held = 0
    return 'cancelled'
  }
  if (now >= s.until[actor]) return 'unauthorized'
  if (a.op === 'counter') {
    if (actor !== o.worker || !price(a.fee)) return 'invalid'
    o.counter = a.fee
    o.version++
    return 'countered'
  }
  if (a.op === 'revise') {
    if (actor !== 'desk') return 'unauthorized'
    if (!price(a.fee) || s.balances.desk + o.held < a.fee) return 'unfunded'
    s.balances.desk += o.held - a.fee
    o.held = o.fee = a.fee
    delete o.counter
    o.version++
    return 'revised'
  }
  if (a.op !== 'accept' || actor !== o.worker || o.counter !== undefined) return 'unauthorized'
  o.state = 'active'
  o.due = now + delivery
  return 'accepted'
}
