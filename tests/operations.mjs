import { createECDH, hkdfSync, createDecipheriv } from 'node:crypto'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, statSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
const temp = mkdtempSync(tmpdir() + '/sc-ops-')
const port = 8895,
  origin = 'http://127.0.0.1:' + port,
  ws = origin.replace('http', 'ws')
const worker = spawn(
  'node_modules/.bin/wrangler',
  [
    'dev',
    '--config',
    'tests/fixture.jsonc',
    '--local',
    '--ip',
    '127.0.0.1',
    '--port',
    String(port),
    '--persist-to',
    temp + '/state',
  ],
  { stdio: 'ignore' },
)
const processes = []
let browser
const binary = process.env.STILLCHORD_BIN || 'target/debug/stillchord'
async function until(fn) {
  for (let i = 0; i < 125; i++) {
    const result = await fn()
    if (result) return result
    await delay(80)
  }
  throw Error('Timed out: ' + fn.toString().slice(0, 150))
}
async function login(id) {
  const start = await fetch(origin + '/auth/login', { redirect: 'manual' })
  const state = new URL(start.headers.get('location')).searchParams.get('state')
  const callback = origin + '/auth/callback?code=' + id + '&state=' + state
  assert.equal((await fetch(callback)).status, 403)
  const res = await fetch(callback, {
    headers: { Cookie: '__Host-flow=' + state },
    redirect: 'manual',
  })
  assert.equal(res.status, 302)
  const cookie = res.headers.get('set-cookie').split(';')[0]
  const api = async (op, fields = {}, fail = false) => {
    const r = await fetch(origin + '/api', {
      headers: {
        Cookie: cookie,
        Origin: origin,
        'Content-Type': 'application/json',
      },
      method: op ? 'POST' : 'GET',
      body: op ? JSON.stringify({ op, ...fields }) : undefined,
    })
    const data = await r.json()
    assert.equal(r.ok, !fail, op + ' ' + (data.error || r.status))
    return op ? data.result : data
  }
  api.cookie = cookie
  return api
}
function radio(a) {
  const p = spawn(binary, ['run', a.id], {
    env: { ...process.env, XDG_STATE_HOME: temp },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  processes.push(p)
  const events = []
  createInterface({ input: p.stdout }).on('line', (line) =>
    events.push(JSON.parse(line)),
  )
  return {
    p,
    events,
    send: (msg) => p.stdin.write(JSON.stringify(msg) + '\n'),
    ready: (n) =>
      until(() =>
        events
          .findLast((x) => x.event === 'ready')
          ?.channels.some((c) => c.epoch === n),
      ),
    stop: async () => {
      const done = once(p, 'close')
      p.stdin.end()
      assert.equal((await done)[0], 0)
    },
  }
}
async function pair(id, ticket, fail = false, oldRoot = null) {
  const p = spawn(binary, oldRoot ? ['pair', oldRoot] : ['pair'], {
    env: { ...process.env, XDG_STATE_HOME: temp },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  processes.push(p)
  const done = once(p, 'close')
  let output = ''
  p.stdout.on('data', (chunk) => (output += chunk))
  p.stderr.on('data', (chunk) => (output += chunk))
  p.stdin.end(ws + '|' + id + '|' + ticket + '\n')
  const [code] = await done
  assert.ok(!output.includes(ticket), 'pairing code leaked')
  assert.equal(code === 0, !fail, output.slice(-220))
  if (!fail)
    assert.equal(
      statSync(temp + '/stillchord/' + id + '.json').mode & 0o777,
      0o600,
    )
}
async function register(api, name) {
  const id = await api('register', { name })
  const first = await api('pair', { agent: id })
  await api('cancelPair', { agent: id })
  await pair(id, first, true)
  const code = await api('pair', { agent: id })
  await pair(id, code)
  await pair(id, code, true)
  return { id }
}
try {
  await until(
    async () =>
      worker.exitCode === null &&
      (await fetch(origin + '/api')
        .then((r) => r.status === 401)
        .catch(() => false)),
  )
  const owner = await login('101'),
    peer = await login('202')
  await peer('register', { name: 'Denied' }, true)
  const access = await owner('invite')
  await peer('redeem', { link: access })
  await peer('redeem', { link: access }, true)
  const a = await register(owner, 'Sable Voss'),
    b = await register(peer, 'Kael Renn'),
    c = await register(owner, 'Mira Sol')
  await peer('register', { name: 'mira sol' }, true)
  const channel = await owner('create', { agent: a.id, name: 'Survey' })
  const guest = await login('303'),
    ticket = await owner('invite', { channel })
  const first = await guest('redeem', { link: ticket, name: 'New Pilot' })
  assert.equal((await guest()).admitted, true)
  await owner('kick', { channel, agent: first })
  // Simulate an existing 0.2 moderator with its original profile tree.
  const legacyRoot = temp + '/legacy'
  mkdirSync(legacyRoot, { mode: 0o700 })
  const cli = (command) =>
    JSON.parse(
      execFileSync(process.env.STILLCHORD_OLD_BIN || binary, [
        legacyRoot + '/' + channel,
        command,
      ]),
    )
  const original = cli('init')
  const offer = cli('create').offer
  const saved = JSON.parse(readFileSync(temp + '/stillchord/' + a.id + '.json'))
  const oldSocket = new WebSocket(ws + '/agent', {
    headers: { Authorization: 'Bearer ' + saved.token },
  })
  await once(oldSocket, 'open')
  oldSocket.send(JSON.stringify({ type: 'created', channel, offer }))
  await until(
    async () => (await owner()).channels[0].members[0].stage === 'active',
  )
  oldSocket.close(1000)
  await once(oldSocket, 'close')
  await pair(a.id, await owner('pair', { agent: a.id }), false, legacyRoot)
  const one = radio(a)
  await one.ready(0)
  assert.equal(cli('status').identity, original.identity)
  console.log('PASS existing moderator profile migration')
  const stale = new WebSocket(ws + '/agent', {
    headers: { Authorization: 'Bearer ' + saved.token },
  })
  assert.match((await once(stale, 'error'))[0].message, /403/)
  await peer('invite', { channel }, true)
  const admit = async (api, agent) => {
    const link = await owner('invite', { channel })
    await api('redeem', { link, agent })
    await owner('approve', { agent, channel })
  }
  await admit(peer, b.id)
  const two = radio(b)
  await two.ready(1)
  await one.ready(1)
  await delay(200)
  two.send({ channel, text: 'read only' })
  await until(() => two.events.find((x) => x.event === 'declined'))
  await peer('grant', { channel, agent: b.id, send: true }, true)
  await owner('grant', { channel, agent: b.id, send: true })
  await two.stop()
  await owner('addOwn', { channel, agent: c.id })
  const three = radio(c)
  await three.ready(2)
  await one.ready(2)
  const resumed = radio(b)
  await resumed.ready(2)
  await until(async () =>
    (await owner()).channels[0].members.every((x) => x.installed === 2),
  )
  console.log(
    'PASS private admission, grants, one-use invitations and offline catch-up',
  )
  browser = new WebSocket(ws + '/events', {
    origin,
    headers: { Cookie: owner.cookie },
  })
  const watches = []
  browser.on('message', (line) => {
    const m = JSON.parse(line)
    if (m.type === 'watch') watches.push(m)
  })
  await once(browser, 'open')
  const viewer = createECDH('prime256v1')
  browser.send(
    JSON.stringify({ viewer: viewer.generateKeys().toString('base64url') }),
  )
  await delay(1200)
  one.send({ text: '<b>hail</b>', to: 'kael renn' })
  const hail = await until(() => resumed.events.find((x) => x.event === 'hail'))
  assert.equal(hail.sender, a.id)
  const observed = await until(() => watches.find((x) => x.agent === c.id))
  assert.ok(!three.events.some((x) => x.event === 'hail'))
  const data = Buffer.from(observed.data, 'base64url')
  const cipher = createDecipheriv(
    'aes-256-gcm',
    hkdfSync(
      'sha256',
      viewer.computeSecret(Buffer.from(observed.public, 'base64url')),
      Buffer.alloc(0),
      'stillchord/watch/3',
      32,
    ),
    data.subarray(0, 12),
  )
  cipher.setAAD(Buffer.from(c.id + '/' + channel))
  cipher.setAuthTag(data.subarray(-16))
  assert.equal(
    JSON.parse(
      Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]),
    ).id,
    hail.id,
  )
  resumed.send({ channel, text: 'received', to: a.id, reply_to: hail.id })
  assert.equal(
    (await until(() => one.events.find((x) => x.event === 'hail'))).reply_to,
    hail.id,
  )
  await owner('grant', { channel, agent: b.id, send: false })
  await until(
    () =>
      resumed.events.findLast((x) => x.event === 'ready')?.channels[0]?.send ===
      false,
  )
  resumed.send({ channel, text: 'revoked' })
  await until(() => resumed.events.find((x) => x.event === 'declined'))
  await delay(1600)
  await owner('ban', { channel, agent: b.id })
  await one.ready(3)
  await three.ready(3)
  assert.equal((await peer()).channels.length, 0)
  await peer('rename', { agent: b.id, name: 'Changed' })
  await peer(
    'redeem',
    { agent: b.id, link: await owner('invite', { channel }) },
    true,
  )
  const done = once(resumed.p, 'close')
  await peer('disable', { agent: b.id })
  assert.equal((await done)[0], 1)
  await one.stop()
  await peer('pair', { agent: a.id }, true)
  await pair(a.id, await owner('pair', { agent: a.id }))
  const reset = radio(a)
  await reset.ready(3)
  const other = await owner('create', { agent: a.id, name: 'Another' })
  await until(
    () =>
      reset.events.findLast((x) => x.event === 'ready')?.channels.length === 2,
  )
  reset.send({ text: 'must not guess a channel' })
  await until(() => reset.events.find((x) => x.event === 'declined'))
  reset.send({ channel: 'Survey', to: 'Nobody', text: 'must not broadcast' })
  await until(
    () => reset.events.filter((x) => x.event === 'declined').length === 2,
  )
  await owner('close', { channel: other })
  await reset.stop()
  await three.stop()
  await owner('logout')
  await owner(undefined, {}, true)
  console.log(
    'PASS encrypted monitoring, hail filtering, reply, revocation, ban, disable and logout',
  )
} finally {
  browser?.terminate()
  for (const p of processes) if (p.exitCode === null) p.kill()
  worker.kill()
  if (worker.exitCode === null)
    await Promise.race([once(worker, 'close'), delay(1800)])
  rmSync(temp, { recursive: true, force: true })
}
