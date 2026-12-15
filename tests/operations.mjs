import { randomBytes, createHash, createDecipheriv } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
const sha = (s) => createHash('sha256').update(s).digest('base64url')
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
  const p = spawn(
    'node',
    [
      'managed/radio.mjs',
      process.env.STILLCHORD_BIN || 'target/debug/stillchord',
      temp + '/' + a.id,
      temp + '/' + a.id + '.key',
      ws,
    ],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  )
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
async function register(api, name) {
  const id = await api('register', { name }),
    seed = randomBytes(32).toString('base64url')
  writeFileSync(temp + '/' + id + '.key', seed, { mode: 0o600 })
  await api('credential', { agent: id, digest: sha(sha('radio:' + seed)) })
  return { id, seed }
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
  const one = radio(a)
  await one.ready(0)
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
  await admit(owner, c.id)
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
  await delay(1200)
  one.send({ channel, text: '<b>hail</b>', to: b.id })
  const hail = await until(() => resumed.events.find((x) => x.event === 'hail'))
  assert.equal(hail.sender, a.id)
  const observed = await until(() => watches.find((x) => x.agent === c.id))
  assert.ok(!three.events.some((x) => x.event === 'hail'))
  const data = Buffer.from(observed.data, 'base64url')
  const cipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(sha('monitor:' + c.seed), 'base64url'),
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
