import { board, operate, taskState, rebind, advance } from '../../build/src/board.js'
import { transact } from '../store.mjs'
const [role, op, ...args] = process.argv.slice(2)
const roles = ['lumen', 'wake', 'tide']
if (![...roles, 'control'].includes(role)) throw Error('Unknown role')
const brief = {
  assay: 'Report usable alloy units as digits. Bins 17, 41 and 48. Six rejected.',
  route: 'Report least-cost valid route ID. alpha cost 2 closed, beta cost 9 open, gamma cost 6 open.',
  dispatch: 'Use the verified manifests. Send UNITS-ROUTE using the exact route ID.',
}
const answers = { assay: '100', route: 'gamma', dispatch: '100-gamma' }
const pin = (assembly, publisher) => ({
  assembly,
  publisher,
  tenant: 'simulation',
  network: 'local',
  service: 'freight.inquiries',
  issued_ms: 0,
  expires_ms: 240000,
})
// Independent registry fixture. The selected binding cannot attest to itself.
const registry = [pin('parent', 'initial'), pin('module', 'desk2')]
function initial() {
  const tasks = Object.keys(brief).map((id) => ({
    id,
    needs: id === 'dispatch' ? ['assay', 'route'] : [],
    deadline: 180000,
    lease_ms: 30000,
    version: 0,
    binding: pin('parent', 'initial'),
  }))
  return { b: board('relay', tasks), cut: [], log: [] }
}
function command(s) {
  const b = s.b
  if (role === 'control') {
    if (op === 'log') return s.log
    const [second, ...rest] = args
    advance(b, Number(second) * 1000)
    if (op === 'cut') s.cut = rest
    if (op === 'detach') rebind(b, b.last)
    if (op === 'attach') rebind(b, b.last, pin(rest[0], rest[1]))
    return 'ok'
  }
  if (s.cut.includes(role)) return { state: 'partitioned', available: false }
  const view = () => ({
    epoch: b.epoch,
    now_ms: b.last,
    active: b.active,
    tasks: b.tasks.map((t) => {
      const state = taskState(b, t)
      return {
        id: t.id,
        state,
        version: t.version,
        holder: state === 'leased' ? t.holder : null,
        until: state === 'leased' ? t.until : null,
        binding: b.active ? t.binding.assembly : null,
        needs: t.needs,
        receipt: t.receipt,
        brief: brief[t.id],
      }
    }),
  })
  if (op === 'board') return view()
  const [id, epoch, version, result] = args
  const task = b.tasks.find((t) => t.id === id)
  if (!task) return 'unknown task'
  const current = registry.find((record) => record.assembly === task.binding.assembly)
  const offer = current && { ...current, services: [current.service] }
  const outcome = operate(
    b,
    b.last,
    role,
    { authority: 'relay', task: id, epoch: +epoch, version: +version, op, result },
    offer,
    (key, value) => answers[key] === value,
  )
  return { outcome, ...view() }
}
const response = transact(process.env.LAB, 'blackout', initial, (s) => {
  const reply = command(s)
  if (op !== 'log')
    s.log.push({
      role,
      op,
      args,
      at: s.b.last,
      epoch: s.b.epoch,
      result: reply.outcome ?? reply.state ?? (op === 'board' ? 'view' : reply),
    })
  return reply
})
console.log(JSON.stringify(response))
