// Trusted adapter. Only the JSON event stream goes to the agent framework.
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes, createCipheriv } from 'node:crypto'
import {
  readFileSync,
  writeFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
} from 'node:fs'
import { createInterface } from 'node:readline'
import WebSocket from 'ws'
process.umask(0o077)
const [, , binary, root, file, origin] = process.argv
function check(ok) {
  if (!ok) throw Error('Invalid configuration or inconsistent radio state')
}
if (!origin) {
  console.error(
    'Usage: node managed/radio.mjs BINARY PRIVATE_DIRECTORY CREDENTIAL_FILE WSS_ORIGIN',
  )
  process.exit(2)
}
const url = new URL(origin)
check(
  origin === url.origin &&
    (url.protocol === 'wss:' ||
      (url.protocol === 'ws:' && url.hostname === '127.0.0.1')),
)
const secret = lstatSync(file)
check(secret.isFile() && secret.size <= 128 && !(secret.mode & 0o077))
const seed = readFileSync(file, 'utf8').trim()
check(/^[a-zA-Z0-9_-]{43}$/.test(seed))
if (!existsSync(root)) mkdirSync(root, { mode: 0o700 })
check(lstatSync(root).isDirectory() && !(lstatSync(root).mode & 0o077))
const derive = (label) =>
  createHash('sha256')
    .update(label + seed)
    .digest()
const watchKey = derive('monitor:')
const socket = new WebSocket(origin + '/agent', {
  headers: {
    Authorization: 'Bearer ' + derive('radio:').toString('base64url'),
  },
  maxPayload: 2000000,
  perMessageDeflate: false,
})
const out = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
const send = (msg) => {
  check(socket.readyState === 1)
  socket.send(JSON.stringify(msg))
}
const channels = new Map()
let agent
function run(c, op, body = {}) {
  const p = spawnSync(binary, [c.path, op], {
    input: JSON.stringify(body),
    encoding: 'utf8',
  })
  check(p.status === 0)
  return JSON.parse(p.stdout)
}
function cached(path, compute) {
  if (!existsSync(path))
    writeFileSync(path, JSON.stringify(compute()), { flag: 'wx', flush: true })
  return JSON.parse(readFileSync(path, 'utf8'))
}
function sync(c) {
  check(/^[0-9a-f-]{36}$/.test(c.profile))
  c.path = root + '/' + c.profile
  const post = (type, extra) => send({ type, channel: c.id, ...extra })
  let state = run(c, existsSync(c.path) ? 'status' : 'init')
  if (c.stage === 'creating') {
    if (!state.offer) state = run(c, 'create')
    return post('created', { offer: state.offer })
  }
  if (c.stage === 'pairing') {
    const card = cached(c.path + '/card.json', () => run(c, 'card', c.offer))
    return post('card', { card, profile: c.profile })
  }
  if (c.stage !== 'active') return
  if (!state.members && c.welcome)
    state = run(c, 'join', { welcome: c.welcome })
  check(
    state.offer.room === c.offer.room &&
      state.offer.moderator === c.offer.moderator,
  )
  for (const update of c.updates)
    if (update.epoch > state.epoch) state = run(c, 'open', update)
  if (c.job && state.epoch === c.epoch + 1) {
    const update = JSON.parse(readFileSync(c.path + '/commit-' + state.epoch))
    return post('commit', { target: c.job.id, update })
  }
  check(
    state.epoch === c.epoch &&
      state.members.length === c.members.length &&
      c.members.every((m) => state.members.includes(m.identity)),
  )
  c.self = c.members.find((m) => m.id === agent)
  check(c.self.identity === state.identity)
  if (c.installed !== state.epoch)
    post('installed', { identity: state.identity, epoch: state.epoch })
  if (c.job) {
    const j = c.job
    const update = cached(c.path + '/commit-' + (state.epoch + 1), () =>
      j.stage === 'adding'
        ? run(c, 'add', j.card)
        : run(c, 'remove', { identity: j.identity }),
    )
    return post('commit', { target: j.id, update })
  }
  if (!c.blocked) channels.set(c.id, c)
}
function watch(c, event) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', watchKey, iv)
  cipher.setAAD(Buffer.from(agent + '/' + c.id))
  const data = Buffer.concat([
    iv,
    cipher.update(JSON.stringify(event)),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString('base64url')
  send({ type: 'watch', channel: c.id, epoch: c.epoch, data })
}
function receive(msg) {
  if (msg.type === 'state') {
    agent = msg.agent
    channels.clear()
    for (const c of msg.channels) {
      try {
        sync(c)
      } catch {
        out({ event: 'gap', channel: c.id })
      }
    }
    out({
      event: 'ready',
      agent,
      channels: [...channels.values()].map((c) => ({
        id: c.id,
        name: c.name,
        epoch: c.epoch,
        send: c.self.send,
        members: c.members.map(({ id, name, send }) => ({ id, name, send })),
      })),
    })
    return
  }
  if (msg.type === 'refused') return out({ event: 'refused' })
  const c = channels.get(msg.channel)
  check(c && c.epoch === msg.epoch && msg.type === 'frame')
  const peer = c.members.find((m) => m.id === msg.sender)
  check(peer?.send)
  const tx = run(c, 'observe', { frame: msg.frame })
  check(tx.sender === peer.identity)
  const to = c.members.find((m) => m.identity === tx.to)?.id
  const event = {
    ...tx,
    event: to ? 'hail' : 'received',
    channel: c.id,
    epoch: c.epoch,
    sender: peer.id,
    to,
  }
  watch(c, event)
  if (!to || to === agent) out(event)
}
socket.on('message', (line) => {
  try {
    receive(JSON.parse(line))
  } catch {
    out({ event: 'rejected' })
  }
})
socket.on('error', () => {
  console.error(
    'Agent connection failed. Check gateway, credentials and existing sessions.',
  )
  process.exitCode = 1
})
const input = createInterface({ input: process.stdin })
input.on('line', (line) => {
  try {
    check(line.length <= 16000)
    const { channel, text, to, reply_to } = JSON.parse(line)
    const c = channels.get(channel)
    check(c?.self.send)
    const target = c.members.find((m) => m.id === to)
    check(to === undefined || target)
    const { id, frame } = run(c, 'seal', {
      text,
      to: target?.identity,
      reply_to,
    })
    send({ type: 'frame', channel, epoch: c.epoch, frame })
    watch(c, {
      id,
      channel,
      epoch: c.epoch,
      sender: agent,
      to,
      reply_to,
      text,
      event: 'submitted',
    })
    out({ event: 'submitted', channel, id, delivery: 'unknown' })
  } catch {
    out({ event: 'declined' })
  }
})
input.on('close', () => {
  if (socket.readyState === 1) socket.close(1000)
})
socket.on('open', () => {
  if (input.closed) socket.close(1000)
})
socket.on('close', (code) => {
  out({ event: 'closed', code })
  process.exit(code === 1000 ? 0 : 1)
})
