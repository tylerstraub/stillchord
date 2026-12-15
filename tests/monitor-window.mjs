import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { history, monitorRecord } from '../client/net-monitor.mjs'

const source = readFileSync(
  new URL('../relay/console.txt', import.meta.url),
  'utf8',
)
const feeds = new Map()
const update = runInNewContext(
  source.slice(
    source.indexOf('function updateFeed('),
    source.indexOf('const heading ='),
  ) + '\nupdateFeed',
  { feeds, drawFeed() {} },
)
const radio = { agent: 'pilot', profile: 'seat' }
const channel = { id: 'survey', profile: radio.profile, local: 0 }
const messages = []
function send(seq, reply_to = null) {
  channel.local = seq
  const message = {
    seq,
    id: String(seq),
    channel: channel.id,
    profile: radio.profile,
    to: [],
    timestamp: seq,
    reply_to,
  }
  messages.push(message)
  return monitorRecord(message)
}
const snapshot = (before) => history(messages, channel, before)
const deliver = (event) => update(radio, event)
const rows = () =>
  [...feeds.get(radio.agent).events.keys()].sort((a, b) => a - b)

// Load #101–400. The requested page excludes #101, the reply at risk.
for (let seq = 1; seq <= 124; seq++) send(seq, seq === 101 ? '99' : null)
deliver(snapshot())
const feed = feeds.get(radio.agent)
for (let seq = 125; seq <= 400; seq++) deliver(send(seq))
assert.equal(feed.before, 101)
feed.pending = feed.before
const older = snapshot(feed.pending)
deliver(send(401))
deliver(older)
deliver(send(402))
assert.equal(feed.olderWindow, true)
feed.connected = false
deliver(snapshot())
assert.equal(feed.connected, true)
assert.equal(feed.before, 77)
assert.equal(feed.events.get(101).reply_to, '99')
assert.deepEqual(
  rows(),
  Array.from({ length: 300 }, (_, i) => 77 + i),
)

// Skip membership sequences. Overlap retains the loaded page and cursor.
feeds.clear()
deliver(snapshot())
deliver(send(410))
deliver(snapshot())
assert.equal(rows().length, 25)
assert.equal(feeds.get(radio.agent).before, 379)

// A reconnect beyond one page must not splice two windows together.
// Decryption of the live copy can finish before the snapshot.
for (let seq = 411; seq <= 450; seq++) send(seq)
const fresh = snapshot()
deliver(send(451))
deliver(fresh)
assert.deepEqual(
  rows(),
  Array.from({ length: 25 }, (_, i) => 427 + i),
)
const current = feeds.get(radio.agent)
assert.equal(current.before, 427)
current.pending = current.before
deliver(snapshot(current.pending))
assert.equal(rows().length, 49)
assert.ok(current.events.has(410))

// A radio restart with an overlapping snapshot preserves loaded history.
const loaded = rows()
const cursor = current.before
current.connected = false
deliver(snapshot())
assert.deepEqual(rows(), loaded)
assert.equal(current.before, cursor)
assert.equal(current.connected, true)
