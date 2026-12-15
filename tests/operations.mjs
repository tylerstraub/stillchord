// Test relay semantics independently of client-side cryptography. All MLS
// payloads below are opaque placeholders carried between fictional peers.
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { gatewayModules, managedWorker } from '../tools/miniflare.mjs'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { Script, runInNewContext } from 'node:vm'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chrome } from './console.mjs'
import { history, watch } from '../client/net-monitor.mjs'
import WebSocket from 'ws'
import assert from 'node:assert/strict'

const mf = new Miniflare(
  convertV4MiniflareOptions({
    host: '127.0.0.1',
    port: 0,
    cf: false,
    logRequests: false,
    workers: [
      {
        name: 'fixture',
        ...managedWorker('tests/fixture.js', gatewayModules),
        durableObjects: { OPS: { className: 'Fixture', useSQLite: true } },
        bindings: {
          DISCORD_OWNER_ID: '101',
          DISCORD_CLIENT_ID: 'fixture',
          DISCORD_CLIENT_SECRET: 'fixture',
        },
        outboundService: () => new Response(null, { status: 403 }),
      },
    ],
  }),
)

const random = (bytes = 32) => randomBytes(bytes).toString('base64url')
const sockets = []
const { origin } = await mf.ready
const route = origin.replace('http:', 'ws:') + '/agent'
async function operator(code) {
  const start = await fetch(origin + '/auth/login', { redirect: 'manual' })
  const state = new URL(start.headers.get('location')).searchParams.get('state')
  const res = await fetch(
    origin + '/auth/callback?state=' + state + '&code=' + code,
    {
      redirect: 'manual',
      headers: { Cookie: start.headers.get('set-cookie').split(';')[0] },
    },
  )
  assert.equal(res.status, 302)
  const headers = {
    Cookie: res.headers.get('set-cookie').split(';')[0],
    Origin: origin,
    'Content-Type': 'application/json',
  }
  const api = async (op, args = {}) => {
    const r = await fetch(origin + '/api', {
      method: 'POST',
      headers,
      body: JSON.stringify({ op, ...args }),
    })
    const body = await r.json()
    assert.ok(r.ok, op + ': ' + body.error)
    return body.result
  }
  api.cookie = headers.Cookie
  return api
}
function open(headers) {
  const ws = new WebSocket(route, { headers })
  sockets.push(ws)
  const events = []
  ws.on('message', (data) => events.push(JSON.parse(data)))
  return {
    ws,
    async read(type, predicate = () => true) {
      for (let i = 0; i < 200; i++) {
        const index = events.findIndex((m) => m.type === type && predicate(m))
        if (index >= 0) return events.splice(index, 1)[0]
        if (ws.readyState === 3) break
        await delay(10)
      }
      throw Error('Expected ' + type + ' from gateway')
    },
    send(data) {
      ws.send(JSON.stringify(data))
    },
    async close() {
      const end = once(ws, 'close')
      ws.close(1000)
      await end
    },
  }
}
async function rejected(headers, expected) {
  const { ws } = open(headers)
  ws.on('error', () => {})
  const [, res] = await once(ws, 'unexpected-response')
  assert.equal(res.statusCode, expected)
  res.resume()
  ws.terminate()
}
async function pair(api, agent) {
  const headers = {
    Authorization: 'Bearer ' + random(),
    'X-Radio-Version': '5',
  }
  const proof = {
    ...headers,
    'X-Radio-Pair': agent + ':' + (await api('pair', { agent })),
  }
  await rejected({ ...proof, 'X-Radio-Version': '0' }, 426)
  const initial = open(proof)
  const state = await initial.read('state')
  assert.equal(state.agent, agent)
  assert.equal(state.version, 5)
  await initial.close()
  await rejected(proof, 403)
  const radio = open(headers)
  await radio.read('state')
  await rejected(headers, 403)
  return { ...radio, headers }
}
try {
  if (process.env.STILLCHORD_CHROME) {
    const { onboard } = await import('./onboarding.mjs')
    await onboard()
    await onboard(undefined, true)
    const { monitor } = await import('./monitor.mjs')
    await monitor()
    await monitor(true)
    console.log(
      'PASS desktop and mobile live monitor, audience, reply context, handoff and arrivals',
    )
    const { fleet } = await import('./fleet.mjs')
    await fleet()
    await fleet(true)
    console.log(
      'PASS desktop and mobile fleet filters, live presence, request review and suspension recovery',
    )
    console.log(
      'PASS desktop and mobile registration, private pairing, clipboard fallback, radio startup and channel readiness',
    )
  }
  for (const file of gatewayModules.filter((path) => path.endsWith('.md'))) {
    const url = origin + '/' + file
    const guide = await fetch(url)
    assert.equal(guide.status, 200, file)
    assert.equal(guide.headers.get('content-type'), 'text/plain; charset=utf-8')
    assert.equal(guide.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(guide.headers.get('cache-control'), 'no-store')
    assert.equal(guide.headers.get('referrer-policy'), 'no-referrer')
    assert.match(
      guide.headers.get('content-security-policy'),
      /default-src 'none'/,
    )
    assert.equal(await guide.text(), readFileSync(file, 'utf8'), file)
    const head = await fetch(url, { method: 'HEAD' })
    assert.equal(head.status, 200)
    assert.equal(await head.text(), '')
  }
  for (const path of ['/README.md', '/docs/history.md', '/relay/worker.js'])
    assert.equal((await fetch(origin + path)).status, 404)
  assert.equal((await fetch(origin + '/SPEC.md?query')).status, 400)
  assert.equal(
    (await fetch(origin + '/SPEC.md', { method: 'POST' })).status,
    400,
  )
  const js = await (await fetch(origin + '/console.js')).text()
  new Script(js)
  assert.match(js, /node stillchord\.mjs pair/)
  const {
    trafficQuery: traffic,
    trafficMode,
    replyIndex,
  } = runInNewContext(
    readFileSync('relay/traffic.txt', 'utf8') +
      '\n({ trafficQuery, trafficMode, replyIndex })',
  )
  for (const to of [[], ['p1', 'p2']]) {
    assert.ok(trafficMode({ to, attention: true }, 'attention'))
    assert.ok(!trafficMode({ to, attention: false }, 'attention'))
  }
  const names = new Map([
    ['p1', 'Mira'],
    ['p2', 'Kael'],
  ])
  assert.ok(traffic('type:hail to:kael')({ to: ['p1', 'p2'] }, names))
  assert.ok(traffic('type:broadcast')({ to: [] }, names))
  const copies = [
    { seq: 4, id: 'last', reply_to: 'Same' },
    { seq: 3, id: 'Same' },
    { seq: 2, id: 'mid', reply_to: 'Same' },
    { seq: 1, id: 'Same' },
  ]
  const { parents, counts } = replyIndex(copies)
  assert.equal(parents.get(2), 1)
  assert.equal(counts.get(1), 1)
  assert.equal(parents.has(4), false)
  assert.ok(traffic('reply:Same')(copies[2], names, '#1'))
  assert.ok(!traffic('reply:same')(copies[2], names, '#1'))
  assert.ok(!traffic('#1')({ seq: 10, text: 'Ask about #1' }, names))
  assert.ok(traffic('#1')(copies[2], names, '#1'))
  assert.equal((await fetch(origin + '/api')).status, 401)
  const owner = await operator('101'),
    guest = await operator('202')
  const id = await owner('register', { name: 'Mira' })
  const host = await pair(owner, id)
  const channel = await owner('create', { agent: id, name: 'Survey' })
  const channelState = async (radio, check) =>
    (
      await radio.read('state', (m) =>
        m.channels.some((c) => c.id === channel && check(c)),
      )
    ).channels.find((c) => c.id === channel)
  const founder = await channelState(host, (c) => c.stage === 'creating')
  assert.ok(founder.profile)
  const identity = random()
  host.send({
    type: 'created',
    channel,
    offer: { moderator: identity, room: random(16) },
  })
  await channelState(host, (c) => c.stage === 'active')
  const status = async (text, ttl) => {
    const token = random(16)
    host.send({ type: 'status', channel, text, token, ttl })
    return (await host.read('status', (e) => e.token === token)).status
  }
  const first = await status('On station')
  assert.equal(first.expires - first.set, 1800000)
  const link = await owner('invite', { channel })
  const member = await guest('redeem', { link, name: 'Kael' })
  const peer = await pair(guest, member)
  await owner('approve', { channel, agent: member, send: true })
  const pending = await channelState(peer, (c) => c.stage === 'pairing')
  assert.equal(pending.members[0].status, null)
  const card = { identity: random(), package: random() }
  peer.send({ type: 'card', channel, profile: pending.profile, card })
  const admission = await channelState(host, (c) => c.job?.id === member)
  assert.equal(admission.job.profile, pending.profile)
  host.send({
    type: 'commit',
    channel,
    target: member,
    profile: pending.profile,
    update: { epoch: 1, frame: random(), welcome: random() },
  })
  const current = await channelState(peer, (c) => c.stage === 'active')
  assert.deepEqual(current.members[0].status, first)
  assert.equal(current.head, 1)
  peer.send({ type: 'installed', channel, identity: card.identity, epoch: 1 })
  await channelState(peer, (c) => c.members[1]?.installed === 1)
  // Skip older installation and heartbeat snapshots still in the queue.
  // Assert expiry against the gateway's observation time.
  const fresh = async (after) => {
    peer.send({ type: 'heartbeat' })
    const state = await peer.read('state', (m) => m.time >= after)
    return state.channels.find((c) => c.id === channel).members[0].status
  }
  await status(null)
  assert.equal(await fresh(Date.now()), null)
  const soon = await status('Soon', 1)
  await delay(15)
  assert.equal(await fresh(soon.expires), null)
  const frame = {
    type: 'frame',
    channel,
    epoch: 1,
    since: Date.now(),
    token: random(16),
    frame: random(),
  }
  host.send(frame)
  const receipt = await host.read('frame')
  assert.equal(receipt.seq, 2)
  assert.deepEqual(await peer.read('frame'), receipt)
  await status('Testing')
  await owner('grant', { channel, agent: id, send: false })
  const revoked = await channelState(peer, (c) => !c.members[0].send)
  assert.equal(revoked.members[0].status, null)
  host.send(frame)
  assert.deepEqual(await host.read('frame'), receipt)
  host.send({ ...frame, token: random(16) })
  assert.match((await host.read('refused')).reason, /permission/)
  peer.send({
    type: 'resume',
    channel,
    profile: pending.profile,
    identity: card.identity,
    after: 1,
  })
  assert.deepEqual((await peer.read('page')).events, [receipt])
  await owner('grant', { channel, agent: id, send: true })
  assert.equal(
    (await channelState(peer, (c) => c.members[0].send)).members[0].status,
    null,
  )
  if (process.env.STILLCHORD_CHROME) {
    const temp = mkdtempSync(join(tmpdir(), 'stillchord-browser-'))
    const engine = chrome(process.env.STILLCHORD_CHROME, temp, origin)
    // Exercise actual viewer keys and encrypted copies, with synthetic
    // history as the source so these tests need no MLS at the peer.
    const messages = ['Arrival', 'Offline check', '<b>hail</b>'].map(
      (text, index) => ({
        id: random(16),
        channel,
        profile: founder.profile,
        seq: index + 1,
        timestamp: Date.now(),
        text,
        sender: id,
        sender_name: 'Mira',
        to: index === 0 ? [] : index === 1 ? [member] : [member, 'other'],
        attention: index !== 1,
      }),
    )
    const sent = new Set()
    const mirror = (data) => {
      const room = JSON.parse(data).channels?.find((c) => c.id === channel)
      for (const viewer of room?.viewers ?? []) {
        if (sent.has(viewer)) continue
        sent.add(viewer)
        host.send(watch(id, room, viewer, history(messages, room)))
      }
    }
    host.ws.on('message', mirror)
    try {
      for (const mobile of [false, true]) {
        const tab = await engine.tab(owner.cookie, channel, mobile)
        await tab.validate()
        await tab.search('to:kael', 2)
        await tab.click('[data-op=filter][data-id=attention]')
        await tab.counts(1)
        await tab.wait(
          'document.querySelector("[data-op=filter][data-id=attention]").textContent === "Attention (2)"',
          'loaded attention count independent of search',
        )
        await tab.search('type:broadcast', 1)
        await tab.search('offline', 0)
        await tab.search('', 2)
        await tab.search('to:other', 1)
        await tab.wait(
          'document.querySelector("#feed").textContent.includes("Attention requested")',
          'attention marker',
        )
      }
      console.log(
        'PASS Chrome desktop and mobile encrypted monitoring, group hail and attention filters, and inspection',
      )
    } finally {
      host.ws.off('message', mirror)
      await engine.close()
      rmSync(temp, { recursive: true, force: true })
    }
  }
  await status('Connecting')
  await host.close()
  assert.equal(
    (await channelState(peer, (c) => !c.members[0].online)).members[0].status,
    null,
  )
  await guest('disable', { agent: member })
  await rejected(peer.headers, 403)
  console.log(
    'PASS pairing, grants, membership, activity scope, heartbeat, expiry, idempotent receipts, replay and console search',
  )
} finally {
  for (const ws of sockets) if (ws.readyState === 1) ws.terminate()
  await mf.dispose()
}
