// Local reference semantics for one non-financial job. The caller owns
// authentication, a monotonic clock and the transaction around read/modify/write.
import { scopeKey, type Assembly } from './notice.js'

export interface Binding extends Assembly {
  publisher: string
  service: string
  issued_ms: number
  expires_ms: number
}
export interface Assignment {
  id: string
  version: number
  deadline: number
  lease_ms: number
  binding: Binding
  holder?: string
  until?: number
  completedAt?: number
}
export type Offer = Assembly & { publisher: string; services: string[]; expires_ms: number }
export type Operation = 'claim' | 'renew' | 'complete'
const valid = (n: number) => Number.isSafeInteger(n) && n >= 0

export function status(job: Assignment, now: number) {
  if (
    !valid(now) ||
    !valid(job.deadline) ||
    !valid(job.binding.expires_ms) ||
    !valid(job.binding.issued_ms) ||
    !valid(job.lease_ms) ||
    !job.lease_ms ||
    !valid(job.version)
  )
    throw Error('Invalid assignment clock or terms')
  if (job.completedAt !== undefined) return 'completed'
  if (now >= Math.min(job.deadline, job.binding.expires_ms)) return 'expired'
  if (now < job.binding.issued_ms) return 'pending'
  return job.holder && job.until !== undefined && now < job.until ? 'leased' : 'open'
}

// A successful transition must be persisted before returning its receipt.
// Each mutation consumes its expected version. A lost response can be resolved
// by rereading the job. No external work is performed here.
export function transition(
  job: Assignment,
  now: number,
  actor: string,
  op: Operation,
  expected: number,
  offer?: Offer,
) {
  const state = status(job, now)
  if (!actor || !['claim', 'renew', 'complete'].includes(op)) return 'invalid'
  if (state === 'completed') return 'already-completed'
  if (state === 'expired' || state === 'pending') return state
  if (expected !== job.version || !valid(expected + 1)) return 'stale'
  const pin = job.binding
  if (
    !offer ||
    scopeKey(pin) !== scopeKey(offer) ||
    pin.publisher !== offer.publisher ||
    !offer.services.includes(pin.service) ||
    !valid(offer.expires_ms) ||
    now >= offer.expires_ms
  )
    return 'unverified'
  if (op === 'claim') {
    if (state !== 'open') return 'busy'
  } else if (state !== 'leased' || actor !== job.holder) return 'not-holder'
  if (op === 'complete') {
    job.completedAt = now
  } else {
    const end = Math.min(job.deadline, pin.expires_ms, offer.expires_ms, now + job.lease_ms)
    if (op === 'renew' && end <= job.until!) return 'unchanged'
    job.holder = actor
    job.until = end
  }
  job.version++
  return 'accepted'
}
