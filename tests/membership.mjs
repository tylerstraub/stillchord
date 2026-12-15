// Exercise the handoff between operator requests and radio commits without
// sockets. Frame strings are placeholders. The integration test uses MLS.
import assert from 'node:assert/strict'
import { changeDirectory } from '../relay/directory.js'
import { applyMembership } from '../relay/radio.js'

const moderator = { id: 'host', stage: 'creating' }
const guest = { id: 'guest', stage: 'requested', send: false }
const next = { id: 'next', stage: 'requested', send: false }
const channel = {
  id: 'survey',
  owner: 'owner',
  moderator: moderator.id,
  members: [moderator, guest, next],
  epoch: 0,
}
const directory = {
  channels: { survey: channel },
  users: { owner: {}, peer: {} },
  agents: {},
  links: {},
}
const approve = (agent, send) =>
  changeDirectory(
    directory,
    { user: 'owner' },
    { op: 'approve', channel: channel.id, agent, send },
    'owner',
    0,
  )

applyMembership(channel, moderator, {
  type: 'created',
  offer: { room: 'r'.repeat(22), moderator: 'm'.repeat(43) },
})
approve(guest.id, false)
approve(next.id, true)
for (const sender of [guest, next]) {
  applyMembership(channel, sender, {
    type: 'card',
    profile: sender.profile,
    card: { identity: sender.id[0].repeat(43), package: 'card' },
  })
}
assert.equal(guest.stage, 'adding')
assert.equal(next.stage, 'queued')

const msg = {
  type: 'commit',
  target: guest.id,
  profile: guest.profile,
  update: { epoch: 1, frame: 'frame', welcome: 'welcome' },
}
const before = structuredClone(channel)
assert.equal(applyMembership(channel, next, msg), undefined)
assert.deepEqual(
  applyMembership(channel, moderator, { ...msg, target: next.id }),
  { resync: true },
)
assert.deepEqual(channel, before)

const { commit } = applyMembership(channel, moderator, msg)
assert.equal(commit.epoch, 1)
assert.equal(commit.identity, moderator.identity)
assert.equal(guest.stage, 'active')
assert.equal(guest.start, 1)
assert.equal(guest.send, false)
assert.equal(next.stage, 'adding')
assert.equal(next.send, true)
assert.deepEqual(applyMembership(channel, moderator, msg), { resync: true })
assert.equal(channel.epoch, 1)
applyMembership(channel, guest, {
  type: 'installed',
  epoch: 1,
  identity: guest.identity,
})
assert.equal(guest.installed, 1)
assert.equal(guest.welcome, undefined)
console.log(
  'PASS queued admissions, moderator commits, stale retries and installation',
)
