// A deliberately tiny gateway loses socket handoffs on both sides of storage.
// Exercise the production encrypted journal and recovery with a single creator.
import assert from 'node:assert/strict'
import { WebSocketServer } from 'ws'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID, createECDH, createDecipheriv, hkdfSync } from 'node:crypto'
import { connect } from '../client/network.mjs'
import { random, journal } from '../client/store.mjs'

const host = '127.0.0.1',
  id = randomUUID(),
  channel = randomUUID(),
  profile = randomUUID()
const server = new WebSocketServer({ host, port: 0 })
await once(server, 'listening')
const path = mkdtempSync(join(tmpdir(), 'stillchord-test-'))
const config = {
  origin: 'ws://' + host + ':' + server.address().port,
  id,
  name: 'Mira',
  token: random(),
}
const events = [],
  posts = [],
  observed = [],
  viewers = [],
  copies = []
let offer, net, db, latest
const info = () => ({
  type: 'state',
  version: 5,
  agent: id,
  name: config.name,
  time: Date.now(),
  channels: [
    {
      id: channel,
      name: 'Survey',
      profile,
      start: 0,
      epoch: 0,
      head: events.length,
      offer,
      stage: offer ? 'active' : 'creating',
      members: offer
        ? [
            {
              id,
              profile,
              name: 'Mira',
              identity: offer.moderator,
              send: true,
              online: true,
              installed: 0,
            },
          ]
        : [],
      moderator: true,
      installed: 0,
      viewers,
      blocked: false,
    },
  ],
})
server.on('connection', (ws) => {
  latest = ws
  const send = (data) => ws.send(JSON.stringify(data))
  ws.on('message', (raw) => {
    const body = JSON.parse(raw)
    if (body.type === 'created') {
      offer = body.offer
      send(info())
    }
    if (body.type === 'watch') copies.push(body)
    if (body.type === 'heartbeat') send(info())
    if (body.type === 'frame') {
      posts.push(body)
      if (posts.length === 1) {
        ws.terminate()
        return
      }
      events.push({
        ...body,
        sender: id,
        name: 'Mira',
        identity: offer.moderator,
        seq: events.length + 1,
        ts: Date.now(),
      })
      if (posts.length === 2) ws.terminate()
      else if (posts.length === 3) send(events.at(-1))
    }
    if (body.type === 'resume')
      send({
        type: 'page',
        channel,
        profile,
        head: events.length,
        after: body.after,
        events: events.slice(body.after),
      })
  })
  send(info())
})

function start() {
  db = journal(path, config)
  net = connect({ ...db, config, emit: (event) => observed.push(event) })
}
async function until(fn) {
  for (let i = 0; i < 500; i++) {
    if (fn()) return
    await delay(20)
  }
  throw Error('Timed out waiting for radio')
}
const ready = () => db.state().channels[channel]?.state === 'ready'
function transmit() {
  const key = random(16)
  db.commit(
    (s) =>
      (s.receipts[key] = { operation_id: key, channel, status: 'pending' }),
  )
  const draft = {
    id: random(16),
    channel,
    origin: 'character',
    sender: id,
    to: [],
    reply_to: null,
    text: 'Survey complete',
    attention: false,
  }
  return net.send(channel, draft, key)
}

try {
  start()
  await until(ready)
  const result = await transmit()
  assert.equal(result.status, 'unknown')
  await until(() => db.state().messages.length === 1 && ready())
  assert.deepEqual(posts[0], posts[1])
  assert.equal(db.state().receipts[result.operation_id].status, 'accepted')
  assert.equal(
    observed.filter((e) => e.type === 'message' && e.replayed).length,
    1,
  )
  assert.equal((await transmit()).status, 'accepted')
  const pending = transmit()
  await until(() => posts.length === 4)
  await net.close()
  const interrupted = await pending
  db.close()
  net = null
  db = null
  start()
  await until(() => ready() && db.state().messages.length === 3)
  assert.equal(db.state().receipts[interrupted.operation_id].status, 'accepted')
  assert.equal(posts.length, 4)
  // Keep one viewer on the same socket while a missing frame is replayed.
  const tab = createECDH('prime256v1')
  viewers.push(tab.generateKeys().toString('base64url'))
  latest.send(JSON.stringify(info()))
  await until(() => copies.length === 1)
  const socket = latest
  const delayed = transmit()
  await until(() => posts.length === 5)
  socket.send(JSON.stringify(info()))
  assert.equal((await delayed).status, 'accepted')
  await until(() => copies.length === 2)
  assert.equal(latest, socket)
  const copy = copies[1]
  const key = hkdfSync(
    'sha256',
    tab.computeSecret(Buffer.from(copy.public, 'base64url')),
    Buffer.alloc(0),
    'stillchord/watch/5',
    32,
  )
  const bytes = Buffer.from(copy.data, 'base64url')
  const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
  cipher.setAAD(Buffer.from([id, channel, profile].join('/')))
  cipher.setAuthTag(bytes.subarray(-16))
  const page = JSON.parse(
    Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]),
  )
  assert.equal(page.event, 'history')
  assert.equal(page.head, 4)
  assert.equal(page.items[0].id, posts[4].token)
  assert.equal(page.items[0].text, 'Survey complete')

  // A skipped sequence cannot advance durable progress.
  events.push({ ...events[3], seq: 6 })
  latest.send(JSON.stringify(info()))
  await until(() => db.state().channels[channel]?.state === 'gap')
  assert.equal(db.state().channels[channel].local, 4)
  console.log(
    'PASS exact retries, replay, interrupted send, durable progress, gap and encrypted monitor catch-up',
  )
} finally {
  await net?.close()
  db?.close()
  server.close()
  rmSync(path, { recursive: true, force: true })
}
