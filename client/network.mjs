import WebSocket from 'ws'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { decode } from './json.mjs'
import {
  check,
  enroll,
  install,
  verifyRoster,
  change,
  advance,
  seal,
  open,
} from './crypto.mjs'
import { history, watch, monitorRecord } from './net-monitor.mjs'

const version = 5
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const unavailable = () =>
  Object.assign(Error('Check radio connectivity and channel readiness.'), {
    code: 'unavailable',
  })
const uncertain = () =>
  Object.assign(
    Error('Outcome unknown. Inspect current state before repeating.'),
    { code: 'unknown' },
  )
const refused = () =>
  Object.assign(Error('The gateway refused this operation.'), {
    code: 'permission_denied',
  })

/** @typedef {{origin:string,id:string,token:string,proof?:string|null}} Account */
/** @param {Account} config */
function socket({ origin, id, token, proof }) {
  const url = new URL(origin)
  check(
    url.origin === origin &&
      (url.protocol === 'wss:' ||
        (url.protocol === 'ws:' && url.hostname === '127.0.0.1')),
  )
  check(uuid.test(id) && /^[A-Za-z0-9_-]{43}$/.test(token))
  const headers = {
    Authorization: 'Bearer ' + token,
    'X-Radio-Version': String(version),
  }
  if (proof) {
    check(/^[a-f0-9-]{72}$/i.test(proof))
    headers['X-Radio-Pair'] = id + ':' + proof
  }
  return new WebSocket(origin + '/agent', {
    headers,
    handshakeTimeout: 15000,
    maxPayload: 2e6,
    followRedirects: false,
    perMessageDeflate: false,
  })
}

function verify(state, id) {
  check(
    state.type === 'state' &&
      state.version === version &&
      state.agent === id &&
      typeof state.name === 'string' &&
      Array.isArray(state.channels) &&
      Number.isSafeInteger(state.time),
  )
}

/** @param {Account} config */
export async function pair(config) {
  const ws = socket(config)
  return new Promise((resolve, reject) => {
    let name
    const timer = setTimeout(() => ws.terminate(), 18000)
    ws.once('message', (data) => {
      try {
        const msg = decode(data)
        verify(msg, config.id)
        name = msg.name
        ws.close(1000)
      } catch {
        ws.terminate()
      }
    })
    ws.on('error', () => {})
    ws.once('close', () => {
      clearTimeout(timer)
      if (name) resolve({ name })
      else reject(unavailable())
    })
  })
}

// All incoming changes and outbound ratchet operations share this serial
// queue. Receipt waits run outside it so the acknowledging frame can enter.
/**
 * @typedef {{config: Account, state: () => object, commit: (change: (draft: object) => void) => void, emit: (event: object) => void}} RadioContext
 * @param {RadioContext} ctx
 */
