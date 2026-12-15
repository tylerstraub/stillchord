import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import {
  choose,
  root,
  registry,
  lock,
  hash,
  write,
  read,
  random,
  journal,
  fail,
  forget,
} from './store.mjs'
import { pair as handshake, connect } from './network.mjs'
import { query, expire } from './query.mjs'
import { validate } from './args.mjs'
import { publish } from './actions.mjs'
import { subscribe as stream } from './events.mjs'
import { serve, invoke } from './ipc.mjs'
import { select } from './radio.mjs'
export { Radio, RadioError, select } from './radio.mjs'

import schema from '../stillchord_contract/commands.json' with { type: 'json' }

export function list(args = {}, home) {
  const pairings = registry(root(home)).map(({ path, ...entry }) => entry)
  return query(
    { id: 'local', pairings, cursors: {} },
    'list',
    validate('list', args),
  )
}
export async function pair(code, { home } = {}) {
  const [origin, id, proof, ...extra] = code.trim().split('|')
  if (
    extra.length ||
    !/^wss?:\/\/[^/@?#]+$/.test(origin) ||
    !/^([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/i.test(id) ||
    !/^[-a-f0-9]{72}$/i.test(proof)
  )
    fail('invalid_arguments', 'Check the connection code')
  const path = root(join(root(home), hash(origin + '|' + id)))
  const release = lock(path)
  const pending = join(path, 'pending.json')
  try {
    const config = { origin, id, token: random() }
    let confirmed
    if (existsSync(pending)) {
      const prior = read(pending)
      if (
        prior.id === id &&
        prior.origin === origin &&
        prior.proof_hash === hash(proof)
      ) {
        config.token = prior.token
        try {
          confirmed = await handshake(config)
        } catch {}
      }
    }
    if (!confirmed) {
      write(pending, { ...config, proof_hash: hash(proof) })
      confirmed = await handshake({ ...config, proof })
    }
    write(join(path, 'paired.json'), { ...config, name: confirmed.name })
    forget(pending)
    return {
      v: 1,
      ok: true,
      op: 'pair',
      data: { id, name: confirmed.name, gateway: origin },
    }
  } finally {
    release()
  }
}

/** Open a single authoritative writer. No local listener unless serveLocal is set. */
export async function open({
  as,
  home,
  serveLocal = false,
  offline = false,
} = {}) {
  const { path, id } = select(as, home)
  const release = lock(path)
  let store,
    network,
    stop,
    closed = false,
    unhealthy = false
  const bus = new EventEmitter()
  const active = new Set()
  bus.setMaxListeners(150)
  try {
    const config = read(join(path, 'paired.json'))
    store = journal(path, config)
    const s = store.state()
    let cachedName = config.name
    function commit(fn) {
      if (unhealthy) fail('storage', 'Radio storage unavailable')
      try {
        store.commit(fn)
        if (s.name !== cachedName && s.gateway.state === 'connected') {
          write(join(path, 'paired.json'), { ...config, name: s.name })
          cachedName = s.name
        }
      } catch (e) {
        unhealthy = true
        throw Object.assign(e, { code: 'storage' })
      }
    }
    const ctx = {
      config,
      state: store.state,
      commit,
      emit: (event) => bus.emit('event', event),
    }
    commit(() => {
      s.running = !offline
      expire(s)
      for (const r of Object.values(s.receipts))
        if (r.status === 'pending') {
          r.status = 'unknown'
          for (const item of r.items || [])
            if (item.status === 'pending') item.status = 'unknown'
        }
    })
    if (!offline) network = connect(ctx)
    function check() {
      if (closed || unhealthy) fail('unavailable', 'Radio unavailable')
    }
    async function execute(op, args, context) {
      check()
      validate(op, args)
      if (['as', 'json', 'offline'].some((k) => Object.hasOwn(args, k)))
        fail(
          'invalid_arguments',
          'Select identity and mode before requesting an operation',
        )
      const { kind, options: allowed } = schema.commands[op]
      if (offline && !allowed.includes('offline'))
        fail('offline', 'Offline mode supports archive reads only')
      const options = {
        caller: 'owner',
        offline,
        request_id: context?.request_id,
      }
      const before = s.messages.length
      expire(s)
      if (before !== s.messages.length) commit(() => {})
      if (kind === 'publish') {
        const operation_id = await publish(ctx, network, op, args)
        const result = query(s, 'receipt', { operation_id }, options)
        commit(() => {})
        const status = s.receipts[operation_id].status
        if (status !== 'accepted') {
          result.ok = false
          result.error = {
            code: status,
            message: 'Check this operation ID before further action.',
            retryable: false,
          }
        }
        return result
      }
      if (op === 'roster' && !args.cursor) {
        const c = choose(Object.values(s.channels), args.channel)
        if (c.state !== 'ready')
          fail('unavailable', 'Roster unavailable until synchronized')
        const profile = c.profile
        const members = await network.roster(c.id)
        if (s.channels[c.id]?.profile !== profile || c.state !== 'ready')
          fail('unavailable', 'Membership changed')
        for (const m of c.members)
          m.status = members.find((x) => x.id === m.id)?.status ?? null
      }
      if (!['query', 'checkpoint'].includes(kind))
        fail('invalid_arguments', 'Unknown radio operation')
      const result = query(s, op, args, options)
      // Read-only health checks must not force an fsync of MLS state.
      if (op === 'ack' || result.page?.next || result.data?.ack_page)
        commit(() => {})
      return result
    }
    const radio = {
      id,
      async request(op, args = {}, context = {}) {
        if (active.size >= 64) fail('busy', 'Radio busy')
        const task = execute(op, args, context)
        active.add(task)
        try {
          return await task
        } finally {
          active.delete(task)
        }
      },
      subscribe(args, deliver) {
        check()
        if (offline) fail('offline', 'Start the radio to subscribe')
        const before = s.messages.length
        expire(s)
        if (before !== s.messages.length) commit(() => {})
        return stream(s, bus, validate('events', args), deliver)
      },
      async close() {
        if (closed) return
        closed = true
        try {
          bus.emit('event', { type: 'closed' })
          bus.removeAllListeners()
          stop?.()
          await network?.close()
          await Promise.allSettled([...active])
        } finally {
          store.close()
          release()
        }
      },
    }
    if (serveLocal) stop = await serve(path, radio)
    return radio
  } catch (e) {
    await network?.close()
    store?.close()
    release()
    throw e
  }
}

/** Connect to an already running owner, or explicitly read its stopped archive. */
export async function request(op, options = {}, onEvent, signal) {
  validate(op, options)
  const { as, json, offline, ...args } = options
  if (op === 'list') return list(args)
  if (offline) {
    const radio = await open({ as, offline: true })
    try {
      return await radio.request(op, args)
    } finally {
      await radio.close()
    }
  }
  return invoke(select(as), op, args, onEvent, signal)
}
