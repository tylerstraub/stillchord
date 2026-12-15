import { execFileSync } from 'node:child_process'
// Run from the candidate checkout. Use a reviewed v0.3 source export and
// the original, independently verified binary. Never point at real state.
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { fixture } from './rig.mjs'

const [source, executable] = process.argv.slice(2)
assert.ok(
  source && executable,
  'Pass the v0.3.0 source export directory and binary path',
)
assert.ok(
  createHash('sha256').update(readFileSync(executable)).digest('hex') ===
    'bc106bb6065c26d05f888026fdb7d3ecb257c249903b7a67495d0d5ef506b7cb',
  'Wrong previous build',
)
const temp = mkdtempSync(tmpdir() + '/sc-upgrade-')
let rig
const roster = (client) =>
  client.events.findLast((x) => x.event === 'ready')?.channels[0]?.members
const identity = (client, id) =>
  roster(client)?.find((m) => m.id === id)?.identity
try {
  rig = await fixture(
    temp,
    resolve(source, 'tests/fixture.jsonc'),
    resolve(executable),
  )
  const owner = await rig.login('101')
  const a = await rig.register(owner, 'Willow')
  const b = await rig.register(owner, 'Orchid')
  const c = await rig.register(owner, 'Cedar')
  const channel = await owner('create', { agent: a.id, name: 'Orchard' })
  const mod = rig.radio(a)
  await mod.ready(0)
  await owner('addOwn', { channel, agent: b.id })
  const peer = rig.radio(b)
  await peer.ready(1)
  await mod.ready(1)
  await rig.until(
    async () =>
      (await owner()).channels[0].members.find((m) => m.id === b.id)
        ?.installed === 1,
  )
  mod.send({ to: b.id, text: 'previous release' })
  await rig.until(() => peer.events.some((e) => e.event === 'hail'))
  await peer.stop()
  await owner('addOwn', { channel, agent: c.id })
  const third = rig.radio(c)
  await mod.ready(2)
  await third.ready(2)
  await third.stop()
  await mod.stop()
  await rig.stop()
  rig = null
  const previousIdentity = (id) => {
    const root = resolve(temp, 'stillchord', id)
    const profiles = readdirSync(root, { withFileTypes: true }).filter(
      (entry) => entry.isDirectory(),
    )
    assert.equal(profiles.length, 1)
    return JSON.parse(
      execFileSync(resolve(executable), [
        resolve(root, profiles[0].name),
        'status',
      ]),
    ).identity
  }
  const alice = previousIdentity(a.id),
    bob = previousIdentity(b.id)
  assert.ok(alice && bob)
  console.log('PASS previous gateway stopped with one member behind')
  rig = await fixture(temp)
  const upgraded = rig.radio(a)
  await upgraded.ready(2)
  assert.ok(
    identity(upgraded, a.id) === alice && identity(upgraded, b.id) === bob,
  )
  const count = process.env.STILLCHORD_LONG_REPLAY === 'yes' ? 40 : 4
  for (let i = 1; i <= count; i++) {
    if (i > 8) await delay(1010)
    upgraded.send({ to: b.id, text: 'After cutover ' + i })
    await rig.until(
      () => upgraded.events.filter((e) => e.event === 'accepted').length === i,
    )
  }
  const caught = rig.radio(b)
  await caught.ready(2)
  assert.ok(identity(caught, a.id) === alice && identity(caught, b.id) === bob)
  const incoming = caught.events.filter((e) => e.event === 'hail')
  assert.equal(incoming.length, count)
  assert.ok(
    incoming.every(
      (e, i) =>
        e.seq === i + 1 && e.replayed && e.text === 'After cutover ' + (i + 1),
    ),
  )
  await caught.stop()
  const back = rig.radio(b)
  await back.ready(2)
  assert.ok(!back.events.some((e) => e.event === 'hail'))
  const history = await rig.query(back, 'history', { limit: 100 })
  assert.equal(history.items.length, count)
  assert.ok(!history.items.some((e) => e.text === 'previous release'))
  await upgraded.stop()
  await back.stop()
  console.log(
    'PASS in-place upgrade, both identities, old pending commit,',
    count,
    'ordered hails and no duplicate after restart',
  )
} finally {
  await rig?.stop()
  rmSync(temp, { recursive: true, force: true })
}
