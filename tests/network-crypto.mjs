import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import {
  enroll,
  install,
  change,
  advance,
  seal,
  open,
  verifyRoster,
} from '../client/crypto.mjs'

const channel = randomUUID()
const join = (offer) => enroll(channel, randomUUID(), randomUUID(), offer)
let host = await join()
const job = (g, stage = 'adding') => ({
  id: g.self,
  profile: g.profile,
  identity: g.identity,
  card: g.card,
  stage,
})
const entry = (update) => ({
  ...update,
  sender: host.self,
  identity: host.identity,
  channel,
})
let first = await join(host.offer)
await assert.rejects(change(host, { ...job(first), profile: randomUUID() }))
let add = await change(host, job(first))
host = add.group
first = await install(first, add.update.welcome)
let second = await join(host.offer)
add = await change(host, job(second))
host = add.group
second = await install(second, add.update.welcome)
first = await advance(first, entry(add.update))
const members = [host, first, second].map((g) => job(g))
verifyRoster(second, { epoch: 2, members })
assert.throws(() =>
  verifyRoster(second, { epoch: 2, members: members.slice(1) }),
)
const record = {
  channel,
  sender: first.self,
  origin: 'character',
  to: [host.self, second.self],
  id: randomBytes(16).toString('base64url'),
  text: 'Survey status?',
  reply_to: null,
  attention: true,
}
await assert.rejects(seal(first, { ...record, to: [second.self, second.self] }))
const sent = await seal(first, record)
first = sent.group
const frame = {
  channel,
  token: record.id,
  frame: sent.frame,
  epoch: first.epoch,
  identity: first.identity,
  sender: first.self,
}
await assert.rejects(open(second, { ...frame, sender: host.self }))
await assert.rejects(
  open(second, { ...frame, token: randomBytes(16).toString('base64url') }),
)
assert.deepEqual((await open(second, frame)).record, record)
const incoming = await open(host, frame)
assert.deepEqual(incoming.record, record)
host = incoming.group
await assert.rejects(open(host, frame))
const remove = await change(host, job(second, 'removing'))
host = remove.group
first = await advance(first, entry(remove.update))
verifyRoster(first, { epoch: 3, members: members.slice(0, 2) })
await assert.rejects(seal(first, record))
console.log(
  'PASS MLS admissions, private commits, multi-hails, sender and audience checks, rotation and replay',
)
