import { exportJWK, importJWK } from 'jose'
import { readFileSync, writeFileSync } from 'node:fs'
import { identity, seal, inspect, admit } from '../../build/src/whisper.js'
import { transact } from '../store.mjs'

const dir = process.env.LAB
export const settlementAsset = 'test-unit'
export const people = ['desk', 'iris', 'reed']
const path = (id) => dir + '/' + id + '.json'
const initial = () => ({
  network: 'fixture',
  tenant: 'demo',
  last: 0,
  members: { desk: 1, iris: 1, reed: 1 },
  seen: {},
  queue: [],
  cut: [],
  clock: 0,
})
export const tx = (fn) => transact(dir, 'mail', initial, fn)
export async function setup() {
  tx((s) => {
    if (s.ready) throw Error('Already initialized')
    s.ready = true
  })
  for (const id of people) {
    const { signing, box } = await identity(id, 1, true)
    const write = async (name, a, b) =>
      writeFileSync(path(name), JSON.stringify([await exportJWK(a), await exportJWK(b)]), {
        mode: 0o600,
        flag: 'wx',
      })
    await write(id, signing.privateKey, box.privateKey)
    await write(id + '-public', signing.publicKey, box.publicKey)
  }
}
async function load(id, own = false) {
  if (!people.includes(id)) throw Error('Unknown participant')
  const [a, b] = JSON.parse(readFileSync(path(id + (own ? '' : '-public'))))
  const field = own ? 'privateKey' : 'publicKey'
  return {
    id,
    generation: 1,
    signing: { [field]: await importJWK(a, 'Ed25519') },
    box: { [field]: await importJWK(b, 'ECDH-ES') },
  }
}
export function tick(now, cut) {
  return tx((s) => {
    if (!Number.isSafeInteger(now) || now < s.clock) throw Error('Bad time')
    s.clock = now
    s.cut = cut
    return 'ok'
  })
}
export async function mail(role, op, args) {
  const snapshot = tx((s) => s)
  if (snapshot.cut.includes(role)) return 'offline'
  const me = await load(role, true)
  if (op === 'inbox') {
    const result = []
    for (const entry of snapshot.queue.filter((e) => e.to === role)) {
      const { from, wire, thread } = entry
      let m
      try {
        m = await inspect(wire, await load(from), me)
      } catch {
        result.push({ status: 'invalid' })
        continue
      }
      const status = tx((s) => (s.cut.includes(role) ? 'offline' : admit(s, s.clock, m, thread)))
      // A previously delivered packet stays readable until expiry. Match
      // the original ciphertext before showing it as history.
      if (['received', 'duplicate'].includes(status))
        result.push({
          status,
          from,
          id: m.id,
          kind: m.kind,
          parent: m.parent,
          ...(m.kind === 'quote'
            ? {
                quote: {
                  settlementAsset: m.settlementAsset,
                  fee: Number(m.body),
                  item: 'alloy',
                  quantity: 100,
                  destination: 'terminal-59',
                },
              }
            : { body: m.body }),
        })
      else result.push({ status })
    }
    return result
  }
  const [to, id, body, parent] = args
  if (op === 'quote' && (args.length !== 3 || to !== 'desk' || !/^[1-9][0-9]{0,5}$/.test(body)))
    return 'expected: quote desk ID INTEGER_FEE'
  if (!['note', 'ack', 'quote'].includes(op) || (role === 'desk') === (to === 'desk'))
    throw Error('Use a desk thread')
  const thread = role === 'desk' ? to : role
  const issued = snapshot.clock
  const wire = await seal(
    {
      network: 'fixture',
      tenant: 'demo',
      thread,
      id,
      issued,
      expires: issued + 60000,
      kind: op,
      settlementAsset: op === 'quote' ? settlementAsset : undefined,
      body: op === 'ack' ? '' : body,
      parent: op === 'ack' ? body : parent,
    },
    me,
    await load(to),
  )
  return tx((s) => {
    if (s.cut.includes(role)) return 'offline'
    if (s.queue.some((e) => e.from === role && e.to === to && e.id === id)) return 'id-in-use'
    s.queue.push({ from: role, to, thread, id, wire })
    return 'queued'
  })
}