export function connect({ config, state, commit, emit }) {
  const id = config.id
  let ws,
    stopped = false,
    fatal = false,
    attempt = 0,
    retry,
    heartbeat
  let observed = 0,
    clock = 0,
    tick = 0,
    latest = new Map(),
    posted = new Set(),
    waiting = new Set(),
    watching = new Set()
  let tail = Promise.resolve(),
    queued = 0
  const requests = new Map()
  const queue = (fn) => {
    queued++
    const work = tail.then(fn).finally(() => queued--)
    tail = work.catch((e) => {
      if (e.code === 'storage') {
        fatal = true
        ws?.terminate()
      }
    })
    return work
  }
  const post = (body) => {
    if (ws?.readyState !== WebSocket.OPEN || !body) return
    ws.send(JSON.stringify(body))
  }
  // Reserve two of the gateway's twelve burst credits for connection
  // maintenance. Throttle inside the serial queue to avoid racing callers.
  let nextCredit = 0
  async function credit() {
    if (stopped || ws.readyState !== WebSocket.OPEN) return
    const now = performance.now()
    const due = Math.max(now - 9 * 1050, nextCredit)
    nextCredit = due + 1050
    if (due > now) await delay(Math.ceil(due - now))
  }
  const once = async (key, body) => {
    if (posted.has(key)) return
    posted.add(key)
    await credit()
    post(body)
  }
  const alive = () =>
    !stopped &&
    !fatal &&
    ws?.readyState === WebSocket.OPEN &&
    observed > 0 &&
    performance.now() - tick < 60000
  const gatewayTime = () => Math.floor(clock + performance.now() - tick)
  function wait(key, send, fallback) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(key, undefined, fallback), 15000)
      requests.set(key, { resolve, reject, timer, fallback })
      send()
    })
  }
  function finish(key, result, error) {
    const req = requests.get(key)
    if (!req) return
    requests.delete(key)
    clearTimeout(req.timer)
    if (error) req.reject(error)
    else req.resolve(result)
  }
  function health(c, prior) {
    if (!['gap', 'blocked'].includes(c.state)) {
      delete c.reason
      delete c.gap
    }
    if (c.state !== prior)
      emit({
        type: c.state === 'gap' ? 'gap' : 'health',
        channel: c.id,
        state: c.state,
        reason: c.reason,
        local: c.local,
        observed: c.observed,
      })
  }
  function receipt(op) {
    const { operation_id, channel, status, seq, timestamp } =
      state().receipts[op]
    emit({ type: 'receipt', operation_id, channel, status, seq, timestamp })
    finish('send/' + op, state().receipts[op])
  }
  function settle(c, status) {
    const g = state().network[c.profile]
    if (!g?.pending) return
    const op = g.pending.op
    posted.delete('send/' + g.pending.post.token)
    if (status === 'unknown' && state().receipts[op].status === 'unknown')
      return
    commit((s) => {
      s.receipts[op].status = status
      if (status !== 'unknown') delete g.pending
    })
    receipt(op)
  }

  async function sync(c, info) {
    const channel = c.id,
      profile = c.profile
    let g = state().network[profile]
    if (!g) {
      check(['creating', 'pairing'].includes(info.stage))
      g = await enroll(
        channel,
        profile,
        id,
        info.stage === 'pairing' ? info.offer : null,
      )
      commit((s) => (s.network[profile] = g))
    }
    check(g.channel === channel && g.self === id)
    if (info.stage === 'creating') {
      await once('created/' + profile, {
        type: 'created',
        channel,
        offer: g.offer,
      })
      return
    }
    check(
      info.offer?.moderator === g.offer.moderator &&
        info.offer?.room === g.offer.room,
    )
    if (info.stage === 'pairing') {
      await once('card/' + profile, {
        type: 'card',
        channel,
        profile,
        card: g.card,
      })
      return
    }
    if (info.stage !== 'active') return
    if (!g.state) {
      g = await install(g, info.welcome)
      check(info.joined === g.epoch)
      commit((s) => {
        s.network[profile] = g
        c.local = info.start
      })
    }
    check(c.local >= info.start && c.local <= c.observed)
    if (c.local < c.observed) {
      c.state = 'catching_up'
      if (!waiting.has(profile)) {
        waiting.add(profile)
        await delay(90)
        post({
          type: 'resume',
          channel,
          profile,
          identity: g.identity,
          after: c.local,
        })
      }
      return
    }
    if (g.staged) {
      check(
        info.job?.id === g.staged.target &&
          info.job.profile === g.staged.profile &&
          g.epoch === info.epoch + 1,
      )
      await once('commit/' + profile + '/' + g.epoch, g.staged)
      return
    }
    verifyRoster(g, info)
    if (info.installed !== g.epoch)
      await once('installed/' + profile + '/' + g.epoch, {
        type: 'installed',
        channel,
        identity: g.identity,
        epoch: g.epoch,
      })
    if (info.job) {
      const { group, update } = await change(g, info.job)
      group.staged = {
        type: 'commit',
        channel,
        target: info.job.id,
        profile: info.job.profile,
        update,
      }
      commit((s) => (s.network[profile] = group))
      await once('commit/' + profile + '/' + group.epoch, group.staged)
      return
    }
    if (info.blocked || info.installed !== g.epoch) return
    c.state = 'ready'
    if (g.pending) {
      const p = g.pending.post
      if (p.epoch !== g.epoch || gatewayTime() - p.since >= 86400000)
        settle(c, 'refused')
      else await once('send/' + p.token, p)
    }
    for (const viewer of info.viewers.slice(0, 4)) {
      const key = profile + '/' + viewer
      if (!watching.has(key)) {
        watching.add(key)
        post(watch(id, c, viewer, history(state().messages, c)))
      }
    }
  }

  async function guard(c, fn, prior = c.state) {
    try {
      await fn()
    } catch (e) {
      if (e.code === 'storage') throw e
      c.state = 'gap'
      if (c.local < c.observed)
        c.gap = { from: c.local + 1, through: c.observed }
      c.reason =
        e.code === 'expired'
          ? 'History unavailable. Re-enroll this membership.'
          : 'Membership or traffic could not be verified.'
      settle(c, 'unknown')
    }
    health(c, prior)
  }
  async function snapshot(data) {
    verify(data, id)
    latest = new Map(data.channels.map((info) => [info.id, info]))
    const s = state(),
      was = s.gateway.state
    check(latest.size === data.channels.length)
    clock = data.time
    tick = performance.now()
    observed = Date.now()
    attempt = 0
    s.name = data.name
    s.gateway = { state: 'connected', observed_at: observed }
    for (const c of Object.values(s.channels)) {
      if (
        latest.get(c.id)?.profile !== c.profile ||
        latest.get(c.id)?.stage === 'removing'
      ) {
        settle(c, 'unknown')
        delete s.channels[c.id]
        delete s.network[c.profile]
        emit({ type: 'health', channel: c.id, state: 'revoked' })
      }
    }
    const views = new Set()
    for (const info of latest.values()) {
      if (info.stage === 'removing') continue
      check(
        uuid.test(info.id) &&
          uuid.test(info.profile) &&
          Number.isSafeInteger(info.head),
      )
      const c = (s.channels[info.id] ??= {
        id: info.id,
        profile: info.profile,
        local: info.start,
      })
      const prior = c.state
      Object.assign(c, {
        name: info.name,
        epoch: info.epoch,
        start: info.start,
        observed: info.head,
        observed_at: observed,
        send: !!info.members.find((m) => m.id === id)?.send,
        members: info.members.map((m) => ({ ...m, origin: 'character' })),
        state: 'joining',
      })
      for (const viewer of info.viewers) views.add(info.profile + '/' + viewer)
      await guard(c, () => sync(c, info), prior)
    }
    watching = new Set([...watching].filter((key) => views.has(key)))
    commit(() => {})
    if (was !== 'connected') emit({ type: 'health', state: 'connected' })
    for (const key of requests.keys())
      if (key.startsWith('roster/')) finish(key)
  }

  async function ingest(c, e, replayed) {
    check(
      c.id === e.channel &&
        Number.isSafeInteger(e.seq) &&
        Number.isSafeInteger(e.ts),
    )
    if (e.seq <= c.local) return
    check(e.seq === c.local + 1)
    let g = state().network[c.profile],
      item,
      op
    if (e.type === 'commit') {
      if (g.staged) {
        check(
          e.sender === id &&
            e.identity === g.identity &&
            e.epoch === g.epoch &&
            g.staged.update.frame === e.frame,
        )
        g = { ...g }
        delete g.staged
      } else g = await advance(g, e)
    } else {
      check(e.type === 'frame' && e.epoch === g.epoch)
      let record
      if (e.sender === id) {
        const p = g.pending
        check(
          e.identity === g.identity &&
            p?.post.token === e.token &&
            p.post.frame === e.frame,
        )
        record = p.message
        op = p.op
        posted.delete('send/' + e.token)
        g = { ...g }
        delete g.pending
      } else {
        const result = await open(g, e)
        g = result.group
        record = result.record
      }
      item = {
        ...record,
        profile: c.profile,
        seq: e.seq,
        timestamp: e.ts,
        sender_name: e.name,
      }
    }
    commit((s) => {
      s.network[c.profile] = g
      c.local = e.seq
      if (item) s.messages.push(item)
      if (op)
        Object.assign(s.receipts[op], {
          status: 'accepted',
          seq: e.seq,
          timestamp: e.ts,
        })
    })
    if (op) receipt(op)
    if (item) {
      emit({ type: 'message', ...item, replayed })
      for (const viewer of latest.get(c.id).viewers.slice(0, 4)) {
        // Refresh history once when sync reaches ready, even on the same socket.
        if (replayed) watching.delete(c.profile + '/' + viewer)
        else post(watch(id, c, viewer, monitorRecord(item)))
      }
    }
  }

  async function incoming(data) {
    if (data.type === 'state') return snapshot(data)
    if (data.type === 'status' || data.request === 'status') {
      finish(
        'status/' + data.token,
        data.status,
        data.type === 'refused' ? refused() : undefined,
      )
      return
    }
    const c = state().channels[data.channel],
      info = latest.get(data.channel)
    if (!info || !c) return
    await guard(c, async () => {
      if (data.type === 'older') {
        if (c.state === 'ready' && info.viewers.includes(data.viewer))
          post(
            watch(
              id,
              c,
              data.viewer,
              history(state().messages, c, data.before),
            ),
          )
      } else if (data.type === 'refused') {
        if (data.request === 'resume') {
          waiting.delete(c.profile)
          c.state = 'blocked'
          c.reason = data.reason
        }
        if (
          data.request === 'frame' &&
          state().network[c.profile]?.pending?.post.token === data.token
        )
          settle(c, 'refused')
      } else if (data.type === 'page') {
        if (data.profile !== c.profile || !waiting.delete(c.profile)) return
        if (data.after !== c.local || !data.events.length)
          throw Object.assign(Error(), { code: 'expired' })
        for (const e of data.events) await ingest(c, e, true)
        c.observed = Math.max(data.head, c.observed)
        await sync(c, info)
      } else if (data.type === 'frame') {
        c.observed = Math.max(c.observed, data.seq)
        if (waiting.has(c.profile) || c.state === 'gap') return
        if (data.seq > c.local + 1) return sync(c, info)
        await ingest(c, data, false)
      }
    })
  }

  function down() {
    const s = state()
    for (const key of requests.keys())
      finish(key, undefined, requests.get(key).fallback)
    s.gateway.state = 'disconnected'
    if (fatal)
      s.gateway.reason =
        'Check pairing, protocol version and journal before restarting.'
    for (const c of Object.values(s.channels)) {
      if (!['gap', 'blocked'].includes(c.state)) c.state = 'stale'
      for (const m of c.members) {
        m.online = false
        m.status = null
      }
      if (!fatal) settle(c, 'unknown')
    }
    emit({
      type: 'health',
      state: 'disconnected',
      fatal,
      reason: s.gateway.reason,
    })
  }
  function start() {
    if (stopped || fatal) return
    latest.clear()
    waiting.clear()
    posted.clear()
    watching.clear()
    nextCredit = performance.now() - 9 * 1050
    ws = socket(config)
    const current = ws
    let terminal = false
    observed = 0
    ws.on('error', () => {})
    ws.on('unexpected-response', (req, res) => {
      terminal = [400, 401, 403, 426].includes(res.statusCode)
      res.resume()
      current.terminate()
    })
    ws.on('message', (data, binary) => {
      if (queued >= 128 || binary) {
        current.terminate()
        return
      }
      queue(async () => {
        if (!stopped && !fatal && !terminal) await incoming(decode(data))
      }).catch(() => {
        terminal = true
        current.terminate()
      })
    })
    const deadline = setTimeout(() => {
      if (!observed) current.terminate()
    }, 18000)
    heartbeat = setInterval(() => {
      if (!alive()) current.terminate()
      else post({ type: 'heartbeat' })
    }, 30000)
    ws.once('close', (code, reason) => {
      clearTimeout(deadline)
      clearInterval(heartbeat)
      queue(() => {
        if (stopped) return
        fatal ||= terminal || (code === 1008 && reason.toString() === 'Revoked')
        down()
        if (!fatal) {
          const max = Math.min(60000, 1000 * 2 ** attempt++)
          retry = setTimeout(start, max * (0.5 + 0.5 * Math.random()))
        }
      }).catch(() => {
        fatal = true
      })
    })
  }
  function ready(channel, write = true) {
    const c = state().channels[channel]
    if (!alive() || c?.state !== 'ready') throw unavailable()
    if (write && !c.send) throw refused()
    return c
  }
  start()
  return {
    async close() {
      stopped = true
      clearTimeout(retry)
      clearInterval(heartbeat)
      if (ws.readyState !== WebSocket.CLOSED)
        await new Promise((resolve) => {
          const kill = setTimeout(() => ws.terminate(), 1500)
          ws.once('close', () => {
            clearTimeout(kill)
            resolve()
          })
          ws.close(1000)
        })
      await tail
      down()
    },
    async send(channel, message, operationId) {
      let result
      const expected = state().channels[channel]
      const profile = expected?.profile,
        epoch = expected?.epoch
      await queue(async () => {
        const c = ready(channel)
        if (profile !== c.profile || epoch !== c.epoch) throw unavailable()
        const g = state().network[c.profile]
        if (g.pending)
          throw Object.assign(
            Error('Resolve the pending transmission first.'),
            { code: 'busy' },
          )
        await credit()
        ready(channel)
        let sealed
        try {
          check(
            message.channel === channel &&
              message.sender === id &&
              message.origin === 'character',
          )
          sealed = await seal(g, message)
        } catch {
          throw Object.assign(
            Error('Invalid transmission or encoded payload exceeds limit.'),
            { code: 'invalid_arguments' },
          )
        }
        ready(channel)
        const body = {
          type: 'frame',
          channel,
          epoch: g.epoch,
          token: message.id,
          frame: sealed.frame,
          since: gatewayTime(),
        }
        const pending = { post: body, op: operationId, message }
        commit((s) => (s.network[c.profile] = { ...sealed.group, pending }))
        result = wait(
          'send/' + operationId,
          () => {
            posted.add('send/' + body.token)
            post(body)
          },
          uncertain(),
        )
      })
      try {
        return await result
      } catch {
        const op = state().receipts[operationId]
        if (!stopped && !fatal && op.status === 'pending')
          commit(() => (op.status = 'unknown'))
        return op
      }
    },
    async presence(channel, text, ttl) {
      const { profile } = ready(channel)
      await queue(credit)
      if (ready(channel).profile !== profile) throw unavailable()
      const token = randomBytes(16).toString('base64url')
      return wait(
        'status/' + token,
        () => post({ type: 'status', channel, token, text, ttl }),
        uncertain(),
      )
    },
    async roster(channel) {
      const { profile } = ready(channel, false)
      await queue(credit)
      if (ready(channel, false).profile !== profile) throw unavailable()
      await wait(
        'roster/' + randomBytes(12).toString('hex'),
        () => post({ type: 'heartbeat' }),
        unavailable(),
      )
      const c = ready(channel, false)
      if (c.profile !== profile) throw unavailable()
      return c.members
    },
  }
}
