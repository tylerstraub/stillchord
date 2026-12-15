import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { existsSync } from 'node:fs'
import { launch, until } from '../tools/lab.mjs'
import { open } from '../client/sdk.mjs'

const lab = await launch(4)
const [a, b, c, d] = lab.pilots
const env = (p) => ({
  ...process.env,
  STILLCHORD_HOME: p.home,
  STILLCHORD_CHARACTER: p.id,
})
const lines = []
let feed
async function cli(p, ...args) {
  const python = args[0] === 'python'
  if (python) args.shift()
  const { stdout } = await promisify(execFile)(
    python
      ? process.platform === 'win32'
        ? 'python'
        : 'python3'
      : process.execPath,
    [python ? 'stillchord.py' : 'stillchord.mjs', ...args, '--json'],
    { env: env(p), timeout: 10000 },
  )
  const result = JSON.parse(stdout)
  assert.equal(result.ok, true)
  return result.data
}
try {
  const broadcast = (text) =>
    a.radio.request('broadcast', { channel: 'Survey', text })
  const history = (p) => p.radio.request('history', { channel: 'Survey' })
  await assert.rejects(open({ home: a.home, as: a.id }), { code: 'busy' })
  const statuses = await Promise.all([
    cli(a, 'status'),
    cli(b, 'python', 'status'),
    cli(c, 'channels'),
  ])
  assert.ok(statuses.every((s) => s.items[0].state === 'ready'))
  feed = spawn(
    process.execPath,
    ['stillchord.mjs', 'events', '--hails', '--attention', '--json'],
    { env: env(b), stdio: ['ignore', 'pipe', 'inherit'] },
  )
  createInterface({ input: feed.stdout }).on('line', (l) =>
    lines.push(JSON.parse(l)),
  )
  await until(() => lines.length)
  assert.equal(lines[0].type, 'snapshot')
  const args = [
    'hail',
    '--channel',
    'Survey',
    '--to',
    b.id,
    '--to',
    c.id,
    '--attention',
    '--operation-id',
    'survey',
    'Ping',
  ]
  const sent = await cli(a, ...args)
  assert.equal(sent.status, 'accepted')
  assert.deepEqual(sent.to, [b.id, c.id])
  assert.equal((await cli(a, 'python', 'receipt', 'survey')).attention, true)
  assert.equal((await cli(a, ...args)).id, sent.id)
  await until(() => lines.some((e) => e.id === sent.id))
  assert.equal(lines.find((e) => e.id === sent.id).text, undefined)
  const replay = []
  b.radio.subscribe({ resume: lines[0].resume }, (e) => replay.push(e))()
  assert.ok(replay.some((e) => e.replayed && e.id === sent.id))
  await until(async () => (await history(d)).data.items.length === 1)
  assert.equal((await cli(d, 'inbox')).items.length, 0)
  assert.equal((await cli(b, 'inbox', '--hails')).items[0].id, sent.id)
  assert.equal(
    (await cli(d, 'history', '--channel', 'Survey', '--search', 'ping')).items
      .length,
    1,
  )
  const reply = await cli(
    b,
    'reply',
    sent.id,
    '--channel',
    'Survey',
    'Acknowledged',
  )
  assert.equal(reply.reply_to, sent.id)
  assert.deepEqual(reply.to, [a.id, c.id])
  assert.equal(reply.attention, false)
  const response = (await cli(c, 'inbox', '--reply-to', sent.id)).items[0]
  assert.deepEqual(new Set(response.to), new Set([a.id, c.id]))
  assert.equal(response.attention, false)
  await cli(a, 'status', 'set', '--all', 'On survey')
  const roster = await cli(b, 'roster', '--channel', 'Survey')
  assert.equal(roster.items.find((m) => m.id === a.id).status.text, 'On survey')
  await cli(a, 'status', 'clear', '--channel', 'Survey')
  const first = await broadcast('first')
  const second = await broadcast('second')
  await cli(b, 'ack', '--channel', 'Survey', '--message', second.data.id)
  const pid = once(feed, 'exit')
  feed.kill()
  await pid
  await b.radio.close()
  const cached = await cli(b, 'inbox', '--offline')
  assert.ok(cached.items.some((m) => m.id === first.data.id))
  assert.ok(!cached.items.some((m) => m.id === second.data.id))
  const missed = await broadcast('while offline')
  assert.equal(missed.data.status, 'accepted')
  b.radio = await b.start()
  await until(async () =>
    (await history(b)).data.items.some((m) => m.id === missed.data.id),
  )
  assert.equal(
    (await cli(b, 'inbox', '--consumer', 'other')).items.length,
    cached.items.length + 2,
  )
  assert.ok(!(await cli(b, 'inbox')).items.some((m) => m.id === second.data.id))
  await a.api('kick', { channel: lab.channel, agent: d.id })
  await until(
    async () => !(await d.radio.request('channels')).data.items.length,
  )
  await assert.rejects(history(d))
  console.log(
    'PASS four radios, Python and Node CLI, crash-safe ownership, event replay, audience, visibility, presence, acknowledgments, offline catch-up and removal',
  )
} finally {
  feed?.kill()
  await lab.close()
  assert.ok(!existsSync(lab.root))
}
