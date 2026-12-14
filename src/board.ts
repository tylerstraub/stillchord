// The registry and time provider are trusted inputs. Persist the whole board
// in one transaction. A replica may display history, never authorize work.
import {
  status,
  transition,
  type Assignment,
  type Binding,
  type Offer,
  type Operation,
} from './assignment.js'

export interface Task extends Assignment {
  needs: string[]
  receipt?: { by: string; epoch: number; version: number; result: string }
}
export interface Board {
  authority: string
  epoch: number
  last: number
  active: boolean
  tasks: Task[]
}
export interface Request {
  authority: string
  epoch: number
  task: string
  version: number
  op: Operation
  result?: string
}

function identity(b: Binding) {
  const ids = [b.assembly, b.publisher, b.service, b.network, b.tenant]
  if (
    !ids.every((v) => typeof v === 'string' && /^[a-zA-Z0-9._:-]{1,128}$/.test(v)) ||
    b.issued_ms >= b.expires_ms
  )
    throw Error('Invalid binding')
  return JSON.stringify([...ids, b.issued_ms, b.expires_ms])
}

export function board(authority: string, tasks: Task[]): Board {
  const seen = new Set<string>()
  for (const task of tasks) {
    if (!task.id || seen.has(task.id) || task.needs.some((n) => !seen.has(n)))
      throw Error('Tasks must be unique and topologically ordered')
    if (
      task.version !== 0 ||
      task.receipt ||
      task.holder ||
      task.until !== undefined ||
      task.completedAt !== undefined
    )
      throw Error('Expected fresh task')
    if (identity(task.binding) !== identity(tasks[0]!.binding)) throw Error('Mixed bindings')
    status(task, 0)
    seen.add(task.id)
  }
  if (!authority || !tasks.length) throw Error('Empty board')
  return { authority, epoch: 1, last: 0, active: true, tasks: structuredClone(tasks) }
}

export function advance(b: Board, now: number) {
  if (!Number.isSafeInteger(now) || now < b.last) throw Error('Clock regression')
  b.last = now
}

// A topology change freezes work. A separate verified binding is required
// even if the same publisher returns. Completed facts belong to their epoch.
export function rebind(b: Board, now: number, next?: Binding) {
  advance(b, now)
  if (next && b.active) throw Error('Suspend first')
  if (next) identity(next)
  if (
    next &&
    (!Number.isSafeInteger(next.issued_ms) ||
      !Number.isSafeInteger(next.expires_ms) ||
      next.issued_ms > now ||
      next.expires_ms <= now ||
      next.issued_ms < 0 ||
      b.tasks.some(
        (t) =>
          t.binding.network !== next.network ||
          t.binding.tenant !== next.tenant ||
          t.binding.service !== next.service,
      ))
  )
    throw Error('Incompatible binding')
  b.epoch++
  b.active = !!next
  for (const t of b.tasks) {
    if (t.receipt || status(t, now) === 'expired') continue
    if (next) t.binding = { ...next }
    delete t.holder
    delete t.until
    t.version++
  }
}

export function taskState(b: Board, t: Task) {
  const current = status(t, b.last)
  if (current === 'completed' || current === 'expired') return current
  if (!b.active) return 'suspended'
  if (t.needs.some((id) => !b.tasks.find((item) => item.id === id)?.receipt)) return 'blocked'
  return current
}

export function operate(
  b: Board,
  now: number,
  actor: string,
  req: Request,
  offer: Offer | undefined,
  verify: (id: string, result: string) => boolean,
) {
  advance(b, now)
  if (req.authority !== b.authority || req.epoch !== b.epoch) return 'wrong-epoch'
  const job = b.tasks.find((t) => t.id === req.task)
  if (!job) return 'unknown'
  const current = taskState(b, job)
  if (current === 'blocked' || current === 'suspended') return current
  if (current === 'expired') return 'expired'
  if (current === 'completed') return 'already-completed'
  const draft = structuredClone(job)
  const outcome = transition(draft, now, actor, req.op, req.version, offer)
  if (outcome !== 'accepted') return outcome
  if (req.op === 'complete') {
    if (typeof req.result !== 'string' || !verify(job.id, req.result)) return 'bad-proof'
    draft.receipt = { by: actor, epoch: b.epoch, version: req.version, result: req.result }
  }
  Object.assign(job, draft)
  return 'accepted'
}
