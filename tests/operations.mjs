import { createECDH, hkdfSync, createDecipheriv } from 'node:crypto'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, statSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fixture } from './rig.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { chrome } from './console.mjs'
// The fixture substitutes identity and recovery behavior but loads the
// same Worker assets under the same runtime settings.
const production = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'))
const fixtureConfig = JSON.parse(readFileSync('tests/fixture.jsonc', 'utf8'))
for (const key of ['compatibility_date', 'compatibility_flags', 'rules'])
  assert.deepEqual(
    fixtureConfig[key],
    production[key],
    'Fixture differs on ' + key,
  )

const temp = mkdtempSync(tmpdir() + '/sc-ops-')
let browser, engine, desktop, mobile, guestTab, rig
try {
  rig = await fixture(temp)
  const {
    port,
    origin,
    ws,
    processes,
    binary,
    until,
    login,
    radio,
    query,
    offline,
    pair,
    register,
  } = rig
  const synthetic = (id, ...args) =>
    JSON.parse(
      execFileSync(process.execPath, ['tests/operator.mjs', id, ...args], {
        env: {
          ...process.env,
          STILLCHORD_BIN: binary,
          STILLCHORD_FIXTURE_PORT: String(port),
          XDG_STATE_HOME: temp + '/onboard-' + id,
        },
        timeout: 16000,
      }),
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
  // Redemption can admit an operator and create a character in one change.
  // A rejected name must leave both views and the one-use link intact.
  const beforeGuest = await guest()
  const beforeOwner = await owner()
  await guest('redeem', { link: ticket, name: 'Sable Voss' }, true)
  assert.deepEqual(await guest(), beforeGuest)
  assert.deepEqual(await owner(), beforeOwner)
  assert.equal((await guest('preview', { link: ticket })).channel, channel)
  const first = await guest('redeem', { link: ticket, name: 'New Pilot' })
  assert.equal((await guest()).admitted, true)
  await guest('preview', { link: ticket }, true)
  await owner('approve', { channel, agent: first }, true)
  assert.deepEqual((await guest()).requests, [
    { channel: 'Survey', agent: first },
  ])
  await owner('kick', { channel, agent: first })
  console.log(
    'PASS failed redemption and approval preserve directory and invitation',
  )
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
  const obsolete = new WebSocket(ws + '/agent', {
    headers: { Authorization: 'Bearer ' + saved.token, 'X-Radio-Version': '3' },
  })
  assert.match((await once(obsolete, 'error'))[0].message, /403/)
  const oldSocket = new WebSocket(ws + '/agent', {
    headers: { Authorization: 'Bearer ' + saved.token, 'X-Radio-Version': '4' },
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
  assert.equal(
    one.events
      .findLast((x) => x.event === 'ready')
      .channels[0].members.find((m) => m.id === a.id).identity,
    original.identity,
  )
  assert.throws(() => statSync(legacyRoot + '/' + channel + '/state.bin'), {
    code: 'ENOENT',
  })
  assert.ok(statSync(legacyRoot + '/' + channel + '/journal.db').isFile())
  console.log('PASS existing moderator profile migration')
  const stale = new WebSocket(ws + '/agent', {
    headers: { Authorization: 'Bearer ' + saved.token, 'X-Radio-Version': '4' },
  })
  assert.match((await once(stale, 'error'))[0].message, /403/)
  await peer('invite', { channel }, true)
  const admit = async (api, agent) => {
    const link = await owner('invite', { channel })
    await api('redeem', { link, agent })
    await owner('approve', { agent, channel })
  }
  await admit(peer, b.id)
  const peerMembership = async () =>
    (await peer()).channels
      .find((c) => c.id === channel)
      ?.members.find((m) => m.id === b.id)
  const originalMembership = await peerMembership()
  assert.equal(originalMembership.send, false)
  assert.ok(originalMembership.profile)
  const two = radio(b)
  await two.ready(1)
  await one.ready(1)
  const peerStatus = () =>
    one.events
      .findLast((x) => x.event === 'ready')
      ?.channels.find((c) => c.id === channel)
      ?.members.find((m) => m.id === b.id)
  await until(() => peerStatus()?.online && peerStatus().installed === 1)
  two.send({ channel, text: 'read only' })
  await until(() => two.events.find((x) => x.event === 'declined'))
  await peer('grant', { channel, agent: b.id, send: true }, true)
  await owner('grant', { channel, agent: b.id, send: true })
  await two.stop()
  await until(() => peerStatus()?.online === false)
  one.send({ channel, to: 'Kael Renn', text: 'offline check' })
  const accepted = await until(() =>
    one.events.find((e) => e.event === 'accepted'),
  )
  assert.equal(accepted.seq, 2)
  assert.equal(accepted.to, b.id)
  await owner('addOwn', { channel, agent: c.id })
  const three = radio(c)
  await three.ready(2)
  await one.ready(2)
  assert.equal(peerStatus().installed, 1)
  assert.equal(peerStatus().online, false)
  assert.ok(!three.events.some((e) => e.event === 'hail'))
  one.send({ channel, text: 'after membership change' })
  await until(
    () => one.events.filter((e) => e.event === 'accepted').length === 2,
  )
  const resumed = radio(b)
  await resumed.ready(2)
  const replay = resumed.events.filter((e) =>
    ['hail', 'received'].includes(e.event),
  )
  assert.deepEqual(
    replay.map((e) => [e.seq, e.epoch, e.text]),
    [
      [2, 1, 'offline check'],
      [4, 2, 'after membership change'],
    ],
  )
  assert.equal(replay[0].id, accepted.id)
  assert.ok(replay.every((e) => e.replayed))
  const firstUnread = await query(resumed, 'unread', {
    consumer: 'planner',
    limit: 1,
  })
  assert.deepEqual(
    firstUnread.items.map((e) => e.seq),
    [2],
  )
  assert.equal(firstUnread.through, 2)
  assert.equal(firstUnread.has_more, true)
  assert.equal(firstUnread.next_after, 2)
  assert.equal(
    (await query(resumed, 'ack', { consumer: 'planner', through: 2 }))
      .acknowledged,
    2,
  )
  assert.equal(
    (await query(resumed, 'ack', { consumer: 'planner', through: 1 })).event,
    'declined',
  )
  assert.equal(
    (await query(resumed, 'ack', { consumer: 'planner', through: 999 })).event,
    'declined',
  )
  assert.deepEqual(
    (await query(resumed, 'unread', { consumer: 'planner' })).items.map(
      (e) => e.seq,
    ),
    [4],
  )
  assert.deepEqual(
    (await query(resumed, 'unread', { consumer: 'archive' })).items.map(
      (e) => e.seq,
    ),
    [2, 4],
  )
  const matches = await query(resumed, 'search', {
    text: 'OFFLINE',
    sender: a.id,
  })
  assert.deepEqual(
    matches.items.map((e) => e.id),
    [accepted.id],
  )
  assert.equal(
    (await query(one, 'get', { id: accepted.id })).items[0].text,
    'offline check',
  )
  assert.equal((await query(three, 'get', { id: accepted.id })).items.length, 0)
  const recent = await query(resumed, 'history', { limit: 1 })
  assert.equal(recent.next_before, 4)
  assert.equal(
    (await query(resumed, 'history', { before: recent.next_before })).items[0]
      .seq,
    2,
  )
  await until(() => peerStatus()?.online && peerStatus().installed === 2)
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
    JSON.stringify({
      channel,
      viewer: viewer.generateKeys().toString('base64url'),
    }),
  )
  function decrypt(envelope) {
    const data = Buffer.from(envelope.data, 'base64url')
    const cipher = createDecipheriv(
      'aes-256-gcm',
      hkdfSync(
        'sha256',
        viewer.computeSecret(Buffer.from(envelope.public, 'base64url')),
        Buffer.alloc(0),
        'stillchord/watch/4',
        32,
      ),
      data.subarray(0, 12),
    )
    cipher.setAAD(
      Buffer.from(envelope.agent + '/' + channel + '/' + envelope.profile),
    )
    cipher.setAuthTag(data.subarray(-16))
    return JSON.parse(
      Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]),
    )
  }
  const initial = await until(() => watches.find((w) => w.agent === a.id))
  assert.throws(() => decrypt({ ...initial, profile: 'other' }))
  assert.equal(decrypt(initial).event, 'history')
  assert.deepEqual(
    decrypt(initial).items.map((e) => e.seq),
    [4, 2],
  )
  const newcomer = await until(() => watches.find((w) => w.agent === c.id))
  assert.deepEqual(
    decrypt(newcomer).items.map((e) => e.seq),
    [4],
  )
  assert.ok(!watches.some((w) => w.agent === b.id))
  browser.send(JSON.stringify({ channel, agent: a.id, older: 4 }))
  const page = await until(() =>
    watches.find((w) => w.agent === a.id && decrypt(w).before === 4),
  )
  assert.deepEqual(
    decrypt(page).items.map((e) => e.seq),
    [2],
  )
  one.send({ text: '<b>hail</b>', to: 'kael renn' })
  const hail = await until(() =>
    resumed.events.find((x) => x.event === 'hail' && !x.replayed),
  )
  assert.equal(hail.sender, a.id)
  const observed = await until(() =>
    watches.find((w) => w.agent === c.id && decrypt(w).event === 'hail'),
  )
  assert.ok(!three.events.some((x) => x.event === 'hail'))
  assert.deepEqual((await query(three, 'search', { text: 'hail' })).items, [])
  assert.deepEqual((await query(three, 'get', { id: hail.id })).items, [])
  assert.equal(decrypt(observed).id, hail.id)
  console.log(
    'PASS encrypted viewer pages, admission boundary, live bystander monitoring and profile binding',
  )
  if (process.env.STILLCHORD_CHROME) {
    engine = chrome(process.env.STILLCHORD_CHROME, temp, origin)
    desktop = await engine.tab(owner.cookie, channel)
    await desktop.validate()
    mobile = await engine.tab(owner.cookie, channel, true)
    await mobile.validate()
    guestTab = await engine.tab(peer.cookie, channel)
    await guestTab.counts(3)
  }
  resumed.send({ channel, text: 'received', to: a.id, reply_to: hail.id })
  assert.equal(
    (await until(() => one.events.find((x) => x.event === 'hail'))).reply_to,
    hail.id,
  )
  const submitted = resumed.events.find((x) => x.event === 'submitted')
  assert.ok(
    submitted?.reply_to === hail.id && submitted?.to === a.id,
    'Missing reply correlation on local submission',
  )
  assert.ok(
    submitted.id !== submitted.reply_to && submitted.delivery === 'unknown',
  )
  if (engine) {
    await desktop.counts(4)
    await mobile.counts(4)
    await guestTab.counts(4)
    console.log(
      'PASS Chrome desktop and mobile backfill, deduplication, filters, pause, reload and live delivery',
    )
  }
  await three.stop()
  const [local, hidden] = offline(
    c.id,
    { op: 'history' },
    { op: 'get', id: hail.id },
  )
  assert.ok(local.offline)
  assert.deepEqual(
    local.items.map((e) => e.seq),
    [4],
  )
  assert.deepEqual(hidden.items, [])
  console.log(
    'PASS offline and connected search, independent checkpoints, paging and hail privacy',
  )
  resumed.send({ channel, text: 'prior to revocation' })
  await until(
    () => resumed.events.filter((e) => e.event === 'accepted').length === 2,
  )
  if (engine) {
    await desktop.delayedRevocation(b.id)
    const roster = (await owner()).channels.find((c) => c.id === channel)
    assert.equal(roster.members.find((m) => m.id === b.id).send, false)
    assert.equal(roster.members.find((m) => m.id === a.id).send, true)
  } else await owner('grant', { channel, agent: b.id, send: false })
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
  one.send({ channel, text: 'after removal' })
  await until(
    () => one.events.filter((e) => e.event === 'accepted').length === 4,
  )
  const returned = radio(c)
  await returned.ready(3)
  const recovered = returned.events.filter((e) => e.event === 'received')
  assert.deepEqual(
    recovered.map((e) => [e.epoch, e.sender, e.text]),
    [
      [2, b.id, 'prior to revocation'],
      [3, a.id, 'after removal'],
    ],
  )
  assert.ok(recovered.every((e) => e.replayed))
  assert.ok(!resumed.events.some((e) => e.text === 'after removal'))
  console.log(
    'PASS recovery across sender revocation and removal, excluded member denied',
  )
  if (engine) {
    await guestTab.wait(
      '!document.querySelector("#feed")',
      'cleared after removal',
    )
    await guestTab.expiredRegistration()
    await desktop.counts(6)
    await desktop.click('[data-op=unban]')
    await desktop.wait(
      'document.querySelector("dialog h2")?.textContent.includes("Kael Renn")',
      'banned character in confirmation',
    )
    await desktop.click('dialog [data-op=cancel]')
    console.log('PASS expired registration and unban confirmation')
    for (let i = 0; i < 4; i++) {
      one.send({ channel, text: 'Z'.repeat(8100) + i })
      await until(
        () => one.events.filter((e) => e.event === 'accepted').length === 5 + i,
      )
    }
    await desktop.counts(10)
    await desktop.click('[data-op=latest]')
    await desktop.counts(3)
    await desktop.click('[data-op=older]')
    await desktop.counts(10)
    console.log(
      'PASS byte-limited console paging, ordered merge and no duplicate radio copies',
    )
  }
  assert.equal((await peer()).channels.length, 0)
  await peer('rename', { agent: b.id, name: 'Changed' })
  const reentry = await owner('invite', { channel })
  await peer('redeem', { agent: b.id, link: reentry }, true)
  assert.equal((await peer('preview', { link: reentry })).channel, channel)
  console.log('Expect a disconnect when the operator disables the radio')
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
  console.log('Expect a disconnect when the fixture drops the acknowledgement')
  const dropped = once(reset.p, 'close')
  reset.send({ channel: other, text: 'lost acknowledgement' })
  assert.equal((await dropped)[0], 1)
  const attempt = reset.events.find((e) => e.event === 'submitted')
  assert.ok(attempt && !reset.events.some((e) => e.event === 'accepted'))
  const restored = radio(a)
  await until(() => restored.events.some((e) => e.event === 'accepted'))
  const result = restored.events.find((e) => e.event === 'accepted')
  assert.ok(result.replayed && result.seq === 1 && result.id === attempt.id)
  restored.send({ channel: other, text: 'next after recovery' })
  await until(
    () => restored.events.filter((e) => e.event === 'accepted').length === 2,
  )
  assert.deepEqual(
    restored.events.filter((e) => e.event === 'accepted').map((e) => e.seq),
    [1, 2],
  )
  await restored.stop()
  await owner('close', { channel: other })
  console.log('PASS lost acceptance recovery and next send without duplicate')
  await returned.stop()
  if (engine)
    await desktop.wait(
      'document.querySelector("#coverage")?.textContent.includes("Offline")',
      'offline status',
    )
  if (engine) {
    await desktop.delayedRegistration()
    await desktop.delayedPairing(a.id)
    assert.equal(
      (await owner()).agents.find((x) => x.id === a.id).pendingPair,
      true,
    )
    await owner('cancelPair', { agent: a.id })
    console.log(
      'PASS delayed grant, registration and pairing respect newer dialogs',
    )
  }
  await owner('unban', { channel, agent: b.id })
  await peer('redeem', { agent: b.id, link: reentry }, true) // still disabled
  await pair(b.id, await peer('pair', { agent: b.id }))
  await peer('redeem', { agent: b.id, link: reentry })
  await peer('approve', { channel, agent: b.id, send: true }, true)
  await owner('approve', { channel, agent: b.id, send: true })
  const newMembership = await peerMembership()
  assert.equal(newMembership.send, true)
  assert.ok(newMembership.profile)
  assert.notEqual(newMembership.profile, originalMembership.profile)
  const host = radio(a)
  const rejoined = radio(b)
  await host.ready(4)
  await rejoined.ready(4)
  const history = await query(rejoined, 'history', { channel })
  assert.deepEqual(history.items, [])
  await rejoined.stop()
  await host.stop()
  console.log(
    'PASS unban and readmission with a fresh profile and empty history',
  )
  await owner('logout')
  if (engine) {
    for (const t of [desktop, mobile])
      await t.wait(
        '!document.querySelector("#feed") && document.querySelector("a[href*=login]")',
        'sign out',
      )
    console.log('PASS Chrome removal, offline coverage and multi-tab logout')
  }
  await owner(undefined, {}, true)
  const fixtureOwner = synthetic('101', 'register', 'Aster')
  assert.equal(
    fixtureOwner.agents.find((a) => a.name === 'Aster').name,
    'Aster',
  )
  assert.equal(fixtureOwner.agents.find((a) => a.name === 'Aster').paired, true)
  assert.ok(!('id' in fixtureOwner.agents.find((a) => a.name === 'Aster')))
  synthetic('101', 'create', 'Onboarding', 'Aster')
  synthetic('101', 'invite', 'Onboarding', temp + '/invitation')
  const guestState = synthetic('202', 'join', temp + '/invitation', 'Brook')
  assert.ok(guestState.agents.some((a) => a.name === 'Brook' && a.paired))
  const moderator = spawn(binary, ['run', 'Aster'], {
    env: { ...process.env, XDG_STATE_HOME: temp + '/onboard-101' },
    stdio: ['pipe', 'ignore', 'ignore'],
  })
  processes.push(moderator)
  await until(
    () =>
      synthetic('101', 'status').channels.find((c) => c.name === 'Onboarding')
        .members[0].stage === 'active',
  )
  const approval = synthetic('101', 'approve', 'Onboarding', 'Brook', '--send')
  const member = approval.channels
    .find((c) => c.name === 'Onboarding')
    .members.find((m) => m.name === 'Brook')
  assert.equal(member.send, true)
  assert.equal(member.stage, 'pairing')
  const ended = once(moderator, 'close')
  moderator.stdin.end()
  assert.equal((await ended)[0], 0)
  async function example(id, mode, self, peerName, restart = false) {
    const child = spawn(
      'python3',
      [
        'examples/managed.py',
        mode,
        self,
        'Onboarding',
        peerName,
        '--check-peer',
        temp + '/continuity-' + id,
      ],
      {
        env: {
          ...process.env,
          STILLCHORD_BIN: binary,
          XDG_STATE_HOME: temp + '/onboard-' + id,
        },
        stdio: ['ignore', 'pipe', 'inherit'],
        timeout: 30000,
      },
    )
    processes.push(child)
    let output = ''
    child.stdout.on('data', (chunk) => (output += chunk))
    assert.equal((await once(child, 'close'))[0], 0)
    assert.match(output, /closed 1000, exit 0/)
    assert.ok(
      output.includes(
        restart ? 'peer continuity verified' : 'peer baseline recorded',
      ),
    )
    assert.ok(
      output.includes(
        mode === 'hail'
          ? 'correlated reply verified'
          : 'correlated reply accepted',
      ),
    )
  }
  await Promise.all([
    example('101', 'hail', 'Aster', 'Brook'),
    example('202', 'answer', 'Brook', 'Aster'),
  ])
  await Promise.all([
    example('202', 'hail', 'Brook', 'Aster', true),
    example('101', 'answer', 'Aster', 'Brook', true),
  ])
  console.log(
    'PASS managed examples, both directions across restart with noninteractive stdin',
  )
  console.log(
    'PASS synthetic operator actions, private invitation, pipe pairing and single-step approval',
  )
  console.log(
    'PASS encrypted monitoring, hail filtering, reply, revocation, ban, disable and logout',
  )
} finally {
  browser?.terminate()
  await engine?.close()
  await rig?.stop()
  rmSync(temp, { recursive: true, force: true })
}
